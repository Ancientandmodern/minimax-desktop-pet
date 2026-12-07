const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const DEFAULT_SESSIONS_DIR = path.join(os.homedir(), '.minimax', 'v2', 'sessions');

/**
 * Strip huge `"content": ...` values from a JSONL line before JSON.parse so
 * multi-megabyte embedded media payloads never bloat memory or stall parsing.
 */
function stripLargeContentField(line) {
  if (line.length <= 16384) return line;
  const key = '"content":';
  let out = '';
  let i = 0;
  while (i < line.length) {
    const idx = line.indexOf(key, i);
    if (idx === -1) {
      out += line.slice(i);
      break;
    }
    out += line.slice(i, idx + key.length) + 'null';
    let j = idx + key.length;
    while (j < line.length && (line[j] === ' ' || line[j] === '\t')) j++;
    const ch = line[j];
    if (ch === '"' || ch === '[' || ch === '{') {
      const openCh = ch;
      const closeCh = ch === '"' ? '"' : ch === '[' ? ']' : '}';
      let depth = ch === '"' ? 0 : 1;
      let inStr = ch === '"';
      let esc = false;
      j++;
      while (j < line.length) {
        const c = line[j];
        if (inStr) {
          if (esc) esc = false;
          else if (c === '\\') esc = true;
          else if (c === '"') {
            inStr = false;
            if (openCh === '"') { j++; break; }
          }
        } else {
          if (c === '"') inStr = true;
          else if (c === openCh) depth++;
          else if (c === closeCh) {
            depth--;
            if (depth === 0) { j++; break; }
          }
        }
        j++;
      }
      i = j;
    } else {
      const nextSep = line.indexOf(',', j);
      const nextEnd = line.indexOf('}', j);
      const stop = (nextSep !== -1 && (nextEnd === -1 || nextSep < nextEnd)) ? nextSep : nextEnd;
      i = stop === -1 ? line.length : stop;
    }
  }
  return out;
}

function findLatestMessagesFile(rootDir) {
  if (!rootDir || !fs.existsSync(rootDir)) return null;
  let best = null;
  const stack = [{ dir: rootDir, depth: 0 }];
  while (stack.length > 0) {
    const { dir, depth } = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isFile() && ent.name === 'messages.jsonl') {
        try {
          const st = fs.statSync(full);
          if (!best || st.mtimeMs > best.mtimeMs) {
            const sessionDir = path.basename(dir);
            best = { filePath: full, mtimeMs: st.mtimeMs, sessionId: sessionDir };
          }
        } catch { /* ignore */ }
      } else if (ent.isDirectory() && depth < 5) {
        stack.push({ dir: full, depth: depth + 1 });
      }
    }
  }
  return best;
}

