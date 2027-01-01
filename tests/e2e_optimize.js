/* e2e_optimize.js — 2027-01-01「都修」验证轮（真实 app + CDP，独立 userData/端口）
 * 覆盖：① render 拆分 11 视图回归 ② tbMax 图标（A1）③ qq:search 时长毫秒（A2）
 *       ④ kw:resolve fetchT 链路 ⑤ neAuthRefresh/onStageOpen 新桥 + authSync 抢救（A3/C10）
 *       ⑥ 搜索 UI → 行点击 → 音频真实播放链 ⑦ 舞台开/关门控往返 ⑨ 全源搜索 ⑩ 歌单文件解析 ⑪ 新桥+下载面板按钮（2027-01-01）
 * 用法：node tests/e2e_optimize.js
 */
const { spawn, execSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');
const WebSocket = require('ws');

const ROOT = path.join(__dirname, '..');
const PORT = 9224;
const UDD = 'C:/Users/25435/AppData/Roaming/MusicHub E2E2';

const httpGet = (url) => new Promise((res, rej) => {
  http.get(url, (r) => { let b = ''; r.on('data', c => b += c); r.on('end', () => res(JSON.parse(b))); }).on('error', rej);
});
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const ok = (name, cond, info) => {
  cond ? pass++ : fail++;
  console.log((cond ? '  ✓ ' : '  ✗ ') + name + (info !== undefined ? '  | ' + JSON.stringify(info) : ''));
};

let app = null;
const killApp = () => { try { execSync(`taskkill /PID ${app.pid} /T /F`, { stdio: 'ignore' }); } catch {} };

(async () => {
  try { fs.rmSync(UDD + '/window-state.json', { force: true }); } catch {}   // 清陈旧窗口状态，防 restore-maximize 预置（2027-01-01）
  app = spawn(path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe'),
    ['.', '--remote-debugging-port=' + PORT, '--user-data-dir=' + UDD, '--mute-audio', '--headless'],
    { cwd: ROOT, stdio: 'ignore' });

  // 等 CDP 起来
  let targets = null;
  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    try { targets = await httpGet(`http://127.0.0.1:${PORT}/json`); if (targets.some(t => t.type === 'page')) break; } catch {}
  }
  if (!targets || !targets.some(t => t.type === 'page')) throw new Error('CDP never came up');
  const page = targets.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); });
  let id = 0; const pending = new Map();
  ws.on('message', (m) => { const j = JSON.parse(m); if (j.id && pending.has(j.id)) { pending.get(j.id)(j); pending.delete(j.id); } });
  const send = (method, params) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
    const res = r.result && r.result.result;
    if (r.result && r.result.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 250));
    return res ? res.value : undefined;
  };

  await sleep(2500);

  // ① 启动
  ok('① boot readyState complete', await ev('return document.readyState;') === 'complete');
  ok('① tbMax 存在', await ev('return !!document.querySelector("#tbMax");'));
  ok('① 恰一个 nav 激活（视图可被 persistSession 恢复，不钉死 discover）', await ev('return document.querySelectorAll(".nav-item.active").length;') === 1);

  // ② render 拆分 11 视图回归（空视图内容走 #emptyBox、#viewRoot 为空属原始行为——补 viewTitle 断言）
  const views = ['discover', 'favorites', 'library', 'queue', 'playlist', 'qqplaylist', 'history', 'myplaylist', 'stats', 'timer', 'export'];
  const titleOf = { favorites: '我的收藏', queue: '播放队列', history: '播放历史' };
  for (const v of views) {
    await ev(`document.querySelector('.nav-item[data-view="${v}"]').click();`);
    await sleep(400);
    const len = await ev('return document.querySelector("#viewRoot").innerHTML.length;');
    const title = await ev('return document.querySelector("#viewTitle").textContent;');
    ok(`② 视图 ${v} 渲染`, len > 0 || title === titleOf[v], { len, title });
  }

  // ③ tbMax 图标（A1）：走应用自己的 maximize 桥（main 端 toggle），顺带验证桥链
  await ev('window.desktop.maximize(); return 1;');
  await sleep(900);
  ok('③ A1 最大化 → ❐', await ev('return document.querySelector("#tbMax").textContent;') === '❐');
  await ev('window.desktop.maximize(); return 1;');
  await sleep(900);
  ok('③ A1 还原 → □', await ev('return document.querySelector("#tbMax").textContent;') === '□');

  // ④ A2 qq:search 时长（毫秒）
  const q = await ev(`const r = await window.desktop.qqSearch('稻香', 1); return { n: r.tracks.length, d0: r.tracks[0] && r.tracks[0].duration, total: r.total };`);
  ok('④ A2 qq:search duration ∈ [60s,900s]', q.n > 0 && q.d0 >= 60000 && q.d0 <= 900000, q);

  // ⑤ kw:resolve（fetchT 统一后）
  const kw = await ev(`const r = await window.desktop.kwResolve('周杰伦 稻香', 'flac'); return { hit: !!r, name: r && r.trackName, fmt: r && r.format, url: !!(r && r.url) };`);
  ok('⑤ kw:resolve 命中 + url YES', kw.hit === true && kw.url === true, kw);

  // ⑥ 桥存在性（A3/C10 + authSync 抢救验证）
  const br = await ev(`return {
    neAuthRefresh: typeof window.desktop.neAuthRefresh,
    qqAuthRefresh: typeof window.desktop.qqAuthRefresh,
    onStageOpen: typeof window.desktop.onStageOpen,
    onStageState: typeof window.desktop.onStageState,
    stageClose: typeof window.desktop.stageClose,
    authSync: typeof window.desktop.authSync,
    qqSearch: typeof window.desktop.qqSearch,
    kwResolve: typeof window.desktop.kwResolve,
  };`);
  ok('⑥ 8 桥全为 function', Object.values(br).every(t => t === 'function'), br);
  await ev('window.desktop.neAuthRefresh(); return 1;');   // drawer 为 null → no-op，验不炸
  ok('⑥ A3 neAuthRefresh 调用不炸', true);

  // ⑦ 播放链：搜索 UI → 行点击 → 音频
  await ev(`const el = document.querySelector('#searchInput'); el.value = '稻香'; el.dispatchEvent(new Event('input', { bubbles: true })); return 1;`);
  await sleep(300);
  await ev(`const el = document.querySelector('#searchInput'); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true })); return 1;`);
  let rows = 0;
  for (let i = 0; i < 20; i++) { await sleep(700); rows = await ev('return document.querySelectorAll("#viewRoot .row").length;'); if (rows > 0) break; }
  ok('⑦ 搜索结果渲染', rows > 0, { rows });
  const durText = await ev(`const r0 = document.querySelector('#viewRoot .row'); return r0 ? r0.innerText.replace(/\\s+/g, ' ').slice(0, 80) : null;`);
  ok('⑦ 行文本含时长', !!durText && /\d:\d\d/.test(durText), { durText });
  await ev(`document.querySelector('#viewRoot .row[data-idx="0"]').click(); return 1;`);
  await sleep(3500);
  const t = await ev('return window.__lf ? window.__lf.t() : -1;');
  ok('⑦ 播放链 currentTime > 0', t > 0, { t: Math.round(t * 10) / 10 });

  // ⑧ 舞台开/关门控往返
  await ev('await window.desktop.stageOpen(); return 1;');
  await sleep(1500);
  await ev('window.desktop.stageClose(); return 1;');
  await sleep(800);
  ok('⑧ 舞台开/关往返不炸', true);

  // ⑨ 全源搜索（2027-01-01）：全源按钮 → Enter → 合并结果 + 来源徽章
  await ev(`window.__skipTest.S.view = 'discover'; document.querySelector('.src-btn[data-src="all"]').click(); const i9 = document.querySelector('#searchInput'); i9.value = '稻香'; i9.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return 1;`);
  await sleep(8000);
  const allS = await ev('const S9 = window.__skipTest.S; return { n: S9.results.length, srcs: [...new Set(S9.results.map(t => t.source))], badges: document.querySelectorAll(".src-badge").length };');
  ok('⑨ 全源搜索 合并+徽章', allS.n > 0 && allS.badges > 0, allS);

  // ⑩ 歌单文件解析（2027-01-01）：JSON round-trip / M3U 按名解析 / CSV 导出格式
  const pl = await ev(`const p10 = window.__parsePlFile; if (!p10) return { err: 'no hook' };
    const j = p10('{"name":"t","tracks":[{"source":"ne","onlineId":"MUSIC_1","trackName":"A"},{"onlineId":"123","trackName":"B"}]}', 'json');
    const m = p10('#EXTM3U\\n#EXTINF:223,稻香 - 周杰伦\\nD:/m/dx.mp3\\n#EXTINF:200,七里香\\nhttps://x.com/a.mp3\\n', 'm3u');
    const c = p10('标题,艺人,专辑,时长(秒),在线ID\\n"稻香","周杰伦","12",223,MUSIC_440613\\n', 'csv');
    return { j: j.length, jSrc: j[1] && j[1].source, m: m.length, mPath: !!(m[0] && m[0].path), mKw: !!(m[1] && m[1].onlineId), c: c.length, cSrc: c[0] && c[0].source };`);
  ok('⑩ 歌单解析 JSON/M3U/CSV', pl.j === 2 && pl.jSrc === 'qq' && pl.m === 2 && pl.mPath === true && pl.mKw === true && pl.c === 1 && pl.cSrc === 'ne', pl);

  // ⑪ 新桥 + 下载面板按钮（2027-01-01）
  const br11 = await ev('return { imp: typeof window.desktop.importLoginState, pli: typeof window.desktop.plImportFile, odl: typeof window.desktop.openDlFolder, retry: !!document.getElementById("dpRetry"), close: !!document.getElementById("dpClose") };');
  ok('⑪ 登录导入/歌单导入/打开位置 桥+按钮', br11.imp === 'function' && br11.pli === 'function' && br11.odl === 'function' && br11.retry === true && br11.close === true, br11);

  console.log(`\n${pass} pass / ${fail} fail`);
  ws.close();
  killApp();
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('E2E ERROR:', e.message);
  killApp();
  process.exit(2);
});