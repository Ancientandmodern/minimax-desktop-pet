const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopPet', {
  // 鼠标穿透与拖拽
  ignoreMouse: (ignore) => ipcRenderer.send('pet:ignore-mouse', Boolean(ignore)),
  dragStart: (point) => ipcRenderer.send('pet:drag-start', point),
  dragMove: (point) => ipcRenderer.send('pet:drag-move', point),
  dragEnd: () => ipcRenderer.send('pet:drag-end'),

  // 布局
  reportPetRect: (rect) => ipcRenderer.send('pet:report-rect', rect),
  ensurePanelSpace: (size) => ipcRenderer.invoke('pet:ensure-panel-space', size),
  ensureBubbleSpace: (needH) => ipcRenderer.invoke('pet:ensure-bubble-space', needH),
  followHost: () => ipcRenderer.send('pet:follow-host'),
  quit: () => ipcRenderer.send('pet:quit'),
  debugLog: (message) => ipcRenderer.send('pet:debug-log', message),
  getVisibleRect: () => ipcRenderer.invoke('pet:visible-rect'),
  onLayout: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('pet:layout', listener);
    return () => ipcRenderer.removeListener('pet:layout', listener);
  },

  // 偏好与自定义形象（userData）
  getPrefs: () => ipcRenderer.invoke('pet:prefs-get'),
  setPrefs: (prefs) => ipcRenderer.send('pet:prefs-set', prefs),
  pickCustomImage: () => ipcRenderer.invoke('pet:custom-image-pick'),
  getCustomImage: () => ipcRenderer.invoke('pet:custom-image-get'),
  clearCustomImage: () => ipcRenderer.invoke('pet:custom-image-clear'),
  getAutostart: () => ipcRenderer.invoke('pet:autostart-get'),
  setAutostart: (enable) => ipcRenderer.invoke('pet:autostart-set', Boolean(enable)),
  platform: process.platform,

  // 会话监控
  getMonitor: () => ipcRenderer.invoke('pet:monitor'),
  getQuota: (opts) => ipcRenderer.invoke('pet:quota', opts),
  getCompactions: (opts) => ipcRenderer.invoke('pet:compactions', opts),
  onCodingState: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('coding:state', listener);
    return () => ipcRenderer.removeListener('coding:state', listener);
  },
  onMonitorSnapshot: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('monitor:snapshot', listener);
    return () => ipcRenderer.removeListener('monitor:snapshot', listener);
  }
});
