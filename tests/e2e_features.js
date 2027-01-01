/* e2e_features.js — 2026-12-16 新功能 E2E（真实 app + CDP）
 * 覆盖：① 全屏歌词字号 Aa 循环+持久化 ② 相似电台按钮开关+持久化 ③ 歌词搜索弹窗（开/搜/Esc 优先关）
 *       ④ 歌词卡片生成（合成库无封面→占位路径，确定性，无网络依赖）⑤ wake IPC + 新 IPC 回归
 * 用法：node e2e_features.js
 */
const { spawn, execSync } = require('child_process');
const path = require('path');
const http = require('http');
const fs = require('fs');
const WebSocket = require('ws');

const ROOT = path.join(__dirname, '..');
const PORT = 9223;
const UDD = 'C:/Users/25435/AppData/Roaming/MusicHub E2E';
const LIB = path.join(__dirname, 'fixtures', 'testlib');   // 仓库内 fixture（2027-01-01，脱离 scratch 清理风险）

const httpGet = (url) => new Promise((res, rej) => {
  http.get(url, (r) => { let b = ''; r.on('data', c => b += c); r.on('end', () => res(JSON.parse(b))); }).on('error', rej);
});
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function withTimeout(p, ms, label) {
  let t;
  return Promise.race([
    p.finally(() => clearTimeout(t)),
    new Promise((_, rej) => { t = setTimeout(() => rej(new Error('timeout: ' + label)), ms); }),
  ]);
}

