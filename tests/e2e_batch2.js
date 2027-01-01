/* e2e_batch2.js — 2026-12-18 批次1-3 新功能 E2E（真实 app + CDP）
 * 覆盖：① 播完即停（开关+ended 真实钩子）② 夜间压缩开关+持久化 ③ 卡片模板切换
 *       ④ 听歌报告（种子数据→周/年报长图→Esc）⑤ 标签写回 IPC+UI（合成测试库，绝不碰真实曲库）
 *       ⑥ 榜单加入队列（网络软断言）
 * 用法：node e2e_batch2.js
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
const F0 = path.join(LIB, '晴天.mp3');
const F1 = path.join(LIB, '晴天 (1).mp3');
const F2 = path.join(LIB, '夜曲.mp3');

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
    for (let i = 60; i > 0; i--) {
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
      const esc = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      const audio = document.getElementById('audio');
      const btnByText = (txt) => [...document.querySelectorAll('button')].find(b => (b.textContent || '').includes(txt));

      // 0. 设库 + 播放第一首
      out.libTracks = await window.__e2eSetLib(${JSON.stringify(LIB)});
      document.querySelector('.nav-item[data-view="library"]').click();
      await sleep(400);
      document.querySelector('.list .row').click();
      await sleep(1200);
      out.playing = !audio.paused;

      // 1. 播完即停：timer 视图开关
      document.querySelector('.nav-item[data-view="timer"]').click();
      await sleep(300);
      out.stopBtnExists = !!$('#stopAfterBtn');
      $('#stopAfterBtn').click(); await sleep(150);
      out.stopOn = S.stopAfterCurrent === true && ($('#stopAfterBtn').textContent || '').includes('已设定');
      $('#stopAfterBtn').click(); await sleep(150);
      out.stopOff = S.stopAfterCurrent === false;

      // 2. 夜间压缩：EQ 面板开关 + 持久化
      $('#eqBtn').click(); await sleep(400);
      out.eqPanelOpen = !!$('#eqNightBtn');
      if (out.eqPanelOpen) {
        $('#eqNightBtn').click(); await sleep(600);
        out.nightOnLS = localStorage.getItem('mh_night') === '1';
        out.nightOnTxt = ($('#eqNightBtn').textContent || '').includes('开');
        $('#eqNightBtn').click(); await sleep(300);
        out.nightOffLS = localStorage.getItem('mh_night') === '0';
      }
      $('#eqBtn').click(); await sleep(200);

      // 3. 卡片模板：全屏歌词 → 卡片弹窗 → 三模板切换+持久化
      $('#lyricFullBtn').click(); await sleep(300);
      $('#lfCardBtn').click();
      let cardOk = false;
      for (let i = 0; i < 30; i++) {
        await sleep(200);
        if ($('#cardDlg').classList.contains('show') && ($('#cardImg').src || '').startsWith('data:image/png')) { cardOk = true; break; }
      }
      out.cardOk = cardOk;
      out.tplBtns = $('#cardTplRow') ? $('#cardTplRow').querySelectorAll('.cd-tpl-btn').length : 0;
      const src0 = $('#cardImg').src;
      $('#cardTplRow .cd-tpl-btn[data-st="clean"]').click(); await sleep(800);
      out.tplCleanLS = localStorage.getItem('mh_card_style') === 'clean';
      out.tplCleanOn = $('#cardTplRow .cd-tpl-btn[data-st="clean"]').classList.contains('on');
      out.tplRedrew = $('#cardImg').src !== src0 && ($('#cardImg').src || '').startsWith('data:image/png');
      $('#cardTplRow .cd-tpl-btn[data-st="grad"]').click(); await sleep(600);
      out.tplGradLS = localStorage.getItem('mh_card_style') === 'grad';
      $('#cardCloseBtn').click(); await sleep(150);
      esc(); await sleep(150);   // 关全屏歌词

      // 4. 听歌报告：种子数据 → stats 视图按钮 → 弹窗长图 → 年 tab → Esc
      const yest = new Date(Date.now() - 86400000);
      const yk = yest.getFullYear() + '-' + String(yest.getMonth() + 1).padStart(2, '0') + '-' + String(yest.getDate()).padStart(2, '0');
      const hours = Array(24).fill(0); hours[22] = 3; hours[23] = 2;
      localStorage.setItem('mh_daily', JSON.stringify({ [yk]: { plays: 5, secs: 600, hours, artists: { '周杰伦': 3, '五月天': 2 }, tracks: { '晴天': 2, '夜曲': 1 } } }));
      document.querySelector('.nav-item[data-view="stats"]').click();
      await sleep(400);
      const rptBtn = btnByText('生成听歌报告');
      out.rptBtnExists = !!rptBtn;
      if (rptBtn) {
        rptBtn.click(); await sleep(300);
        out.rptDlgShow = $('#rptDlg').classList.contains('show');
        for (let i = 0; i < 25; i++) { await sleep(200); if (($('#rptImg').naturalWidth || 0) === 750) break; }
        out.rptImgW = $('#rptImg').naturalWidth;
        out.rptWeekTabOn = $('#rptDlg .cd-tpl-btn[data-rg="week"]').classList.contains('on');
        const srcW = $('#rptImg').src;
        $('#rptDlg .cd-tpl-btn[data-rg="year"]').click();
        let yearOk = false;
        for (let i = 0; i < 25; i++) { await sleep(200); if ($('#rptImg').src !== srcW && ($('#rptImg').naturalWidth || 0) === 750) { yearOk = true; break; } }
        out.rptYearRedrew = yearOk;
        out.rptYearTabOn = $('#rptDlg .cd-tpl-btn[data-rg="year"]').classList.contains('on');
        esc(); await sleep(150);
        out.rptClosedByEsc = !$('#rptDlg').classList.contains('show');
      }

      // 5. 标签写回：IPC 直测（合成测试库）+ UI 弹窗
      const raw = await window.desktop.rawTags([${JSON.stringify(F0)}, ${JSON.stringify(F1)}, ${JSON.stringify(F2)}]);
      out.rawKeys = Object.keys(raw).length;
      const w1 = await window.desktop.writeTags([{ path: ${JSON.stringify(F0)}, title: 'E2E测试标题', album: 'E2E专辑' }]);
      out.writeOk = !!(w1 && w1[0] && w1[0].ok);
      const w2 = await window.desktop.writeTags([{ path: ${JSON.stringify(F0)}, title: 'E2E标题2' }]);
      out.writeMergeOk = !!(w2 && w2[0] && w2[0].ok);
      const w3 = await window.desktop.writeTags([{ path: 'C:\\\\fake\\\\x.flac', title: 't' }]);
      out.flacRejected = !!(w3 && w3[0] && w3[0].ok === false && (w3[0].err || '').includes('仅支持'));
      // UI：库视图 🏷 按钮 → 弹窗（晴天.mp3 已完整应被排除，剩 2 行）→ Esc 关闭
      document.querySelector('.nav-item[data-view="library"]').click();
      await sleep(400);
      const tagBtn = btnByText('标签写回');
      out.tagBtnExists = !!tagBtn;
      if (tagBtn) {
        tagBtn.click();
        let dlgOk = false;
        for (let i = 0; i < 40; i++) { await sleep(250); if (document.getElementById('tagDlg') && document.getElementById('tagDlg').querySelectorAll('.tw-ck').length) { dlgOk = true; break; } }
        out.tagDlgRows = document.getElementById('tagDlg') ? document.getElementById('tagDlg').querySelectorAll('.tw-ck').length : 0;
        out.tagDlgOk = dlgOk;
        esc(); await sleep(200);
        out.tagDlgClosedByEsc = !document.getElementById('tagDlg');
      }

      // 6. 播完即停真实钩子：设定后跳到曲尾，ended 应停止且不续播（idx 不变才算停住，防切歌瞬间 paused 假阳性）
      document.querySelector('.nav-item[data-view="timer"]').click();
      await sleep(300);
      $('#stopAfterBtn').click(); await sleep(150);   // 开
      out.stopArmed = S.stopAfterCurrent === true;
      const idxBefore = S.currentIndex;
      if (audio.duration > 2) audio.currentTime = audio.duration - 0.4;
      let settled = false;
      for (let i = 0; i < 30; i++) {
        await sleep(300);
        if (audio.paused) { await sleep(2000); settled = audio.paused && S.currentIndex === idxBefore; break; }
      }
      out.endedStopped = settled;
      out.flagResetAfterEnd = S.stopAfterCurrent === false;

      // 7. 榜单加入队列（网络软断言：拉不到榜单记 skip 不算 fail）
      document.querySelector('.nav-item[data-view="discover"]').click();
      await sleep(500);
      let chartLoaded = false;
      for (let i = 0; i < 60; i++) { await sleep(500); if (document.querySelector('.rec-pl-card[data-pid]')) { chartLoaded = true; break; } }
      out.chartLoaded = chartLoaded;
      if (chartLoaded) {
        const qBefore = S.queue.length;
        document.querySelector('.rec-pl-card[data-pid]').click();
        let addBtn = false;
        for (let i = 0; i < 40; i++) { await sleep(300); if ($('#recPlAdd')) { addBtn = true; break; } }
        out.chartAddBtn = addBtn;
        if (addBtn) {
          $('#recPlAdd').click(); await sleep(500);
          out.chartAdded = S.queue.length > qBefore;
          out.chartQueueLen = S.queue.length;
        }
      }
      return out;
    })()`;

    const r = await withTimeout(cdp('Runtime.evaluate', { expression: probe, awaitPromise: true, returnByValue: true, timeout: 150000 }), 160000, 'probe');
    if (r.exceptionDetails) throw new Error('probe exception: ' + JSON.stringify(r.exceptionDetails).slice(0, 500));
    const out = r.result.value;
    console.log('B2', JSON.stringify(out));

    // Node 侧验证：写回结果用 node-id3 读回 + 备份存在
    const NodeID3 = require('node-id3');
    const t = NodeID3.read(F0) || {};
    out.nodeTitle = t.title; out.nodeAlbum = t.album;
    let bakFiles = [];
    try { bakFiles = fs.readdirSync(path.join(UDD, 'tag-backups')); } catch {}
    out.bakCount = bakFiles.length;
    out.bakHasTarget = bakFiles.some(f => f.includes('晴天'));

    const chk = (name, cond) => { if (!cond) fails.push(name); };
    chk('libTracks=3', out.libTracks === 3);
    chk('playing', out.playing === true);
    chk('stopBtnExists', out.stopBtnExists === true);
    chk('stopOn', out.stopOn === true);
    chk('stopOff', out.stopOff === true);
    chk('eqPanelOpen(#eqNightBtn)', out.eqPanelOpen === true);
    chk('nightOnLS+txt', out.nightOnLS === true && out.nightOnTxt === true);
    chk('nightOffLS', out.nightOffLS === true);
    chk('cardOk', out.cardOk === true);
    chk('tplBtns=3', out.tplBtns === 3);
    chk('tplCleanLS+on', out.tplCleanLS === true && out.tplCleanOn === true);
    chk('tplRedrew', out.tplRedrew === true);
    chk('tplGradLS', out.tplGradLS === true);
    chk('rptBtnExists', out.rptBtnExists === true);
    chk('rptDlgShow', out.rptDlgShow === true);
    chk('rptImgW=750', out.rptImgW === 750);
    chk('rptWeekTabOn', out.rptWeekTabOn === true);
    chk('rptYearRedrew', out.rptYearRedrew === true);
    chk('rptYearTabOn', out.rptYearTabOn === true);
    chk('rptClosedByEsc', out.rptClosedByEsc === true);
    chk('rawKeys=3', out.rawKeys === 3);
    chk('writeOk', out.writeOk === true);
    chk('writeMergeOk', out.writeMergeOk === true);
    chk('flacRejected', out.flacRejected === true);
    chk('nodeTitle=E2E标题2', out.nodeTitle === 'E2E标题2');
    chk('nodeAlbum保留=E2E专辑', out.nodeAlbum === 'E2E专辑');
    chk('backup存在(含晴天)', out.bakCount >= 1 && out.bakHasTarget === true);
    chk('tagBtnExists', out.tagBtnExists === true);
    chk('tagDlgRows=2(已完整的被排除)', out.tagDlgRows === 2);
    chk('tagDlgClosedByEsc', out.tagDlgClosedByEsc === true);
    chk('stopArmed', out.stopArmed === true);
    chk('endedStopped', out.endedStopped === true);
    chk('flagResetAfterEnd', out.flagResetAfterEnd === true);
    if (out.chartLoaded) {
      chk('chartAddBtn', out.chartAddBtn === true);
      chk('chartAdded', out.chartAdded === true);
    } else {
      console.log('CHART_SKIPPED（网络未拉到榜单，软跳过——9224 实测覆盖）');
    }
  } catch (e) {
    fails.push('EXCEPTION: ' + e.message);
    console.log('B2_ERROR', e.message);
  } finally {
    try { appProc && appProc.kill(); } catch {}
    await sleep(400);
    console.log('E2E_FAILS', JSON.stringify(fails));
    console.log('E2E_PASS', fails.length === 0);
    process.exit(fails.length ? 1 : 0);
  }
})();