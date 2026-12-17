// 验证：图例只列样本数 >= 100 的配色，长尾频段在图例底部折叠说明
const fs = require('fs');
const FILE = 'D://workbuddy-output//4g-import//4G宏站基站导入模板_南昌20261110.csv';
const OUT = 'D://workbuddy-output//4g-import//图例-过滤小于100.png';

(async () => {
  const list = await (await fetch('http://127.0.0.1:9223/json/list')).json();
  const t = list.find(x => x.type === 'page');
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  let id = 0; const w = {};
  const call = (m, p, ms) => new Promise((ok, no) => {
    const i = ++id; const tm = setTimeout(() => { delete w[i]; no(new Error('timeout ' + m)); }, ms || 120000);
    w[i] = { ok: v => { clearTimeout(tm); ok(v); }, no: e => { clearTimeout(tm); no(e); } };
    ws.send(JSON.stringify({ id: i, method: m, params: p || {} }));
  });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && w[m.id]) { const x = w[m.id]; delete w[m.id]; m.error ? x.no(new Error(JSON.stringify(m.error))) : x.ok(m.result); } };
  await new Promise(r => ws.onopen = r);
  await call('Runtime.enable');
  const ev = async x => { const r = await call('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }, 300000); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400)); return r.result.value; };

  console.log('[ready]', await ev('document.readyState'));
  const r = await ev(`(async()=>{
    document.querySelectorAll('.modal').forEach(m=>{ if(m.id!=='bsModal') m.classList.add('hidden'); });
    document.querySelector('[data-cmd="bsImport"]').click();
    const rd=await window.desktop.fileReadPath(${JSON.stringify(FILE)});
    if(!rd||!rd.ok) return 'READ_FAIL';
    document.getElementById('bsText').value=rd.content;
    document.getElementById('bsParse').click();
    await new Promise(s=>setTimeout(s,2500));
    const prev=document.getElementById('bsPreviewInfo').textContent;
    const btn=document.getElementById('bsDoImport');
    if(btn.classList.contains('hidden')) return 'HIDDEN:'+prev;
    btn.click();
    await new Promise(s=>setTimeout(s,12000));
    return prev;
  })()`);
  console.log('[导入]', r);

  const legend = await ev(`(()=>{const el=document.getElementById('blItems');if(!el)return '(none)';return el.innerText.replace(/\\n+/g,' | ')})()`);
  console.log('[图例文字]', legend);
  const counts = await ev(`(()=>Array.from(document.querySelectorAll('#blItems .bl-count')).map(e=>e.textContent).join(','))()`);
  console.log('[列出的计数]', counts);
  const dropped = await ev(`(()=>Array.from(document.querySelectorAll('#blItems .bl-foot')).map(e=>e.textContent+' || '+e.title).join(' ~~ '))()`);
  console.log('[折叠说明]', dropped);

  const shot = await call('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(OUT, Buffer.from(shot.data, 'base64'));
  console.log('[截图]', OUT);
  setTimeout(() => process.exit(0), 300);
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
