const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const LOG_DIR = path.join(os.homedir(), '.minimax', 'v2', 'observability', 'logs');
const SQLITE_PATH = path.join(os.homedir(), '.minimax', 'v2', 'sqlite', 'runtime-state.sqlite');

// 日志按 mtime + size 缓存，只重扫变化过的文件，避免每次轮询都读几 MB。
const fileCache = new Map();
let sqliteTable; // undefined = 还没查过；null = 没有 compactions 相关表

/** 从日志文件名 runtime-YYYYMMDDHH.log 与行首 [HH:MM:SS.mmm] 还原本地时间戳。 */
function parseTimestamp(fileName, line) {
  const m = /^runtime-(\d{4})(\d{2})(\d{2})(\d{2})\.log$/.exec(fileName);
  const t = /^\[(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?\]/.exec(line);
  if (!m || !t) return null;
  const ms = t[4] ? Number(t[4].padEnd(3, '0')) : 0;
  return new Date(
    Number(m[1]), Number(m[2]) - 1, Number(m[3]),
    Number(t[1]), Number(t[2]), Number(t[3]), ms
  ).getTime();
}

/**
 * 解析一个运行日志文件里的压缩事件。
 *
 * 一次压缩会产生一串事件，实测（2026-12-06 16:13）顺序为：
 *   footprint_measured(should_start=true) → model_selected
 *   → footprint_measured(should_start=true) → checkpoint_generated
 *   → checkpoint_attempt_settled(outcome=generated)
 * 它们共享同一个 `attempt_id`，所以**必须按 attempt_id 去重**，否则会 5 倍高估。
 */
function scanLogFile(fileName) {
  const full = path.join(LOG_DIR, fileName);
  let st;
  try { st = fs.statSync(full); } catch { return null; }
  const hit = fileCache.get(fileName);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit;

  const attempts = new Map(); // attempt_id -> 聚合信息
  let events = 0;
  let fallbackCount = 0; // 没有 attempt_id 时的兜底计数
  let lastAt = 0;
  let lastAttemptAt = 0;
  let text = '';
  try { text = fs.readFileSync(full, 'utf8'); } catch { return null; }

  for (const line of text.split('\n')) {
    if (!line.includes('context_compaction')) continue;
    const brace = line.indexOf('{');
    if (brace < 0) continue;
    let rec;
    try { rec = JSON.parse(line.slice(brace)); } catch { continue; }
    const name = String(rec.event || '');
    if (!name.startsWith('context_compaction')) continue;
    events++;

    const ts = parseTimestamp(fileName, line);
    if (ts && ts > lastAt) lastAt = ts;

    const id = rec.attempt_id ? String(rec.attempt_id) : '';
    if (!id) {
      // 旧日志或异常记录：只有「真的要压缩」的事件才计入兜底
      if (name === 'context_compaction_checkpoint_generated' ||
          (name === 'context_compaction_footprint_measured' && rec.should_start === true)) {
        fallbackCount++;
        if (ts && ts > lastAttemptAt) lastAttemptAt = ts;
      }
      continue;
    }

    if (ts && ts > lastAttemptAt) lastAttemptAt = ts;
    let a = attempts.get(id);
    if (!a) {
      a = { id, sessionId: String(rec.session_id || ''), firstAt: ts || 0, lastAt: ts || 0, outcome: null, settled: 0 };
      attempts.set(id, a);
    }
    if (ts) {
      if (!a.firstAt || ts < a.firstAt) a.firstAt = ts;
      if (ts > a.lastAt) a.lastAt = ts;
    }
    if (name === 'context_compaction_checkpoint_attempt_settled') {
      a.settled++;
      a.outcome = rec.outcome ? String(rec.outcome) : a.outcome;
      if (Number.isFinite(Number(rec.duration_ms))) a.durationMs = Number(rec.duration_ms);
    } else if (name === 'context_compaction_checkpoint_generated') {
      a.generated = true;
      if (rec.model) a.model = String(rec.model);
    } else if (name === 'context_compaction_model_selected') {
      if (rec.phase) a.phase = String(rec.phase);
      if (rec.mode) a.mode = String(rec.mode);
    }
  }

  const entry = { mtimeMs: st.mtimeMs, size: st.size, attempts, fallbackCount, events, lastAt, lastAttemptAt };
  fileCache.set(fileName, entry);
  return entry;
}

/** 会话目录名 → 运行日志里用的 mvs_… 会话 ID（来自会话目录的 manifest.json）。 */
function readSessionId(sessionDir) {
  if (!sessionDir) return null;
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(sessionDir, 'manifest.json'), 'utf8'));
    return typeof manifest.sessionId === 'string' ? manifest.sessionId : null;
  } catch {
    return null;
  }
}

