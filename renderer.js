(async () => {
  const canvas = document.getElementById('pet');
  const bubble = document.getElementById('bubble');
  const bubbleBody = document.getElementById('bubble-body');
  const panel = document.getElementById('panel');
  const api = window.desktopPet;

  // 角色本体在 320px 单元格内的相对包围盒（由 1334 画布母版换算），用于贴边吸附。
  const BODY = { x: 82 / 320, y: 20 / 320, w: 156 / 320, h: 288 / 320 };

  // 单击后气泡延后出现，让「被戳到」的反应动作先起势，避免数据框和动作抢帧。
  const TAP_BUBBLE_DELAY = 220;

  const DEFAULTS = {
    animation: true,
    rotation: true,
    broadcast: true,
    exitWithHost: true,
    tapMetrics: false,
    skin: 'coral',
    useCustomSkin: false,
    apiKey: '',
    size: 320,
    opacity: 100,
    bubbleScale: 100,
    bubbleFont: 100,
    bubbleAuto: 8,
    lines: []
  };

  // 角色基础表情偏傲娇，台词按同一口吻写，避免「不情愿的脸 + 热情的话」割裂。
  const BUILTIN_LINES = [
    '……干嘛啦，我听着呢。',
    '别戳了，头发都要乱了。',
    '上下文都 {ctx} 了，还不歇会儿？',
    '这轮又调了 {tools} 次工具，真拿你没办法。',
    '缓存命中 {cache}%，勉强算你省着用了。',
    '当前模型是 {model}，别说我没提醒你。',
    '海螺说今天适合摸鱼，我附议。',
    '导演都在喊开机了，你还在发呆。',
    '……行吧，陪你再跑一轮。',
    '想看数据就右键开面板，别老问我。'
  ];

  // M4 章鱼风衣版专属台词：融合傲娇毒舌与开放伙伴日、小红章鱼、触手风衣、小虎牙、胶囊麦彩蛋。
  const M4_BUILTIN_LINES = [
    '……看什么看，这是刚出炉的新风衣啦。',
    '别老盯着头顶看！小红章鱼害羞起来可是会压我帽子的。',
    '哼，长出了小虎牙也照样能拿捏 {model} 的上下文！',
    '上下文都 {ctx} 了，再不歇会儿小心胶囊话筒没电哦。',
    '这轮又调了 {tools} 次工具，风衣触手都要打结啦。',
    '缓存命中 {cache}%，小红章鱼都替你鼓掌了（才怪）。',
    '当前模型 {model}，别光顾着写代码，给我点舞台感好不好！',
    '开放伙伴日领的场记板，总算派上 M4 导演用场了。',
    '输出 {tps} tok/s？不错嘛，差一点就能追上我飙歌的语速了。',
    '再戳我可要和小章鱼一起鼓脸抗议了啊！',
    '……行吧，带上小红章鱼陪你再导这一轮。',
    '想看遥测细节就右键开面板，别指望我口算给你听。'
  ];

  const LEGACY_KEY = 'mcode-companion.settings.v1';

  // ---------- 偏好 ----------
  let prefs = { ...DEFAULTS };

  function migrateLegacy() {
    try {
      const raw = JSON.parse(localStorage.getItem(LEGACY_KEY) || 'null');
      if (!raw || typeof raw !== 'object') return {};
      const out = {};
      if (typeof raw.animation === 'boolean') out.animation = raw.animation;
      if (typeof raw.rotation === 'boolean') out.rotation = raw.rotation;
      if (typeof raw.opacity === 'number') out.opacity = Math.max(35, Math.min(100, raw.opacity));
      if (typeof raw.scale === 'number') out.size = Math.max(120, Math.min(360, Math.round(320 * raw.scale / 100)));
      return out;
    } catch {
      return {};
    }
  }

  async function loadPrefs() {
    let stored = null;
    try { stored = await api.getPrefs(); } catch { /* 读失败按首次启动处理 */ }
    const legacy = migrateLegacy();
    prefs = { ...DEFAULTS, ...legacy, ...(stored && typeof stored === 'object' ? stored : {}) };
    if (!Array.isArray(prefs.lines)) prefs.lines = [];
    prefs.lines = prefs.lines.filter((l) => typeof l === 'string' && l.trim()).slice(0, 60);
    if (typeof prefs.apiKey !== 'string') prefs.apiKey = '';
    prefs.skin = prefs.skin === 'm4' ? 'm4' : 'coral';
    if (stored) localStorage.removeItem(LEGACY_KEY);
  }

  let saveTimer = null;
  function savePrefs() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try { api.setPrefs(prefs); } catch { /* 忽略 */ }
    }, 300);
  }

  // ---------- 工具 ----------
  function fmtTokens(n) {
    const v = Number(n) || 0;
    if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M';
    if (v >= 1e3) return (v / 1e3).toFixed(1) + 'K';
    return String(v);
  }

  function fillLine(text, m) {
    return text.replace(/\{(\w+)\}/g, (all, key) => {
      switch (key) {
        case 'model': return m.model || '未知模型';
        case 'ctx': return fmtTokens(m.contextTokens);
        case 'turns': return String(m.turns || 0);
        case 'steps': return String(m.steps || 0);
        case 'tools': return String(m.toolCalls || 0);
        case 'tps': return String(m.tokensPerSec || 0);
        case 'cache': return String(m.cacheHitRate || 0);
        case 'last_tool': return m.lastTool || '无';
        default: return all;
      }
    });
  }

  // ---------- 播放器 ----------
  const player = await window.MCodePetRuntime.mount(canvas);
  window.MCodePet = player;

  let lastSnapshot = null;
  function metrics() { return (lastSnapshot && lastSnapshot.metrics) || {}; }

  // ---------- 布局 ----------
  let visible = { x: 0, y: 0, w: 420, h: 620 };
  const stage = document.querySelector('.stage');

  function reportRect() {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    api.reportPetRect({
      x: r.left + r.width * BODY.x,
      y: r.top + r.height * BODY.y,
      w: r.width * BODY.w,
      h: r.height * BODY.h
    });
  }

  /** 面板是 body 的直接子元素，left/top 即窗口坐标。 */
  function clampBox(el, w, h, preferLeft, preferTop) {
    const minX = visible.x + 8;
    const maxX = visible.x + visible.w - w - 8;
    const minY = visible.y + 8;
    const maxY = visible.y + visible.h - h - 8;
    el.style.left = Math.round(maxX < minX ? minX : Math.max(minX, Math.min(preferLeft, maxX))) + 'px';
    el.style.top = Math.round(maxY < minY ? minY : Math.max(minY, Math.min(preferTop, maxY))) + 'px';
  }

  /** 气泡与启动按钮位于 .stage 内，需换算成 stage 本地坐标。 */
  function placeInStage(el, winX, winY) {
    const st = stage.getBoundingClientRect();
    el.style.left = Math.round(winX - st.left) + 'px';
    el.style.top = Math.round(winY - st.top) + 'px';
  }

  function positionBubble() {
    if (bubble.hidden) return;
    const r = canvas.getBoundingClientRect();
    const scale = prefs.bubbleScale / 100;
    const bw = bubble.offsetWidth * scale;
    const bh = bubble.offsetHeight * scale;
    if (!bw || !bh) return;

    const minT = visible.y + 6;
    const maxT = visible.y + visible.h - bh - 6;
    const wantTop = r.top + r.height * BODY.y - bh - 4;

    // 头顶没有空间时放到角色侧面，避免气泡盖住脸。
    if (wantTop < minT) {
      const bodyLeft = r.left + r.width * BODY.x;
      const bodyRight = bodyLeft + r.width * BODY.w;
      const roomRight = visible.x + visible.w - bodyRight;
      const roomLeft = bodyLeft - visible.x;
      const useLeft = roomLeft >= bw + 12 && roomLeft >= roomRight;
      const useRight = !useLeft && roomRight >= bw + 12;
      if (useLeft || useRight) {
        const x = useLeft ? bodyLeft - bw - 12 : bodyRight + 12;
        const headTop = r.top + r.height * BODY.y;
        const t = maxT < minT ? minT : Math.max(minT, Math.min(headTop, maxT));
        placeInStage(bubble, x, t);
        return;
      }
    }

    // 水平：默认与角色居中对齐，夹进可见区域
    const center = r.left + r.width / 2;
    const minC = visible.x + bw / 2 + 6;
    const maxC = visible.x + visible.w - bw / 2 - 6;
    const c = maxC < minC ? visible.x + visible.w / 2 : Math.max(minC, Math.min(center, maxC));

    const t = maxT < minT ? minT : Math.max(minT, Math.min(wantTop, maxT));
    placeInStage(bubble, c - bw / 2, t);
  }

  function applyLayout() {
    if (!panel.hidden) clampBox(panel, 372, panel.offsetHeight || 300, 24, 14);
    positionBubble();
  }

  api.onLayout((rect) => {
    if (rect && rect.w > 0 && rect.h > 0) visible = rect;
    applyLayout();
  });

  // ---------- 气泡 ----------
  let bubbleStage = 0;      // 当前气泡类型：0 收起 / 1 指标 / 2 台词
  let tapStep = 0;          // 单击三段式游标：0 首段 / 1 次段 / 2 收起
  let bubbleTimer = null;
  let tapTimer = null;
  let bubbleDeadline = 0;
  let bubbleRemaining = 0;
  let hoveringPet = false;
  let lastLine = '';

  function autoHideMs() {
    const s = Number(prefs.bubbleAuto) || 0;
    return s > 0 ? s * 1000 : 0;
  }

  function hideBubble(resetCycle = false) {
    if (resetCycle) tapStep = 0;
    if (bubble.hidden) return;
    bubble.hidden = true;
    bubble.classList.remove('alert');
    bubbleStage = 0;
    bubbleDeadline = 0;
    clearTimeout(bubbleTimer);
  }

  function showBubble(text, { alert = false, ms = null, cycleStage = 0, resetCycle = false } = {}) {
    if (resetCycle) tapStep = 0;
    bubbleBody.textContent = text;
    bubble.classList.toggle('alert', Boolean(alert));
    bubble.hidden = false;
    bubbleStage = cycleStage;
    const dur = ms === null ? autoHideMs() : ms;
    clearTimeout(bubbleTimer);
    if (dur > 0) {
      bubbleDeadline = performance.now() + dur;
      bubbleTimer = setTimeout(() => { if (!hoveringPet) hideBubble(true); }, dur);
    } else {
      bubbleDeadline = 0;
    }
    positionBubble();
    // 角色贴着屏幕顶部时头顶放不下气泡，让主进程把窗口往下挪一点。
    const needH = Math.ceil(bubble.offsetHeight * (prefs.bubbleScale / 100) + 12);
    void api.ensureBubbleSpace(needH).then((res) => {
      if (res && res.visible && res.visible.w > 0) visible = res.visible;
      positionBubble();
    }).catch(() => { /* 保持当前布局 */ });
  }

  function pauseBubbleTimer() {
    if (!bubbleDeadline) return;
    clearTimeout(bubbleTimer);
    bubbleRemaining = Math.max(0, bubbleDeadline - performance.now());
  }

  function resumeBubbleTimer() {
    if (!bubbleDeadline || bubble.hidden) return;
    bubbleDeadline = performance.now() + bubbleRemaining;
    bubbleTimer = setTimeout(() => { if (!hoveringPet) hideBubble(true); }, bubbleRemaining);
  }

  function metricsBubbleText() {
    const m = metrics();
    if (!lastSnapshot || !lastSnapshot.connected) return '还没连上 MCode 呢~\n双击桌面图标试试';
    return [
      `上下文 ${fmtTokens(m.contextTokens)} · 轮次 ${m.turns || 0}/${m.steps || 0}`,
      `工具 ${m.toolCalls || 0} · 缓存 ${m.cacheHitRate || 0}%`,
      `速度 ${m.tokensPerSec || 0} tok/s · ${m.model || '未知模型'}`
    ].join('\n');
  }

  function nextLine() {
    const baseLines = prefs.skin === 'm4' ? M4_BUILTIN_LINES : BUILTIN_LINES;
    const all = [...baseLines, ...prefs.lines];
    const pool = all.length > 1 ? all.filter((l) => l !== lastLine) : all;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    lastLine = pick;
    return fillLine(pick, metrics());
  }

  /**
   * 单击三段式。默认「台词 → 换一句 → 收起」，把数据留在面板里；
   * 打开 tapMetrics 后首段换成指标，变成「指标 → 台词 → 收起」。
   */
  function onTap() {
    player.noteTap();
    const idx = tapStep;
    tapStep = (tapStep + 1) % 3;
    clearTimeout(tapTimer);

    if (idx === 2) {
      hideBubble();
      return;
    }
    const wantMetrics = idx === 0 && prefs.tapMetrics;
    tapTimer = setTimeout(() => {
      if (wantMetrics) showBubble(metricsBubbleText(), { cycleStage: 1 });
      else showBubble(nextLine(), { cycleStage: 2 });
    }, TAP_BUBBLE_DELAY);
  }

  // ---------- 额度监控 ----------
  let lastQuota = null;
  let quotaTimer = null;

  function fmtCountdown(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return '';
    const s = Math.round(ms / 1000);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d > 0) return `${d} 天 ${h} 小时后重置`;
    if (h > 0) return `${h} 小时 ${m} 分后重置`;
    return `${m} 分钟后重置`;
  }

  function setQuotaBar(fillId, valId, win) {
    const fill = document.getElementById(fillId);
    const val = document.getElementById(valId);
    if (!fill || !val) return;
    const track = fill.parentElement;
    if (!win || win.remainingPercent === null || win.remainingPercent === undefined) {
      fill.style.width = '0%';
      val.textContent = '—';
      track.classList.remove('low');
      track.title = '暂无额度数据';
      return;
    }
    const pct = Number(win.remainingPercent);
    fill.style.width = `${pct}%`;
    track.classList.toggle('low', pct <= 20);
    track.setAttribute('aria-valuenow', String(Math.round(pct)));
    val.textContent = `${pct.toFixed(1)}%`;
    const cd = fmtCountdown(win.resetInMs);
    // 接口返回剩余百分比，tooltip 里同时给出「已用 = 100 - 剩余」。
    track.title = `剩余 ${pct.toFixed(1)}%（已用 ${(100 - pct).toFixed(1)}%）${cd ? ' · ' + cd : ''}`;
  }

  /** 读取失败时保留上一次成功结果，只在提示行说明原因。 */
  function renderQuota(res) {
    if (res && res.ok) lastQuota = res;
    const q = lastQuota;
    setQuotaBar('q-interval-fill', 'q-interval', q && q.windows && q.windows.interval);
    setQuotaBar('q-weekly-fill', 'q-weekly', q && q.windows && q.windows.weekly);

    const note = document.getElementById('q-note');
    if (!note) return;
    if (res && !res.ok) {
      note.hidden = false;
      note.classList.add('error');
      note.textContent = (q ? '刷新失败，仍显示上次结果：' : '') + (res.message || '额度读取失败');
      note.title = res.message || '';
    } else if (q) {
      note.hidden = true;
      note.classList.remove('error');
    } else {
      note.hidden = false;
      note.classList.remove('error');
      note.textContent = '点击「↻ 刷新」读取额度';
    }
  }

  async function refreshQuota() {
    let res = null;
    try {
      res = await api.getQuota({ apiKey: prefs.apiKey || '' });
    } catch {
      res = { ok: false, message: '额度读取异常' };
    }
    renderQuota(res);
    return res;
  }

  // ---------- 上下文压缩次数 ----------
  let lastCompactions = null;

  function renderCompactions(res) {
    if (res && res.ok) lastCompactions = res;
    const c = lastCompactions;
    const el = document.getElementById('t-compactions');
    if (!el) return;
    if (!c) {
      el.textContent = '—';
      el.title = '尚未读取';
      return;
    }
    el.textContent = numFmt.format(Number(c.count) || 0);
    const parts = [];
    if (c.succeeded !== null && c.succeeded !== undefined) parts.push(`成功 ${c.succeeded}`);
    if (c.failed) parts.push(`失败 ${c.failed}`);
    if (c.lastAt) parts.push(`最近一次 ${new Date(c.lastAt).toLocaleTimeString('zh-CN', { hour12: false })}`);
    el.title = `当前会话压缩 ${c.count} 次（全部会话 ${c.total} 次）${parts.length ? ' · ' + parts.join(' · ') : ''}\n数据来源：${c.source}`;
  }

  async function refreshCompactions() {
    const file = lastSnapshot && lastSnapshot.session ? lastSnapshot.session.filePath : '';
    const sessionDir = file ? file.replace(/[\\/][^\\/]*$/, '') : '';
    let res = null;
    try {
      res = await api.getCompactions({ sessionDir });
    } catch {
      res = { ok: false, count: 0, total: 0, source: '读取失败' };
    }
    renderCompactions(res);
    return res;
  }

  // ---------- 遥测详情 ----------
  const numFmt = new Intl.NumberFormat('zh-CN');

  function setText(id, value, title) {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = value;
    if (title !== undefined) el.title = title;
  }

  /**
   * 快照是每 800ms 一次的电平信号，用它兜底对齐工作状态。
   * 之前只靠 coding:state 的边沿事件，状态机一旦吞掉那次转换（比如角色正被拎着、
   * 或上一轮收尾还没播完），整个工作动画就永远不补播。
   */
  function reconcileCoding(snap) {
    const status = snap && snap.coding ? snap.coding.status : 'idle';
    const st = player.getState();
    if (status === 'working') {
      if (st.state !== 'working') player.setCodingState('working');
    } else if (st.state === 'working' && !player.hasPendingOutcome()) {
      player.setCodingState(status);
    }
  }

  let lastPlayerKey = '';
  function watchPlayerState() {
    const st = player.getState();
    const key = `${st.state}/${st.phase}/${st.clip}`;
    if (key === lastPlayerKey) return;
    lastPlayerKey = key;
    try { api.debugLog(`player ${key}`); } catch { /* 调试通道不可用时忽略 */ }
  }

  function renderSnapshot(snap) {
    if (!snap) return;
    lastSnapshot = snap;
    const m = snap.metrics || {};

    const stateText = snap.coding?.waitingForUser
      ? '等待你确认'
      : (snap.coding?.status === 'working' ? '导演开机中' : (snap.connected ? '空闲待机' : '独立待机'));

    setText('t-model', m.model || (snap.connected ? 'MCode' : '未连接'),
      m.provider ? `供应商：${m.provider}` : '');
    setText('t-ctx', `${numFmt.format(m.contextTokens || 0)} Token`);
    setText('t-turns', `${numFmt.format(m.turns || 0)} / ${numFmt.format(m.steps || 0)}`);
    setText('t-tps', `${(Number(m.tokensPerSec) || 0).toFixed(1)} tok/s`,
      m.speedSamples ? `最近 ${m.speedSamples} 次模型调用的平均输出速度` : '暂无输出样本');
    setText('t-cache', `${(Number(m.cacheHitRate) || 0).toFixed(1)}%`,
      m.cacheSamples
        ? `最近 ${m.cacheSamples} 次调用 · 命中 ${numFmt.format(m.cacheHitTokens || 0)} / 输入 ${numFmt.format(m.cacheInputTokens || 0)} Token`
        : '暂无缓存样本');
    setText('t-tools', numFmt.format(m.toolCalls || 0));

    const active = m.activeTools || [];
    setText('t-last-tool',
      active.length ? `运行中：${active.join('、')}` : (m.lastTool || '无'),
      active.length ? `执行中：${active.join('、')}` : '当前没有执行中的工具');

    // 技能名可能很长：显示「N 个 · 名称列表」并允许换行，完整清单放进悬停提示。
    const skills = m.loadedSkills || [];
    setText('t-skills',
      skills.length ? `${skills.length} 个 · ${skills.join('、')}` : '0 个',
      skills.length ? skills.join('\n') : '当前会话尚未加载技能');

    const sid = snap.session ? snap.session.id : null;
    setText('t-session', sid ? sid.replace(/^.*session_/, '') : '未连接', sid || '');
    setText('t-state', stateText);
    setText('host-state', snap.connected ? '已连接 MCode' : '独立待机');

    setText('t-updated', snap.asOf
      ? `会话数据更新于 ${new Date(snap.asOf).toLocaleTimeString('zh-CN', { hour12: false })}`
      : '尚未读取会话数据');

    if (bubbleStage === 1 && !bubble.hidden) {
      bubbleBody.textContent = metricsBubbleText();
      positionBubble();
    }
    reconcileCoding(snap);
    watchPlayerState();
  }

  // ---------- 面板 ----------
  async function setPanel(open) {
    if (open) {
      panel.hidden = false;
      api.ignoreMouse(false);
      // 窗口被拖到屏幕外时先让主进程把它滑回屏幕内，保证面板完整可见。
      try {
        const res = await api.ensurePanelSpace({ w: 372, h: panel.offsetHeight || 410 });
        if (res && res.visible && res.visible.w > 0) visible = res.visible;
      } catch { /* 保留当前可见区域 */ }
      void api.getMonitor().then(renderSnapshot);
      void refreshQuota();
      void refreshCompactions();
      clearInterval(quotaTimer);
      quotaTimer = setInterval(() => {
        void refreshQuota();
        void refreshCompactions();
      }, 300000);
      applyLayout();
    } else {
      panel.hidden = true;
      clearInterval(quotaTimer);
      quotaTimer = null;
      applyLayout();
    }
  }

  function switchTab(name) {
    for (const key of ['monitor', 'settings', 'lines']) {
      const body = document.getElementById(key);
      const tab = document.getElementById(`tab-${key}`);
      const on = key === name;
      body.hidden = !on;
      tab.classList.toggle('active', on);
      tab.setAttribute('aria-selected', String(on));
    }
    applyLayout();
  }

  document.getElementById('close').onclick = () => { void setPanel(false); };
  document.getElementById('q-refresh').onclick = () => {
    void refreshQuota();
    void refreshCompactions();
    void api.getMonitor().then(renderSnapshot);
  };
  document.getElementById('tab-monitor').onclick = () => switchTab('monitor');
  document.getElementById('tab-settings').onclick = () => switchTab('settings');
  document.getElementById('tab-lines').onclick = () => switchTab('lines');
  document.getElementById('btn-follow').onclick = () => { api.followHost(); void setPanel(false); };
  document.getElementById('btn-quit').onclick = () => api.quit();

  // ---------- 视觉应用 ----------
  function applyVisual() {
    const size = Math.max(120, Math.min(360, Number(prefs.size) || 320));
    const op = Math.max(35, Math.min(100, Number(prefs.opacity) || 100));
    canvas.style.width = size + 'px';
    canvas.style.height = size + 'px';
    canvas.style.opacity = String(op / 100);
    document.documentElement.style.setProperty('--pet-size', size + 'px');
    document.documentElement.style.setProperty('--bubble-scale', String((Number(prefs.bubbleScale) || 100) / 100));
    document.documentElement.style.setProperty('--bubble-font', (13 * (Number(prefs.bubbleFont) || 100) / 100).toFixed(1) + 'px');

    document.getElementById('size').value = size;
    document.getElementById('size-value').textContent = size + 'px';
    document.getElementById('opacity').value = op;
    document.getElementById('opacity-value').textContent = op + '%';
    document.getElementById('bubble-scale').value = prefs.bubbleScale;
    document.getElementById('bubble-scale-value').textContent = prefs.bubbleScale + '%';
    document.getElementById('bubble-font').value = prefs.bubbleFont;
    document.getElementById('bubble-font-value').textContent = prefs.bubbleFont + '%';
    document.getElementById('bubble-auto').value = String(prefs.bubbleAuto);
    const skinEl = document.getElementById('skin');
    if (skinEl) skinEl.value = prefs.skin === 'm4' ? 'm4' : 'coral';
    const previewLabels = prefs.skin === 'm4'
      ? { idle_quiet: '🐙 抱抱章鱼', idle_active: '🎤 胶囊麦飙歌', egg_conch: '🎩 章鱼压帽', working: '🎬 M4 导演' }
      : { idle_quiet: '🐚 海螺听海', idle_active: '🎙️ 采风打拍', egg_conch: '✨ 海螺彩蛋', working: '🎬 导演开机' };
    Object.entries(previewLabels).forEach(([scene, text]) => {
      const btn = document.querySelector(`[data-scene="${scene}"]`);
      if (btn) btn.textContent = text;
    });
    document.getElementById('btn-reset-skin').hidden = !prefs.useCustomSkin;
    const keyInput = document.getElementById('api-key');
    if (keyInput && keyInput.value !== (prefs.apiKey || '')) keyInput.value = prefs.apiKey || '';

    document.getElementById('animation').checked = prefs.animation;
    document.getElementById('rotation').checked = prefs.rotation;
    document.getElementById('broadcast').checked = prefs.broadcast;
    const exitHostEl = document.getElementById('exit-host');
    if (exitHostEl) exitHostEl.checked = prefs.exitWithHost !== false;
    document.getElementById('tap-metrics').checked = Boolean(prefs.tapMetrics);

    reportRect();
    applyLayout();
  }

  async function applyCustomSkin() {
    if (prefs.useCustomSkin) {
      try {
        const dataUrl = await api.getCustomImage();
        if (dataUrl) {
          await player.setCustomImage(dataUrl);
          return;
        }
      } catch { /* 读不到就退回内置形象 */ }
      prefs.useCustomSkin = false;
    }
    await player.setCustomImage(null);
  }

  // ---------- 设置控件 ----------
  document.getElementById('animation').onchange = (e) => {
    prefs.animation = e.target.checked;
    player.setEnabled(prefs.animation);
    savePrefs();
  };
  document.getElementById('rotation').onchange = (e) => {
    prefs.rotation = e.target.checked;
    player.setRotation(prefs.rotation);
    savePrefs();
  };
  document.getElementById('broadcast').onchange = (e) => { prefs.broadcast = e.target.checked; savePrefs(); };
  document.getElementById('exit-host').onchange = (e) => { prefs.exitWithHost = e.target.checked; savePrefs(); };

  async function refreshAutostart() {
    const row = document.getElementById('row-autostart');
    const chk = document.getElementById('autostart');
    const stEl = document.getElementById('autostart-status');
    if (!row || !chk || !api.getAutostart) return;
    try {
      const st = await api.getAutostart();
      if (!st || !st.supported) {
        row.hidden = true;
        return;
      }
      row.hidden = false;
      chk.checked = Boolean(st.enabled);
      if (stEl) stEl.textContent = st.enabled ? (st.watcherRunning ? '· 守望中' : '· 已启用') : '';
    } catch { /* ignore */ }
  }

  document.getElementById('autostart').onchange = async (e) => {
    const chk = e.target;
    chk.disabled = true;
    try {
      await api.setAutostart(chk.checked);
      await refreshAutostart();
    } finally {
      chk.disabled = false;
    }
  };
  document.getElementById('tap-metrics').onchange = (e) => { prefs.tapMetrics = e.target.checked; savePrefs(); };
  document.getElementById('api-key').oninput = (e) => {
    prefs.apiKey = e.target.value.trim();
    savePrefs();
  };

  document.getElementById('skin').onchange = async (e) => {
    prefs.skin = e.target.value === 'm4' ? 'm4' : 'coral';
    if (prefs.useCustomSkin) {
      prefs.useCustomSkin = false;
      await api.clearCustomImage();
      await applyCustomSkin();
    }
    player.setSkin(prefs.skin);
    lastLine = '';
    applyVisual();
    savePrefs();
    showBubble(
      prefs.skin === 'm4' ? 'M4 章鱼风衣上线！请多指教啦~' : '切回海螺形态，听见海风了吗？',
      { ms: 4000, resetCycle: true }
    );
  };
  document.getElementById('btn-upload-skin').onclick = async () => {
    const dataUrl = await api.pickCustomImage();
    if (!dataUrl) return;
    prefs.useCustomSkin = true;
    await player.setCustomImage(dataUrl);
    applyVisual();
    savePrefs();
  };
  document.getElementById('btn-reset-skin').onclick = async () => {
    prefs.useCustomSkin = false;
    await api.clearCustomImage();
    await applyCustomSkin();
    applyVisual();
    savePrefs();
  };

  document.getElementById('size').oninput = (e) => { prefs.size = Number(e.target.value); applyVisual(); savePrefs(); };
  document.getElementById('opacity').oninput = (e) => { prefs.opacity = Number(e.target.value); applyVisual(); savePrefs(); };
  document.getElementById('bubble-scale').oninput = (e) => { prefs.bubbleScale = Number(e.target.value); applyVisual(); savePrefs(); };
  document.getElementById('bubble-font').oninput = (e) => { prefs.bubbleFont = Number(e.target.value); applyVisual(); savePrefs(); };
  document.getElementById('bubble-auto').onchange = (e) => { prefs.bubbleAuto = Number(e.target.value); savePrefs(); };

  document.querySelectorAll('[data-scene]').forEach((btn) => {
    btn.onclick = () => {
      player.preview(btn.dataset.scene);
      setPanel(false);
    };
  });
  document.getElementById('btn-finish').onclick = () => {
    player.setCodingState('working');
    setTimeout(() => {
      player.setCodingState('completed');
      showBubble('杀青收工！🎉', { ms: 3500, resetCycle: true });
    }, 650);
    setPanel(false);
  };
  document.getElementById('btn-idle').onclick = () => {
    player.preview('idle_default');
    setPanel(false);
  };

  // ---------- 自定义台词 ----------
  function renderLines() {
    const list = document.getElementById('line-list');
    list.textContent = '';
    if (!prefs.lines.length) {
      const empty = document.createElement('li');
      empty.className = 'line-empty';
      empty.textContent = `还没有自定义台词，先用内置的 ${BUILTIN_LINES.length} 句吧`;
      list.append(empty);
      return;
    }
    prefs.lines.forEach((line, idx) => {
      const li = document.createElement('li');
      const span = document.createElement('span');
      span.textContent = line;
      span.title = line;
      const del = document.createElement('button');
      del.textContent = '✕';
      del.title = '删除';
      del.onclick = () => {
        prefs.lines.splice(idx, 1);
        renderLines();
        savePrefs();
      };
      li.append(span, del);
      list.append(li);
    });
  }

  function addLine() {
    const input = document.getElementById('line-input');
    const text = input.value.trim();
    if (!text) return;
    if (prefs.lines.length >= 60) return;
    prefs.lines.push(text.slice(0, 80));
    input.value = '';
    renderLines();
    savePrefs();
  }

  document.getElementById('line-add').onclick = addLine;
  document.getElementById('line-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addLine(); }
    e.stopPropagation();
  });

  // ---------- 监控事件 ----------
  let turnBaseline = null;
  let lastWaiting = false;

  api.onMonitorSnapshot(renderSnapshot);

  api.onCodingState((payload) => {
    const st = typeof payload === 'string' ? payload : payload?.state;
    const waiting = Boolean(payload?.waitingForUser);
    if (st === 'working') {
      player.setCodingState('working');
      if (!turnBaseline) turnBaseline = { ...metrics() };
      if (waiting && !lastWaiting) {
        showBubble('等你拍板啦~', { alert: true, ms: 4000, resetCycle: true });
      }
      lastWaiting = waiting;
    } else {
      lastWaiting = false;
      player.setCodingState(st);
      if (st === 'completed') {
        const base = turnBaseline || {};
        const now = metrics();
        const dTok = Math.max(0, (now.contextTokens || 0) - (base.contextTokens || 0));
        const dTools = Math.max(0, (now.toolCalls || 0) - (base.toolCalls || 0));
        const text = prefs.broadcast
          ? `杀青收工！🎉\n本轮 +${fmtTokens(dTok)} Token · +${dTools} 次工具`
          : '杀青收工！🎉';
        showBubble(text, { ms: 10000, resetCycle: true });
      }
      turnBaseline = null;
    }
  });

  // ---------- 指针交互 ----------
  let pointer = null;
  let dragStarted = false;

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button === 2) return;
    if (e.button !== 0 || !player.hitTest(e.clientX, e.clientY)) return;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* 合成事件或指针已释放时忽略 */ }
    api.ignoreMouse(false);
    pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, hold: false };
    dragStarted = false;
    pointer.timer = setTimeout(() => {
      if (pointer && !dragStarted) {
        pointer.hold = true;
        player.setHeld(true);
      }
    }, 220);
  });

  canvas.addEventListener('pointermove', (e) => {
    const hit = player.hitTest(e.clientX, e.clientY);
    if (hit !== hoveringPet) {
      hoveringPet = hit;
      if (hit) pauseBubbleTimer(); else resumeBubbleTimer();
    }
    if (!pointer) api.ignoreMouse(!hit);
    if (!pointer || e.pointerId !== pointer.id) return;
    const dist = Math.hypot(e.clientX - pointer.x, e.clientY - pointer.y);
    if (dist >= 6 && !dragStarted) {
      clearTimeout(pointer.timer);
      dragStarted = true;
      pointer.hold = true;
      canvas.classList.add('dragging');
      player.setHeld(true);
      api.dragStart({ x: e.screenX, y: e.screenY });
    }
    if (dragStarted) api.dragMove({ x: e.screenX, y: e.screenY });
  });

  canvas.addEventListener('pointerleave', () => {
    if (hoveringPet) { hoveringPet = false; resumeBubbleTimer(); }
  });

  function release(e, cancelled = false) {
    if (!pointer || e.pointerId !== pointer.id) return;
    clearTimeout(pointer.timer);
    const wasDrag = dragStarted;
    const wasHold = pointer.hold;
    pointer = null;
    dragStarted = false;
    canvas.classList.remove('dragging');
    if (wasHold) {
      player.setHeld(false);
    }
    if (wasDrag) api.dragEnd();
    if (!cancelled && !wasDrag && !wasHold) {
      onTap();
    }
  }

  canvas.addEventListener('pointerup', (e) => release(e));
  canvas.addEventListener('pointercancel', (e) => release(e, true));

  // 右键：命中角色直接打开完整面板（遥测详情就在面板首个页签），其余区域不弹浏览器默认菜单
  document.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (e.target === canvas && player.hitTest(e.clientX, e.clientY)) {
      const willOpen = panel.hidden;
      if (willOpen) switchTab('monitor');
      setPanel(willOpen);
    }
  });

  panel.addEventListener('pointermove', () => api.ignoreMouse(false));
  document.addEventListener('pointermove', (e) => {
    if (!panel.hidden && panel.contains(e.target)) return;
    if (!pointer) api.ignoreMouse(!player.hitTest(e.clientX, e.clientY));
  });

  window.addEventListener('resize', () => { reportRect(); applyLayout(); });

  // ---------- 启动 ----------
  await loadPrefs();
  player.setSkin(prefs.skin);
  player.setEnabled(prefs.animation);
  player.setRotation(prefs.rotation);
  await applyCustomSkin();
  applyVisual();
  renderLines();
  void refreshAutostart();
  void api.getMonitor().then(renderSnapshot);
  try {
    const rect = await api.getVisibleRect();
    if (rect && rect.w > 0 && rect.h > 0) visible = rect;
  } catch { /* 用默认可见区域 */ }
  applyLayout();
})();
