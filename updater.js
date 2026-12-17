/**
 * MobileMap 自动升级（主进程专用）
 *
 * 设计边界：
 * 1. 只替换 resources/app 下的程序文件，不替换正在运行的 exe；
 * 2. 差量包必须带 sha256，下载后先校验再解压；
 * 3. 解压前逐条检查 zip 路径，禁止 ../、绝对路径、config.json；
 * 4. 覆盖前逐文件备份，任何一步失败都回滚；
 * 5. 重启成功后自动清理备份和暂存目录。
 */
'use strict';

const { app, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const crypto = require('crypto');
const semver = require('semver');
const extract = require('extract-zip');

const APP_DIR = app.getAppPath();
const APP_UPDATE_CONFIG = path.join(APP_DIR, 'update.json');
const PACKAGE_JSON = path.join(APP_DIR, 'package.json');
const STATUS_NAME = 'updater-applied.json';

let applying = false;

function updaterRoot() {
  return path.join(app.getPath('userData'), 'updates');
}
function tmpRoot() {
  return path.join(updaterRoot(), 'tmp');
}
function statusPath() {
  return path.join(app.getPath('userData'), STATUS_NAME);
}

async function readJson(file) {
  try {
    const text = await fsp.readFile(file, 'utf8');
    const obj = JSON.parse(text);
    return obj && typeof obj === 'object' ? obj : {};
  } catch (e) {
    return {};
  }
}

async function getConfig() {
  const base = await readJson(APP_UPDATE_CONFIG);
  const user = await readJson(path.join(app.getPath('userData'), 'update.json'));
  return Object.assign({ enabled: true, checkOnStart: true, versionUrl: '' }, base, user);
}

function cleanVersion(v) {
  const s = String(v == null ? '' : v).trim().replace(/^v/i, '');
  return semver.valid(s) ? s : null;
}

function currentVersion() {
  try {
    return cleanVersion(JSON.parse(fs.readFileSync(PACKAGE_JSON, 'utf8')).version) || '0.0.0';
  } catch (e) {
    return '0.0.0';
  }
}

function isHttpUrl(s) {
  try {
    const u = new URL(String(s || ''));
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch (e) {
    return false;
  }
}

function resolveUrl(raw, base) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    return new URL(s, base).href;
  } catch (e) {
    return s;
  }
}

async function fetchJson(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, timeoutMs || 8000);
  try {
    const resp = await fetch(url, {
      method: 'GET',
      headers: { 'Cache-Control': 'no-cache', 'Accept': 'application/json' },
      redirect: 'follow',
      signal: ctrl.signal,
    });
    const text = await resp.text();
    if (!resp.ok) throw new Error('服务器返回 HTTP ' + resp.status);
    if (text.length > 1024 * 1024) throw new Error('版本清单过大');
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
}

async function getManifest() {
  const cfg = await getConfig();
  if (!cfg.enabled) return { ok: false, enabled: false, reason: '自动升级未启用' };
  const versionUrl = String(cfg.versionUrl || '').trim();
  if (!versionUrl) return { ok: false, enabled: true, reason: '未配置升级地址' };
  if (!isHttpUrl(versionUrl)) return { ok: false, enabled: true, msg: '升级地址必须是 http/https URL' };

  let raw;
  try {
    raw = await fetchJson(versionUrl, 8000);
  } catch (e) {
    return { ok: false, enabled: true, msg: '读取版本清单失败：' + String((e && e.message) || e) };
  }

  const latest = cleanVersion(raw.version);
  if (!latest) return { ok: false, enabled: true, msg: '版本清单里的 version 不是合法版本号' };

  const cur = currentVersion();
  const minVersion = cleanVersion(raw.minVersion);
  if (minVersion && semver.lt(cur, minVersion)) {
    return { ok: false, enabled: true, msg: '当前版本过低，请手动升级到 ' + minVersion + ' 后再使用自动升级' };
  }

  const rawUrl = String(raw.url || '').trim();
  if (!rawUrl) return { ok: false, enabled: true, msg: '版本清单缺少下载地址 url' };
  const downloadUrl = resolveUrl(rawUrl, versionUrl);
  if (!isHttpUrl(downloadUrl)) return { ok: false, enabled: true, msg: '升级包地址不是合法 http/https URL' };

  const sha = String(raw.sha256 || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(sha)) return { ok: false, enabled: true, msg: '版本清单缺少合法的 64 位 sha256' };

  const size = Number(raw.size);
  if (!Number.isFinite(size) || size <= 0) return { ok: false, enabled: true, msg: '版本清单里的 size 不正确' };

  const available = semver.gt(latest, cur);
  return {
    ok: true,
    enabled: true,
    available: available,
    currentVersion: cur,
    latestVersion: latest,
    versionUrl: versionUrl,
    downloadUrl: downloadUrl,
    sha256: sha,
    size: size,
    notes: String(raw.notes || ''),
    date: String(raw.date || ''),
  };
}

