// 探测当前软件状态：要素数、状态栏、图层树、CGI 字段
(async () => {
  const list = await (await fetch('http://127.0.0.1:9223/json/list')).json();
  const t = list.find(x => x.type === 'page');
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  const call = (m, p, ms) => new Promise((ok, no) => {
    const id = 1, tm = setTimeout(() => no(new Error('timeout')), ms || 60000);
    ws.onmessage = e => { clearTimeout(tm); const m2 = JSON.parse(e.data); if (m2.id === id) ok(m2); };
    ws.send(JSON.stringify({ id, method: m, params: p || {} }));
  });
  await new Promise(r => ws.onopen = r);
  try {
    const r = await call('Runtime.evaluate', {
      expression: `(()=>{const s=document.getElementById('statusText');return JSON.stringify({
        status:s?s.textContent:'',
        placeholder:document.getElementById('placeholder').classList.contains('hidden')?'hidden':'visible',
        legend:document.getElementById('blItems')?document.getElementById('blItems').innerText.replace(/\\n+/g,' | ').slice(0,200):'',
        layerText:(document.getElementById('layerTree')||{}).innerText?.slice(0,160)||'',
        featCount:window.__geomap?window.__geomap.featureCount():'n/a'
      })})()`, returnByValue: true
    }, 60000);
    console.log(r.result && r.result.result ? r.result.result.value : JSON.stringify(r).slice(0, 300));
  } catch (e) { console.log('ERR', e.message); }
  setTimeout(() => process.exit(0), 200);
})().catch(e => { console.log('FATAL', e.message); process.exit(1); });
