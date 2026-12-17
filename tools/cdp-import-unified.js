// 把两份统一表头 CSV 依次导入（不重载页面），各建一个图层并截图
const fs = require('fs');
const FILES = [
  'D://workbuddy-output//4g-import//4G宏站基站导入模板_南昌20261110.csv',
  'D://workbuddy-output//4g-import//4G室分导入模板_南昌20261110.csv'
];
const OUT = 'D://workbuddy-output//4g-import//统一表头-导入效果.png';

(async () => {
  const list = await (await fetch('http://127.0.0.1:9223/json/list')).json();
  const t = list.find(x => x.type === 'page');
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  let id = 0; const w = {};
  const call = (m, p, ms) => new Promise((ok, no) => {
    const i = ++id; w[i] = { ok, no };
    const tm = setTimeout(() => { delete w[i]; no(new Error('timeout ' + m)); }, ms || 90000);
    const wrap = { ok: v => { clearTimeout(tm); ok(v); }, no: e => { clearTimeout(tm); no(e); } };
    w[i] = wrap;
    ws.send(JSON.stringify({ id: i, method: m, params: p || {} }));
  });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && w[m.id]) { const x = w[m.id]; delete w[m.id]; m.error ? x.no(new Error(JSON.stringify(m.error))) : x.ok(m.result); } };
  await new Promise(r => ws.onopen = r);
  await call('Runtime.enable'); await call('Page.enable');
  const ev = async x => { const r = await call('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }, 300000); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400)); return r.result.value; };

  for (const f of FILES) {
    console.log('[开始]', f.split('\\').pop());
    const r = await ev(`(async()=>{
      document.querySelectorAll('.modal').forEach(m=>{ if(m.id!=='bsModal') m.classList.add('hidden'); });
      document.querySelector('[data-cmd="bsImport"]').click();
      const rd=await window.desktop.fileReadPath(${JSON.stringify(f)});
      if(!rd||!rd.ok) return 'READ_FAIL:'+JSON.stringify(rd).slice(0,150);
      document.getElementById('bsText').value=rd.content;
      document.getElementById('bsParse').click();
      await new Promise(s=>setTimeout(s,2000));
      const prev=document.getElementById('bsPreviewInfo').textContent;
      const btn=document.getElementById('bsDoImport');
      if(btn.classList.contains('hidden')) return 'HIDDEN:'+prev;
      btn.click();
      await new Promise(s=>setTimeout(s,8000));
      return prev+' || '+(document.getElementById('statusText')||{}).textContent;
    })()`);
    console.log('[结果]', r);
  }

  await ev(`(async()=>{document.querySelector('[data-cmd="zoomAll"]').click();await new Promise(s=>setTimeout(s,1500));
    const i=document.getElementById('topSearchInput');i.value='八一广场';document.getElementById('btnTopSearch').click();
    await new Promise(s=>setTimeout(s,2500));const it=document.querySelector('#topSearchResults .sr-item');if(it)it.click();
    await new Promise(s=>setTimeout(s,2000));
    for(let k=0;k<4;k++){document.querySelector('[data-cmd="zoomIn"]').click();await new Promise(s=>setTimeout(s,700));}
    await new Promise(s=>setTimeout(s,3000));return 1;})()`);
  const legend = await ev(`(()=>{const el=document.querySelector('#bandLegend');return el?el.innerText.replace(/\\n/g,' | '):'(none)'})()`);
  console.log('[图例]', legend);
  const shot = await call('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(OUT, Buffer.from(shot.data, 'base64'));
  console.log('[截图]', OUT);
  setTimeout(() => process.exit(0), 300);
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
