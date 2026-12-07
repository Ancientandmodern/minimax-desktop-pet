const { app, BrowserWindow, ipcMain, screen, dialog } = require('electron');
const { execFile, spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { createSessionMonitor } = require('./session-monitor.cjs');
const { readQuota } = require('./quota.cjs');
const { readCompactions } = require('./compaction.cjs');

const IS_WIN = process.platform === 'win32';
const RUN_REG_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const RUN_REG_VAL = 'MCodeCompanionWatcher';

// Smoke mode keeps every artifact out of the deliverable directory.
const SMOKE = process.env.MCODE_PET_SMOKE === '1';
const SMOKE_DIR = process.env.MCODE_PET_SMOKE_OUT || path.join(os.tmpdir(), 'mcode-pet-smoke');
if (SMOKE) {
  app.setPath('userData', path.join(SMOKE_DIR, 'profile'));
}

// MCODE_PET_DEBUG=1 时把状态转换写到 %TEMP%\mcode-pet-debug.log，用于排查「动作没唤起」。
const DEBUG = process.env.MCODE_PET_DEBUG === '1';
const DEBUG_FILE = path.join(os.tmpdir(), 'mcode-pet-debug.log');

function debugLog(message) {
  if (!DEBUG) return;
  try {
    fs.appendFileSync(DEBUG_FILE, `[${new Date().toISOString()}] ${message}\n`);
  } catch { /* 调试日志写不进去不影响运行 */ }
}

const WIN_W = 420;
const WIN_H = 720;
const PANEL_W = 372;
const PANEL_MAX_H = 410;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let win = null;
let drag = null;
let userMoved = false;
let hostTimer = null;
let ownerTargetHandle = null;
let petRect = null; // 角色本体在窗口内的矩形，由渲染层上报
let hadHost = false;
let hostMissingStreak = 0;
let exitWithHost = true;

try {
  const initPrefs = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'prefs.json'), 'utf8'));
  if (typeof initPrefs?.exitWithHost === 'boolean') exitWithHost = initPrefs.exitWithHost;
} catch { /* ignore */ }

const powershell = path.join(
  process.env.SystemRoot || 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe'
);
const readSessionMonitor = createSessionMonitor(process.env.MCODE_SESSIONS_DIR || undefined);

function runScript(name, args = []) {
  if (!IS_WIN) return Promise.resolve(null);
  return new Promise((resolve) =>
    execFile(
      powershell,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'scripts', name), ...args],
      { timeout: 4000, windowsHide: true },
      (error, stdout) => {
        if (error) return resolve(null);
        try { resolve(JSON.parse(stdout.trim())); } catch { resolve(null); }
      }
    )
  );
}

function prefsFile() {
  return path.join(app.getPath('userData'), 'prefs.json');
}

function customImageFile() {
  return path.join(app.getPath('userData'), 'custom-pet.dataurl');
}

function workAreaFor(bounds) {
  return screen.getDisplayMatching(bounds).workArea;
}

/** 窗口在屏幕工作区内的可见部分（窗口本地坐标）。 */
function visibleRect() {
  if (!win || win.isDestroyed()) return { x: 0, y: 0, w: WIN_W, h: WIN_H };
  const b = win.getBounds();
  const area = workAreaFor(b);
  const x1 = Math.max(b.x, area.x);
  const y1 = Math.max(b.y, area.y);
  const x2 = Math.min(b.x + b.width, area.x + area.width);
  const y2 = Math.min(b.y + b.height, area.y + area.height);
  return { x: x1 - b.x, y: y1 - b.y, w: Math.max(0, x2 - x1), h: Math.max(0, y2 - y1) };
}

function notifyLayout() {
  if (win && !win.isDestroyed()) win.webContents.send('pet:layout', visibleRect());
}

/**
 * 面板打开前调用：窗口被拖到屏幕外时，可见区域可能装不下 372px 宽的面板，
 * 这时把窗口滑回屏幕内，保证面板完整可见（角色随之移动，优先保证信息可读）。
 */
