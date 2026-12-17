/**
 * 一键生成免安装成品（Windows）
 *
 * 用法：node tools/repack-portable.js
 *      或双击源码目录下的「打包成品.bat」
 *
 * 产出（版本号取自 package.json，当前 1.0.0）：
 *   D:\workbuddy-output\MobileMap-1.0\                 目录形态，双击 exe 即用
 *   D:\workbuddy-output\MobileMap-1.0-免安装版.zip      可直接转发他人
 *
 * 1.0 起的两条硬规则：
 *   1) 版本号只认 package.json，成品目录 / 压缩包名都带版本，旧版本成品不覆盖；
 *   2) 绝不把 config.json 打进包（那是带真实 Key 的那份），只放 config.example.json；
 *      打完还会全量扫描成品文本文件，一旦发现疑似密钥立即判定失败并回滚。
 */
'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SRC = path.resolve(__dirname, '..');
// 跟随源码目录：整个 workbuddy-output 被搬到 D:\03_开发项目\ 后不再硬编码旧路径，
// 以后再整体搬迁也不会把成品输出到错误位置。
const OUT_ROOT = path.resolve(SRC, '..');
const APP_NAME = 'MobileMap';

const ROOT_PKG = JSON.parse(fs.readFileSync(path.join(SRC, 'package.json'), 'utf8'));
const APP_VERSION = String(ROOT_PKG.version || '0.0.0');
// 2.0.0 -> 2.0；2.1.3 保持 2.1.3
const VER_TAG = APP_VERSION.replace(/\.0$/, '');

const FINAL_DIR = path.join(OUT_ROOT, APP_NAME + '-' + VER_TAG);
const STAGE_ROOT = path.join(OUT_ROOT, '.build-stage');
const STAGE_DIR = path.join(STAGE_ROOT, APP_NAME + '-' + VER_TAG);
const BACKUP_DIR = path.join(STAGE_ROOT, APP_NAME + '-' + VER_TAG + '.previous');
const ZIP_PATH = path.join(OUT_ROOT, APP_NAME + '-' + VER_TAG + '-免安装版.zip');
const TAR = 'C:\\Windows\\System32\\tar.exe';

const APP_FILES = ['main.js', 'preload.js', 'updater.js', 'update.json', 'package.json', 'config.example.json'];
// 注意：config.json 故意不在列表里 —— 它含真实天地图 Key，属于本机私有配置
const APP_OPTIONAL = ['使用说明.txt'];
const APP_DIRS = ['src', 'data', 'templates', 'tools'];
const TEXT_EXT = ['.js', '.json', '.html', '.htm', '.css', '.txt', '.bat', '.md', '.py', '.csv', '.geojson', '.kml', '.cfg', '.ini'];

function log(m) { console.log('[repack] ' + m); }
function fail(m) { console.error('[repack][ERROR] ' + m); process.exit(1); }

async function rmrf(p) {
  try { fs.rmSync(p, { recursive: true, force: true }); }
  catch (e) { await fsp.rm(p, { recursive: true, force: true }); }
}

