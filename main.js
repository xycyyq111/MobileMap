const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const fsSync = require('fs');
const os = require('os');
const XLSX = require('xlsx');
const { execFile } = require('child_process');
const updater = require('./updater');

let win = null;

// 自动升级 IPC 与重启后清理备份（逻辑在 updater.js，启动检查由渲染进程调用）
updater.registerUpdaterIpc();

// ---- 双击打开：待打开文件队列 ----
// 双击关联文件时，路径会作为进程参数传入；已运行实例由 second-instance 转发。
// 队列只由渲染进程主动 take，避免窗口未就绪时消息丢失。
const DATA_EXT = ['.gmproj', '.gmlyr', '.json', '.geojson', '.kml', '.csv', '.txt', '.xlsx', '.xls'];
const ALLOW_MULTI = process.argv.indexOf('--multi') >= 0;
const gotLock = ALLOW_MULTI ? true : app.requestSingleInstanceLock();
if (!gotLock) app.quit();

let pendingOpen = [];
function pickDataFiles(argv) {
  return (argv || []).map(function (s) {
    // 快捷方式 / 某些启动器会把路径连引号一起传进来，这里先剥掉，否则扩展名匹配失败、文件被丢掉
    var a = String(s == null ? '' : s).trim().replace(/^["']+|["']+$/g, '');
    return a;
  }).filter(function (a) {
    if (!a || a.charAt(0) === '-') return false;
    return DATA_EXT.indexOf(path.extname(a).toLowerCase()) >= 0;
  });
}
function deliverFiles(files) {
  if (!files || !files.length) return;
  pendingOpen = pendingOpen.concat(files);
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show(); win.focus();
    win.webContents.send('app:openFilePing');
  }
}
pendingOpen = pendingOpen.concat(pickDataFiles(process.argv.slice(1)));

app.on('second-instance', function (_e, argv) {
  deliverFiles(pickDataFiles((argv || []).slice(1)));
});
app.on('open-file', function (e, p) {
  e.preventDefault();
  deliverFiles([p]);
});


function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 720,
    show: false,
    title: 'MobileMap v1.0',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  win.once('ready-to-show', () => win.show());
  // 兜底：万一页面里的点击拦截失效，target="_blank" 不会在程序内开一个空白窗口，
  // 也不会把主界面导航走；白名单内的网址交给系统默认浏览器。
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      if (/^https?:/i.test(url) && EXTERNAL_WHITELIST.some(p => url.startsWith(p))) shell.openExternal(url);
    } catch (e) {}
    return { action: 'deny' };
  });
  // 启动参数里带了文件：加载完成后提醒渲染进程来取（取不到也没关系，渲染进程启动时会主动 take 一次）
  win.webContents.on('did-finish-load', function () {
    if (pendingOpen.length) win.webContents.send('app:openFilePing');
  });
}

app.whenReady().then(() => {
  if (!gotLock) return;
  // 移除 Electron 默认的英文应用菜单（File / Edit / View / Window / Help），
  // 界面上只保留程序自绘的中文菜单条。
  Menu.setApplicationMenu(null);
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ---- 安全 IPC：仅白名单文件操作 ----
ipcMain.handle('config:read', async () => {
  // 优先返回带有效 Key 的配置；用户只保存了主题/单位而没有 Key 时，继续回退到分发配置。
  const candidates = [
    path.join(app.getPath('userData'), 'config.json'),
    path.join(__dirname, 'config.json'),
    path.join(__dirname, 'config.example.json'),
  ];
  let first = null;
  for (const p of candidates) {
    try {
      const cfg = JSON.parse(await fs.readFile(p, 'utf8'));
      if (!cfg || typeof cfg !== 'object') continue;
      if (!first && Object.keys(cfg).length) first = cfg;
      if (pickTdtKey(cfg)) return cfg;
    } catch (e) { /* 当前候选不可用，继续回退 */ }
  }
  return first || {};
});

ipcMain.handle('config:write', async (_e, cfg) => {
  const dir = app.getPath('userData');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'config.json'), JSON.stringify(cfg, null, 2), 'utf8');
  return { ok: true };
});

ipcMain.handle('file:save', async (_e, { content, defaultName, filters }) => {
  const flt = (Array.isArray(filters) && filters.length) ? filters : [
    { name: 'GeoJSON', extensions: ['geojson', 'json'] },
    { name: 'KML', extensions: ['kml'] },
    { name: 'CSV', extensions: ['csv'] },
    { name: '所有文件', extensions: ['*'] },
  ];
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: defaultName || 'project.json',
    filters: flt,
  });
  if (canceled || !filePath) return { ok: false };
  await fs.writeFile(filePath, content, 'utf8');
  return { ok: true, filePath };
});

// ---- 双击打开 / 覆盖保存：按路径读写（扩展名白名单，避免渲染进程任意读写文件）----
const WRITE_EXT = ['.gmproj', '.gmlyr', '.json', '.geojson', '.kml', '.csv', '.txt'];

