/* e2e: 歌词粒子从当前高亮行发出（2026-11-24）— 启动真实 app + CDP */
const { spawn } = require('child_process');
const path = require('path');
const http = require('http');
const WebSocket = require('ws');

const ROOT = path.join(__dirname, '..');
const PORT = 9223;
const UDD = 'C:/Users/25435/AppData/Roaming/MusicHub E2E';
const LIB = path.join(__dirname, 'fixtures', 'testlib');   // 仓库内 fixture（2027-01-01，脱离 scratch 清理风险）

const httpGet = (url) => new Promise((res, rej) => {
  http.get(url, (r) => { let b = ''; r.on('data', c => b += c); r.on('end', () => res(JSON.parse(b))); }).on('error', rej);
});

let wsId = 0;
function cdp(ws, method, params) {
  return new Promise((resolve, reject) => {
    const id = ++wsId;
    const h = (msg) => {
      const m = JSON.parse(msg.toString());
      if (m.id === id) { ws.off('message', h); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); }
    };
    ws.on('message', h);
    ws.send(JSON.stringify({ id, method, params }));
  });
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  const t0 = Date.now();
  let appProc;
  try {
    appProc = spawn(path.join(ROOT, 'node_modules/electron/dist/electron.exe'),
      ['.', `--remote-debugging-port=${PORT}`, `--user-data-dir=${UDD}`, '--mute-audio', '--headless',
       '--disable-features=CalculateNativeWinOcclusion'],
      { cwd: ROOT, env: process.env, stdio: 'ignore' });
    appProc.on('exit', (c) => { if (Date.now() - t0 < 115000) console.log('APP_EXIT_early', c); });

    let targets = null;
    for (let i = 0; i < 60; i++) {
      try { targets = await httpGet(`http://127.0.0.1:${PORT}/json`); break; } catch { await sleep(500); }
    }
    if (!targets) throw new Error('CDP not ready');
    const page = targets.find(t => t.type === 'page' && t.url.includes('index.html'));
    if (!page) throw new Error('no page target: ' + targets.map(t => t.url).join(' | '));
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); });
    await cdp(ws, 'Runtime.enable');
    await cdp(ws, 'Page.enable');
    await cdp(ws, 'Page.bringToFront');   // 抢占前台：窗口被遮挡时 Chromium 会暂停 rAF / 置 document.hidden
    await sleep(1500);

    const probe = `(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const out = {};
      const n = await window.__e2eSetLib(${JSON.stringify(LIB)});
      out.libTracks = n;
      document.querySelector('.nav-item[data-view="library"]').click();
      await sleep(500);
      const row = document.querySelector('.list .row');
      if (!row) { out.err = 'no row'; return out; }
      row.click();
      await sleep(2600);
      const audio = document.getElementById('audio');
      out.paused = audio.paused;
      out.currentTime = Math.round(audio.currentTime * 10) / 10;
      document.getElementById('lyricFullBtn').click();
      await sleep(2200);
      // 合成歌词注入：标准测试库 mp3 无内嵌词，粒子带断言需自给行数据（2026-12-20）
      window.__lf.setLines([{ time: 0, text: '粒子测试行一' }, { time: 2.2, text: '粒子测试行二' }, { time: 4.4, text: '粒子测试行三' }]);
      window.__lf.setTrans([]);
      window.__lf.render();
      await sleep(1200);
      const canvas = document.getElementById('lfParticles');
      const sample = () => {
        const ctx = canvas.getContext('2d');
        const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let lit = 0;
        for (let i = 3; i < d.length; i += 4) if (d[i] > 12) lit++;
        return lit;
      };
      out.lit1 = sample();
      // band 断言提前：溶解提速后 ~1.7s 粒子已散尽，带内采样必须落在成形期（2027-01-01）
      const cur = document.querySelector('.lyric-full-body .lyric-line.cur');
      if (cur) {
        const r = cur.getBoundingClientRect();
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const ctx = canvas.getContext('2d');
        const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        const W = canvas.width, H = canvas.height;
        const y0 = Math.max(0, (r.top - 260) * dpr), y1 = Math.min(H, (r.bottom + 40) * dpr);
        const x0 = Math.max(0, (r.left - 24) * dpr), x1 = Math.min(W, (r.right + 24) * dpr);
        let inBand = 0, outBand = 0;
        for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
          if (y > H * 0.88) continue;   // 底部频谱条非歌词内容，不计入带内/带外（2026-12-20）
          const a = d[(y * W + x) * 4 + 3];
          if (a > 12) (y >= y0 && y <= y1 && x >= x0 && x <= x1) ? inBand++ : outBand++;
        }
        out.band = { in: inBand, out: outBand, lineTop: Math.round(r.top), lineH: Math.round(r.height), text: cur.textContent };
      } else { out.err = 'no cur line'; }
      await sleep(700);
      out.lit2 = sample();
      document.getElementById('lfPlay').click();
      await sleep(900);
      out.litPaused = sample();
      document.getElementById('lyricFullClose').click();
      await sleep(700);
      out.litClosed = sample();
      const vol = document.getElementById('volume');
      out.vol = vol ? { min: vol.min, max: vol.max, value: vol.value } : null;
      return out;
    })()`;
    const r = await cdp(ws, 'Runtime.evaluate', { expression: probe, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('probe: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
    const out = r.result.value;
    console.log('E2E_RESULT', JSON.stringify(out));
    const ok = (
      out.libTracks === 3 && !out.err &&
      out.lit1 > 30 && out.lit2 > 30 &&
      out.band && out.band.in > out.band.out &&
      out.litPaused > 0 && out.litClosed === 0 &&
      out.vol && out.vol.min !== out.vol.max
    );
    console.log('E2E_PASS', ok);
    ws.close();
    appProc.kill();
    process.exit(ok ? 0 : 1);
  } catch (e) {
    console.log('E2E_FAIL', e && e.message ? e.message : String(e));
    if (appProc) appProc.kill();
    process.exit(1);
  }
})();
