const assert = require('node:assert/strict');
const { deepNumber, buildWindows, baseRespError } = require('../quota.cjs');
const { readCompactions, parseTimestamp } = require('../compaction.cjs');

// 1. 备用接口的真实响应结构（2026-12-06 实测）
const backupBody = {
  model_remains: [{
    start_time: 1796543143169,
    end_time: 1796561143169,
    remains_time: 17999991,
    current_interval_total_count: 0,
    current_interval_usage_count: 0,
    model_name: 'general',
    current_weekly_total_count: 0,
    current_weekly_usage_count: 0,
    weekly_start_time: 1796448463203,
    weekly_end_time: 1797053263203,
    weekly_remains_time: 510120025,
    current_interval_status: 1,
    current_interval_remaining_percent: 100,
    current_weekly_status: 1,
    current_weekly_remaining_percent: 3
  }],
  base_resp: { status_code: 0, status_msg: 'success' }
};

assert.equal(baseRespError(backupBody), null, 'status_code 0 不应算错误');

let windows = buildWindows(backupBody);
assert.ok(windows, '应解析出额度窗口');
assert.equal(windows.interval.remainingPercent, 100);
assert.equal(windows.weekly.remainingPercent, 3);
assert.equal(windows.interval.resetInMs, 17999991);
assert.equal(windows.weekly.resetInMs, 510120025);

// 2. 主推接口的包裹层级没有实测样本，容错解析必须能穿过任意嵌套
const wrapped = { data: { token_plan: { ...backupBody.model_remains[0] } } };
windows = buildWindows(wrapped);
assert.equal(windows.interval.remainingPercent, 100);
assert.equal(windows.weekly.remainingPercent, 3);

// 3. 百分比越界要夹到 0–100
windows = buildWindows({ current_interval_remaining_percent: 140, current_weekly_remaining_percent: -20 });
assert.equal(windows.interval.remainingPercent, 100);
assert.equal(windows.weekly.remainingPercent, 0);

// 4. 没有额度字段时返回 null，而不是伪造 0%
assert.equal(buildWindows({ base_resp: { status_code: 0 } }), null);

// 5. 业务错误码识别（HTTP 200 也可能是失败）
assert.match(baseRespError({ base_resp: { status_code: 1004, status_msg: 'login fail: xxx' } }), /登录凭据/);
assert.equal(baseRespError({ base_resp: { status_code: 1024, status_msg: 'rate limited' } }), 'rate limited');
assert.equal(baseRespError({}), null);

// 6. deepNumber 能穿过数组
assert.equal(deepNumber({ a: [{ b: { target: 42 } }] }, ['target']), 42);
assert.equal(deepNumber({ a: 1 }, ['missing']), null);

// 7. 压缩次数读取应返回结构完整的结果，且按 attempt_id 去重（一次压缩会产出多个事件）
const compactions = readCompactions({});
assert.equal(compactions.ok, true);
assert.equal(typeof compactions.count, 'number');
assert.equal(typeof compactions.total, 'number');
assert.ok(compactions.count <= compactions.total, '单会话次数不应超过全部会话总数');
assert.ok(compactions.source.length > 0, '应注明数据来源');
assert.ok(
  compactions.count < compactions.eventsSeen,
  `压缩次数必须小于事件总数（实测 ${compactions.count} 次 / ${compactions.eventsSeen} 个事件），否则说明没按 attempt_id 去重`
);

// 8. 时间戳还原：日志文件名给日期，行首给时间
assert.equal(
  parseTimestamp('runtime-2026120616.log', '[16:13:49.364] INFO: x'),
  new Date(2026, 11, 6, 16, 13, 49, 364).getTime()
);
assert.equal(parseTimestamp('runtime-2026120616.log', 'no prefix'), null);

// 9. 多个 model_remains 条目时，两个百分比必须来自同一条目（不能取数组第一条）
const multi = {
  model_remains: [
    { model_name: 'other', current_interval_remaining_percent: 42, current_weekly_remaining_percent: 7 },
    { model_name: 'general', current_interval_remaining_percent: 100, current_weekly_remaining_percent: 3, remains_time: 111 }
  ],
  base_resp: { status_code: 0 }
};
const multiWindows = buildWindows(multi);
assert.equal(multiWindows.interval.remainingPercent, 100, '应取 general 条目而不是数组第一条');
assert.equal(multiWindows.weekly.remainingPercent, 3, '周百分比必须与 5 小时百分比同源');
assert.equal(multiWindows.interval.resetInMs, 111, '重置时间也要来自同一条目');

// 10. 没有 general 条目时退回第一个含百分比字段的条目
const noGeneral = {
  model_remains: [
    { model_name: 'x', current_interval_remaining_percent: 55, current_weekly_remaining_percent: 66 }
  ]
};
assert.equal(buildWindows(noGeneral).interval.remainingPercent, 55);

console.log('quota.test.cjs: ALL PASSED');