// ---- 大文件分块读取（双击打开几百 MB 的 .gmproj/.gmlyr）----
// 一次 IPC 消息塞几百 MB 字符串会失败；改成主进程按 4MB 读，渲染进程逐块拼。
const STREAM_THRESHOLD = 32 * 1024 * 1024;   // 超过 32MB 走分块
const STREAM_CHUNK = 4 * 1024 * 1024;        // 每块 4MB
const MAX_OPEN_BYTES = 2 * 1024 * 1024 * 1024; // 单个项目上限 2GB
let streamCtx = null, streamSeq = 0;
async function closeStream() {
  if (!streamCtx) return;
  try { await streamCtx.fh.close(); } catch (e) {}
  streamCtx = null;
}
ipcMain.handle('file:streamOpen', async (_e, filePath) => {
  await closeStream();
  const p = String(filePath || '');
  const ext = path.extname(p).toLowerCase();
  if (DATA_EXT.indexOf(ext) < 0) return { ok: false, msg: '不支持的文件类型：' + (ext || '无扩展名') };
  try {
    const st = await fs.stat(p);
    if (!st.isFile()) return { ok: false, msg: '不是文件：' + p };
    if (st.size > MAX_OPEN_BYTES) return { ok: false, msg: '文件过大（>2GB），无法打开' };
    if (ext === '.xlsx' || ext === '.xls') return { ok: false, msg: '表格请走导入向导' };
    streamCtx = { fh: await fs.open(p, 'r'), size: st.size, sent: 0, token: ++streamSeq };
    return { ok: true, token: streamCtx.token, size: st.size, total: Math.ceil(st.size / STREAM_CHUNK) };
  } catch (err) {
    return { ok: false, msg: '打开失败：' + err.message };
  }
});
ipcMain.handle('file:streamRead', async (_e, token) => {
  if (!streamCtx || token !== streamCtx.token) return { ok: false, msg: '读取会话已失效' };
  const s = streamCtx;
  const len = Math.min(STREAM_CHUNK, s.size - s.sent);
  if (len <= 0) { await closeStream(); return { ok: true, done: true, bytes: new Uint8Array(0) }; }
  const buf = Buffer.allocUnsafe(len);
  const { bytesRead } = await s.fh.read(buf, 0, len, s.sent);
  s.sent += bytesRead;
  const done = s.sent >= s.size;
  if (done) await closeStream();
  return { ok: true, done: done, progress: s.sent / (s.size || 1), bytes: buf.subarray(0, bytesRead) };
});
ipcMain.handle('file:streamAbort', async () => { await closeStream(); return { ok: true }; });
function readSheetFile(filePath) {
  const wb = XLSX.readFile(filePath, { type: 'file', cellDates: false });
  const sheetName = wb.SheetNames[0];
  const matrix = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], {
    header: 1, raw: false, defval: '', blankrows: false
  });
  const rows = matrix.map((r) => Array.isArray(r) ? r.map((c) => String(c == null ? '' : c)) : []);
  return { ok: true, filePath, sheet: sheetName, sheets: wb.SheetNames, rows: rows, isTable: true };
}

ipcMain.handle('file:readPath', async (_e, filePath) => {
  try {
    const p = String(filePath || '');
    const ext = path.extname(p).toLowerCase();
    if (DATA_EXT.indexOf(ext) < 0) return { ok: false, msg: '不支持的文件类型：' + (ext || '无扩展名') };
    const st = await fs.stat(p);
    if (!st.isFile()) return { ok: false, msg: '不是文件：' + p };
    // 大文件改走分块读取：一次性 readFile + IPC 会因字符串体积过大而失败。
    // 这里只标记 tooLarge，让渲染进程调用 file:streamOpen / file:streamRead 分块取。
    if (st.size > STREAM_THRESHOLD) return { ok: false, tooLarge: true, size: st.size, msg: '文件较大，改用分块读取' };
    if (ext === '.xlsx' || ext === '.xls') return readSheetFile(p);
    const content = await fs.readFile(p, 'utf8');
    return { ok: true, filePath: p, content };
  } catch (err) {
    return { ok: false, msg: '读取失败：' + err.message };
  }
});

ipcMain.handle('township:read', async () => {
  // 天地图官方行政区划只到区县，乡镇/街道边界用随程序附带的本地数据补充
  const p = path.join(__dirname, 'data', 'townships-nanchang.geojson');
  try {
    const st = await fs.stat(p);
    if (!st.isFile()) return { ok: false, msg: '本地乡镇边界不是文件：' + p };
    const content = await fs.readFile(p, 'utf8');
    return { ok: true, filePath: p, content };
  } catch (err) {
    return { ok: false, msg: '未找到本地乡镇边界数据（' + p + '）' };
  }
});

ipcMain.handle('file:writePath', async (_e, { filePath, content }) => {
  try {
    const p = String(filePath || '');
    if (WRITE_EXT.indexOf(path.extname(p).toLowerCase()) < 0) return { ok: false, msg: '该类型不允许覆盖写入' };
    await fs.writeFile(p, String(content == null ? '' : content), 'utf8');
    return { ok: true, filePath: p };
  } catch (err) {
    return { ok: false, msg: '写入失败：' + err.message };
  }
});