function ensurePanelSpace(needW = PANEL_W, needH = PANEL_MAX_H) {
  if (!win || win.isDestroyed()) return false;
  const b = win.getBounds();
  const area = workAreaFor(b);
  const w = Math.min(needW + 16, area.width);
  const h = Math.min(needH + 16, area.height);

  let x = b.x;
  let y = b.y;
  const visW = Math.min(x + b.width, area.x + area.width) - Math.max(x, area.x);
  if (visW < w) {
    if (x < area.x) x = area.x;
    else if (x + b.width > area.x + area.width) x = area.x + area.width - b.width;
    else x = area.x;
  }
  const visH = Math.min(y + b.height, area.y + area.height) - Math.max(y, area.y);
  if (visH < h) {
    if (y < area.y) y = area.y;
    else if (y + b.height > area.y + area.height) y = area.y + area.height - b.height;
    else y = area.y;
  }

  if (x === b.x && y === b.y) return false;
  win.setPosition(Math.round(x), Math.round(y));
  notifyLayout();
  return true;
}

/**
 * 气泡需要角色头顶留出空间。角色被拖到屏幕顶部时头顶没地方放气泡，
 * 这时把窗口往下挪，挪完由 layout 事件通知渲染层重新定位气泡。
 */
function ensureBubbleSpace(needH) {
  if (!win || win.isDestroyed() || !petRect) return false;
  const b = win.getBounds();
  const area = workAreaFor(b);
  const charTop = b.y + petRect.y;
  const deficit = area.y + needH - charTop;
  if (deficit <= 0) return false;
  const maxShift = area.y + area.height - (b.y + b.height);
  const shift = Math.min(deficit, Math.max(0, maxShift));
  if (shift <= 0) return false;
  win.setPosition(b.x, Math.round(b.y + shift));
  notifyLayout();
  return true;
}

async function trackHost() {
  if (!win || win.isDestroyed()) return;
  if (!IS_WIN) {
    // Non-Windows platforms run in cross-platform standalone always-on-top mode
    if (!win.isAlwaysOnTop()) win.setAlwaysOnTop(true, 'floating');
    if (!win.isVisible() && !win.isMinimized()) win.showInactive();
    return;
  }

  const host = await runScript('get-host-window.ps1');
  if (host && host.processAlive) {
    hadHost = true;
    hostMissingStreak = 0;
  } else if (hadHost && exitWithHost && !SMOKE) {
    hostMissingStreak++;
    if (hostMissingStreak >= 3) {
      app.quit();
      return;
    }
  }

  if (host && host.handle) {
    const current = win.getBounds();
    if (!userMoved && !drag) {
      const x = Math.round(host.x + host.width - WIN_W - 24);
      const y = Math.round(host.y + host.height - WIN_H - 70);
      if (Math.abs(current.x - x) > 2 || Math.abs(current.y - y) > 2) {
        win.setBounds({ x, y, width: WIN_W, height: WIN_H });
        notifyLayout();
      }
    }
    if (!win.isVisible() && !win.isMinimized()) win.showInactive();
    const handle = win.getNativeWindowHandle();
    const selfHandle = handle.readUInt32LE(0).toString();
    const ownerKey = `${selfHandle}:${host.handle}`;
    if (ownerTargetHandle !== ownerKey) {
      const result = await runScript('set-window-owner.ps1', [selfHandle, host.handle.toString()]);
      if (result) ownerTargetHandle = ownerKey;
    }
  } else {
    if (!win.isAlwaysOnTop()) win.setAlwaysOnTop(true, 'floating');
    if (!win.isVisible() && !win.isMinimized()) win.showInactive();
  }
}

