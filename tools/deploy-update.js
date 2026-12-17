/**
 * 一键发布升级包到服务器（通过 SSH 密钥免密）
 *
 * 用法：
 *   node tools/deploy-update.js
 *
 * 做三件事：
 *   1. 上传 version.json + patch-*.zip 到服务器 /opt/mobilemap-update/updates/
 *   2. （可选）上传完整安装包到 downloads/ —— 用 --full 参数
 *   3. 验证服务器上的清单能正常访问
 *
 * 部署目标与私钥通过环境变量 MOBILEMAP_DEPLOY_HOST / MOBILEMAP_DEPLOY_KEY 指定。
 */
'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');

const SERVER = process.env.MOBILEMAP_DEPLOY_HOST || '';
const KEY = process.env.MOBILEMAP_DEPLOY_KEY || path.join(os.homedir(), '.ssh', 'id_ed25519');
const OUT_ROOT = path.resolve(__dirname, '..', '..'); // 项目根目录
const UPDATE_DIR = path.join(OUT_ROOT, 'update-server', 'updates');
const REMOTE_UPDATES = '/opt/mobilemap-update/updates';
const REMOTE_DOWNLOADS = '/opt/mobilemap-update/downloads';

const SSH_BASE = ['-i', KEY, '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=no', '-o', 'ConnectTimeout=15'];
const NOISE = /post-quantum|store now|may need to be upgraded|WARNING:/;

function run(cmd, args) {
  try {
    const out = execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true, out: String(out).split(/\r?\n/).filter(l => l && !NOISE.test(l)).join('\n') };
  } catch (e) {
    const out = String((e.stdout || '') + (e.stderr || '')).split(/\r?\n/).filter(l => l && !NOISE.test(l)).join('\n');
    return { ok: false, out: out || String(e.message) };
  }
}

function ssh(remoteCmd) {
  return run('ssh', SSH_BASE.concat([SERVER, remoteCmd]));
}

function scp(local, remote) {
  return run('scp', SSH_BASE.concat([local, SERVER + ':' + remote]));
}

function main() {
  if (!SERVER) {
    console.error('[deploy] 请先设置环境变量 MOBILEMAP_DEPLOY_HOST（格式 user@host）');
    process.exit(1);
  }
  if (!fs.existsSync(KEY)) {
    console.error('[deploy] 找不到部署私钥: ' + KEY);
    process.exit(1);
  }

  // 1) 连通性检查
  let r = ssh('echo SSH_OK');
  if (!r.ok || !/SSH_OK/.test(r.out)) {
    console.error('[deploy] SSH 连接失败:\n' + r.out);
    process.exit(1);
  }
  console.log('[deploy] SSH 连接正常');

  // 2) 找版本清单和差量包
  const manifestPath = path.join(UPDATE_DIR, 'version.json');
  if (!fs.existsSync(manifestPath)) {
    console.error('[deploy] 缺少 version.json，请先运行 make-update-patch.js');
    process.exit(1);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const patchName = path.basename(String(manifest.url || '')) || ('patch-' + manifest.version + '.zip');
  const patchPath = path.join(UPDATE_DIR, patchName);
  if (!fs.existsSync(patchPath)) {
    console.error('[deploy] 缺少差量包: ' + patchPath);
    process.exit(1);
  }

  // 3) 上传升级文件
  r = scp(manifestPath, REMOTE_UPDATES + '/version.json');
  if (!r.ok) { console.error('[deploy] version.json 上传失败:\n' + r.out); process.exit(1); }
  console.log('[deploy] version.json 已上传');

  r = scp(patchPath, REMOTE_UPDATES + '/' + patchName);
  if (!r.ok) { console.error('[deploy] 差量包上传失败:\n' + r.out); process.exit(1); }
  console.log('[deploy] ' + patchName + ' 已上传');

  // 4) 可选：完整安装包
  if (process.argv.indexOf('--full') >= 0) {
    const zips = fs.readdirSync(OUT_ROOT).filter(f => /^MobileMap-.*-免安装版\.zip$/.test(f));
    if (!zips.length) {
      console.error('[deploy] --full 指定但未找到完整安装包 zip');
      process.exit(1);
    }
    zips.sort();
    const latest = zips[zips.length - 1];
    const remoteName = 'MobileMap-' + manifest.version + '.zip';
    ssh('mkdir -p ' + REMOTE_DOWNLOADS);
    r = scp(path.join(OUT_ROOT, latest), REMOTE_DOWNLOADS + '/' + remoteName);
    if (!r.ok) { console.error('[deploy] 完整包上传失败:\n' + r.out); process.exit(1); }
    console.log('[deploy] 完整安装包已上传为 ' + remoteName + '（' + latest + '）');
  }

  // 5) 校验服务器文件
  r = ssh('cd ' + REMOTE_UPDATES + ' && ls -l version.json ' + patchName);
  console.log('[deploy] 服务器文件核对:\n' + r.out);

  // 6) 校验 sha256
  r = ssh('sha256sum ' + REMOTE_UPDATES + '/' + patchName);
  const remoteSha = (r.out.match(/^[a-f0-9]{64}/) || [])[0];
  if (remoteSha && remoteSha === String(manifest.sha256).toLowerCase()) {
    console.log('[deploy] SHA256 校验通过 ✅');
  } else {
    console.error('[deploy] SHA256 不一致！服务器=' + remoteSha + ' 清单=' + manifest.sha256);
    process.exit(1);
  }

  console.log('[deploy] 全部完成。版本 ' + manifest.version + ' 已发布。');
}

main();