// 只弹保存路径对话框、不写盘：大项目另存为时先让用户快速选好路径，
// 再由渲染进程序列化并通过 file:writePath 写入，避免同步序列化把弹框拖慢。
ipcMain.handle('file:pickSave', async (_e, { defaultName, filters } = {}) => {
  const flt = (Array.isArray(filters) && filters.length) ? filters : [
    { name: '所有文件', extensions: ['*'] },
  ];
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: defaultName || 'project.json',
    filters: flt,
  });
  if (canceled || !filePath) return { ok: false };
  return { ok: true, filePath };
});

// ---- 所选要素导出：先选文件夹，再一次性写入多个 CSV ----
// 只让用户选目录，文件名由渲染进程给出基名；主进程强制 .csv 且走 path.basename，
// 防止渲染进程用 ../ 或绝对路径写到目录外面。
ipcMain.handle('file:pickDir', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: '选择导出目录',
    buttonLabel: '导出到该文件夹',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (canceled || !filePaths || !filePaths[0]) return { ok: false };
  return { ok: true, dirPath: filePaths[0] };
});

ipcMain.handle('file:writeCsvBatch', async (_e, { dirPath, files } = {}) => {
  try {
    const dir = String(dirPath || '');
    if (!dir) return { ok: false, msg: '未指定导出目录' };
    const st = await fs.stat(dir);
    if (!st.isDirectory()) return { ok: false, msg: '目标不是文件夹' };
    const written = [];
    const list = Array.isArray(files) ? files : [];
    for (let i = 0; i < list.length; i++) {
      const it = list[i] || {};
      let name = path.basename(String(it.name || ('export_' + (i + 1) + '.csv')));
      if (path.extname(name).toLowerCase() !== '.csv') name += '.csv';
      name = name.replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+/, '_');
      if (!name || name === '.csv') name = 'export_' + (i + 1) + '.csv';
      const full = path.join(dir, name);
      await fs.writeFile(full, String(it.content == null ? '' : it.content), 'utf8');
      written.push(full);
    }
    return { ok: true, files: written };
  } catch (err) {
    return { ok: false, msg: '写入失败：' + err.message };
  }
});
ipcMain.handle('app:takeOpenFiles', async () => {
  const list = pendingOpen.slice();
  pendingOpen = [];
  return list;
});


// ---- 图层栅格导出：把 canvas 生成的 PNG dataURL 写成二进制文件 ----
ipcMain.handle('file:saveBinary', async (_e, { dataUrl, defaultName }) => {
  const m = /^data:image\/(?:png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) return { ok: false, msg: '图片数据无效' };
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: defaultName || 'layer.png',
    filters: [{ name: 'PNG 图片', extensions: ['png'] }],
  });
  if (canceled || !filePath) return { ok: false };
  await fs.writeFile(filePath, Buffer.from(m[1], 'base64'));
  return { ok: true, filePath };
});

ipcMain.handle('file:open', async (_e, opts) => {
  // 总表导入时把「所有文件」放第一位作为默认筛选，其他调用保持原顺序
  const allFirst = !!(opts && opts.allFilesFirst);
  const fltProject = { name: 'MobileMap 项目 / 图层', extensions: ['gmproj', 'gmlyr', 'json'] };
  const fltGeo = { name: '地理数据 / 基站表', extensions: ['json', 'geojson', 'kml', 'csv', 'txt', 'xlsx', 'xls', 'xlsb'] };
  const fltAll = { name: '所有文件', extensions: ['*'] };
  // 总表导入只给「所有文件」一项，确保默认筛选就是它（Windows 有时不按第一项默认）
  const filters = allFirst ? [fltAll] : [fltProject, fltGeo, fltAll];
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: filters,
  });
  if (canceled || !filePaths.length) return { ok: false };
  const filePath = filePaths[0];
  const ext = path.extname(filePath).toLowerCase();
  // xlsb 由 Python 按路径直接解析，不必把二进制当文本读进 IPC
  if (ext === '.xlsb') return { ok: true, filePath: filePath };
  if (ext === '.xlsx' || ext === '.xls') {
    try {
      return readSheetFile(filePath);
    } catch (err) {
      return { ok: false, msg: 'xlsx 解析失败：' + err.message };
    }
  }
  const st = await fs.stat(filePath);
  if (st.size > STREAM_THRESHOLD) return { ok: true, filePath, tooLarge: true, size: st.size };
  const content = await fs.readFile(filePath, 'utf8');
  return { ok: true, filePath, content };
});