function syncCoding(webContents) {
  let timer = null;
  let stopped = false;
  let running = null;
  let lastStatus = null;

  async function update() {
    try {
      const snapshot = await readSessionMonitor();
      if (stopped || webContents.isDestroyed()) return;
      webContents.send('monitor:snapshot', snapshot);
      const { coding, session } = snapshot;
      if (coding?.status !== lastStatus) {
        debugLog(`coding ${lastStatus} -> ${coding?.status} turn=${coding?.turnId} waiting=${coding?.waitingForUser}`);
        lastStatus = coding?.status;
      }
      if (coding?.status === 'working') {
        if (!running) webContents.send('coding:state', { state: 'working', waitingForUser: coding.waitingForUser });
        else if (running.waitingForUser !== coding.waitingForUser) {
          webContents.send('coding:state', { state: 'working', waitingForUser: coding.waitingForUser });
        }
        running = { sessionId: session?.id, turnId: coding.turnId, waitingForUser: coding.waitingForUser };
      } else if (running) {
        const sameTurn = session?.id === running.sessionId && coding?.turnId === running.turnId;
        const outcome = sameTurn ? coding.status : 'cancelled';
        webContents.send('coding:state', {
          state: outcome === 'completed' ? 'completed' : outcome,
          waitingForUser: false
        });
        running = null;
      }
    } catch {
      // Temporary file lock should not interrupt animation
    } finally {
      if (!stopped && !webContents.isDestroyed()) timer = setTimeout(update, 800);
    }
  }

  void update();
  return () => { stopped = true; clearTimeout(timer); };
}

function createWindow() {
  const area = screen.getPrimaryDisplay().workArea;
  const defaultX = Math.round(area.x + area.width - WIN_W - 32);
  const defaultY = Math.round(area.y + area.height - WIN_H - 24);

  win = new BrowserWindow({
    x: defaultX,
    y: defaultY,
    width: WIN_W,
    height: WIN_H,
    frame: false,
    transparent: true,
    resizable: false,
    hasShadow: false,
    skipTaskbar: true,
    show: false,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  let stopCoding = null;
  const webContents = win.webContents;

  webContents.on('did-finish-load', () => {
    stopCoding?.();
    stopCoding = syncCoding(webContents);
    void trackHost();
  });

  win.on('move', () => notifyLayout());

  win.loadFile('index.html');

  // 透明窗口默认整块拦截鼠标；先整体穿透，渲染层按指针命中情况再逐帧开关。
  win.setIgnoreMouseEvents(true, { forward: true });

  if (SMOKE) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        const state = await win.webContents.executeJavaScript(`(async () => {
          document.getElementById('pet').dispatchEvent(
            new MouseEvent('contextmenu', { bubbles: true, clientX: 210, clientY: 468 }));
          await new Promise(r => setTimeout(r, 400));
          const panelOpened = !document.getElementById('panel').hidden;
          const monitor = await window.desktopPet.getMonitor();
          const quota = await window.desktopPet.getQuota({ apiKey: '' });
          const file = monitor && monitor.session ? monitor.session.filePath : '';
          const compactions = await window.desktopPet.getCompactions({
            sessionDir: file ? file.replace(/[\\\\/][^\\\\/]*$/, '') : ''
          });
          await new Promise(r => setTimeout(r, 150));
          return {
            ...window.MCodePet?.getState(),
            platform: window.desktopPet.platform,
            panelOpened,
            monitor,
            quota,
            compactions
          };
        })()`);
        const image = await win.webContents.capturePage();
        fs.mkdirSync(SMOKE_DIR, { recursive: true });
        fs.writeFileSync(path.join(SMOKE_DIR, 'smoke.png'), image.toPNG());
        fs.writeFileSync(path.join(SMOKE_DIR, 'smoke-state.json'), JSON.stringify(state, null, 2));

        if (process.env.MCODE_PET_SMOKE_SHOTS === '1') {
          await captureScenarios();
          const checks = await runStateChecks();
          fs.writeFileSync(path.join(SMOKE_DIR, 'state-checks.json'), JSON.stringify(checks, null, 2));
        }
        app.quit();
      }, 900);
    });
  }

  if (IS_WIN) {
    hostTimer = setInterval(() => void trackHost(), 2000);
  }
}