async function downloadFile(url, dest, expectedSize) {
  const ctrl = new AbortController();
  const timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 180000);
  let reader = null;
  let fh = null;
  try {
    const resp = await fetch(url, { method: 'GET', redirect: 'follow', signal: ctrl.signal });
    if (!resp.ok) throw new Error('下载升级包失败：HTTP ' + resp.status);
    if (!resp.body) throw new Error('服务器没有返回文件内容');
    reader = resp.body.getReader();
    const hash = crypto.createHash('sha256');
    let received = 0;
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    fh = await fsp.open(dest, 'w');
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const buf = Buffer.from(chunk.value);
      received += buf.length;
      if (expectedSize && received > expectedSize) throw new Error('升级包实际大小超过版本清单声明的大小');
      hash.update(buf);
      await fh.write(buf);
    }
    await fh.close();
    fh = null;
    if (expectedSize && received !== expectedSize) throw new Error('升级包大小不符：期望 ' + expectedSize + '，实际 ' + received);
    return { sha256: hash.digest('hex'), size: received };
  } catch (e) {
    if (reader) { try { await reader.cancel(); } catch (e2) {} }
    if (fh) { try { await fh.close(); } catch (e2) {} }
    await fsp.rm(dest, { force: true }).catch(function () {});
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function validateZipEntry(name) {
  let n = String(name || '').replace(/\\/g, '/');
  n = path.posix.normalize(n).replace(/^\.\//, '');
  if (!n || n === '.') return;
  if (/^[A-Za-z]:/.test(n) || n.startsWith('/')) throw new Error('升级包包含绝对路径：' + name);
  const parts = n.split('/');
  if (parts.some(function (p) { return p === '..'; })) throw new Error('升级包包含越界路径：' + name);
  const base = parts[parts.length - 1].toLowerCase();
  if (base === 'config.json' || base === 'update.json' || base === '.env' || base === STATUS_NAME) {
    throw new Error('升级包包含禁止覆盖的本地配置：' + name);
  }
}

async function collectFiles(root) {
  const out = [];
  async function walk(dir) {
    for (const name of await fsp.readdir(dir)) {
      const full = path.join(dir, name);
      const st = await fsp.lstat(full);
      if (st.isSymbolicLink()) throw new Error('升级包包含符号链接，已拒绝：' + name);
      if (st.isDirectory()) await walk(full);
      else if (st.isFile()) out.push(path.relative(root, full).split(path.sep).join('/'));
    }
  }
  await walk(root);
  return out;
}

function assertInside(root, target) {
  const rel = path.relative(root, target);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('目标路径越过程序目录：' + target);
}

async function exists(p) {
  try { await fsp.access(p); return true; } catch (e) { return false; }
}

async function applyFiles(stageDir, version) {
  const files = await collectFiles(stageDir);
  if (!files.length) throw new Error('升级包为空');
  for (const rel of files) validateZipEntry(rel);

  const backupDir = path.join(updaterRoot(), 'backup-' + version);
  await fsp.rm(backupDir, { recursive: true, force: true });
  await fsp.mkdir(backupDir, { recursive: true });

  const existed = new Set();
  const missing = new Set();
  try {
    for (const rel of files) {
      const src = path.join(stageDir, rel);
      const target = path.join(APP_DIR, rel);
      assertInside(APP_DIR, target);
      const backed = path.join(backupDir, rel);
      await fsp.mkdir(path.dirname(target), { recursive: true });
      await fsp.mkdir(path.dirname(backed), { recursive: true });
      if (await exists(target)) {
        await fsp.copyFile(target, backed);
        existed.add(rel);
      } else {
        missing.add(rel);
      }
      await fsp.copyFile(src, target);
    }
  } catch (e) {
    // 逐项回滚：原来存在的恢复原文件，原来不存在的删掉
    for (const rel of files.slice().reverse()) {
      const target = path.join(APP_DIR, rel);
      try {
        if (existed.has(rel)) await fsp.copyFile(path.join(backupDir, rel), target);
        else if (missing.has(rel)) await fsp.rm(target, { force: true });
      } catch (e2) { /* 保留主错误信息，backupDir 仍可人工恢复 */ }
    }
    throw new Error('覆盖文件失败，已回滚：' + String((e && e.message) || e) + '；备份目录：' + backupDir);
  }

  const status = {
    version: version,
    appliedAt: new Date().toISOString(),
    fileCount: files.length,
    backupDir: backupDir,
  };
  await fsp.writeFile(statusPath(), JSON.stringify(status, null, 2), 'utf8');
  return { files: files.length, backupDir: backupDir };
}

async function cleanupAfterRestart() {
  try {
    const st = await readJson(statusPath());
    if (!st || !st.version) return;
    const applied = cleanVersion(st.version);
    const cur = currentVersion();
    if (applied && cur && semver.eq(applied, cur)) {
      if (st.backupDir) await fsp.rm(st.backupDir, { recursive: true, force: true });
      await fsp.rm(tmpRoot(), { recursive: true, force: true });
      await fsp.rm(statusPath(), { force: true });
    }
  } catch (e) { /* 清理失败不影响启动 */ }
}

function registerUpdaterIpc() {
  ipcMain.handle('update:check', async function () {
    return getManifest();
  });

  ipcMain.handle('update:apply', async function () {
    if (applying) return { ok: false, msg: '已有升级任务正在执行' };
    applying = true;
    try {
      const m = await getManifest();
      if (!m.ok) return { ok: false, msg: m.msg || m.reason || '无法获取升级信息' };
      if (!m.available) return { ok: false, msg: '当前已是最新版本' };

      const version = m.latestVersion;
      const zipPath = path.join(tmpRoot(), 'patch-' + version + '.zip');
      const stageDir = path.join(tmpRoot(), 'stage-' + version);
      await fsp.mkdir(tmpRoot(), { recursive: true });
      await fsp.rm(stageDir, { recursive: true, force: true });
      await fsp.mkdir(stageDir, { recursive: true });

      const got = await downloadFile(m.downloadUrl, zipPath, m.size);
      if (got.sha256 !== m.sha256) throw new Error('sha256 校验失败，升级包可能被篡改或下载不完整');
      await fsp.rm(stageDir, { recursive: true, force: true });
      await fsp.mkdir(stageDir, { recursive: true });
      try {
        await extract(zipPath, { dir: stageDir, onEntry: function (entry) { validateZipEntry(entry.fileName); } });
      } catch (e) {
        throw new Error('解压升级包失败：' + String((e && e.message) || e));
      }

      const applied = await applyFiles(stageDir, version);
      return {
        ok: true,
        needRestart: true,
        version: version,
        fromVersion: m.currentVersion,
        fileCount: applied.files,
      };
    } catch (e) {
      return { ok: false, msg: String((e && e.message) || e) };
    } finally {
      applying = false;
    }
  });

  ipcMain.handle('update:restart', async function () {
    setTimeout(function () {
      try {
        app.relaunch();
        app.exit(0);
      } catch (e) { /* 退出前无需处理 */ }
    }, 300);
    return { ok: true };
  });

  app.whenReady().then(cleanupAfterRestart);
}

module.exports = { registerUpdaterIpc };