// ---- 原始工参 xlsb -> 统一模板（南昌基站总表导入）----
// 用项目自带的 xlsx 库直接读 xlsb，对方机器无需安装 Python / pyxlsb。
// 中间 CSV 落在系统临时目录（别人机器上也有），导入完成后由渲染进程调 ncRaw:cleanup 删除。
const NC_RAW_DIR = path.join(os.tmpdir(), 'qiangge-map-nc-raw');
const NC_RAW_NAMES = ['nc-raw-4g-macro.csv', 'nc-raw-4g-indoor.csv', 'nc-raw-5g-macro.csv', 'nc-raw-5g-indoor.csv'];

ipcMain.handle('ncRaw:convert', async (_e, arg) => {
  const filePath = String((arg && arg.filePath) || '');
  const kind = String((arg && arg.kind) || '').toLowerCase();
  if (!filePath || (kind !== '4g' && kind !== '5g')) return { ok: false, msg: '转换参数错误' };
  const { convertRawXlsb } = require('./tools/raw-xlsb-to-template.js');
  // 让出一次事件循环，避免同步解析大表时把 IPC 响应堵住
  await new Promise(function (r) { setImmediate(r); });
  return convertRawXlsb(filePath, NC_RAW_DIR, kind);
});
ipcMain.handle('ncRaw:cleanup', async () => {
  for (const n of NC_RAW_NAMES) {
    try { await fs.unlink(path.join(NC_RAW_DIR, n)); } catch (e) {}
  }
  return { ok: true };
});

// ---- 窗口控制：仅允许三个安全动作 ----
ipcMain.handle('win:ctrl', async (_e, action) => {
  if (!win || win.isDestroyed()) return { ok: false };
  if (action === 'minimize') win.minimize();
  else if (action === 'maximize') win.isMaximized() ? win.unmaximize() : win.maximize();
  else if (action === 'close') win.close();
  else return { ok: false };
  return { ok: true };
});

// ---- 文件关联：优先用 reg.exe 静默写入 HKCU；若被安全策略禁止，则生成 .reg 交给系统导入 ----
const ASSOC_MAP = { '.gmproj': 'GeoMapper.Project', '.gmlyr': 'GeoMapper.Layer' };
function regExec(args) {
  return new Promise(function (resolve) {
    try {
      execFile('reg', args, { windowsHide: true }, function (err, stdout) {
        resolve({ err: err || null, out: String(stdout || '') });
      });
    } catch (e) {
      // 安全策略可能直接阻止派生进程（同步抛错），此时交由调用方回退到 .reg 文件方案
      resolve({ err: e, out: '' });
    }
  });
}
function regQuote(s) { return String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"'); }
async function tryRegSilent(kind) {
  const exe = process.execPath;
  const appDir = app.getAppPath();
  // 打包后 exe 自身就是应用入口，不能再把 appDir 当启动参数塞进去（会被当成待打开的文件）
  const cmd = app.isPackaged ? '"' + exe + '" "%1"' : '"' + exe + '" "' + appDir + '" "%1"';
  const H = 'HKCU\\Software\\Classes\\';
  if (kind === 'set') {
    for (const ext of Object.keys(ASSOC_MAP)) {
      const prog = ASSOC_MAP[ext];
      let r = await regExec(['add', H + ext, '/ve', '/d', prog, '/f']);
      if (r.err) return false;
      r = await regExec(['add', H + prog, '/ve', '/d', 'MobileMap 项目 / 图层文件', '/f']);
      if (r.err) return false;
      r = await regExec(['add', H + prog + '\\shell\\open\\command', '/ve', '/d', cmd, '/f']);
      if (r.err) return false;
      r = await regExec(['add', H + prog + '\\DefaultIcon', '/ve', '/d', '"' + exe + '",0', '/f']);
      if (r.err) return false;
    }
    return true;
  }
  // 删除：键不存在视为成功（幂等）；若进程被安全策略拦住（EPERM），回退到 .reg 文件方案
  for (const ext of Object.keys(ASSOC_MAP)) {
    const prog = ASSOC_MAP[ext];
    for (const key of [H + ext, H + prog]) {
      const r = await regExec(['delete', key, '/f']);
      if (r.err) {
        const msg = String(r.err.message || '');
        if (r.err.code === 'EPERM' || /EPERM|spawn|denied|blocked/i.test(msg)) return false;
      }
    }
  }
  return true;
}
async function writeRegFile(kind) {
  const dir = app.getPath('userData');
  await fs.mkdir(dir, { recursive: true });
  const exe = process.execPath;
  const appDir = app.getAppPath();
  const cmd = app.isPackaged ? '"' + exe + '" "%1"' : '"' + exe + '" "' + appDir + '" "%1"';
  const H = 'HKEY_CURRENT_USER\\Software\\Classes\\';
  let lines;
  if (kind === 'set') {
    lines = [
      'Windows Registry Editor Version 5.00', '',
      '[' + H + '.gmproj]', '@="GeoMapper.Project"', '',
      '[' + H + '.gmlyr]', '@="GeoMapper.Layer"', '',
      '[' + H + 'GeoMapper.Project]', '@="MobileMap 项目文件"', '',
      '[' + H + 'GeoMapper.Project\\shell\\open\\command]', '@="' + regQuote(cmd) + '"', '',
      '[' + H + 'GeoMapper.Layer]', '@="MobileMap 图层文件"', '',
      '[' + H + 'GeoMapper.Layer\\shell\\open\\command]', '@="' + regQuote(cmd) + '"', ''
    ];
  } else {
    lines = [
      'Windows Registry Editor Version 5.00', '',
      '[-' + H + '.gmproj]', '', '[-' + H + '.gmlyr]', '',
      '[-' + H + 'GeoMapper.Project]', '', '[-' + H + 'GeoMapper.Layer]', ''
    ];
  }
  const p = path.join(dir, kind === 'set' ? '注册双击打开-请双击导入.reg' : '取消双击打开-请双击导入.reg');
  // .reg 含中文值，必须 UTF-16LE + BOM 才能被 regedit 正确解析
  await fs.writeFile(p, Buffer.from('\uFEFF' + lines.join('\r\n'), 'utf16le'));
  return p;
}

ipcMain.handle('assoc:set', async () => {
  if (process.platform !== 'win32') return { ok: false, msg: '仅 Windows 支持' };
  if (await tryRegSilent('set')) return { ok: true, method: 'silent', exts: Object.keys(ASSOC_MAP) };
  try {
    const p = await writeRegFile('set');
    // 打开失败不算致命：文件已生成，用户可以手动双击导入
    const err = await shell.openPath(p);
    return { ok: true, method: 'file', file: p, opened: !err, note: err || '' };
  } catch (err) { return { ok: false, msg: err.message }; }
});

ipcMain.handle('assoc:clear', async () => {
  if (process.platform !== 'win32') return { ok: false, msg: '仅 Windows 支持' };
  if (await tryRegSilent('clear')) return { ok: true, method: 'silent' };
  try {
    const p = await writeRegFile('clear');
    const err = await shell.openPath(p);
    return { ok: true, method: 'file', file: p, opened: !err, note: err || '' };
  } catch (err) { return { ok: false, msg: err.message }; }
});

ipcMain.handle('assoc:get', async () => {
  if (process.platform !== 'win32') return { ok: true, registered: false, known: false };
  const r = await regExec(['query', 'HKCU\\Software\\Classes\\.gmproj', '/ve']);
  if (r.err) return { ok: true, registered: false, known: false };  // 无法查询（被禁止）时不做断言
  const registered = r.out.indexOf('GeoMapper.Project') >= 0;
  return { ok: true, registered: registered, known: true };
});

// ---- 当前视图导出 PNG ----
ipcMain.handle('map:exportImage', async () => {
  if (!win || win.isDestroyed()) return { ok: false, msg: '窗口不可用' };
  const image = await win.webContents.capturePage();
  const dataUrl = image.toDataURL();
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: 'MobileMap-视图.png',
    filters: [{ name: 'PNG 图片', extensions: ['png'] }],
  });
  if (canceled || !filePath) return { ok: false };
  await fs.writeFile(filePath, Buffer.from(dataUrl.split(',')[1], 'base64'));
  return { ok: true, filePath };
});