/** 冒烟附加：状态机自检，覆盖「工作动作不唤起」与「连点 3 次小生气」两条修复。 */
async function runStateChecks() {
  const js = `(async () => {
    const p = window.MCodePet;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const out = [];
    const check = (name, ok, detail) => out.push({ name, ok: !!ok, detail: String(detail || '') });
    const reset = async () => {
      // 前面的截图场景可能留下点击计数与待办标记，自检前必须清干净
      p.tapTimes = [];
      p.pendingExitToWorking = false;
      p.pendingWorkOutcome = null;
      p.preview('idle_default');
      await wait(60);
    };

    // 1) 被拎着时收到 working：松手后必须进入 working（修复前 pendingExitToWorking 永久悬空）
    await reset();
    p.setHeld(true);
    p.setCodingState('working');
    const heldState = p.getState().state;
    p.setHeld(false);
    const afterRelease = p.getState().state;
    check('held + working → 松手后进入 working', heldState === 'held' && afterRelease === 'working', heldState + ' -> ' + afterRelease);

    // 2) 无退场片段的状态（egg_conch）收到 working 应直接进入 working
    await reset();
    p.preview('egg_conch');
    await wait(60);
    const eggState = p.getState().state;
    p.setCodingState('working');
    const afterEgg = p.getState().state;
    check('egg_conch + working → 直接进入 working', eggState === 'egg_conch' && afterEgg === 'working', eggState + ' -> ' + afterEgg);

    // 3) 正在播点击反应时收到 working：先播完，播完自动接上 working
    await reset();
    p.noteTap();
    const pokeState = p.getState().state;
    p.setCodingState('working');
    const duringPoke = p.getState().state;
    await wait(1600);
    const afterPoke = p.getState().state;
    check('轻戳播放中收到 working → 播完接上 working', pokeState === 'poke' && duringPoke === 'poke' && afterPoke === 'working',
      pokeState + ' -> ' + duringPoke + ' -> ' + afterPoke);

    // 4) 连点 3 次 → 小生气
    await reset();
    p.noteTap(); p.noteTap();
    const twoTaps = p.getState().state;
    p.noteTap();
    const threeTaps = p.getState().state;
    check('连点 2 次为轻戳，第 3 次为小生气', twoTaps === 'poke' && threeTaps === 'angry', twoTaps + ' -> ' + threeTaps);

    // 5) 工作态单击不打断导演动画，连点 3 次允许打断
    await reset();
    p.setCodingState('working');
    const workingState = p.getState().state;
    p.noteTap();
    const oneTapWorking = p.getState().state;
    p.noteTap(); p.noteTap();
    const threeTapsWorking = p.getState().state;
    check('工作态单击不打断，连点 3 次转小生气',
      workingState === 'working' && oneTapWorking === 'working' && threeTapsWorking === 'angry',
      workingState + ' -> ' + oneTapWorking + ' -> ' + threeTapsWorking);

    // 6) 5 秒累计窗口：间隔 2 秒的 3 次点击仍应触发
    await reset();
    p.noteTap(); await wait(2000); p.noteTap(); await wait(2000); p.noteTap();
    const slow = p.getState().state;
    check('间隔 2 秒的 3 次点击仍触发小生气', slow === 'angry', slow);

    // 7) 超过 5 秒窗口的点击不累计
    await reset();
    p.noteTap(); p.noteTap(); await wait(5200); p.noteTap();
    const expired = p.getState().state;
    check('超过 5 秒窗口后重新计数', expired === 'poke', expired);

    // 8) 经典海螺 <-> M4 章鱼皮肤热切换不破坏状态机
    await reset();
    p.setSkin('m4');
    const skinM4 = p.getState().skin;
    p.preview('idle_quiet');
    await wait(80);
    const clipM4 = p.getState().clip;
    p.setSkin('coral');
    const skinBack = p.getState().skin;
    check('双皮肤热切换（coral <-> m4）正常', skinM4 === 'm4' && clipM4 === 'conch_enter' && skinBack === 'coral',
      skinM4 + '/' + clipM4 + ' -> ' + skinBack);

    await reset();
    return out;
  })()`;
  try {
    return await win.webContents.executeJavaScript(js);
  } catch (err) {
    return [{ name: 'state-checks', ok: false, detail: String((err && err.message) || err) }];
  }
}

