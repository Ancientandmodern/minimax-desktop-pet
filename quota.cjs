const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// 主推接口需要 API Secret Key；备用接口用 MiniMax Code 的本地 OAuth 凭据即可（已实测）。
const PRIMARY_URL = 'https://api.minimaxi.com/v1/token_plan/remains';
const BACKUP_URL = 'https://api.minimaxi.com/v1/api/openplatform/coding_plan/remains';
const AUTH_FILE = path.join(os.homedir(), '.minimax', 'auth', 'prod', 'cn', 'mcode-public', 'auth.json');

function failure(message) {
  return { ok: false, message, asOf: new Date().toISOString() };
}

/** 读取 MiniMax Code 本地 OAuth 凭据；未登录或文件不可读时返回 null。 */
function findLocalToken() {
  try {
    const raw = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
    const records = raw && raw.records;
    if (!records || typeof records !== 'object') return null;
    for (const rec of Object.values(records)) {
      if (rec && typeof rec.accessToken === 'string' && rec.accessToken) return rec.accessToken;
    }
  } catch {
    // 未登录、文件被占用或结构变化都按「没有本地凭据」处理
  }
  return null;
}

/**
 * 深度查找第一个匹配的数值字段。主推接口的包裹层级没有实测样本，
 * 这里对任意嵌套（含数组）做容错，避免因层级变化直接失效。
 */
function deepNumber(root, names) {
  const want = new Set(names);
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    for (const [key, value] of Object.entries(node)) {
      if (want.has(key) && value !== null && value !== '' && Number.isFinite(Number(value))) {
        return Number(value);
      }
      if (value && typeof value === 'object') stack.push(value);
    }
  }
  return null;
}

async function getJson(fetcher, url, token, timeoutMs = 12000) {
  const response = await fetcher(url, {
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs)
  });
  let body = null;
  try { body = await response.json(); } catch { body = null; }
  return { status: response.status, body };
}

/** MiniMax 接口用 base_resp.status_code 表示业务错误，HTTP 200 也可能是失败。 */
function baseRespError(body) {
  const base = body && body.base_resp;
  if (!base || base.status_code === undefined || base.status_code === null) return null;
  if (Number(base.status_code) === 0) return null;
  const msg = String(base.status_msg || `status_code=${base.status_code}`);
  if (Number(base.status_code) === 1004 || /login fail/i.test(msg)) {
    return '登录凭据无效或已过期，请重新打开 MiniMax Code';
  }
  return msg;
}

function clampPercent(value) {
  if (value === null) return null;
  return Math.min(100, Math.max(0, value));
}

/**
 * 备用接口把额度放在 `model_remains` 数组里，每个条目对应一个模型。
 * 多个条目时必须先选定同一条目再读两个百分比，否则可能把不同模型的
 * 5 小时窗口与周窗口拼在一起（deepNumber 是深度优先取第一个命中字段）。
 */
function pickQuotaEntry(body) {
  const list = body && Array.isArray(body.model_remains) ? body.model_remains : null;
  if (!list || !list.length) return null;
  const hasPercent = (item) =>
    item && typeof item === 'object' &&
    (item.current_interval_remaining_percent !== undefined ||
      item.current_weekly_remaining_percent !== undefined);
  // 实测主条目 model_name 为 general，优先选它
  for (const item of list) {
    if (hasPercent(item) && item.model_name === 'general') return item;
  }
  for (const item of list) {
    if (hasPercent(item)) return item;
  }
  return list[0] && typeof list[0] === 'object' ? list[0] : null;
}

/** 接口返回的是「剩余百分比」，需要「已用」时由调用方用 100 - remaining 换算。 */
function buildWindows(body) {
  // 有 model_remains 数组时只在同一条目内取值；否则回退到对整个 body 的深度搜索
  const scope = pickQuotaEntry(body) || body;
  const intervalPct = deepNumber(scope, ['current_interval_remaining_percent']);
  const weeklyPct = deepNumber(scope, ['current_weekly_remaining_percent']);
  if (intervalPct === null && weeklyPct === null) return null;
  return {
    interval: {
      remainingPercent: clampPercent(intervalPct),
      resetInMs: deepNumber(scope, ['remains_time']),
      totalCount: deepNumber(scope, ['current_interval_total_count']),
      usageCount: deepNumber(scope, ['current_interval_usage_count'])
    },
    weekly: {
      remainingPercent: clampPercent(weeklyPct),
      resetInMs: deepNumber(scope, ['weekly_remains_time']),
      totalCount: deepNumber(scope, ['current_weekly_total_count']),
      usageCount: deepNumber(scope, ['current_weekly_usage_count'])
    }
  };
}

/**
 * 读取额度。优先用 API Key 打主推接口；没有 Key 时退回本地 OAuth 凭据打备用接口。
 * 两条路都失败时返回 ok:false 与原因，调用方应保留上一次的成功结果。
 */
async function readQuota({ env = process.env, apiKey = '', fetcher = fetch } = {}) {
  const key = String(env.MINIMAX_API_KEY || apiKey || '').trim();
  const messages = [];

  if (key) {
    try {
      const { status, body } = await getJson(fetcher, PRIMARY_URL, key);
      const err = baseRespError(body);
      if (status === 200 && !err) {
        const windows = buildWindows(body);
        if (windows) return { ok: true, source: 'api-key', windows, asOf: new Date().toISOString() };
        messages.push('主推接口未返回可显示的额度');
      } else {
        messages.push(err ? `主推接口：${err}` : `主推接口返回 ${status}`);
      }
    } catch {
      messages.push('主推接口暂时无法访问');
    }
  }

  const token = findLocalToken();
  if (token) {
    try {
      const { status, body } = await getJson(fetcher, BACKUP_URL, token);
      const err = baseRespError(body);
      if (status === 200 && !err) {
        const windows = buildWindows(body);
        if (windows) return { ok: true, source: 'oauth', windows, asOf: new Date().toISOString() };
        messages.push('备用接口未返回可显示的额度');
      } else {
        messages.push(err ? `备用接口：${err}` : `备用接口返回 ${status}`);
      }
    } catch {
      messages.push('备用接口暂时无法访问');
    }
  }

  if (!key && !token) return failure('未找到 MiniMax Code 登录凭据，也没有配置 API Key');
  return failure(messages.join('；') || '额度暂时读取失败');
}

module.exports = { readQuota, findLocalToken, deepNumber, buildWindows, baseRespError, pickQuotaEntry, PRIMARY_URL, BACKUP_URL };
