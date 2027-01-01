/* e2e: 舞台歌词输出窗回归（2026-12-25 审计补）— 启动真实 app + CDP
   覆盖：舞台窗创建/stage-mode 隐藏件/歌词推送/逐字点亮行/模式跟随/Esc 关窗 */
const { spawn } = require('child_process');
const path = require('path');
const http = require('http');
const WebSocket = require('ws');

const ROOT = path.join(__dirname, '..');
const PORT = 9225;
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
    const page = targets.find(t => t.type === 'page' && t.url.includes('index.html') && !t.url.includes('stage=1'));
    if (!page) throw new Error('no main page target');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); });
    await cdp(ws, 'Runtime.enable');
    await cdp(ws, 'Page.enable');
    await cdp(ws, 'Page.bringToFront');
    await sleep(1500);

    const ev = async (e) => { const r = await cdp(ws, 'Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }); return r.result.value; };

    // 主窗：设库→预置歌词缓存（绕开在线 fetch 竞态：测试库轨仅 8s，seek 超出被 clamp）→播放
    await ev('(async () => { const n = await window.__e2eSetLib(' + JSON.stringify(LIB) + '); return n; })()');
    await sleep(800);
    await ev('(() => { const S = window.__skipTest.S; const t = S.queue[0]; if (!t) return "no track"; window.__lf.cacheSet(t, { lrc: "[00:00.00]舞台行一\\n[00:02.20]舞台行二\\n[00:04.40]舞台行三", tlyric: "" }); return "seeded"; })()');
    await ev('(async () => { document.querySelector(".nav-item[data-view=\'library\']").click(); await new Promise(r => setTimeout(r, 600)); const row = document.querySelector(".list .row"); if (row) row.click(); return 1; })()');
    await sleep(2500);

    // 开舞台窗
    await ev('window.desktop.stageOpen()');
    let stt = null;
    for (let i = 0; i < 30; i++) {
      const ts = await httpGet(`http://127.0.0.1:${PORT}/json`);
      stt = ts.find(t => t.type === 'page' && t.url.includes('stage=1'));
      if (stt) break;
      await sleep(500);
    }
    if (!stt) throw new Error('stage window never opened');
    const ws2 = new WebSocket(stt.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws2.on('open', r); ws2.on('error', j); });
    await cdp(ws2, 'Runtime.enable');
    const ev2 = async (e) => { const r = await cdp(ws2, 'Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }); return r.result.value; };

    await sleep(2500);
    const out = {};
    out.stageMode = await ev2('document.body.classList.contains("stage-mode")');
    out.ctrlsHidden = await ev2('getComputedStyle(document.querySelector(".lf-ctrls")).display === "none"');
    out.headHidden = await ev2('getComputedStyle(document.querySelector(".lyric-full-head")).display === "none"');
    out.lines = await ev2('window.__lf.lines()');
    // 歌词集可能被在线 fetch 竞态覆盖（合成 3 行或真实几十行），seek 循环找命中点
    out.cur = false;
    for (const t of [3, 30, 60, 120]) {
      await ev('window.__lf.seek(' + t + '); 1');
      await sleep(1300);
      out.cur = await ev2('!!document.querySelector("#lyricFullBody .lyric-line.cur")');
      if (out.cur) { out.curAt = t; break; }
    }
    // 逐字点唱回归（2026-12-26）：cur 命中后主窗当前行 lit 字数应 >0（播放行进中）
    await ev('window.__lf.open(); 1'); await sleep(900);   // 主窗全屏需先打开（本套件原只开舞台）
    await ev('window.__lf.seek(' + (out.curAt + 1.0) + '); 1'); await sleep(500);   // 套件不真播：seek 推进 1s 让 lit 离开行首
    out.karaokeLit = await ev('(() => { const l = document.querySelector("#lyricFullBody .lyric-line.cur"); return l ? l.querySelectorAll(".ch.lit").length : -1; })()');
    // 模式跟随：主窗切模式 → 舞台跟
    await ev('document.getElementById("lfModeBtn").click(); 1');
    await sleep(1500);
    const mainNormal = await ev('document.getElementById("lyricFull").classList.contains("lf-normal")');
    const stageNormal = await ev2('document.getElementById("lyricFull").classList.contains("lf-normal")');
    out.modeFollow = mainNormal === stageNormal;
    out.mode = stageNormal ? 'normal' : 'particle';
    // Esc 关窗
    ws2.send(JSON.stringify({ id: ++wsId, method: 'Input.dispatchKeyEvent', params: { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 } }));
    ws2.send(JSON.stringify({ id: ++wsId, method: 'Input.dispatchKeyEvent', params: { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 } }));
    let gone = false;
    for (let i = 0; i < 10; i++) {
      await sleep(500);
      const ts = await httpGet(`http://127.0.0.1:${PORT}/json`);
      if (!ts.some(t => t.type === 'page' && t.url.includes('stage=1'))) { gone = true; break; }
    }
    out.escClosed = gone;

    console.log('E2E_RESULT', JSON.stringify(out));
    const ok = (
      out.stageMode === true && out.ctrlsHidden === true && out.headHidden === true &&
      out.lines > 0 && out.cur === true && out.modeFollow === true && out.escClosed === true &&
      out.karaokeLit > 0
    );
    console.log('E2E_PASS', ok);
    ws.close(); ws2.close();
    appProc.kill();
    process.exit(ok ? 0 : 1);
  } catch (e) {
    console.log('E2E_FAIL', e && e.message ? e.message : String(e));
    if (appProc) appProc.kill();
    process.exit(1);
  }
})();