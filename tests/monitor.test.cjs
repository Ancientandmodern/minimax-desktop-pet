const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSessionMonitor, stripLargeContentField } = require('../session-monitor.cjs');

async function run() {
  // 1. Test stripping multi-MB content field
  const hugeBlob = 'A'.repeat(2 * 1024 * 1024);
  const bigLine = JSON.stringify({
    message_id: 'm1',
    turn_id: 't1',
    message: {
      role: 'user',
      content: [{ type: 'image', data: hugeBlob }],
      timestamp: 1700000000000
    }
  });
  const stripped = stripLargeContentField(bigLine);
  assert.ok(stripped.length < 512, 'Should strip 2MB content payload');
  const parsed = JSON.parse(stripped);
  assert.equal(parsed.turn_id, 't1');
  assert.equal(parsed.message.content, null);

  // 2. Test incremental streaming monitor
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mcode-mon-'));
  const sessionDir = path.join(tmpRoot, '2026', '12', '06', '20261206-session_test1');
  fs.mkdirSync(sessionDir, { recursive: true });
  const msgFile = path.join(sessionDir, 'messages.jsonl');

  const monitor = createSessionMonitor(tmpRoot);
  const emptySnap = await monitor();
  assert.equal(emptySnap.connected, false);

  fs.writeFileSync(msgFile, JSON.stringify({
    message_id: '1', turn_id: 'turn-1',
    message: { role: 'user', timestamp: 1000, content: hugeBlob }
  }) + '\n');

  let snap = await monitor();
  assert.equal(snap.connected, true);
  assert.equal(snap.coding.status, 'working');
  assert.equal(snap.metrics.turns, 1);

  fs.appendFileSync(msgFile, JSON.stringify({
    message_id: '2', turn_id: 'turn-1',
    message: {
      role: 'assistant', model: 'MiniMax-M2.5', timestamp: 3000,
      toolName: 'read_file', toolCallId: 'c1', stopReason: 'toolUse',
      details: { skill: 'ui-ux', step_count: 1, waiting_for_user: true },
      usage: { input: 1000, output: 100, cacheRead: 3000, cacheWrite: 1000, totalTokens: 4000 }
    }
  }) + '\n');

  snap = await monitor();
  assert.equal(snap.coding.status, 'working');
  assert.equal(snap.coding.waitingForUser, true);
  assert.equal(snap.metrics.contextTokens, 4000);
  assert.equal(snap.metrics.toolCalls, 1);
  assert.deepEqual(snap.metrics.activeTools, ['read_file']);
  assert.deepEqual(snap.metrics.loadedSkills, ['ui-ux']);
  assert.equal(snap.metrics.cacheHitRate, 60);

  fs.appendFileSync(msgFile, JSON.stringify({
    message_id: '3', turn_id: 'turn-1',
    message: {
      role: 'assistant', model: 'MiniMax-M2.5', timestamp: 5000,
      stopReason: 'stop',
      details: { step_count: 2, answered: true },
      usage: { input: 1200, output: 100, cacheRead: 3000, cacheWrite: 0, totalTokens: 4200 }
    }
  }) + '\n');

  snap = await monitor();
  assert.equal(snap.coding.status, 'completed');
  assert.equal(snap.coding.waitingForUser, false);
  assert.equal(snap.metrics.steps, 2);

  fs.rmSync(tmpRoot, { recursive: true, force: true });
  console.log('monitor.test.cjs: ALL PASSED');
}

run().catch((err) => { console.error(err); process.exit(1); });
