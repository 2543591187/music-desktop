/* mini 窗 + 桌面歌词窗运行时验证：状态推送 + 命令回主窗链路 */
const { spawn } = require('child_process');
const path = require('path');
const http = require('http');
const WebSocket = require('C:/Users/25435/music-desktop/node_modules/ws');
const PORT = 9229;
const ROOT = 'C:/Users/25435/music-desktop';
const UDD = 'C:/Users/25435/AppData/Roaming/MusicHub E2E';
const LIB = path.join(__dirname, 'fixtures', 'testlib');   // 仓库内 fixture（2027-01-01，脱离 scratch 清理风险）
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const getTargets = () => new Promise((res, rej) => { const r = http.get({ host: '127.0.0.1', port: PORT, path: '/json', timeout: 5000 }, (rs) => { let b = ''; rs.on('data', c => b += c); rs.on('end', () => res(JSON.parse(b))); }); r.on('error', rej); r.on('timeout', () => { r.destroy(); rej(new Error('http timeout')); }); });
let appProc = null;
(async () => {
  appProc = spawn(path.join(ROOT, 'node_modules/electron/dist/electron.exe'), ['.', `--remote-debugging-port=${PORT}`, `--user-data-dir=${UDD}`, '--mute-audio', '--headless', '--disable-features=CalculateNativeWinOcclusion'], { cwd: ROOT, env: process.env, stdio: 'ignore' });
  let ts = null;
  for (let i = 0; i < 40; i++) { try { ts = await getTargets(); break; } catch { await sleep(500); } }
  if (!ts) { console.log('NO_CDP'); appProc.kill(); process.exit(1); }
  const main = ts.find(t => t.type === 'page' && t.url.includes('index.html'));
  const ws = new WebSocket(main.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); });
  let mid = 0; const pend = {};
  ws.on('message', (b) => { const j = JSON.parse(b.toString()); if (j.id && pend[j.id]) { pend[j.id](j); delete pend[j.id]; } });
  const send = (m, p) => new Promise(res => { const id = ++mid; pend[id] = res; ws.send(JSON.stringify({ id, method: m, params: p || {} })); });
  const ev = async (e) => { const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }); return r.result && r.result.result ? r.result.result.value : 'ERR'; };
  const evWin = async (wsUrl, e) => {
    const w = new WebSocket(wsUrl);
    await new Promise((r, j) => { w.on('open', r); w.on('error', j); });
    let m2 = 0; const p2 = {};
    w.on('message', (b) => { const j = JSON.parse(b.toString()); if (j.id && p2[j.id]) { p2[j.id](j); delete p2[j.id]; } });
    const r = await new Promise(res => { const i = ++m2; p2[i] = res; w.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression: e, returnByValue: true, awaitPromise: true } })); });
    w.close();
    return r.result && r.result.result ? r.result.result.value : 'ERR';
  };
  const out = {};
  // 1) 播测试库轨（预置歌词缓存绕开「测试库无 .lrc」）
  await ev('(async () => { const n = await window.__e2eSetLib(' + JSON.stringify(LIB) + '); const Sx = window.__skipTest.S; window.__lf.cacheSet(Sx.library[0], { lrc: "[00:00.00]第一行歌词\\n[00:03.00]第二行歌词\\n[00:06.00]第三行", tlyric: "" }); Sx.queue.push(Sx.library[0]); Sx.currentIndex = 0; await window.__loadAndPlay(Sx.library[0]); return n; })()');
  await sleep(1500);
  // 2) 开 mini 窗
  out.miniOpened = await ev('window.desktop.miniToggle()');
  await sleep(1200);
  ts = await getTargets();
  const miniT = ts.find(t => t.type === 'page' && t.url.includes('mini.html'));
  out.miniTarget = !!miniT;
  if (miniT) {
    out.miniTitle = await evWin(miniT.webSocketDebuggerUrl, 'document.getElementById("t").textContent');
    // 3) 点 mini 播放键 → 命令应回主窗暂停
    await evWin(miniT.webSocketDebuggerUrl, 'document.getElementById("pp").click(); 1');
    await sleep(800);
    out.pausedAfterMiniPp = await ev('document.querySelector("audio").paused');
    // 恢复播放供歌词窗推线（双 audio 全推）
    await ev('[...document.querySelectorAll("audio")].forEach(x => x.play().catch(() => {})); 1');
    await sleep(600);
    out.playingBeforeLyric = await ev('[...document.querySelectorAll("audio")].some(x => !x.paused)');
  }
  // 4) 开桌面歌词窗（走 UI 按钮：renderer 的 desktopLyricOn 标志由按钮处理器置位）
  await ev('document.getElementById("dlyricBtn").click(); 1'); await sleep(500);
  out.lyricOpened = await ev('document.getElementById("dlyricBtn").classList.contains("on")');
  await sleep(1000);
  ts = await getTargets();
  const lyT = ts.find(t => t.type === 'page' && t.url.includes('lyric.html'));
  out.lyricTarget = !!lyT;
  if (lyT) {
    await ev('window.__lf.seek(3); 1');   // 触发换行推送
    await sleep(1200);
    out.lyricTitle = await evWin(lyT.webSocketDebuggerUrl, 'document.getElementById("title").textContent');
    // line 轮询：did-finish-load 补发可能晚于按钮点击 ~1s，单次读会抢跑（2027-01-01）
  let lyricLineTxt = '';
  for (let i = 0; i < 12; i++) {
    lyricLineTxt = await evWin(lyT.webSocketDebuggerUrl, 'document.getElementById("line").textContent');
    if (lyricLineTxt && lyricLineTxt.length) break;
    await sleep(300);
  }
  out.lyricLine = lyricLineTxt;
  }
  console.log('RESULT', JSON.stringify(out));
  const ok = out.miniOpened === true && out.miniTarget && (out.miniTitle || '').length > 0 &&
    out.pausedAfterMiniPp === true && out.lyricOpened === true && out.lyricTarget &&
    (out.lyricLine || '').length > 0;
  console.log('E2E_PASS', ok);
  appProc.kill();
  process.exit(ok ? 0 : 1);
})().catch(e => { console.log('E2E_FAIL', e && e.message ? e.message : String(e)); if (appProc) appProc.kill(); process.exit(1); });
setTimeout(() => { console.log('E2E_TIMEOUT'); process.exit(1); }, 150000);