/** 冒烟附加：逐个界面状态截图，用于人工核对排版。仅在 MCODE_PET_SMOKE_SHOTS=1 时执行。 */
async function captureScenarios() {
  const tapJs = `
    window.__tap = () => {
      const c = document.getElementById('pet');
      const o = { bubbles: true, button: 0, pointerId: 7, pointerType: 'mouse', clientX: 210, clientY: 468 };
      c.dispatchEvent(new PointerEvent('pointerdown', o));
      c.dispatchEvent(new PointerEvent('pointerup', o));
    };`;
  const shots = [
    ['01-panel-telemetry', `document.getElementById('tab-monitor').click()`],
    ['01b-quota-loaded', `await new Promise(r => setTimeout(r, 2500));`],
    ['02-panel-settings', `document.getElementById('tab-settings').click()`],
    ['02b-skin-m4-settings', `const s = document.getElementById('skin');
        s.value = 'm4';
        s.dispatchEvent(new Event('change'));
        await new Promise(r => setTimeout(r, 150));`],
    ['02c-skin-m4-hug', `document.getElementById('close').click();
        window.MCodePet.preview('idle_quiet');
        await new Promise(r => setTimeout(r, 750));`],
    ['02c2-skin-m4-angry', `document.getElementById('bubble').hidden = true;
        window.MCodePet.preview('angry');
        await new Promise(r => setTimeout(r, 240));`],
    ['02d-restore-coral', `const s2 = document.getElementById('skin');
        s2.value = 'coral';
        s2.dispatchEvent(new Event('change'));
        window.MCodePet.preview('idle_default');`],
    ['03-panel-lines', `document.getElementById('pet').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 210, clientY: 468 }));
        document.getElementById('tab-lines').click();
        const i = document.getElementById('line-input');
        i.value = '上下文 {ctx}，工具 {tools} 次';
        document.getElementById('line-add').click();`],
    ['04-rightclick-panel', `document.getElementById('close').click();
        document.getElementById('pet').dispatchEvent(
          new MouseEvent('contextmenu', { bubbles: true, clientX: 210, clientY: 468 }));`],
    ['05-tap-line-1', `document.getElementById('close').click(); ${tapJs} window.__tap();`],
    ['06-tap-line-2', `window.__tap();`],
    ['07-tap-collapsed', `window.__tap();`],
    ['08-tap-metrics-on', `document.getElementById('pet').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 210, clientY: 468 }));
        document.getElementById('tab-settings').click();
        document.getElementById('tap-metrics').click();
        document.getElementById('close').click(); ${tapJs} window.__tap();`],
    ['09-offscreen-panel', `document.getElementById('bubble').hidden = true;
        document.getElementById('close').click();
        const wx0 = window.screenX;
        window.desktopPet.dragStart({ x: 1000, y: 500 });
        window.desktopPet.dragMove({ x: 1000 + (-250 - wx0), y: 500 });
        window.desktopPet.dragEnd();
        await new Promise(r => setTimeout(r, 150));
        document.getElementById('pet').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 210, clientY: 468 }));`],
    ['10-top-bubble', `document.getElementById('close').click();
        const wy0 = window.screenY;
        window.desktopPet.dragStart({ x: 1000, y: 500 });
        window.desktopPet.dragMove({ x: 1000, y: 500 + (-285 - wy0) });
        window.desktopPet.dragEnd();
        await new Promise(r => setTimeout(r, 150));
        ${tapJs} window.__tap();`],
    ['11-drag-free', `document.getElementById('bubble').hidden = true;
        const wx1 = window.screenX;
        window.desktopPet.dragStart({ x: 1000, y: 500 });
        window.desktopPet.dragMove({ x: 1000 + (900 - wx1), y: 500 + (300 - window.screenY) });
        window.desktopPet.dragEnd();`]
  ];
  const report = [];
  for (const [name, js] of shots) {
    try {
      await win.webContents.executeJavaScript(`(async () => { ${js}; await new Promise(r => setTimeout(r, 320)); })()`);
      const img = await win.webContents.capturePage();
      fs.writeFileSync(path.join(SMOKE_DIR, `${name}.png`), img.toPNG());
      report.push({ name, bounds: win.getBounds(), visible: visibleRect() });
    } catch (err) {
      fs.writeFileSync(path.join(SMOKE_DIR, `${name}.error.txt`), String((err && err.message) || err));
      report.push({ name, error: String((err && err.message) || err) });
    }
  }
  fs.writeFileSync(path.join(SMOKE_DIR, 'shots-report.json'), JSON.stringify(report, null, 2));
}