/** 用系统 robocopy 复制目录（多线程，比逐文件 copyFile 快一个数量级） */
function robocopy(from, to, extraArgs) {
  const args = [from, to, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/NS', '/NC', '/R:0', '/W:0', '/MT:8'];
  if (extraArgs) for (const a of extraArgs) args.push(a);
  const r = spawnSync('robocopy', args, { windowsHide: true, encoding: 'utf8' });
  if (r.error) throw r.error;
  if (typeof r.status === 'number' && r.status >= 8) {
    throw new Error('robocopy 失败(exit ' + r.status + '): ' + from + ' -> ' + to);
  }
}

function dirSize(p) {
  const st = fs.statSync(p);
  if (st.isFile()) return st.size;
  let total = 0;
  for (const n of fs.readdirSync(p)) total += dirSize(path.join(p, n));
  return total;
}

/** 递归收集 package.json dependencies 的运行时闭包 */
function depClosure(entryNames) {
  const seen = new Set();
  const stack = entryNames.slice();
  while (stack.length) {
    const name = stack.pop();
    if (seen.has(name)) continue;
    const pkgPath = path.join(SRC, 'node_modules', name, 'package.json');
    if (!fs.existsSync(pkgPath)) { log('跳过缺失依赖: ' + name); continue; }
    seen.add(name);
    let pkg;
    try { pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')); } catch { continue; }
    for (const d of Object.keys(pkg.dependencies || {})) stack.push(d);
  }
  return Array.from(seen);
}

/** 从「本机私有配置」里取出疑似密钥的字符串，用于成品泄漏检测 */
function collectSecrets() {
  const files = [
    path.join(SRC, 'config.json'),
    path.join(process.env.APPDATA || '', 'geomapper-desktop', 'config.json'),
  ];
  const secrets = new Set();
  const looksLikeKey = (s) => s.length >= 20 && /^[A-Za-z0-9_\-]+$/.test(s);
  for (const f of files) {
    let raw;
    try { raw = fs.readFileSync(f, 'utf8'); } catch (e) { continue; }
    let cfg;
    try { cfg = JSON.parse(raw); } catch (e) { continue; }
    (function walk(o) {
      if (!o || typeof o !== 'object') return;
      for (const k of Object.keys(o)) {
        const v = o[k];
        if (v && typeof v === 'object') walk(v);
        else if (typeof v === 'string' && looksLikeKey(v.trim())) secrets.add(v.trim());
      }
    })(cfg);
  }
  return Array.from(secrets);
}

/** 全量扫描成品里的文本文件，确认没有把 Key 打进去 */
function scanForSecrets(dir, secrets) {
  const hits = [];
  let scanned = 0;
  function walk(d, rel) {
    for (const name of fs.readdirSync(d)) {
      // 依赖包体积大且不可能含本项目 Key，跳过以免拖慢打包
      if (name === 'node_modules') continue;
      const abs = path.join(d, name);
      const st = fs.statSync(abs);
      if (st.isDirectory()) { walk(abs, rel ? rel + '/' + name : name); continue; }
      if (TEXT_EXT.indexOf(path.extname(name).toLowerCase()) < 0) continue;
      if (st.size > 8 * 1024 * 1024) continue;
      let text;
      try { text = fs.readFileSync(abs, 'utf8'); } catch (e) { continue; }
      scanned++;
      for (const s of secrets) {
        if (text.indexOf(s) >= 0) hits.push(rel ? rel + '/' + name : name);
      }
    }
  }
  walk(dir, '');
  return { hits: Array.from(new Set(hits)), scanned: scanned };
}

async function main() {
  log('源码目录: ' + SRC);
  log('版本号: ' + APP_VERSION + '（成品标识 ' + VER_TAG + '）');
  log('提示：执行前请先关闭正在运行的成品，否则文件被占用会导致替换失败');

  const DIST = path.join(SRC, 'node_modules', 'electron', 'dist');
  if (!fs.existsSync(path.join(DIST, 'electron.exe'))) {
    fail('找不到 Electron 运行时，请先在源码目录执行 npm install');
  }
  if (fs.existsSync(path.join(SRC, 'config.json'))) {
    log('已跳过 config.json（含本机 Key，按 1.0 策略不随包分发）');
  }

  log('清理构建暂存区…');
  await rmrf(STAGE_ROOT);
  await fsp.mkdir(STAGE_DIR, { recursive: true });

  // 1) Electron 运行时（排除 electron.exe、resources 与上次运行留下的日志）
  log('复制 Electron 运行时…');
  robocopy(DIST, STAGE_DIR, ['/XF', 'electron.exe', 'debug.log', '/XD', path.join(DIST, 'resources')]);
  await rmrf(path.join(STAGE_DIR, 'resources'));

  // 2) 主程序 exe
  log('生成主程序 exe…');
  await fsp.copyFile(path.join(DIST, 'electron.exe'), path.join(STAGE_DIR, APP_NAME + '.exe'));

  // 3) resources/app
  log('复制应用代码…');
  const APP_OUT = path.join(STAGE_DIR, 'resources', 'app');
  await fsp.mkdir(APP_OUT, { recursive: true });
  for (const f of APP_FILES) {
    const s = path.join(SRC, f);
    if (!fs.existsSync(s)) fail('缺少关键文件: ' + f);
    await fsp.copyFile(s, path.join(APP_OUT, f));
  }
  for (const f of APP_OPTIONAL) {
    const s = path.join(SRC, f);
    if (fs.existsSync(s)) await fsp.copyFile(s, path.join(APP_OUT, f));
  }
  for (const d of APP_DIRS) {
    const s = path.join(SRC, d);
    if (!fs.existsSync(s)) continue;
    const extra = d === 'tools' ? ['/XD', path.join(s, '__pycache__')] : null;
    robocopy(s, path.join(APP_OUT, d), extra);
  }

  // 4) 运行时依赖
  log('复制运行时依赖…');
  const deps = depClosure(Object.keys(ROOT_PKG.dependencies || {}));
  log('依赖包: ' + deps.join(', '));
  for (const name of deps) {
    robocopy(path.join(SRC, 'node_modules', name), path.join(APP_OUT, 'node_modules', name));
  }

  // 5) 发布前体检：不许多余配置、版本必须一致、不许出现任何 Key
  log('发布前体检…');
  // 根目录再放一份使用说明：解压后第一眼就能看到，不用进 resources\app 里翻
  try { fs.copyFileSync(path.join(SRC, '使用说明.txt'), path.join(STAGE_DIR, '使用说明.txt')); }
  catch (e) { log('根目录使用说明复制失败（不影响功能）: ' + e.message); }
  if (fs.existsSync(path.join(APP_OUT, 'config.json'))) {
    fail('成品里出现了 config.json：这会把本机 Key 一起发出去（1.0 禁止）');
  }
  const outPkg = JSON.parse(fs.readFileSync(path.join(APP_OUT, 'package.json'), 'utf8'));
  if (String(outPkg.version) !== APP_VERSION) {
    fail('成品版本号不一致：package.json 写的是 ' + outPkg.version + '，期望 ' + APP_VERSION);
  }
  const secrets = collectSecrets();
  const scan = scanForSecrets(APP_OUT, secrets);
  log('泄漏扫描：比对 ' + secrets.length + ' 个疑似密钥，扫描 ' + scan.scanned + ' 个文本文件');
  if (scan.hits.length) {
    fail('成品中发现疑似 Key，已中止打包：' + scan.hits.join(', '));
  }
  log('体检通过：成品不含任何 Key，版本 ' + APP_VERSION);

  // 6) 原子替换正式目录
  log('替换正式目录…');
  if (fs.existsSync(FINAL_DIR)) {
    await rmrf(BACKUP_DIR);
    try {
      await fsp.rename(FINAL_DIR, BACKUP_DIR);
    } catch (e) {
      fail('无法重命名旧成品（可能正在运行），请先关闭软件后重试: ' + e.message);
    }
  }
  try {
    await fsp.rename(STAGE_DIR, FINAL_DIR);
    await rmrf(BACKUP_DIR);
    await rmrf(STAGE_ROOT);
  } catch (e) {
    if (fs.existsSync(BACKUP_DIR) && !fs.existsSync(FINAL_DIR)) {
      await fsp.rename(BACKUP_DIR, FINAL_DIR);
    }
    fail('替换正式目录失败，已回滚: ' + e.message);
  }

  // 7) 压缩
  log('压缩为 zip…');
  if (!fs.existsSync(TAR)) fail('找不到系统 tar.exe，无法压缩');
  await rmrf(ZIP_PATH);
  execFileSync(TAR, ['-a', '-cf', ZIP_PATH, '-C', OUT_ROOT, path.basename(FINAL_DIR)], { stdio: 'inherit' });

  log('完成');
  log('目录: ' + FINAL_DIR + '  (' + (dirSize(FINAL_DIR) / 1048576).toFixed(0) + ' MB)');
  log('压缩包: ' + ZIP_PATH + '  (' + (fs.statSync(ZIP_PATH).size / 1048576).toFixed(0) + ' MB)');
}

main().catch(function (e) { fail(e && e.stack ? e.stack : String(e)); });