ipcMain.handle('app:print', async () => {
  if (!win || win.isDestroyed()) return { ok: false };
  win.webContents.print({ printBackground: true });
  return { ok: true };
});

// 真实版本号：app.getVersion() 直接读 package.json 的 version，升级后自动变化
ipcMain.handle('app:version', async () => {
  return { version: app.getVersion() };
});

const EXTERNAL_WHITELIST = [
  'http://lbs.tianditu.gov.cn/',
  'https://lbs.tianditu.gov.cn/', 'https://passport.tianditu.gov.cn/',
  'https://www.tianditu.gov.cn/',
  // 天地图控制台（「打开天地图控制台」按钮指向这里，之前漏配导致点了没反应）
  'https://cloudcenter.tianditu.gov.cn/',
  // 高德开放平台 / 控制台：注册账号与申请 Key、安全密钥的官方入口
  'https://lbs.amap.com/', 'https://console.amap.com/'
];
ipcMain.handle('app:openExternal', async (_e, url) => {
  try {
    const u = new URL(url);
    if (!EXTERNAL_WHITELIST.some(prefix => u.href.startsWith(prefix))) {
      return { ok: false, msg: '外部链接不在允许列表中' };
    }
    await shell.openExternal(u.href);
    return { ok: true };
  } catch (err) { return { ok: false, msg: err.message }; }
});