ipcMain.on('pet:ignore-mouse', (_event, ignore) => {
  if (win && !win.isDestroyed()) {
    win.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
  }
});

ipcMain.on('pet:drag-start', (_event, point) => {
  if (!win || win.isDestroyed()) return;
  const bounds = win.getBounds();
  drag = { startX: point.x, startY: point.y, winX: bounds.x, winY: bounds.y };
});

ipcMain.on('pet:drag-move', (_event, point) => {
  if (!win || win.isDestroyed() || !drag) return;
  userMoved = true;
  win.setPosition(
    Math.round(drag.winX + (point.x - drag.startX)),
    Math.round(drag.winY + (point.y - drag.startY))
  );
});

ipcMain.on('pet:drag-end', () => {
  drag = null;
});

ipcMain.on('pet:report-rect', (_event, rect) => {
  if (rect && Number.isFinite(rect.x) && Number.isFinite(rect.y) && rect.w > 0 && rect.h > 0) {
    petRect = rect;
  }
});

ipcMain.handle('pet:ensure-panel-space', (_event, size) => {
  const w = Number(size && size.w) || PANEL_W;
  const h = Number(size && size.h) || PANEL_MAX_H;
  const moved = ensurePanelSpace(w, h);
  return { moved, visible: visibleRect() };
});

ipcMain.handle('pet:ensure-bubble-space', (_event, needH) => {
  const moved = ensureBubbleSpace(Number(needH) || 0);
  return { moved, visible: visibleRect() };
});

ipcMain.on('pet:follow-host', () => {
  userMoved = false;
  void trackHost();
});

ipcMain.on('pet:quit', () => app.quit());

ipcMain.on('pet:debug-log', (_event, message) => {
  debugLog(`renderer: ${String(message).slice(0, 400)}`);
});

ipcMain.handle('pet:monitor', async () => {
  return await readSessionMonitor();
});

ipcMain.handle('pet:quota', async (_event, opts) => {
  const apiKey = opts && typeof opts.apiKey === 'string' ? opts.apiKey : '';
  try {
    return await readQuota({ apiKey });
  } catch {
    return { ok: false, message: '额度读取异常', asOf: new Date().toISOString() };
  }
});

ipcMain.handle('pet:compactions', (_event, opts) => {
  const sessionDir = opts && typeof opts.sessionDir === 'string' ? opts.sessionDir : '';
  try {
    return readCompactions({ sessionDir });
  } catch {
    return { ok: false, count: 0, total: 0, source: '读取失败' };
  }
});

ipcMain.handle('pet:visible-rect', () => visibleRect());

ipcMain.handle('pet:prefs-get', () => {
  try {
    return JSON.parse(fs.readFileSync(prefsFile(), 'utf8'));
  } catch {
    return null;
  }
});

ipcMain.on('pet:prefs-set', (_event, prefs) => {
  if (!prefs || typeof prefs !== 'object') return;
  if (typeof prefs.exitWithHost === 'boolean') exitWithHost = prefs.exitWithHost;
  try {
    fs.mkdirSync(path.dirname(prefsFile()), { recursive: true });
    fs.writeFileSync(prefsFile(), JSON.stringify(prefs, null, 2));
  } catch {
    // 偏好写入失败不应影响运行
  }
});

function watcherPidFile() {
  return path.join(app.getPath('userData'), 'watcher.pid');
}