/** 防御性：若某天 SQLite 里出现 compactions 相关表，优先直接读它。 */
function findSqliteCompactionTable() {
  if (sqliteTable !== undefined) return sqliteTable;
  sqliteTable = null;
  let DatabaseSync;
  try { ({ DatabaseSync } = require('node:sqlite')); } catch { return sqliteTable; }
  let db = null;
  try {
    db = new DatabaseSync(SQLITE_PATH, { readOnly: true });
    const rows = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%compact%'"
    ).all();
    if (rows.length) sqliteTable = rows[0].name;
  } catch {
    sqliteTable = null;
  } finally {
    try { if (db) db.close(); } catch { /* ignore */ }
  }
  return sqliteTable;
}

function countFromSqlite(table, sessionId) {
  let DatabaseSync;
  try { ({ DatabaseSync } = require('node:sqlite')); } catch { return null; }
  let db = null;
  try {
    db = new DatabaseSync(SQLITE_PATH, { readOnly: true });
    const cols = db.prepare(`PRAGMA table_info("${table}")`).all().map((c) => c.name);
    const sidCol = cols.find((c) => /session/i.test(c));
    if (!sidCol) return null;
    const row = db.prepare(`SELECT COUNT(*) AS n FROM "${table}" WHERE "${sidCol}" = ?`).get(sessionId);
    return Number(row && row.n) || 0;
  } catch {
    return null;
  } finally {
    try { if (db) db.close(); } catch { /* ignore */ }
  }
}

/**
 * 读取上下文压缩次数。
 * 现状（2026-12-06 实测）：本机 runtime-state.sqlite 与 v2 迁移前备份里都没有 compactions 相关表，
 * 唯一信号是 observability/logs/runtime-*.log 的 context_compaction* 事件，按 attempt_id 去重计数。
 */
function readCompactions({ sessionDir = '' } = {}) {
  const sessionId = readSessionId(sessionDir);

  const table = findSqliteCompactionTable();
  if (table && sessionId) {
    const n = countFromSqlite(table, sessionId);
    if (n !== null) {
      return {
        ok: true, count: n, total: n, succeeded: n, failed: 0, lastAt: null, sessionId,
        source: `runtime-state.sqlite · ${table}`
      };
    }
  }

  let files = [];
  try {
    files = fs.readdirSync(LOG_DIR).filter((f) => /^runtime-.*\.log$/.test(f));
  } catch {
    files = [];
  }

  const all = new Map();
  let fallbackTotal = 0;
  let eventsSeen = 0;
  let lastAt = 0;
  let lastAttemptAt = 0;

  for (const file of files) {
    const entry = scanLogFile(file);
    if (!entry) continue;
    eventsSeen += entry.events;
    if (entry.lastAt > lastAt) lastAt = entry.lastAt;
    if (entry.lastAttemptAt > lastAttemptAt) lastAttemptAt = entry.lastAttemptAt;
    fallbackTotal += entry.fallbackCount;
    for (const [id, a] of entry.attempts) {
      const prev = all.get(id);
      if (!prev) { all.set(id, { ...a }); continue; }
      if (a.lastAt > prev.lastAt) prev.lastAt = a.lastAt;
      if (!prev.outcome && a.outcome) prev.outcome = a.outcome;
      prev.settled += a.settled;
    }
  }

  // 完全没有 attempt_id 的老日志才退化为事件计数
  const useFallback = all.size === 0;
  const list = [...all.values()].filter((a) => !sessionId || !a.sessionId || a.sessionId === sessionId);
  const mine = list.reduce((acc, a) => (a.lastAt > acc ? a.lastAt : acc), 0);

  return {
    ok: true,
    count: useFallback ? fallbackTotal : list.length,
    total: useFallback ? fallbackTotal : all.size,
    succeeded: useFallback ? null : list.filter((a) => a.outcome === 'generated').length,
    failed: useFallback ? null : list.filter((a) => a.outcome && a.outcome !== 'generated').length,
    lastAt: (useFallback ? lastAttemptAt : mine) || null,
    lastEventAt: lastAt || null,
    sessionId,
    filesScanned: files.length,
    eventsSeen,
    source: useFallback
      ? 'observability/logs/runtime-*.log（无 attempt_id，按事件估算）'
      : 'observability/logs/runtime-*.log 的 context_compaction* 事件（按 attempt_id 去重）'
  };
}

module.exports = { readCompactions, readSessionId, parseTimestamp, LOG_DIR, SQLITE_PATH };