// ---- 天地图服务代理：密钥只在主进程读取，渲染进程不接触 ----
const TDT_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Referer': 'https://www.tianditu.gov.cn/'
};
function pickTdtKey(cfg) {
  if (!cfg || typeof cfg !== 'object') return null;
  const tk = cfg.tk || (cfg.sources && cfg.sources.tianditu && cfg.sources.tianditu.key);
  if (!tk) return null;
  const s = String(tk).trim();
  if (!s || s.indexOf('占位符') >= 0 || s.length < 16) return null;
  return s;
}
// 取一个能用的密钥：用户配置里的若无效（旧版占位符 / 手填错），继续往随包默认配置回退，
// 避免「用户目录里残留一份坏配置 → 所有在线服务都用不了」。
async function getTdtKey() {
  const candidates = [
    path.join(app.getPath('userData'), 'config.json'),
    path.join(__dirname, 'config.json'),
    path.join(__dirname, 'config.example.json'),
  ];
  for (const p of candidates) {
    try {
      const tk = pickTdtKey(JSON.parse(await fs.readFile(p, 'utf8')));
      if (tk) return tk;
    } catch (e) { /* 该候选不存在 / 读不动 / 不是合法 JSON，继续下一个 */ }
  }
  return null;
}
// 把 v2/search 的返回统一解析成 {name,lng,lat,level,address,phone,typeName} 数组
function parseSearchData(data) {
  const results = [];
  if (data.resultType === 3 && data.area && data.area.lonlat) {
    const ll = data.area.lonlat.split(',').map(Number);
    results.push({ name: data.area.name, lng: ll[0], lat: ll[1], level: Number(data.area.level) || 11, address: data.area.name, kind: 'admin' });
  }
  if (data.pois && data.pois.length) {
    data.pois.forEach(function (p) {
      if (!p.lonlat) return;
      const ll = p.lonlat.split(',').map(Number);
      results.push({ name: p.name, lng: ll[0], lat: ll[1], level: 15, address: p.address || '', phone: p.phone || '', typeName: p.typeName || '', kind: 'poi' });
    });
  }
  return results;
}
// 通用 v2/search 请求
async function tdtSearch(postStr) {
  const tk = await getTdtKey();
  if (!tk) return { ok: false, msg: '未配置有效的天地图密钥' };
  const url = 'https://api.tianditu.gov.cn/v2/search?postStr=' +
    encodeURIComponent(JSON.stringify(postStr)) + '&type=query&tk=' + encodeURIComponent(tk);
  const resp = await fetch(url, { headers: TDT_HEADERS });
  const data = await resp.json();
  if (!data.status || data.status.infocode !== 1000) {
    return { ok: false, msg: (data.status && data.status.cndesc) || '搜索服务返回异常' };
  }
  return { ok: true, data: data, results: parseSearchData(data) };
}

// 1) 定位查找（普通搜索，含行政区/POI）
ipcMain.handle('search:place', async (_e, keyword) => {
  try {
    const r = await tdtSearch({ keyWord: keyword, level: 12, mapBound: '-180,-90,180,90', queryType: 1, start: 0, count: 8 });
    if (!r.ok) return r;
    if (!r.results.length) return { ok: false, msg: '未找到"' + keyword + '"的结果' };
    return { ok: true, results: r.results };
  } catch (err) { return { ok: false, msg: '搜索失败：' + err.message }; }
});

// 2) 分类搜索：按行政区或视野范围检索同类 POI（queryType=13 分类 / 2 视野内）
ipcMain.handle('search:category', async (_e, opts) => {
  try {
    const kw = (opts.keyWord || '').trim();
    const bound = opts.mapBound || null;
    let post;
    if (bound) {
      post = { keyWord: kw, level: opts.level || 14, mapBound: bound, queryType: 2, start: 0, count: 100, show: 1 };
    } else {
      const specify = opts.specify || '全国';
      post = { queryType: 13, start: 0, count: 100, specify: specify, dataTypes: kw, show: 1 };
    }
    const r = await tdtSearch(post);
    if (!r.ok) return r;
    if (!r.results.length) return { ok: false, msg: '该范围内未找到"' + kw + '"相关结果' };
    return { ok: true, results: r.results, total: r.data.count };
  } catch (err) { return { ok: false, msg: '分类搜索失败：' + err.message }; }
});

// 3) 路径规划（驾车 drive，返回 XML，含路线点串与距离）
ipcMain.handle('search:route', async (_e, opts) => {
  try {
    const tk = await getTdtKey();
    if (!tk) return { ok: false, msg: '未配置有效的天地图密钥' };
    const postStr = JSON.stringify({ orig: opts.orig, dest: opts.dest, style: String(opts.style || '0') });
    const url = 'https://api.tianditu.gov.cn/drive?postStr=' + encodeURIComponent(postStr) + '&type=search&tk=' + encodeURIComponent(tk);
    const resp = await fetch(url, { headers: TDT_HEADERS });
    const xml = await resp.text();
    const pick = function (tag) { const m = xml.match(new RegExp('<' + tag + '>([\\s\\S]*?)</' + tag + '>')); return m ? m[1].trim() : ''; };
    const routeStr = pick('routelatlon');
    if (!routeStr) return { ok: false, msg: '路径规划未返回路线，请检查起终点' };
    const points = routeStr.split(';').map(function (s) {
      const a = s.split(',').map(Number); return isFinite(a[0]) && isFinite(a[1]) ? { lng: a[0], lat: a[1] } : null;
    }).filter(Boolean);
    return { ok: true, points: points, distance: pick('distance'), duration: pick('duration'), center: pick('center'), scale: pick('scale') };
  } catch (err) { return { ok: false, msg: '路径规划失败：' + err.message }; }
});

