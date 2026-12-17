/**
 * 生成 MobileMap 差量升级包 + version.json
 *
 * 用法：
 *   node tools/make-update-patch.js --version 1.1.0 --notes "修复标注；新增测试报告图层"
 *   node tools/make-update-patch.js --version 1.1.0 --server D:\update-server --include data,templates
 *
 * 默认只打包程序代码（main/preload/updater/package.json/config.example.json/src/tools），
 * 不包含 Electron 运行时、config.json、update.json、用户数据。
 * update.json 是本机升级地址配置，升级包禁止覆盖；需要随版本更新数据或依赖时用 --include 追加。
 */
'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const SRC = path.resolve(__dirname, '..');
const OUT_ROOT = path.resolve(SRC, '..');
const TAR = 'C:\\Windows\\System32\\tar.exe';

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : def;
}

const PKG = JSON.parse(fs.readFileSync(path.join(SRC, 'package.json'), 'utf8'));
const VERSION = String(arg('version', PKG.version || '0.0.0'));
const NOTES = String(arg('notes', '程序功能更新与问题修复'));
const SERVER_ROOT = path.resolve(arg('server', path.join(OUT_ROOT, 'update-server')));
const UPDATE_DIR = path.join(SERVER_ROOT, 'updates');
const STAGE = path.join(OUT_ROOT, '.update-patch-stage');
const ZIP_PATH = path.join(UPDATE_DIR, 'patch-' + VERSION + '.zip');
const VERSION_FILE = path.join(UPDATE_DIR, 'version.json');

const CORE_FILES = [
  'main.js', 'preload.js', 'updater.js', 'package.json', 'config.example.json',
];
const CORE_DIRS = ['src', 'tools'];
const TEXT_EXT = ['.js', '.json', '.html', '.htm', '.css', '.txt', '.bat', '.md', '.py', '.csv', '.geojson', '.kml', '.cfg', '.ini'];

function log(m) { console.log('[make-patch] ' + m); }
function fail(m) { console.error('[make-patch][ERROR] ' + m); process.exit(1); }

function filterCopy(src, dest) {
  const base = path.basename(src);
  if (base === 'config.json' || base === '__pycache__' || base === '.git') return false;
  if (src.indexOf(path.join(SRC, '.build-stage')) === 0) return false;
  if (src.indexOf(path.join(SRC, '.update-patch-stage')) === 0) return false;
  return true;
}

function collectSecrets() {
  const files = [
    path.join(SRC, 'config.json'),
    path.join(process.env.APPDATA || '', 'geomapper-desktop', 'config.json'),
  ];
  const secrets = new Set();
  const looksLikeKey = (s) => s.length >= 20 && /^[A-Za-z0-9_\-]+$/.test(s);
  for (const f of files) {
    let cfg;
    try { cfg = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { continue; }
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

function scanForSecrets(dir, secrets) {
  const hits = [];
  (function walk(d) {
    for (const name of fs.readdirSync(d)) {
      const abs = path.join(d, name);
      const st = fs.statSync(abs);
      if (st.isDirectory()) { walk(abs); continue; }
      if (TEXT_EXT.indexOf(path.extname(name).toLowerCase()) < 0) continue;
      if (st.size > 8 * 1024 * 1024) continue;
      let text;
      try { text = fs.readFileSync(abs, 'utf8'); } catch (e) { continue; }
      for (const s of secrets) if (text.indexOf(s) >= 0) hits.push(path.relative(dir, abs));
    }
  })(dir);
  return Array.from(new Set(hits));
}

function sha256File(file) {
  return new Promise(function (resolve, reject) {
    const h = crypto.createHash('sha256');
    const st = fs.createReadStream(file);
    st.on('data', function (c) { h.update(c); });
    st.on('error', reject);
    st.on('end', function () { resolve(h.digest('hex')); });
  });
}

async function main() {
  if (!/^\d+\.\d+\.\d+/.test(VERSION)) fail('版本号格式不正确：' + VERSION + '（应为 x.y.z）');
  if (!fs.existsSync(TAR)) fail('找不到系统 tar.exe，无法压缩升级包');
  log('源码目录: ' + SRC);
  log('目标版本: ' + VERSION);
  log('服务器目录: ' + SERVER_ROOT);

  await fsp.rm(STAGE, { recursive: true, force: true });
  await fsp.mkdir(STAGE, { recursive: true });
  await fsp.mkdir(UPDATE_DIR, { recursive: true });

  for (const f of CORE_FILES) {
    const s = path.join(SRC, f);
    if (!fs.existsSync(s)) continue;
    await fsp.copyFile(s, path.join(STAGE, f));
  }
  for (const d of CORE_DIRS) {
    const s = path.join(SRC, d);
    if (!fs.existsSync(s)) continue;
    fs.cpSync(s, path.join(STAGE, d), { recursive: true, filter: filterCopy });
  }

  const includes = String(arg('include', '')).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  for (const rel of includes) {
    const s = path.resolve(SRC, rel);
    const r = path.relative(SRC, s);
    if (!r || r.startsWith('..') || path.isAbsolute(r)) fail('不安全的 --include 路径：' + rel);
    if (!fs.existsSync(s)) { log('跳过不存在的 include：' + rel); continue; }
    const dest = path.join(STAGE, r);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    if (fs.statSync(s).isDirectory()) fs.cpSync(s, dest, { recursive: true, filter: filterCopy });
    else await fsp.copyFile(s, dest);
    log('已追加：' + r);
  }

  // 关键：差量包里的 package.json 必须写成目标版本，
  // 否则升级后 currentVersion() 仍是旧版，重启后会反复提示同一更新。
  const stagedPkgPath = path.join(STAGE, 'package.json');
  if (fs.existsSync(stagedPkgPath)) {
    const stagedPkg = JSON.parse(await fsp.readFile(stagedPkgPath, 'utf8'));
    stagedPkg.version = VERSION;
    await fsp.writeFile(stagedPkgPath, JSON.stringify(stagedPkg, null, 2) + '\n', 'utf8');
  }

  const secrets = collectSecrets();
  const hits = scanForSecrets(STAGE, secrets);
  if (hits.length) fail('升级包中发现疑似真实 Key，已中止：' + hits.join(', '));

  log('压缩升级包…');
  await fsp.rm(ZIP_PATH, { force: true });
  // 不能用 "-C STAGE ."：tar 会写入 "./" 根目录条目，extract-zip 会把它判为越界路径。
  const entries = fs.readdirSync(STAGE);
  if (!entries.length) fail('差量包为空，没有可升级的文件');
  execFileSync(TAR, ['-a', '-cf', ZIP_PATH, '-C', STAGE].concat(entries), { stdio: 'inherit' });

  const sha = await sha256File(ZIP_PATH);
  const size = fs.statSync(ZIP_PATH).size;
  const manifest = {
    version: VERSION,
    url: './patch-' + VERSION + '.zip',
    sha256: sha,
    size: size,
    notes: NOTES,
    date: new Date().toISOString().slice(0, 10),
  };
  await fsp.writeFile(VERSION_FILE, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  await fsp.writeFile(path.join(SERVER_ROOT, 'version.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  await fsp.rm(STAGE, { recursive: true, force: true });
  log('完成');
  log('升级包：' + ZIP_PATH + '（' + (size / 1024).toFixed(1) + ' KB）');
  log('版本清单：' + VERSION_FILE);
  log('sha256：' + sha);
  log('提示：把 version.json 的 versionUrl 配置为 http://服务器IP/updates/version.json');
}

main().catch(function (e) { fail(e && e.stack ? e.stack : String(e)); });
