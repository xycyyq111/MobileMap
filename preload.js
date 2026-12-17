const { contextBridge, ipcRenderer } = require('electron');

// 只暴露白名单方法，渲染进程无法访问 Node / fs / 任意 IPC
contextBridge.exposeInMainWorld('desktop', {
  configRead: () => ipcRenderer.invoke('config:read'),
  configWrite: (cfg) => ipcRenderer.invoke('config:write', cfg),
  fileSave: (payload) => ipcRenderer.invoke('file:save', payload),
  filePickSave: (payload) => ipcRenderer.invoke('file:pickSave', payload),
  // 导出所选要素：选目录 + 一次写入多个 CSV
  pickExportDir: () => ipcRenderer.invoke('file:pickDir'),
  writeCsvBatch: (payload) => ipcRenderer.invoke('file:writeCsvBatch', payload),
  fileSaveBinary: (payload) => ipcRenderer.invoke('file:saveBinary', payload),
  fileOpen: (opts) => ipcRenderer.invoke('file:open', opts),
  // 双击打开 / 覆盖保存 / 文件关联
  fileReadPath: (p) => ipcRenderer.invoke('file:readPath', p),
  ncRawConvert: (arg) => ipcRenderer.invoke('ncRaw:convert', arg),
  ncRawCleanup: () => ipcRenderer.invoke('ncRaw:cleanup'),
  fileStreamOpen: (p) => ipcRenderer.invoke('file:streamOpen', p),
  fileStreamRead: (token) => ipcRenderer.invoke('file:streamRead', token),
  fileStreamAbort: () => ipcRenderer.invoke('file:streamAbort'),
  fileWritePath: (payload) => ipcRenderer.invoke('file:writePath', payload),
  takeOpenFiles: () => ipcRenderer.invoke('app:takeOpenFiles'),
  onOpenFilePing: (cb) => ipcRenderer.on('app:openFilePing', () => cb()),
  assocSet: () => ipcRenderer.invoke('assoc:set'),
  assocClear: () => ipcRenderer.invoke('assoc:clear'),
  assocGet: () => ipcRenderer.invoke('assoc:get'),
  searchPlace: (keyword) => ipcRenderer.invoke('search:place', keyword),
  searchCategory: (opts) => ipcRenderer.invoke('search:category', opts),
  searchRoute: (opts) => ipcRenderer.invoke('search:route', opts),
  searchTransit: (opts) => ipcRenderer.invoke('search:transit', opts),
  adminQuery: (opts) => ipcRenderer.invoke('admin:query', opts),
  // 天地图密钥：查询当前生效来源 / 测试待保存的密钥
  keyInfo: () => ipcRenderer.invoke('key:info'),
  testKey: (tk) => ipcRenderer.invoke('key:test', tk),
  townshipRead: () => ipcRenderer.invoke('township:read'),
  windowCtrl: (action) => ipcRenderer.invoke('win:ctrl', action),
  exportMapImage: () => ipcRenderer.invoke('map:exportImage'),
  printApp: () => ipcRenderer.invoke('app:print'),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
  // 真实版本号（读 package.json），用于标题栏显示
  getVersion: () => ipcRenderer.invoke('app:version'),
  // 自动升级：检查 / 下载安装 / 重启生效
  updateCheck: () => ipcRenderer.invoke('update:check'),
  updateApply: () => ipcRenderer.invoke('update:apply'),
  updateRestart: () => ipcRenderer.invoke('update:restart'),
});