function isPidAlive(pid) {
  if (!pid || !Number.isFinite(pid)) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

function queryRegAutostart() {
  if (!IS_WIN) return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile('reg.exe', ['query', RUN_REG_KEY, '/v', RUN_REG_VAL], { windowsHide: true }, (err) => {
      resolve(!err);
    });
  });
}

ipcMain.handle('pet:autostart-get', async () => {
  if (!IS_WIN) return { supported: false, enabled: false, watcherRunning: false };
  const enabled = await queryRegAutostart();
  let watcherRunning = false;
  try {
    const pid = Number(fs.readFileSync(watcherPidFile(), 'utf8').trim());
    watcherRunning = isPidAlive(pid);
  } catch { /* ignore */ }
  return { supported: true, enabled, watcherRunning };
});

ipcMain.handle('pet:autostart-set', async (_event, enable) => {
  if (!IS_WIN) return { supported: false, enabled: false, watcherRunning: false };
  const vbsPath = path.join(__dirname, 'scripts', 'watch-mcode.vbs');
  if (enable) {
    await new Promise((resolve) => {
      execFile('reg.exe', ['add', RUN_REG_KEY, '/v', RUN_REG_VAL, '/t', 'REG_SZ', '/d', `wscript.exe "${vbsPath}"`, '/f'], { windowsHide: true }, () => resolve());
    });
    try {
      const child = spawn('wscript.exe', [vbsPath], { detached: true, stdio: 'ignore', windowsHide: true });
      child.unref();
    } catch { /* ignore */ }
    await new Promise((r) => setTimeout(r, 450));
  } else {
    await new Promise((resolve) => {
      execFile('reg.exe', ['delete', RUN_REG_KEY, '/v', RUN_REG_VAL, '/f'], { windowsHide: true }, () => resolve());
    });
    try {
      const pid = Number(fs.readFileSync(watcherPidFile(), 'utf8').trim());
      if (isPidAlive(pid)) process.kill(pid);
      fs.unlinkSync(watcherPidFile());
    } catch { /* ignore */ }
  }
  const enabled = await queryRegAutostart();
  let watcherRunning = false;
  try {
    const pid = Number(fs.readFileSync(watcherPidFile(), 'utf8').trim());
    watcherRunning = isPidAlive(pid);
  } catch { /* ignore */ }
  return { supported: true, enabled, watcherRunning };
});

ipcMain.handle('pet:custom-image-pick', async () => {
  if (!win || win.isDestroyed()) return null;
  const result = await dialog.showOpenDialog(win, {
    title: '选择自定义桌宠图片（建议透明 PNG / WebP）',
    properties: ['openFile'],
    filters: [{ name: '图片', extensions: ['png', 'webp', 'jpg', 'jpeg'] }]
  });
  if (result.canceled || !result.filePaths.length) return null;
  const filePath = result.filePaths[0];
  const ext = path.extname(filePath).toLowerCase().replace('.', '') || 'png';
  const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : 'image/png';
  const buf = fs.readFileSync(filePath);
  const dataUrl = `data:${mime};base64,${buf.toString('base64')}`;
  try {
    fs.mkdirSync(path.dirname(customImageFile()), { recursive: true });
    fs.writeFileSync(customImageFile(), dataUrl, 'utf8');
  } catch { /* ignore */ }
  return dataUrl;
});

ipcMain.handle('pet:custom-image-get', () => {
  try {
    if (fs.existsSync(customImageFile())) return fs.readFileSync(customImageFile(), 'utf8');
  } catch { /* ignore */ }
  return null;
});

ipcMain.handle('pet:custom-image-clear', () => {
  try {
    if (fs.existsSync(customImageFile())) fs.unlinkSync(customImageFile());
  } catch { /* ignore */ }
  return true;
});

app.on('second-instance', () => {
  if (win && !win.isDestroyed()) win.showInactive();
});

app.whenReady().then(createWindow);
app.on('window-all-closed', () => {
  clearInterval(hostTimer);
  app.quit();
});