(async () => {
  const t0 = Date.now();
  let appProc;
  const fails = [];
  try {
    // 清孤儿：只杀带 E2E UDD 的 electron（绝不误杀用户实例）
    try {
      execSync(`powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'electron.exe' -and $_.CommandLine -match 'MusicHub E2E' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"`, { stdio: 'ignore' });
      await sleep(800);
    } catch {}
    try { fs.rmSync(UDD, { recursive: true, force: true }); } catch {}
    appProc = spawn(path.join(ROOT, 'node_modules/electron/dist/electron.exe'),
      ['.', `--remote-debugging-port=${PORT}`, `--user-data-dir=${UDD}`, '--mute-audio', '--headless',
       '--disable-features=CalculateNativeWinOcclusion'],
      { cwd: ROOT, env: process.env, stdio: 'ignore' });
    appProc.on('exit', (c) => { if (Date.now() - t0 < 100000) console.log('APP_EXIT_early', c); });

    let targets = null;
    for (let i = 0; i < 60; i++) {
      try { targets = await httpGet(`http://127.0.0.1:${PORT}/json`); break; } catch { await sleep(500); }
    }
    if (!targets) throw new Error('CDP not ready');
    const page = targets.find(t => t.type === 'page' && t.url.includes('index.html'));
    if (!page) throw new Error('no page target');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); });

    const pending = new Map();
    let wsId = 0;
    ws.on('message', (msg) => {
      const m = JSON.parse(msg.toString());
      if (m.id !== undefined && pending.has(m.id)) {
        const { resolve, reject } = pending.get(m.id);
        pending.delete(m.id);
        m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
      }
    });
    const cdp = (method, params) => new Promise((resolve, reject) => {
      const id = ++wsId;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

    await cdp('Runtime.enable');
    await cdp('Page.enable');
    await cdp('Page.bringToFront');
    await sleep(1500);

    const probe = `(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const out = {};
      const $ = (s) => document.querySelector(s);
      const S = window.__skipTest.S;
      const esc = (e) => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); };

      // 0. 设库 + 播放第一首（合成 mp3，无封面无歌词侧链）
      out.libTracks = await window.__e2eSetLib(${JSON.stringify(LIB)});
      document.querySelector('.nav-item[data-view="library"]').click();
      await sleep(400);
      document.querySelector('.list .row').click();
      await sleep(1200);
      out.playing = !document.getElementById('audio').paused;

      // 1. 打开全屏歌词
      $('#lyricFullBtn').click();
      await sleep(300);
      out.lfOpen = $('#lyricFull').classList.contains('show');
      out.headBtns = ['#lfFontBtn', '#lfSearchBtn', '#lfCardBtn', '#lyricFullClose'].filter(s => $(s)).length;

      // 2. 字号：循环 1 → 1.25 → 1.5 → 0.85 → 1，持久化 mh_lfs
      const lfs0 = getComputedStyle(document.documentElement).getPropertyValue('--lfs').trim();
      const seen = [lfs0];
      for (let i = 0; i < 4; i++) { $('#lfFontBtn').click(); await sleep(60); seen.push(getComputedStyle(document.documentElement).getPropertyValue('--lfs').trim()); }
      out.lfsCycle = seen.join('>');
      out.lfsLS = localStorage.getItem('mh_lfs');

      // 3. 电台：开关 + 持久化（不断言队列变化——依赖网络结果）
      out.radioBtnExists = !!$('#radioBtn');
      $('#radioBtn').click(); await sleep(150);
      out.radioOn = $('#radioBtn').classList.contains('on') && localStorage.getItem('mh_radio') === '1';
      $('#radioBtn').click(); await sleep(150);
      out.radioOff = !$('#radioBtn').classList.contains('on') && localStorage.getItem('mh_radio') === '0';

      // 4. 歌词搜索弹窗：开 → 子标题含歌名 → 等列表出结果（网络尽力）→ Esc 只关弹窗不关全屏
      $('#lfSearchBtn').click(); await sleep(200);
      out.dlgShow = $('#lyricSearchDlg').classList.contains('show');
      const curName = (S.queue[S.currentIndex] && S.queue[S.currentIndex].trackName) || '';
      out.dlgSub = !!curName && ($('#lsSub').textContent || '').includes(curName);
      for (let i = 0; i < 40; i++) {   // 最多等 8s：列表脱离「搜索中…」
        const txt = $('#lsList').textContent || '';
        if (!txt.includes('搜索中')) break;
        await sleep(200);
      }
      out.dlgListState = $('#lsList').querySelectorAll('.ls-row').length > 0 ? 'rows' : (($('#lsList').textContent || '').includes('没搜到') ? 'empty' : 'other');
      esc(); await sleep(150);
      out.dlgClosedByEsc = !$('#lyricSearchDlg').classList.contains('show');
      out.lfStillOpen = $('#lyricFull').classList.contains('show');

      // 5. 歌词卡片：合成库无封面 → 占位路径（无网络），出 dataURL PNG
      $('#lfCardBtn').click();
      let cardOk = false;
      for (let i = 0; i < 30; i++) {
        await sleep(200);
        if ($('#cardDlg').classList.contains('show') && ($('#cardImg').src || '').startsWith('data:image/png')) { cardOk = true; break; }
      }
      out.cardOk = cardOk;
      $('#cardCloseBtn').click(); await sleep(100);
      out.cardClosed = !$('#cardDlg').classList.contains('show');
      esc(); await sleep(100);
      out.lfClosedByEsc = !$('#lyricFull').classList.contains('show');

      // 6. IPC 回归：wake 三件套 + 新增 netImage/cardSave
      out.ipc = ['armWake', 'disarmWake', 'onWake', 'netImage', 'cardSave'].filter(k => typeof window.desktop[k] === 'function').length;
      return out;
    })()`;

    const r = await withTimeout(cdp('Runtime.evaluate', { expression: probe, awaitPromise: true, returnByValue: true, timeout: 90000 }), 100000, 'probe');
    if (r.exceptionDetails) throw new Error('probe exception: ' + JSON.stringify(r.exceptionDetails).slice(0, 500));
    const out = r.result.value;
    console.log('FEAT', JSON.stringify(out));

    // 断言
    const chk = (name, cond) => { if (!cond) fails.push(name); };
    chk('libTracks=3', out.libTracks === 3);
    chk('playing', out.playing === true);
    chk('lfOpen', out.lfOpen === true);
    chk('headBtns=4', out.headBtns === 4);
    chk('lfsCycle=1>1.25>1.5>0.85>1', out.lfsCycle === '1>1.25>1.5>0.85>1');
    chk('lfsLS=1', out.lfsLS === '1');
    chk('radioBtnExists', out.radioBtnExists === true);
    chk('radioOn', out.radioOn === true);
    chk('radioOff', out.radioOff === true);
    chk('dlgShow', out.dlgShow === true);
    chk('dlgSub含歌名', out.dlgSub === true);
    chk('dlgListState有结果或明确空', ['rows', 'empty'].includes(out.dlgListState));
    chk('dlgClosedByEsc', out.dlgClosedByEsc === true);
    chk('lfStillOpen(Esc只关弹窗)', out.lfStillOpen === true);
    chk('cardOk(dataURL PNG)', out.cardOk === true);
    chk('cardClosed', out.cardClosed === true);
    chk('lfClosedByEsc', out.lfClosedByEsc === true);
    chk('ipc=5', out.ipc === 5);
  } catch (e) {
    fails.push('EXCEPTION: ' + e.message);
    console.log('FEAT_ERROR', e.message);
  } finally {
    try { appProc && appProc.kill(); } catch {}
    await sleep(400);
    console.log('E2E_FAILS', JSON.stringify(fails));
    console.log('E2E_PASS', fails.length === 0);
    process.exit(fails.length ? 1 : 0);
  }
})();