// 4) 公交路线（transit?type=busline，返回 JSON）
ipcMain.handle('search:transit', async (_e, opts) => {
  try {
    const tk = await getTdtKey();
    if (!tk) return { ok: false, msg: '未配置有效的天地图密钥' };
    const postStr = JSON.stringify({ startposition: opts.orig, endposition: opts.dest, linetype: String(opts.lineType || '1') });
    const url = 'https://api.tianditu.gov.cn/transit?type=busline&postStr=' + encodeURIComponent(postStr) + '&tk=' + encodeURIComponent(tk);
    const resp = await fetch(url, { headers: TDT_HEADERS });
    const data = await resp.json();
    const codeMap = { 0: '正常', 1: '找不到起点', 2: '找不到终点', 3: '规划失败', 4: '起终点距离过近，建议步行', 5: '起终点距离较近', 6: '输入参数错误' };
    if (data.resultCode !== 0) return { ok: false, msg: '公交规划：' + (codeMap[data.resultCode] || '失败') };
    const lines = [];
    (data.results || []).forEach(function (typeResult) {
      (typeResult.lines || []).forEach(function (line) {
        const pts = [];
        (line.segments || []).forEach(function (seg) {
          (seg.segmentLine || []).forEach(function (sl) {
            if (!sl.linePoint) return;
            sl.linePoint.split(';').forEach(function (s) {
              const a = s.split(',').map(Number);
              if (isFinite(a[0]) && isFinite(a[1])) pts.push({ lng: a[0], lat: a[1] });
            });
          });
        });
        lines.push({ name: line.lineName, points: pts });
      });
    });
    if (!lines.length) return { ok: false, msg: '未找到公交线路' };
    return { ok: true, lines: lines, hasSubway: data.hasSubway };
  } catch (err) { return { ok: false, msg: '公交规划失败：' + err.message }; }
});

// ---- 5) 行政区划服务（天地图 v2/administrative）----
// 支持按行政区名称/行政区划编码查询中心点、级别、下级行政区、WKT 轮廓。
// 轮廓在服务端解析成经纬度环数组，渲染进程直接用 T.Polygon 绘制行政边界。
function parseWktRings(wkt) {
  // MULTIPOLYGON(((lng lat,...),()...),((...))) / POLYGON((...))
  if (!wkt || typeof wkt !== 'string') return [];
  var rings = [];
  var pairs = wkt.match(/-?\d+(?:\.\d+)?\s+-?\d+(?:\.\d+)?/g) || [];
  // 按括号层级切分每个独立的线性环：( x y, x y, ... )
  var ringStrs = wkt.match(/\(([^()]*)\)/g) || [];
  ringStrs.forEach(function (rs) {
    var pts = [];
    var ps = rs.match(/-?\d+(?:\.\d+)?\s+-?\d+(?:\.\d+)?/g) || [];
    ps.forEach(function (p) {
      var ab = p.split(/\s+/);
      var lng = Number(ab[0]), lat = Number(ab[1]);
      if (isFinite(lng) && isFinite(lat)) pts.push([lng, lat]);
    });
    if (pts.length >= 3) rings.push(pts);
  });
  return rings;
}
function normalizeDistrict(d, deep) {
  var out = {
    gb: d.gb || d.adminCode || '', name: d.name || '', level: Number(d.level) || 0,
    center: d.center || null, pgb: d.pgb || ''
  };
  if (d.boundary) out.rings = parseWktRings(d.boundary);
  if (deep && d.children && d.children.length) out.children = d.children.map(function (c) { return normalizeDistrict(c, deep - 1); });
  return out;
}
ipcMain.handle('admin:query', async (_e, opts) => {
  try {
    const tk = await getTdtKey();
    if (!tk) return { ok: false, msg: '未找到可用的天地图密钥：请在「设置 → 天地图密钥」中填入自己的 Key（本版本不内置密钥）' };
    opts = opts || {};
    var keyword = String(opts.keyword || '').trim();
    if (!keyword) return { ok: false, msg: '请输入行政区名称或行政区划编码' };
    var post = {
      keyword: keyword,
      childLevel: String(opts.childLevel == null ? 1 : opts.childLevel),
      extensions: opts.extensions ? 'true' : 'false'
    };
    var url = 'https://api.tianditu.gov.cn/v2/administrative?' +
      'keyword=' + encodeURIComponent(post.keyword) +
      '&childLevel=' + encodeURIComponent(post.childLevel) +
      '&extensions=' + post.extensions +
      '&tk=' + encodeURIComponent(tk);
    // 加超时：别人电脑网络受限时，无超时的 fetch 会一直挂着，界面看起来像「打不开行政区划」
    const ctrl = new AbortController();
    const timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 15000);
    let data;
    try {
      const resp = await fetch(url, { headers: TDT_HEADERS, signal: ctrl.signal });
      data = await resp.json();
    } finally { clearTimeout(timer); }
    if (Number(data.status) !== 200) {
      const m = data.message || '行政区划服务返回异常';
      return { ok: false, msg: m + (/key|密钥|tk/i.test(m) ? '' : '（如持续失败，请检查天地图密钥是否有效、配额是否用完）') };
    }
    var d = data.data || {};
    var districts = (d.district || []).map(function (x) { return normalizeDistrict(x, Number(post.childLevel)); });
    return {
      ok: true,
      districts: districts,
      suggestion: (d.suggestion || []).map(function (s) { return { name: s.name || '', gb: s.gb || '' }; })
    };
  } catch (err) {
    const m = String((err && err.message) || err || '');
    if (/abort/i.test(m)) return { ok: false, msg: '行政区划服务响应超时（15 秒），请检查网络后重试' };
    return { ok: false, msg: '行政区查询失败：' + m };
  }
});

