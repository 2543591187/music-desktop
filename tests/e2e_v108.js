/* e2e_v108.js — 2026-12-10/11 新功能 E2E（真实 app + CDP）
 * Phase A（本地，必须全过）：库扫描/去重/评分自动收藏/播放/智能歌单/恢复备份确认弹窗取消
 * Phase B（联网，尽力而为）：搜索联想/专辑视图/每日推荐换一批+批次按钮
 * 用法：node e2e_v108.js
 */
const { spawn } = require('child_process');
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
  try {
    try { fs.rmSync(UDD, { recursive: true, force: true }); } catch {}   // 全新用户数据，保证干净 localStorage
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

    // CDP：响应 + 事件双通道
    const pending = new Map();
    const eventHandlers = {};
    let wsId = 0;
    ws.on('message', (msg) => {
      const m = JSON.parse(msg.toString());
      if (m.id !== undefined && pending.has(m.id)) {
        const { resolve, reject } = pending.get(m.id);
        pending.delete(m.id);
        m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
      } else if (m.method && eventHandlers[m.method]) {
        const hs = Array.isArray(eventHandlers[m.method]) ? eventHandlers[m.method] : [eventHandlers[m.method]];
        hs.forEach(h => { try { h(m.params); } catch {} });
      }
    });
    const cdp = (method, params) => new Promise((resolve, reject) => {
      const id = ++wsId;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

    // 原生 confirm 弹窗：记录文本并自动点「取消」
    const dialogs = [];
    (eventHandlers['Page.javascriptDialogOpening'] = eventHandlers['Page.javascriptDialogOpening'] || []).push((p) => {
      dialogs.push({ type: p.type, message: p.message });
      cdp('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
    });

    await cdp('Runtime.enable');
    await cdp('Page.enable');
    await cdp('Page.bringToFront');
    await sleep(1500);

    /* ---------- Phase A：本地功能 ---------- */
    const probeA = `(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const out = {};
      const S = window.__skipTest.S;
      // 1. 设库
      out.libTracks = await window.__e2eSetLib(${JSON.stringify(LIB)});
      // 2. 本地库视图 + 去重
      document.querySelector('.nav-item[data-view="library"]').click();
      await sleep(500);
      out.dupBadges = document.querySelectorAll('.dup-badge').length;
      const dupBtn = [...document.querySelectorAll('.auth-btn')].find(b => b.textContent.includes('隐藏重复'));
      out.dupBtnText = dupBtn ? dupBtn.textContent.trim() : null;
      out.rowsAll = document.querySelectorAll('.list .row').length;
      if (dupBtn) {
        dupBtn.click(); await sleep(350);
        out.rowsHidden = document.querySelectorAll('.list .row').length;
        out.hideDupLS = localStorage.getItem('mh_hidedup');
        const dupBtn2 = [...document.querySelectorAll('.auth-btn')].find(b => b.textContent.includes('显示全部'));
        if (dupBtn2) { dupBtn2.click(); await sleep(350); }
        out.rowsRestored = document.querySelectorAll('.list .row').length;
      }
      // 3. 评分（第一首点 5 星）→ 持久化 + ≥4 自动收藏
      const row = document.querySelector('.list .row');
      if (!row) { out.err = 'no row'; return out; }
      const favBefore = (S.favorites || []).length;
      const star5 = row.querySelector('.rate i[data-star="5"]');
      if (star5) star5.click();
      await sleep(400);
      out.ratedIds = Object.keys(S.ratings || {}).length;
      out.ratingsLS = !!localStorage.getItem('mh_ratings');
      out.trackRegLS = !!localStorage.getItem('mh_trackreg');
      out.favAdded = (S.favorites || []).length - favBefore;
      out.starsOn = row.querySelectorAll('.rate i.on').length;
      // 4. 播放（第一首）
      document.querySelector('.list .row').click();
      await sleep(2600);
      const audio = document.getElementById('audio');
      out.playing = !!audio && !audio.paused && audio.currentTime > 0;
      out.historyLen = (S.history || []).length;
      // 5. 智能歌单（我的歌单页）
      document.querySelector('.nav-item[data-view="myplaylist"]').click();
      await sleep(500);
      const cards = [...document.querySelectorAll('.pl-card')];
      out.smartCards = cards.map(c => ({
        name: (c.querySelector('.pl-name') || {}).textContent || '',
        count: (c.querySelector('.pl-count') || {}).textContent || '',
      }));
      const ratedCard = cards.find(c => (c.querySelector('.pl-name') || {}).textContent === '高分歌曲');
      if (ratedCard) {
        ratedCard.click(); await sleep(500);
        out.ratedRows = document.querySelectorAll('.list .row').length;
      }
      return out;
    })()`;
    const rA = await withTimeout(cdp('Runtime.evaluate', { expression: probeA, awaitPromise: true, returnByValue: true }), 60000, 'probeA');
    if (rA.exceptionDetails) throw new Error('probeA: ' + JSON.stringify(rA.exceptionDetails).slice(0, 400));
    const A = rA.result.value;
    console.log('PHASE_A', JSON.stringify(A));

    /* ---------- Phase A2：恢复备份确认弹窗（取消路径） ---------- */
    const probeDlg = `(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const out = {};
      document.querySelector('.nav-item[data-view="export"]').click();
      await sleep(500);
      const btn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('恢复备份'));
      out.found = !!btn;
      if (btn) { btn.click(); await sleep(300); out.flowDone = true; }
      return out;
    })()`;
    const rDlg = await withTimeout(cdp('Runtime.evaluate', { expression: probeDlg, awaitPromise: true, returnByValue: true }), 30000, 'probeDlg');
    if (rDlg.exceptionDetails) throw new Error('probeDlg: ' + JSON.stringify(rDlg.exceptionDetails).slice(0, 400));
    const D = rDlg.result.value;
    console.log('PHASE_DLG', JSON.stringify(D), 'dialogs=', JSON.stringify(dialogs));

    /* ---------- Phase B：联网功能（尽力而为） ---------- */
    const probeB = `(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const out = {};
      const S = window.__skipTest.S;
      // 1. 搜索联想
      const input = document.querySelector('#searchInput');
      input.value = '周杰伦';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(3000);
      const sug = document.querySelector('#searchSug');
      out.sugVisible = !!sug && sug.style.display !== 'none' && sug.querySelectorAll('.sg-item').length > 0;
      out.sugCount = sug ? sug.querySelectorAll('.sg-item').length : 0;
      // 2. 专辑视图（搜索结果里的 album-link）
      const al = document.querySelector('.album-link');
      if (al) {
        al.click(); await sleep(600);
        out.albumView = S.view === 'album';
        out.albumName = S.album ? S.album.name : null;
        out.albumRows = document.querySelectorAll('.list .row').length;
      } else { out.albumView = null; }
      // 3. 每日推荐：先进发现页 → 点「返回每日推荐」清掉搜索态 → 测换一批 + 批次按钮
      document.querySelector('.nav-item[data-view="discover"]').click();
      await sleep(600);
      const backRec = document.querySelector('.ah-back');
      out.backRecFound = !!backRec;
      if (backRec) { backRec.click(); await sleep(800); }
      out.recPlayAll = !!document.querySelector('#recPlayAll');
      out.recReroll = !!document.querySelector('#recReroll');
      out.recRows = document.querySelectorAll('.list .row').length;
      if (out.recReroll) {
        document.querySelector('#recReroll').click();
        await sleep(4000);
        out.afterReroll = {
          prev: !!document.querySelector('#recBatchPrev'),
          next: !!document.querySelector('#recBatchNext'),
          rows: document.querySelectorAll('.list .row').length,
        };
        const prevBtn = document.querySelector('#recBatchPrev');
        if (prevBtn && !prevBtn.disabled) {
          prevBtn.click(); await sleep(400);
          out.batchIdxAfterPrev = S._rec ? S._rec.batchIdx : null;
          const nextBtn = document.querySelector('#recBatchNext');
          if (nextBtn && !nextBtn.disabled) {
            nextBtn.click(); await sleep(400);
            out.batchIdxAfterNext = S._rec ? S._rec.batchIdx : null;
          }
        }
        out.recRowsAfter = document.querySelectorAll('.list .row').length;
      }
      return out;
    })()`;
    let B = null;
    try {
      const rB = await withTimeout(cdp('Runtime.evaluate', { expression: probeB, awaitPromise: true, returnByValue: true }), 60000, 'probeB');
      if (rB.exceptionDetails) throw new Error('probeB: ' + JSON.stringify(rB.exceptionDetails).slice(0, 300));
      B = rB.result.value;
      console.log('PHASE_B', JSON.stringify(B));
    } catch (e) {
      console.log('PHASE_B_SKIPPED', e.message);
    }

    /* ---------- 判定 ---------- */
    const fails = [];
    const chk = (name, cond, got) => { if (!cond) fails.push(name + (got !== undefined ? ' got=' + JSON.stringify(got) : '')); };
    chk('libTracks=3', A.libTracks === 3, A.libTracks);
    chk('dupBadges=2', A.dupBadges === 2, A.dupBadges);
    chk('dupBtnText 隐藏重复（2 首）', /隐藏重复（2 首）/.test(A.dupBtnText || ''), A.dupBtnText);
    chk('rowsAll=3', A.rowsAll === 3, A.rowsAll);
    chk('rowsHidden=1', A.rowsHidden === 1, A.rowsHidden);
    chk('hideDupLS=1', A.hideDupLS === '1', A.hideDupLS);
    chk('rowsRestored=3', A.rowsRestored === 3, A.rowsRestored);
    chk('ratedIds=1', A.ratedIds === 1, A.ratedIds);
    chk('ratingsLS', A.ratingsLS === true, A.ratingsLS);
    chk('trackRegLS', A.trackRegLS === true, A.trackRegLS);
    chk('favAdded=1 (≥4星自动收藏)', A.favAdded === 1, A.favAdded);
    chk('starsOn=5', A.starsOn === 5, A.starsOn);
    chk('playing', A.playing === true, A.playing);
    chk('historyLen>=1', A.historyLen >= 1, A.historyLen);
    chk('smartCards=3', A.smartCards && A.smartCards.length === 3, A.smartCards);
    const ratedCardInfo = (A.smartCards || []).find(c => c.name === '高分歌曲');
    chk('高分歌曲 count>=1', ratedCardInfo && parseInt(ratedCardInfo.count) >= 1, ratedCardInfo);
    chk('recentCard count>=1', (A.smartCards || []).some(c => c.name === '最近播放' && parseInt(c.count) >= 1), A.smartCards);
    chk('ratedRows=1', A.ratedRows === 1, A.ratedRows);
    chk('restoreBtn found', D.found === true, D);
    chk('dialogFlowDone', D.flowDone === true, D);
    chk('confirm 弹窗=1 且文本正确', dialogs.length === 1 && /恢复备份将覆盖.*确定继续/.test(dialogs[0].message || ''), dialogs);
    chk('弹窗取消后应用存活', D.flowDone === true);

    // Phase B 为尽力项：仅在有网络数据时判定
    if (B) {
      if (B.sugCount > 0) chk('搜索联想有候选', B.sugVisible === true, B);
      if (B.albumView !== null) chk('专辑视图', B.albumView === true && B.albumRows >= 1, B);
      chk('返回每日推荐按钮', B.backRecFound === true, B);
      if (B.recReroll) {
        chk('每日推荐按钮组', B.recPlayAll === true, B);
        if (B.afterReroll) chk('换一批后批次按钮', B.afterReroll.prev === true || B.afterReroll.next === true, B.afterReroll);
        if (B.batchIdxAfterPrev !== undefined) chk('上一批后 batchIdx=1', B.batchIdxAfterPrev === 1, B.batchIdxAfterPrev);
        if (B.batchIdxAfterNext !== undefined) chk('下一批后 batchIdx=0', B.batchIdxAfterNext === 0, B.batchIdxAfterNext);
        if (B.recRowsAfter !== undefined) chk('批次切换后列表非空', B.recRowsAfter > 0, B.recRowsAfter);
      }
    }

    const ok = fails.length === 0;
    console.log('E2E_FAILS', JSON.stringify(fails));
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