function createSessionMonitor(sessionsRoot = DEFAULT_SESSIONS_DIR) {
  let activeFile = null;
  let readOffset = 0;
  let leftover = '';
  let state = resetState(null);

  function resetState(sessionId) {
    return {
      sessionId,
      model: null,
      provider: null,
      turns: new Set(),
      steps: 0,
      toolCalls: 0,
      activeTools: new Map(),
      lastTool: null,
      skills: new Set(),
      contextTokens: 0,
      recentOutputs: [],
      cacheSamples: [],
      lastTurnId: null,
      turnActive: false,
      waitingForUser: false,
      lastOutcome: 'idle',
      lastTurnStartTs: null,
      lastActivityTs: null
    };
  }

  function processRecord(rec) {
    if (!rec || typeof rec !== 'object') return;
    const msg = rec.message || rec;
    const turnId = rec.turn_id || msg.details?.turn_id || state.lastTurnId;
    if (turnId) {
      if (turnId !== state.lastTurnId) {
        state.lastTurnId = turnId;
        state.turns.add(turnId);
        state.turnActive = true;
        state.waitingForUser = false;
        state.lastOutcome = 'working';
        state.lastTurnStartTs = msg.timestamp || Date.now();
      }
    }

    if (msg.model) state.model = msg.model;
    if (msg.provider) state.provider = msg.provider;
    if (msg.timestamp) state.lastActivityTs = msg.timestamp;

    const details = msg.details || {};
    if (details.skill && typeof details.skill === 'string') {
      state.skills.add(details.skill);
    }
    if (typeof details.step_count === 'number' && details.step_count > 0) {
      state.steps = Math.max(state.steps, details.step_count);
    }
    if (details.waiting_for_user === true && !details.answered) {
      state.waitingForUser = true;
    } else if (details.answered || msg.role === 'user') {
      state.waitingForUser = false;
    }

    if (msg.role === 'user') {
      state.turnActive = true;
      state.waitingForUser = false;
      state.lastOutcome = 'working';
      state.lastTurnStartTs = msg.timestamp || Date.now();
    } else if (msg.role === 'assistant') {
      if (msg.toolName && msg.toolCallId) {
        state.toolCalls++;
        state.lastTool = msg.toolName;
        state.activeTools.set(msg.toolCallId, msg.toolName);
      }
      const usage = msg.usage;
      if (usage && typeof usage === 'object') {
        const total = Number(usage.totalTokens || 0);
        const inp = Number(usage.input || 0);
        if (total > 0) state.contextTokens = total;
        else if (inp > 0) state.contextTokens = inp;

        const out = Number(usage.output || 0);
        const ts = Number(msg.timestamp || 0);
        if (out > 0 && ts > 0 && state.lastTurnStartTs && ts >= state.lastTurnStartTs) {
          const dtSec = Math.max(0.2, (ts - state.lastTurnStartTs) / 1000);
          state.recentOutputs.push({ out, dtSec });
          if (state.recentOutputs.length > 5) state.recentOutputs.shift();
          state.lastTurnStartTs = ts;
        }

        const cRead = Number(usage.cacheRead || 0);
        const cWrite = Number(usage.cacheWrite || 0);
        const denom = inp + cRead + cWrite;
        if (denom > 0) {
          state.cacheSamples.push({ read: cRead, denom });
          if (state.cacheSamples.length > 5) state.cacheSamples.shift();
        }
      }

      const sr = msg.stopReason;
      if (msg.isError || sr === 'error') {
        state.turnActive = false;
        state.lastOutcome = 'failed';
      } else if (sr === 'aborted' || sr === 'cancelled') {
        state.turnActive = false;
        state.lastOutcome = 'cancelled';
      } else if (sr === 'stop' || sr === 'end_turn') {
        state.turnActive = false;
        state.lastOutcome = 'completed';
      } else if (sr === 'toolUse') {
        state.turnActive = true;
        state.lastOutcome = 'working';
      }
    } else if (msg.role === 'toolResult') {
      if (msg.toolName) {
        state.lastTool = msg.toolName;
        if (!msg.toolCallId || !state.activeTools.has(msg.toolCallId)) {
          state.toolCalls++;
        }
      }
      if (msg.toolCallId) state.activeTools.delete(msg.toolCallId);
      state.turnActive = true;
      state.lastOutcome = 'working';
    }
  }

  function readIncremental(filePath) {
    return new Promise((resolve, reject) => {
      let st;
      try { st = fs.statSync(filePath); } catch (e) { return reject(e); }
      if (st.size < readOffset) {
        readOffset = 0;
        leftover = '';
        state = resetState(state.sessionId);
      }
      if (st.size === readOffset) return resolve();

      const stream = fs.createReadStream(filePath, {
        start: readOffset,
        end: st.size - 1,
        encoding: 'utf8'
      });

      stream.on('data', (chunk) => {
        const text = leftover + chunk;
        const lines = text.split('\n');
        leftover = lines.pop() || '';
        for (const rawLine of lines) {
          const trimmed = rawLine.trim();
          if (!trimmed) continue;
          try {
            const clean = stripLargeContentField(trimmed);
            processRecord(JSON.parse(clean));
          } catch {
            // Skip malformed or partial line safely
          }
        }
      });
      stream.on('end', () => {
        readOffset = st.size;
        resolve();
      });
      stream.on('error', reject);
    });
  }

  return async function readSnapshot() {
    const latest = findLatestMessagesFile(sessionsRoot);
    if (!latest) {
      return {
        connected: false,
        session: null,
        asOf: null,
        coding: { status: 'idle', turnId: null, waitingForUser: false },
        metrics: {
          contextTokens: 0, turns: 0, steps: 0, toolCalls: 0,
          activeTools: [], lastTool: null, tokensPerSec: 0, cacheHitRate: 0,
          loadedSkills: [], model: null, provider: null,
          speedSamples: 0, cacheSamples: 0, cacheHitTokens: 0, cacheInputTokens: 0
        }
      };
    }

    if (activeFile !== latest.filePath) {
      activeFile = latest.filePath;
      readOffset = 0;
      leftover = '';
      state = resetState(latest.sessionId);
    }

    await readIncremental(activeFile);

    const outSum = state.recentOutputs.reduce((s, x) => s + x.out, 0);
    const dtSum = state.recentOutputs.reduce((s, x) => s + x.dtSec, 0);
    const tps = dtSum > 0 ? Math.round((outSum / dtSum) * 10) / 10 : 0;

    const cReadSum = state.cacheSamples.reduce((s, x) => s + x.read, 0);
    const cDenomSum = state.cacheSamples.reduce((s, x) => s + x.denom, 0);
    const cacheRate = cDenomSum > 0 ? Math.round((cReadSum / cDenomSum) * 1000) / 10 : 0;

    return {
      connected: true,
      session: { id: state.sessionId, filePath: activeFile, mtimeMs: latest.mtimeMs },
      asOf: latest.mtimeMs,
      coding: {
        status: state.turnActive ? 'working' : state.lastOutcome,
        turnId: state.lastTurnId,
        waitingForUser: state.waitingForUser
      },
      metrics: {
        contextTokens: state.contextTokens,
        turns: state.turns.size,
        steps: state.steps,
        toolCalls: state.toolCalls,
        activeTools: Array.from(state.activeTools.values()),
        lastTool: state.lastTool,
        tokensPerSec: tps,
        cacheHitRate: cacheRate,
        loadedSkills: Array.from(state.skills),
        model: state.model,
        provider: state.provider,
        speedSamples: state.recentOutputs.length,
        cacheSamples: state.cacheSamples.length,
        cacheHitTokens: cReadSum,
        cacheInputTokens: cDenomSum
      }
    };
  };
}

module.exports = { createSessionMonitor, stripLargeContentField, findLatestMessagesFile };