// ---- 6) 天地图密钥管理：告诉界面当前生效的是哪一份密钥，并支持测试待保存的密钥 ----
function maskTk(tk) {
  const s = String(tk || '');
  if (!s) return '';
  return s.length <= 10 ? (s.slice(0, 2) + '****') : (s.slice(0, 4) + '****' + s.slice(-4));
}
ipcMain.handle('key:info', async () => {
  const candidates = [
    { p: path.join(app.getPath('userData'), 'config.json'), source: 'user' },
    { p: path.join(__dirname, 'config.json'), source: 'app' },
    { p: path.join(__dirname, 'config.example.json'), source: 'example' },
  ];
  for (const c of candidates) {
    try {
      const tk = pickTdtKey(JSON.parse(await fs.readFile(c.p, 'utf8')));
      if (tk) return { ok: true, source: c.source, masked: maskTk(tk), length: tk.length };
    } catch (e) { /* 继续下一个候选 */ }
  }
  return { ok: false, source: 'none', masked: '', length: 0 };
});
// 测试一个尚未保存的密钥：底图瓦片 + 行政区划接口各打一次，分别反馈
ipcMain.handle('key:test', async (_e, tk) => {
  const key = String(tk || '').trim();
  if (!key || key.indexOf('占位符') >= 0 || key.length < 16) {
    return { ok: false, tile: false, api: false, msg: '密钥格式不对：应为本平台生成的 32 位字符' };
  }
  const out = { ok: false, tile: false, api: false, msg: '' };
  const withTimeout = async (url, ms) => {
    const ctrl = new AbortController();
    const timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, ms);
    try { return await fetch(url, { headers: TDT_HEADERS, signal: ctrl.signal }); }
    finally { clearTimeout(timer); }
  };
  // 1) 底图瓦片：能拉到一张 1 级小图就说明底图权限正常
  try {
    const url = 'https://t0.tianditu.gov.cn/vec_w/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0' +
      '&LAYER=vec&STYLE=default&TILEMATRIXSET=w&FORMAT=tiles&TILEMATRIX=1&TILEROW=0&TILECOL=0' +
      '&tk=' + encodeURIComponent(key);
    const resp = await withTimeout(url, 10000);
    const buf = await resp.arrayBuffer();
    const ct = String(resp.headers.get('content-type') || '');
    out.tile = resp.ok && buf.byteLength > 100 && !/json|text\/html/i.test(ct);
    if (!out.tile) {
      // 被拒时天地图会返回 {"msg":"非法key","code":301001} 之类的 JSON，把原文带给用户
      let detail = '';
      if (/json/i.test(ct)) {
        try { const j = JSON.parse(new TextDecoder('utf-8').decode(buf)); detail = j.msg || j.message || ''; } catch (e) {}
      }
      out.msg = '底图瓦片请求被拒绝（HTTP ' + resp.status + (detail ? '：' + detail : '') + '）';
    }
  } catch (e) {
    out.msg = '底图瓦片请求失败：' + String((e && e.message) || e);
  }
  // 2) 行政区划接口：搜索 / 路径规划等用的是这套服务权限
  try {
    const url = 'https://api.tianditu.gov.cn/v2/administrative?keyword=156000000&childLevel=0&extensions=false' +
      '&tk=' + encodeURIComponent(key);
    const resp = await withTimeout(url, 10000);
    const data = await resp.json();
    out.api = Number(data.status) === 200;
    if (!out.api && !out.msg) out.msg = (data.message || data.msg || '服务接口返回异常');
  } catch (e) {
    if (!out.msg) out.msg = '服务接口请求失败：' + String((e && e.message) || e);
  }
  out.ok = out.tile && out.api;
  if (out.ok) out.msg = '连接正常：底图与服务接口均可用';
  else if (out.tile && !out.api) out.msg = (out.msg || '服务接口不可用') + '（底图仍可正常显示）';
  else if (!out.tile && out.api) out.msg = '底图瓦片请求失败，但服务接口可用：' + out.msg;
  return out;
});
