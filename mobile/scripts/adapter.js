/* ============================================================================
 * adapter.js — 音集 MusicHub 安卓适配层（window.desktop 的 Android 实现）
 * ----------------------------------------------------------------------------
 * 桌面版 UI（index.html）经 window.desktop.* 调 Electron 主进程；本适配层用
 * Capacitor 插件等价实现同一接口（preload.js 的 72 个方法签名一一对应）。
 *
 * 网络层 = CapacitorHttp（原生 HTTP，无 CORS），handler 逻辑逐行移植自
 * main.js（track 形状 onlineId/trackName/artistName/artistIds/collectionName/
 * duration/cover/cover 与主进程返回完全一致，渲染层零改动）。
 * 桌面专属能力（托盘/迷你窗/桌面歌词/缓存/更新）：no-op 或省略——渲染层有
 * 存在性守卫，自动优雅降级（如"仅桌面版可用"提示）。
 * 里程碑：M1 网络核心 → M2 下载/卡片分享/歌单导入 → M3 SAF 本地库/扫码登录/闹钟。
 * ========================================================================== */
import { CapacitorHttp, registerPlugin } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { Filesystem as CapFilesystem } from '@capacitor/filesystem';
import { LocalNotifications } from '@capacitor/local-notifications';   // A5 早起闹钟
import { Share as CapShare } from '@capacitor/share';

// M3 登录窗插件（原生 LoginWebActivity：官方登录页 + cookie 捕获；经 capacitor.plugins.json 注册）
const LoginWeb = registerPlugin('LoginWeb');
const LocalLib = registerPlugin('LocalLib');   // A4 本地库 SAF 导入

/* ------------------------------ 手机壳：竖屏适配开关 + 抽屉导航（M2） ------------------------------ */
// html.mh-mobile：mobile.css 全部规则限定此类（桌面版不加载 mobile.css，双重保险零影响）
try { document.documentElement.classList.add('mh-mobile'); } catch (e) { /* ignore */ }

document.addEventListener('DOMContentLoaded', () => {
  try {
    const sidebar = document.querySelector('.sidebar');
    if (!sidebar) return;
    const mask = document.createElement('div');
    mask.className = 'mh-sb-mask';
    const burger = document.createElement('button');
    burger.className = 'mh-burger';
    burger.setAttribute('aria-label', '打开导航');
    burger.textContent = '\u2630'; // ☰
    document.body.appendChild(mask);
    document.body.appendChild(burger);
    const close = () => { sidebar.classList.remove('open'); mask.classList.remove('show'); };
    burger.addEventListener('click', () => {
      if (sidebar.classList.contains('open')) close();
      else { sidebar.classList.add('open'); mask.classList.add('show'); }
    });
    mask.addEventListener('click', close);
    // 点导航项/数据源切换/搜索建议后自动收抽屉（事件委托，不影响渲染层自己的 handler）
    sidebar.addEventListener('click', (e) => {
      if (e.target.closest('.nav-item') || e.target.closest('.src-btn') || e.target.closest('.search-sug')) close();
    });
    // 回车执行搜索也自动收抽屉（直接看结果，2026-12-19 用户反馈搜索挡侧边栏同轮修）
    try {
      const si = document.querySelector('#searchInput');
      if (si) si.addEventListener('keydown', (e) => { if (e.key === 'Enter') close(); });
    } catch (e) { /* ignore */ }
    // 返回键：抽屉开着先关抽屉，否则退出应用（SPA 无历史后退语义）
    try {
      CapApp.addListener('backButton', () => {
        if (sidebar.classList.contains('open')) { close(); return; }
        CapApp.exitApp();
      });
    } catch (e) { /* ignore */ }
    // A6：检查更新入口（侧栏底部；nav-item 类复用抽屉点击自动收起委托）
    try {
      const upd = document.createElement('div');
      upd.className = 'nav-item mh-upd';
      upd.style.cssText = 'margin-top:auto;padding:12px 16px;font-size:13px;opacity:.75;cursor:pointer;';
      upd.textContent = '🔄 检查更新';
      upd.addEventListener('click', () => { close(); checkUpdate(false); });
      sidebar.appendChild(upd);
    } catch (e) { /* ignore */ }
  } catch (e) { console.log('[adapter] drawer wiring failed:', e && e.message); }
});

/* ------------------------------ 底层请求（移植 main.js netJson/qqJson） ------------------------------ */
const NE_UA = 'Mozilla/5.0'; // main.js netJson 同款（勿"优化"，端点可能校验）
const QQ_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function parseBody(d) {
  if (typeof d === 'string') { try { return JSON.parse(d); } catch (e) { return d; } }
  return d;
}

async function netJson(url, opts) {
  // 15s 超时（对齐 main.js AbortController）；opts={method,headers,body} 供登录态请求（M3）
  const o = opts || {};
  const req = {
    url, method: o.method || 'GET',
    headers: Object.assign({ 'User-Agent': NE_UA, 'Referer': 'https://music.163.com/' }, o.headers || {}),
    connectTimeout: 15000, readTimeout: 15000,
  };
  if (o.body !== undefined && o.body !== null) req.data = o.body;
  const r = await CapacitorHttp.request(req);
  return parseBody(r.data);
}

// qijieya 瞬时故障退避重试（A3 2026-12-19）：502/超时多为临时（实测次日自愈），状态码检查 + 3 次、间隔 1.2s
async function netJsonRetry(url, attempts = 3, delayMs = 1200) {
  let lastErr = null;
  for (let i = 0; i < attempts; i++) {
    try {
      const r = await CapacitorHttp.request({
        url, method: 'GET',
        headers: { 'User-Agent': NE_UA, 'Referer': 'https://music.163.com/' },
        connectTimeout: 15000, readTimeout: 15000,
      });
      if (r.status >= 200 && r.status < 300) return parseBody(r.data);
      lastErr = new Error('HTTP ' + r.status);
    } catch (e) { lastErr = e; }
    if (i < attempts - 1) await new Promise((res) => setTimeout(res, delayMs));
  }
  throw lastErr;
}

async function qqJson(url) {
  const r = await CapacitorHttp.request({
    url, method: 'GET',
    headers: { 'User-Agent': QQ_UA, 'Referer': 'https://y.qq.com/' },
    connectTimeout: 15000, readTimeout: 15000,
  });
  return parseBody(r.data);
}

/* ------------------------------ 公共整形（移植 main.js） ------------------------------ */
// 批量封面：官方 song/detail 一次拿一页（id→picUrl 映射），移植 main.js batchCover
async function batchCover(ids) {
  if (!ids.length) return {};
  try {
    const j = await netJson(`https://music.163.com/api/song/detail?ids=${encodeURIComponent('[' + ids.join(',') + ']')}`);
    const map = {};
    (j.songs || []).forEach(s => { if (s.album && s.album.picUrl) map[s.id] = s.album.picUrl; });
    return map;
  } catch (e) { return {}; }
}

// 搜索结果 → 应用内 track 形状（与 main.js net:search/net:artist-songs 完全一致）
function toTrack(it, coverMap) {
  return {
    onlineId: String(it.id),
    trackName: it.name || '',
    artistName: (it.artists || []).map(a => a.name).join('/'),
    artistIds: (it.artists || []).map(a => String(a.id || '')).filter(Boolean),
    collectionName: (it.album && it.album.name) || '',
    duration: it.duration || 0,
    cover: coverMap ? (coverMap[it.id] || '') : ((it.album && it.album.picUrl) || ''),
  };
}

/* ------------------------------ 网易云接口（移植 main.js net:*） ------------------------------ */
// 搜索：官方 API 真分页 + 批量封面（main.js 911-931）
async function netSearch(word, page, num) {
  try {
    const limit = num || 50;
    const offset = ((page || 1) - 1) * limit;
    const j = await netJson(`https://music.163.com/api/search/get?s=${encodeURIComponent(word)}&limit=${limit}&offset=${offset}&type=1`);
    const songs = (j.result && j.result.songs) || [];
    const total = (j.result && j.result.songCount) || songs.length;
    const coverMap = await batchCover(songs.map(s => s.id));
    return { tracks: songs.map(it => toTrack(it, coverMap)), total };
  } catch (e) { console.log('[adapter net:search] failed:', e && e.message); return { tracks: [], total: 0 }; }
}

// 艺人搜索：官方 type=2 已下线，从歌曲搜索推导（main.js 934-948）
async function netArtists(word, limit) {
  try {
    const j = await netJson(`https://music.163.com/api/search/get?s=${encodeURIComponent(word)}&limit=100&offset=0&type=1`);
    const songs = (j.result && j.result.songs) || [];
    const seen = new Map();
    for (const s of songs) for (const a of (s.artists || [])) {
      if (!a || !a.id) continue;
      const k = String(a.id);
      if (!seen.has(k)) seen.set(k, { id: a.id, name: a.name || '', avatar: a.img1v1Url || '', n: 0 });
      seen.get(k).n++;
    }
    const artists = [...seen.values()].sort((x, y) => y.n - x.n).slice(0, limit || 8);
    return { artists: artists.map(a => ({ onlineId: String(a.id), name: a.name, avatar: a.avatar, songCount: 0 })), total: seen.size };
  } catch (e) { console.log('[adapter net:artists] failed:', e && e.message); return { artists: [], total: 0 }; }
}

// 艺人歌曲：按艺人名搜索 + 按艺人 id 过滤（main.js 951-969）
async function netArtistSongs(artistId, artistName, limit) {
  try {
    const j = await netJson(`https://music.163.com/api/search/get?s=${encodeURIComponent(String(artistName || ''))}&limit=100&offset=0&type=1`);
    const songs = ((j.result && j.result.songs) || []).filter(s => (s.artists || []).some(a => String(a.id) === String(artistId)));
    const total = songs.length;
    const top = songs.slice(0, limit || 30);
    const coverMap = await batchCover(top.map(s => s.id));
    return { tracks: top.map(it => toTrack(it, coverMap)), total };
  } catch (e) { console.log('[adapter net:artist-songs] failed:', e && e.message); return { tracks: [], total: 0 }; }
}

// 推荐歌单：官方榜单作歌单源（main.js 972-984）
async function netRecPlaylists() {
  try {
    const j = await netJson('https://music.163.com/api/toplist');
    const playlists = (j.list || []).slice(0, 12).map(t => ({
      onlineId: String(t.id),
      name: t.name || '',
      trackCount: t.trackCount || 0,
      updateFrequency: t.updateFrequency || '',
      cover: t.coverImgUrl || '',
    }));
    return { playlists };
  } catch (e) { console.log('[adapter net:rec-playlists] failed:', e && e.message); return { playlists: [] }; }
}

// 歌单曲目：playlist/detail 直出（main.js 986-1001）
async function netPlaylistTracks(id) {
  try {
    const j = await netJson('https://music.163.com/api/playlist/detail?id=' + encodeURIComponent(String(id)));
    const pl = j.result || {};
    const tracks = (pl.tracks || []).map(it => toTrack(it, null)); // cover 取 album.picUrl
    return { name: pl.name || '', tracks };
  } catch (e) { console.log('[adapter net:playlist-tracks] failed:', e && e.message); return { name: '', tracks: [] }; }
}

// 批量歌曲详情：{id: {cover, duration, album}}（main.js 1107-1126）
async function netSongDetails(ids) {
  const out = {};
  const list = (Array.isArray(ids) ? ids : []).map(String).filter(x => /^\d+$/.test(x));
  for (let i = 0; i < list.length; i += 100) {
    const chunk = list.slice(i, i + 100);
    if (!chunk.length) continue;
    try {
      const j = await netJson(`https://music.163.com/api/song/detail?ids=${encodeURIComponent('[' + chunk.join(',') + ']')}`);
      (j.songs || []).forEach(s => {
        if (!s || !s.id) return;
        out[s.id] = {
          cover: (s.album && s.album.picUrl) || '',
          duration: s.duration || 0,
          album: (s.album && s.album.name) || '',
        };
      });
    } catch (e) { console.log('[adapter net:song-details] batch failed:', e && e.message); }
  }
  return out;
}

// 整曲地址：meting 302 → 最终 CDN mp3（main.js 1128-1146；HEAD 用 disableRedirects 等价 redirect:manual）
async function netPlayUrl(id) {
  try {
    const j = await netJsonRetry(`https://api.qijieya.cn/meting/?type=song&id=${encodeURIComponent(id)}`);
    const proxyUrl = Array.isArray(j) && j[0] && j[0].url;
    if (!proxyUrl) return null;
    try {
      const hr = await CapacitorHttp.request({
        url: proxyUrl, method: 'HEAD', disableRedirects: true,
        headers: { 'User-Agent': NE_UA, 'Referer': 'https://music.163.com/' },
        connectTimeout: 15000, readTimeout: 15000,
      });
      if (hr.status === 301 || hr.status === 302) {
        const h = hr.headers || {};
        const loc = h.location || h.Location || h.LOCATION;
        if (loc) return String(loc).replace(/^http:\/\//, 'https://');
      }
    } catch (e) { /* HEAD 失败走下方兜底 */ }
    return String(proxyUrl).replace(/^http:\/\//, 'https://');
  } catch (e) {
    console.log('[adapter net:playurl] primary failed:', e && e.message, '- trying direct');
    try {
      const j = await netJson(`https://api.qijieya.cn/meting/?type=song&id=${encodeURIComponent(id)}`);
      return Array.isArray(j) && j[0] && j[0].url ? String(j[0].url).replace(/^http:\/\//, 'https://') : null;
    } catch (e2) { console.log('[adapter net:playurl] fallback failed:', e2 && e2.message); return null; }
  }
}

// 歌词 LRC：官方 lyric?id&lv=0，vkeys 兜底（main.js 1148-1165）
async function netLyric(id) {
  try {
    const j = await netJson(`https://music.163.com/api/song/lyric?id=${encodeURIComponent(id)}&lv=0`);
    const lrc = (j && j.lrc && j.lrc.lyric) || null;
    if (lrc) {
      const firstLine = String(lrc).split('\n').find(l => l.includes(']'));
      console.log(`[adapter lyric] id=${id} firstLine=${firstLine ? firstLine.substring(0, 60) : 'none'}`);
    }
    return lrc;
  } catch (e) {
    console.log(`[adapter lyric] official failed for id=${id}:`, e && e.message);
    try {
      const j = await netJson(`https://api.vkeys.cn/v2/music/netease/lyric?id=${encodeURIComponent(id)}`);
      return (j && j.data && (j.data.lrc || j.data.tlyric)) || (j && j.lrc) || null;
    } catch (e2) { console.log('[adapter lyric] vkeys fallback failed:', e2 && e2.message); return null; }
  }
}

/* ------------------------------ 更新检查（A6 2026-12-19） ------------------------------ */
// 注入式轻量对话框：适配层自己的 UI 不走渲染层 IIFE 里的 toast（拿不到），z-index 400 盖过一切应用浮层
function mhDialog(opts) {
  return new Promise((resolve) => {
    try {
      const ov = document.createElement('div');
      ov.style.cssText = 'position:fixed;inset:0;z-index:400;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;';
      const box = document.createElement('div');
      box.style.cssText = 'background:var(--card,#1e1e24);color:var(--foreground,#eee);border-radius:14px;padding:20px 18px 14px;max-width:82vw;width:320px;box-shadow:0 8px 32px rgba(0,0,0,.5);font-size:14px;';
      const t = document.createElement('div');
      t.textContent = opts.title || '';
      t.style.cssText = 'font-weight:700;font-size:16px;margin-bottom:10px;';
      const body = document.createElement('div');
      body.innerHTML = opts.html || '';
      body.style.cssText = 'line-height:1.6;margin-bottom:16px;word-break:break-all;';
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:10px;justify-content:flex-end;';
      (opts.buttons || [{ text: '好', value: null, primary: true }]).forEach((b) => {
        const btn = document.createElement('button');
        btn.textContent = b.text;
        btn.style.cssText = 'padding:8px 16px;border-radius:9px;border:1px solid var(--border,#444);background:' + (b.primary ? 'var(--accent,#e9435f)' : 'transparent') + ';color:' + (b.primary ? '#fff' : 'inherit') + ';font-size:14px;cursor:pointer;';
        btn.onclick = () => { try { document.body.removeChild(ov); } catch (e) { /* ignore */ } resolve(b.value !== undefined ? b.value : null); };
        row.appendChild(btn);
      });
      box.appendChild(t); box.appendChild(body); box.appendChild(row);
      ov.appendChild(box);
      document.body.appendChild(ov);
    } catch (e) { console.log('[adapter] mhDialog failed:', e && e.message); resolve(null); }
  });
}

const UPDATE_REPO = '2543591187/music-android';
function verNum(v) { return String(v || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0); }
function verNewer(a, b) {
  const x = verNum(a), y = verNum(b);
  for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
  return false;
}
async function fetchLatestRelease() {
  // api.github.com 直连优先，失败走 gh-proxy 镜像 API
  const paths = [
    'https://api.github.com/repos/' + UPDATE_REPO + '/releases/latest',
    'https://gh-proxy.com/https://api.github.com/repos/' + UPDATE_REPO + '/releases/latest',
  ];
  let lastErr = null;
  for (const u of paths) {
    try {
      // 8s 竞赛超时：国内直连 api.github.com 可挂起数十秒（插件自带 12s connectTimeout 也迟迟不触发），
      // 竞赛超时让 gh-proxy 回退更快生效（实证 2026-12-19：A6 弹窗在 ~24-48s 后才出现，探针 8s 窗口错过）
      const r = await Promise.race([
        CapacitorHttp.request({ url: u, method: 'GET', headers: { 'Accept': 'application/vnd.github+json', 'User-Agent': 'MusicHub-Android' } }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout 8s')), 8000)),
      ]);
      if (r.status >= 200 && r.status < 300) return parseBody(r.data);
      lastErr = new Error('HTTP ' + r.status);
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}
async function checkUpdate(silent) {
  let cur = '0.0.0';
  try { cur = (await CapApp.getInfo()).version || '0.0.0'; } catch (e) { /* ignore */ }
  let rel = null;
  try { rel = await fetchLatestRelease(); }
  catch (e) {
    if (!silent) await mhDialog({ title: '检查失败', html: String((e && e.message) || e), buttons: [{ text: '关闭', value: null }] });
    return { error: String((e && e.message) || e) };
  }
  const tag = rel && rel.tag_name ? String(rel.tag_name) : '';
  if (!tag) {
    if (!silent) await mhDialog({ title: '检查失败', html: '发布数据异常', buttons: [{ text: '关闭', value: null }] });
    return { error: 'bad release data' };
  }
  if (!verNewer(tag, cur)) {
    if (!silent) await mhDialog({ title: '已是最新版本', html: '当前版本 <b>v' + cur + '</b>，暂无更新。', buttons: [{ text: '好', value: null, primary: true }] });
    return { current: cur, latest: tag, update: false };
  }
  const apk = ((rel.assets || [])[0] || {}).browser_download_url || '';
  const go = await mhDialog({
    title: '发现新版本 ' + tag,
    html: '当前 v' + cur + ' → 最新 <b>' + tag + '</b><br>将打开浏览器下载 APK，下载后安装即覆盖升级（数据保留）。',
    buttons: [{ text: '取消', value: false }, { text: '立即下载', value: true, primary: true }],
  });
  if (go && apk) {
    // release 文件直连不通（用户网络实测），下载走 gh-proxy 镜像直链
    const mUrl = 'https://gh-proxy.com/' + apk;
    LoginWeb.openUrl({ url: mUrl }).catch(() => { LoginWeb.openUrl({ url: apk }).catch(() => { /* ignore */ }); });
  }
  return { current: cur, latest: tag, update: true };
}

// 翻译歌词：tlyric 字段（main.js 1167-1177）
async function netTlyric(id) {
  try {
    const j = await netJson(`https://music.163.com/api/song/lyric?id=${encodeURIComponent(id)}&lv=0&kv=-1&tv=-1`);
    return (j && j.tlyric && j.tlyric.lyric) || null;
  } catch (e) {
    try {
      const j = await netJson(`https://api.vkeys.cn/v2/music/netease/lyric?id=${encodeURIComponent(id)}`);
      return (j && j.data && j.data.tlyric) || null;
    } catch (e2) { return null; }
  }
}

// 图片转 dataURL（卡片封面代理；main.js 1179-1192；≤12MB，非 image/* 按 jpeg）
async function netImage(url) {
  try {
    if (!/^https?:\/\//i.test(String(url || ''))) return null;
    const r = await CapacitorHttp.request({
      url, method: 'GET',
      headers: { 'User-Agent': NE_UA, 'Referer': 'https://music.163.com/' },
      responseType: 'arraybuffer',
      connectTimeout: 15000, readTimeout: 15000,
    });
    let b64 = r.data;
    if (b64 && typeof b64 === 'object' && b64.base64) b64 = b64.base64; // 个别版本包一层
    if (typeof b64 !== 'string' || !b64.length) return null;
    if (b64.length * 0.75 > 12 * 1024 * 1024) return null; // 12MB 上限（对齐 main.js）
    const ct = String((r.headers && (r.headers['content-type'] || r.headers['Content-Type'])) || '').split(';')[0];
    return 'data:' + (ct.startsWith('image/') ? ct : 'image/jpeg') + ';base64,' + b64;
  } catch (e) { console.log('[adapter net:image] failed:', e && e.message); return null; }
}

/* ------------------------------ QQ 音乐接口（移植 main.js qq:*） ------------------------------ */
// 搜索：官方 soso 接口 + pmid 拼封面 CDN（main.js 1234-1254）
async function qqSearch(word, page) {
  try {
    const limit = 50;
    const j = await qqJson(`https://c.y.qq.com/soso/fcgi-bin/client_search_cp?agg=1&cr=1&p=${page}&n=${limit}&w=${encodeURIComponent(word)}&format=json&new_json=1`);
    const songs = (j.data && j.data.song && j.data.song.list) || [];
    const tracks = songs.map(it => ({
      source: 'qq',
      onlineId: it.mid,
      trackName: it.name || '',
      artistName: (it.singer || []).map(a => a.name).join('/'),
      collectionName: (it.album && it.album.name) || '',
      duration: it.interval || 0, // 秒
      cover: it.album && it.album.pmid
        ? 'https://y.gtimg.cn/music/photo_new/T002R300x300M000' + String(it.album.pmid).replace(/_\d+$/, '') + '.jpg'
        : '',
    })).filter(t => t.onlineId && t.trackName);
    const total = (j.data && j.data.song && Number(j.data.song.totalnum)) || songs.length;
    return { tracks, total: Math.max(total, 0) };
  } catch (e) { console.log('[adapter qq:search] failed:', e && e.message); return { tracks: [], total: 0 }; }
}

// 整曲地址：musicu.fcg vkey（移植 main.js 1289-1317；A2：注入 QQ 登录 cookie → VIP 歌可解析）
async function qqPlayUrl(mid) {
  try {
    const ck = getQQCookies();
    const logged = qqLogged(ck);
    const uin = logged ? ck.uin : '0';
    const body = JSON.stringify({
      req_1: {
        module: 'vkey.GetVkeyServer', method: 'CgiGetVkey',
        param: {
          filename: [`C400${mid}.m4a`], guid: '10000',
          songmid: [mid], songtype: [0], uin, loginflag: 1, platform: '20',
        },
      },
      loginUin: uin,
      comm: { uin, format: 'json', ct: 24, cv: 0 },
    });
    const headers = {
      'User-Agent': QQ_UA, 'Referer': 'https://y.qq.com/',
      'content-type': 'application/json;charset=UTF-8',
    };
    if (logged) headers['Cookie'] = qqCookieHeader(ck);
    const r = await CapacitorHttp.request({
      url: 'https://u.y.qq.com/cgi-bin/musicu.fcg',
      method: 'POST',
      headers,
      data: body,
      connectTimeout: 15000, readTimeout: 15000,
    });
    const j = parseBody(r.data);
    const d = j && j.req_1 && j.req_1.data;
    const m = d && d.midurlinfo && d.midurlinfo[0];
    if (!m || !m.purl) return null; // VIP/无版权 → 无播放地址
    const sip = Array.isArray(d.sip) ? d.sip[0] : d.sip;
    return (sip || 'https://ws.stream.qqmusic.qq.com/') + m.purl;
  } catch (e) { console.log('[adapter qq:playurl] failed mid=' + mid + ':', e && e.message); return null; }
}

// 歌词：qijieya 代理（QQ 官方直连已限流；main.js 1301-1307）
async function qqLyric(mid) {
  try {
    const r = await CapacitorHttp.request({
      url: `https://api.qijieya.cn/meting/?server=tencent&type=lrc&id=${encodeURIComponent(mid)}`,
      method: 'GET', responseType: 'text',
      headers: { 'User-Agent': QQ_UA },
      connectTimeout: 15000, readTimeout: 15000,
    });
    const t = typeof r.data === 'string' ? r.data : '';
    return /^\[ti:|^\[0\d{2}:/m.test(t) ? t : null;
  } catch (e) { console.log('[adapter qq:lyric] failed mid=' + mid + ':', e && e.message); return null; }
}

/* ------------------------------ QQ 音乐登录 + VIP 解锁 + 歌单同步（A2 2026-12-19） ------------------------------ */
// 登录态存储：mh_qq_cookie = "***"
// （LoginWebActivity qq 模式已做 4 域合并 + pt_ 前缀映射，等价桌面 readQQCookies 的输出）
function getQQCookies() {
  try {
    const s = localStorage.getItem('mh_qq_cookie') || '';
    const map = {};
    s.split(';').forEach((part) => {
      const eq = part.indexOf('=');
      if (eq > 0) map[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
    });
    return map;
  } catch (e) { return {}; }
}
function qqCookieHeader(ck) {
  return Object.entries(ck).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('; ');
}
function qqLogged(ck) { return !!(ck && ck.uin && (ck.p_skey || ck.qqmusic_key)); }

// 渲染层 qqplaylist 视图经 onQQAuthChanged 收登录态变化（登录成功→切视图+自动同步；取消/登出→恢复按钮）
let qqAuthChangedCb = null;
function onQQAuthChanged(cb) { qqAuthChangedCb = cb || null; return () => { qqAuthChangedCb = null; }; }
function emitQQAuthChanged(loggedIn) {
  if (qqAuthChangedCb) { try { qqAuthChangedCb({ loggedIn: !!loggedIn }); } catch (e) { /* ignore */ } }
}

async function qqAuthOpen() {
  try {
    const res = await LoginWeb.webLogin({ url: 'https://y.qq.com', mode: 'qq' });
    if (res && res.ok && res.cookies) {
      localStorage.setItem('mh_qq_cookie', res.cookies);
      emitQQAuthChanged(true);
      return { ok: true };
    }
    // 取消/失败：未登录时通知渲染层恢复按钮态（渲染层 loggedIn:false 分支 → render）
    if (!qqLogged(getQQCookies())) emitQQAuthChanged(false);
    return { ok: false, cancelled: !!(res && res.cancelled) };
  } catch (e) {
    console.log('[adapter qqAuthOpen] failed:', e && e.message);
    if (!qqLogged(getQQCookies())) emitQQAuthChanged(false);
    return { ok: false };
  }
}
async function qqAuthStatus() { return { loggedIn: qqLogged(getQQCookies()) }; }
async function qqAuthLogout() {
  try { localStorage.removeItem('mh_qq_cookie'); } catch (e) { /* ignore */ }
  // 全局 cookie 罐清空安全：两端登录态都存 localStorage（mh_netease_cookie/mh_qq_cookie），
  // 罐子只服务登录窗轮询；不清的话下次开窗会拿陈旧 QQ cookie 立即「假成功」
  try { await LoginWeb.clearCookies(); } catch (e) { /* ignore */ }
  emitQQAuthChanged(false);
  return { ok: true };
}

// qqPost：musicu.fcg POST（移植 main.js 1642-1649 + A2 Cookie 注入——私有歌单需登录态）
async function qqPost(body) {
  const ck = getQQCookies();
  const headers = { 'content-type': 'application/json;charset=UTF-8', 'User-Agent': QQ_UA, 'Referer': 'https://y.qq.com/' };
  if (qqLogged(ck)) headers['Cookie'] = qqCookieHeader(ck);
  const r = await CapacitorHttp.request({
    url: 'https://u.y.qq.com/cgi-bin/musicu.fcg', method: 'POST', headers,
    data: JSON.stringify(body), connectTimeout: 15000, readTimeout: 15000,
  });
  return parseBody(r.data);
}

// qqTrackFromSong：移植 main.js 1650-1662 原样（duration 秒→毫秒，与网易云字段对齐）
function qqTrackFromSong(it) {
  return {
    source: 'qq',
    onlineId: it.mid,
    trackName: it.name || it.title || '',
    artistName: (it.singer || []).map(a => a.name).join('/'),
    collectionName: (it.album && (it.album.name || it.album.title)) || '',
    duration: (it.interval || 0) * 1000,
    cover: (it.album && it.album.pmid)
      ? 'https://y.gtimg.cn/music/photo_new/T002R300x300M000' + String(it.album.pmid).replace(/_\d+$/, '') + '.jpg'
      : '',
  };
}

// qqSync：移植 main.js 1663-1681（GetPlaylistByUin，过滤「我喜欢的音乐」）
async function qqSync() {
  const ck = getQQCookies();
  if (!ck.uin || !(ck.p_skey || ck.qqmusic_key)) return { playlists: [], loggedIn: false };
  try {
    const j = await qqPost({ 'music.musicasset.PlaylistBaseRead': { method: 'GetPlaylistByUin', module: 'music.musicasset.PlaylistBaseRead', param: { uin: ck.uin } } });
    const d = j && j['music.musicasset.PlaylistBaseRead'] && j['music.musicasset.PlaylistBaseRead'].data;
    const arr = (d && (d.v_playlist || d.playlist)) || [];
    const playlists = arr
      .filter((p) => p && p.tid && !/我喜欢的音乐|我喜欢$/.test(p.dirName || ''))
      .map((p) => ({ id: String(p.tid), name: p.dirName || '歌单', count: p.songNum || 0 }));
    return { playlists, loggedIn: true };
  } catch (e) { return { playlists: [], loggedIn: true }; }
}

// qqPlaylistTracks：移植 main.js 1682-1704（CgiGetDiss 分页拉全，最多 6000 首）
async function qqPlaylistTracks(disstid) {
  if (!disstid) return { tracks: [], name: '' };
  try {
    let name = '';
    const tracks = [];
    let begin = 0;
    for (let i = 0; i < 60; i++) {
      const j = await qqPost({ 'music.srfDissInfo.DissInfo': { method: 'CgiGetDiss', module: 'music.srfDissInfo.DissInfo', param: { disstid: Number(disstid), dirid: 0, tag: true, song_begin: begin, song_num: 100, onlysonglist: false } } });
      const d = j && j['music.srfDissInfo.DissInfo'] && j['music.srfDissInfo.DissInfo'].data;
      if (!d) break;
      if (!name && d.dirinfo) name = d.dirinfo.title || '';
      const sl = d.songlist || [];
      for (const sg of sl) {
        const t = qqTrackFromSong(sg);
        if (t.onlineId && t.trackName) tracks.push(t);
      }
      const total = d.total_song_num || 0;
      begin += sl.length;
      if (!sl.length || begin >= total || begin >= 6000) break;
    }
    return { tracks, name };
  } catch (e) { return { tracks: [], name: '' }; }
}

/* ------------------------------ 歌单文本导入（M2：逐行移植 main.js net:import 1003-1105） ------------------------------ */
// 并行 map（main.js parallelMap 语义：结果保序、单项异常不拖垮整体）
async function parallelMap(items, concurrency, fn) {
  const out = new Array(items.length);
  let idx = 0;
  const n = Math.min(concurrency || 1, Math.max(1, items.length));
  const workers = [];
  for (let w = 0; w < n; w++) {
    workers.push((async () => {
      while (idx < items.length) {
        const i = idx++;
        try { out[i] = await fn(items[i], i); } catch (e) { out[i] = undefined; }
      }
    })());
  }
  await Promise.all(workers);
  return out;
}

async function netImport(text) {
  const raw = String(text || '');
  if (!raw.trim()) return { tracks: [], skipped: 0, playlistUrl: '' };
  const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const ids = []; const idSeen = new Set();
  const queries = []; const qSeen = new Set();
  let playlistUrl = '';
  for (let line of lines) {
    const idm = line.match(/song\?id=(\d+)/);
    if (idm) { const id = idm[1]; if (!idSeen.has(id)) { idSeen.add(id); ids.push(id); } continue; }
    if (/playlist\?id=\d+/.test(line)) {
      const um = line.match(/https?:\/\/[^\s"'<>]+/);
      if (um && !playlistUrl) playlistUrl = um[0];
      continue;
    }
    line = line.replace(/^\d+\s*[.\)、\-]\s*/, '');   // 去掉行首序号
    if (!line || line.length > 80) continue;
    const k = line.replace(/\s+/g, '');
    if (!qSeen.has(k)) { qSeen.add(k); queries.push(line); }
  }
  const tracks = []; const seenId = new Set();
  const push = (t) => { if (!t || !t.onlineId || seenId.has(t.onlineId)) return false; seenId.add(t.onlineId); tracks.push(t); return true; };
  // 1) 已知歌曲 ID：song/detail 批量（每批 100，并行 3 路）
  const idChunks = [];
  for (let i = 0; i < ids.length; i += 100) idChunks.push(ids.slice(i, i + 100));
  const idResults = await parallelMap(idChunks, 3, async (chunk) => {
    try {
      const j = await netJson(`https://music.163.com/api/song/detail?ids=${encodeURIComponent('[' + chunk.join(',') + ']')}`);
      return (j.songs || []).map(s => ({
        onlineId: String(s.id), trackName: s.name || '',
        artistName: (s.artists || []).map(a => a.name).join('/'),
        collectionName: (s.album && s.album.name) || '',
        duration: s.duration || 0,
        cover: (s.album && s.album.picUrl) || '',
      }));
    } catch (e) { console.log('[adapter net:import] song/detail batch failed:', e && e.message); return []; }
  });
  for (const songs of idResults) (songs || []).forEach(t => push(t));
  // 2) 按「歌名 - 歌手」逐行搜索，pickBest 评分（歌手命中 > 标题精确 > 前位）
  const norm = (x) => String(x || '').replace(/\s+/g, '').toLowerCase();
  const pickBest = (songs, qTitle, qArtist) => {
    let best = null, bestScore = -1;
    songs.forEach((it, i) => {
      const tName = norm(it.name);
      const tArt = (it.artists || []).map(a => norm(a.name)).join('/');
      if (!tName || !(qTitle.includes(tName) || tName.includes(qTitle))) return;
      let score = 0;
      const artistHit = qArtist && (tArt.includes(qArtist) || norm(it.name).includes(qArtist));
      if (artistHit) score += 4;
      if (tName === qTitle) score += 3;
      if (/(钢琴|吉他|Cover|翻唱|DJ|深情版|女声|男声|Beat|版)/.test(it.name)) score -= 2;
      score += Math.max(0, 0.2 - i * 0.05);
      if (score > bestScore) { bestScore = score; best = it; }
    });
    return best;
  };
  const qList = queries.slice(0, 100);
  const qResults = await parallelMap(qList, 5, async (q) => {
    const dash = q.indexOf('-');
    const qTitle = norm(dash > 0 ? q.slice(0, dash) : q);
    const qArtist = dash > 0 ? norm(q.slice(dash + 1)) : '';
    let best = null;
    try {
      const j = await netJson(`https://music.163.com/api/search/get?s=${encodeURIComponent(q)}&limit=20&offset=0&type=1`);
      best = pickBest((j.result && j.result.songs) || [], qTitle, qArtist);
      if (!best && qArtist) {   // 带歌手没找到，只用歌名再搜
        const j2 = await netJson(`https://music.163.com/api/search/get?s=${encodeURIComponent(qTitle)}&limit=20&offset=0&type=1`);
        best = pickBest((j2.result && j2.result.songs) || [], qTitle, qArtist);
      }
    } catch (e) { console.log('[adapter net:import] search failed:', e && e.message); }
    if (!best) return null;
    return {
      onlineId: String(best.id), trackName: best.name || '',
      artistName: (best.artists || []).map(a => a.name).join('/'),
      collectionName: (best.album && best.album.name) || '',
      duration: best.duration || 0,
      cover: (best.album && best.album.picUrl) || '',
    };
  });
  for (const t of qResults) if (t) push(t);
  // 3) 补封面（search API 的 album 不带 picUrl，统一 song/detail 批量回填）
  const needCov = tracks.filter(t => !t.cover).map(t => t.onlineId);
  const covChunks = [];
  for (let i = 0; i < needCov.length; i += 100) covChunks.push(needCov.slice(i, i + 100));
  const covResults = await parallelMap(covChunks, 3, (chunk) => batchCover(chunk));
  for (const cm of covResults) if (cm) tracks.forEach(t => { if (!t.cover && cm[t.onlineId]) t.cover = cm[t.onlineId]; });
  const totalReq = ids.length + queries.length;
  return { tracks, skipped: Math.max(0, totalReq - tracks.length), playlistUrl };
}

// importLoginState（B2 2026-12-19）：SAF 选桌面「导出登录态」JSON → 写入两端 cookie 存储 → 广播登录态。
// 桌面导出格式 {qq:"k=v; ...", ne:"k=encodeURIComponent(v); ...", ts}：QQ 值原样（与 LoginWebActivity 回传一致），
// 网易云值已按 wire 格式编码（本端 cookie 串直接原样作 Cookie 头，中文必须已编码——main.js 1907 同款教训）。
async function importLoginState() {
  try {
    const res = await LocalLib.pickJson();
    if (!res || !res.ok) return null;   // 用户取消 → 渲染层静默
    let data = null;
    try { data = JSON.parse(res.text || ''); } catch (e) { return { ok: false, err: 'JSON 解析失败' }; }
    let qq = false, ne = false;
    if (data && typeof data.qq === 'string' && data.qq.length > 10) {
      localStorage.setItem('mh_qq_cookie', data.qq);
      qq = qqLogged(getQQCookies());
    }
    if (data && typeof data.ne === 'string' && data.ne.length > 10) {
      localStorage.setItem(NE_CK_KEY, data.ne);
      ne = neHasLogin();
    }
    if (qq) emitQQAuthChanged(true);
    if (ne) emitAuthChanged(true);
    return { ok: true, qq, ne };
  } catch (e) { return { ok: false, err: String((e && e.message) || e) }; }
}

/* ------------------------------ 早起闹钟（A5 2026-12-19：local-notifications 每日定时通知） ------------------------------ */
// 桌面语义（main.js 472-492）：每天 HH:MM 触发一次——系统通知 + 渲染层 onWake 回调开始播放。
// 安卓：LocalNotifications 每日重复计划——应用被杀/后台时通知仍由系统送达（真闹钟语义）；
// 应用在前台时 localNotificationReceived → 渲染层回调 → 与桌面同款「到点了，开始播放」。
// 渲染层 UI（设置页时间输入/保存/取消）与 boot 重武装（mh_wake）已存在，安卓零改动接线。
const WAKE_NOTIF_ID = 9701;
let wakeCb = null;
let wakeListenersBound = false;

async function armWake(hm) {
  try {
    // 已授权就不再调 requestPermissions：后台/锁屏时 MIUI 权限框被系统 BAL 规则拦截会永久挂起
    // （GrantPermissionsActivity launch blocked 实证 2026-12-19）；被拒也不盲目 schedule（插件会静默挂起 PluginCall）
    let p = null;
    try { p = await LocalNotifications.checkPermissions(); } catch (e) { /* 旧版无此 API 则走 request */ }
    if (!p || p.display !== 'granted') {
      const r = await LocalNotifications.requestPermissions();
      if (!r || r.display !== 'granted') { console.log('[adapter armWake] 通知权限被拒，闹钟未注册'); return; }
    }
    await LocalNotifications.cancel({ notifications: [{ id: WAKE_NOTIF_ID }] });
    const s = String(hm || '');
    if (!/^\d{2}:\d{2}$/.test(s)) return;   // 非法/空 = 只撤不装（mh_wake 由渲染层自己写）
    const parts = s.split(':');
    // 只发 on、不发 every：实证（2026-12-19 alarm dump + 插件源码）on+every 会命中插件 everyInterval
    // 分支——on 钟点被忽略、首响=now+24h、setRepeating(RTC) 不唤醒且 18h 窗口。on-only 走 nextTrigger
    // 钟点 + CRON_KEY 触发后自动重排次日；allowWhileIdle:true → setExactAndAllowWhileIdle(RTC_WAKEUP)
    // 锁屏/Doze 可唤醒。注意插件重调度路径是 setExact(RTC) 不唤醒——每日重复的唤醒可靠性需应用
    // 前台重武装（boot re-arm 已覆盖）或自研 setAlarmClock 插件（后续迭代）。
    await LocalNotifications.schedule({
      notifications: [{
        id: WAKE_NOTIF_ID,
        title: '⏰ 到点了',
        body: '音集 MusicHub 开始播放',
        schedule: { on: { hour: parseInt(parts[0], 10), minute: parseInt(parts[1], 10) }, allowWhileIdle: true },
      }],
    });
    console.log('[adapter armWake] daily ' + s);
  } catch (e) { console.log('[adapter armWake] failed:', e && e.message); }
}
async function disarmWake() {
  try { await LocalNotifications.cancel({ notifications: [{ id: WAKE_NOTIF_ID }] }); } catch (e) { /* ignore */ }
}
async function onWake(cb) {
  wakeCb = cb || null;
  if (wakeListenersBound) return () => { wakeCb = null; };
  wakeListenersBound = true;
  try {
    // 前台收到通知 → 触发渲染层回调（开始播放）
    LocalNotifications.addListener('localNotificationReceived', (n) => {
      if (n && Number(n.id) === WAKE_NOTIF_ID && wakeCb) { try { wakeCb(); } catch (e) { /* ignore */ } }
    });
    // 点按通知进应用（后台/被杀场景尽力而为）→ 同样触发
    LocalNotifications.addListener('localNotificationActionPerformed', (a) => {
      if (a && a.notification && Number(a.notification.id) === WAKE_NOTIF_ID && wakeCb) { try { wakeCb(); } catch (e) { /* ignore */ } }
    });
  } catch (e) { console.log('[adapter onWake] bind failed:', e && e.message); }
}

/* ------------------------------ 本地库（A4 2026-12-19：SAF 导入 → DATA/Music + blob 播放） ------------------------------ */
// 真机探针结论（2026-12-19 小米12/HyperOS，CDP 实测）：
//   file:// 媒体被系统 "URL safety check" 拦截（ERR code=4）、localhost http 被明文/混合内容策略拦截，
//   blob: 与 data: 放行（readFile→Blob→objectURL 实测 dur=6.0s OK）→ 本地播放走 blob 通路。
//   文件由原生 SafPickActivity 拷入 getFilesDir()/Music/（= Filesystem DATA 目录，readFile 可读，已实证）。
const LOCAL_LIB_KEY = 'mh_local_lib';
const MUSIC_SUBDIR = 'Music';
const LIB_DIR_LABEL = '应用内置音乐库';
const MIME_BY_EXT = { mp3: 'audio/mpeg', flac: 'audio/flac', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/mp4', ogg: 'audio/ogg', opus: 'audio/opus', wma: 'audio/x-ms-wma' };

function loadLocalFiles() {
  try {
    const arr = JSON.parse(localStorage.getItem(LOCAL_LIB_KEY) || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch (e) { return []; }
}
function saveLocalFiles(files) {
  try { localStorage.setItem(LOCAL_LIB_KEY, JSON.stringify(files)); } catch (e) { /* ignore */ }
}

// 桌面 libTrack 形状（main.js 654-657 + enrichTags 662-678）：{path, trackName(文件名去扩展), folder} + artistName/album
function localTracksFromFiles(files) {
  return (files || []).map((f) => ({
    path: MUSIC_SUBDIR + '/' + f.name,
    trackName: String(f.name || '').replace(/\.[^.]+$/, ''),
    folder: LIB_DIR_LABEL,
    artistName: f.artist || '',
    album: f.album || '',
    duration: f.duration || 0,
  }));
}

let libChangedCb = null;
function onLibChanged(cb) { libChangedCb = cb || null; return () => { libChangedCb = null; }; }

// pickLibrary = 安卓侧「选择音乐文件夹」按钮语义：系统文件选择器（audio/* 多选）→ 拷贝入库 → 与既有记录合并
async function pickLibrary() {
  try {
    const res = await LocalLib.pick();
    if (!res || !res.ok) return null;   // 用户取消 → 渲染层 if (!res) return
    let newFiles = res.files;
    if (typeof newFiles === 'string') { try { newFiles = JSON.parse(newFiles); } catch (e) { newFiles = []; } }
    const byName = new Map(loadLocalFiles().map((f) => [f.name, f]));
    for (const f of (newFiles || [])) if (f && f.name) byName.set(f.name, f);
    const files = Array.from(byName.values());
    saveLocalFiles(files);
    return { dir: res.dir || LIB_DIR_LABEL, tracks: localTracksFromFiles(files) };
  } catch (e) { console.log('[adapter pickLibrary] failed:', e && e.message); return null; }
}

// rescanFolder：安卓无 fs.watch——从持久化记录重建列表（渲染层库刷新入口）
async function rescanFolder(dir) {
  const files = loadLocalFiles();
  if (!files.length) return null;
  const tracks = localTracksFromFiles(files);
  const d = dir || LIB_DIR_LABEL;
  if (libChangedCb) { try { libChangedCb({ dir: d, tracks }); } catch (e) { /* ignore */ } }
  return { dir: d, tracks };
}

// localPlayUrl：按需 readFile→Blob→objectURL（渲染层播放点 await 调用；桌面无此方法 → 照走 file://）
// 缓存 3 首（blob 全在内存，seek 正常）；超出吊销最旧。
const _localBlobCache = new Map();
async function localPlayUrl(t) {
  try {
    const key = String((t && t.path) || '');
    if (!key) return null;
    if (_localBlobCache.has(key)) return _localBlobCache.get(key);
    const name = key.indexOf('/') >= 0 ? key.slice(key.indexOf('/') + 1) : key;
    const fr = await CapFilesystem.readFile({ path: MUSIC_SUBDIR + '/' + name, directory: 'DATA' });
    const b64 = fr && fr.data;
    if (typeof b64 !== 'string' || !b64.length) return null;
    const bin = atob(b64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const ext = (name.split('.').pop() || '').toLowerCase();
    const url = URL.createObjectURL(new Blob([u8], { type: MIME_BY_EXT[ext] || 'audio/mpeg' }));
    _localBlobCache.set(key, url);
    if (_localBlobCache.size > 3) {
      const oldest = _localBlobCache.keys().next().value;
      const old = _localBlobCache.get(oldest);
      _localBlobCache.delete(oldest);
      try { URL.revokeObjectURL(old); } catch (e) { /* ignore */ }
    }
    return url;
  } catch (e) { console.log('[adapter localPlayUrl] failed:', e && e.message); return null; }
}

// readLrc：曲目同名 sidecar .lrc（Music/x.mp3 → Music/x.lrc；无则 null）
async function readLrc(p) {
  try {
    const s = String(p || '');
    if (!s) return null;
    const name = s.slice(s.lastIndexOf('/') + 1);
    const lrcName = name.replace(/\.[^.]+$/, '') + '.lrc';
    const fr = await CapFilesystem.readFile({ path: MUSIC_SUBDIR + '/' + lrcName, directory: 'DATA', encoding: 'utf8' });
    return (fr && fr.data) || null;
  } catch (e) { return null; }
}

/* ------------------------------ 下载（M2：CapacitorHttp 二进制 → Filesystem 写盘） ------------------------------ */
const DL_SUBDIR = 'MusicHub/Downloads';
const CARD_SUBDIR = 'MusicHub/Cards';
let dlProgressCbs = [];
function fireDlProgress(d) { dlProgressCbs.slice().forEach(cb => { try { cb(d); } catch (e) { /* ignore */ } }); }
function onDlProgress(cb) {
  if (typeof cb === 'function') dlProgressCbs.push(cb);
  return () => { dlProgressCbs = dlProgressCbs.filter(x => x !== cb); };
}
// 安卓语义：无目录选择弹窗，固定应用下载目录（渲染层只判非 null）
async function pickDownloadDir() { return 'MusicHub'; }
function safeFileName(name, fallback) {
  const s = String(name || '').replace(/[\\/:*?"<>|\r\n\t]/g, '_').slice(0, 120);
  return s || fallback;
}
// base64 → 二进制写盘：先试公共 Documents，失败回退应用私有 Data（ROM scoped storage 差异）
async function writeFileB64(subdir, name, b64) {
  const safe = safeFileName(name, 'file.bin');
  try {
    return await CapFilesystem.writeFile({ path: subdir + '/' + safe, data: b64, directory: 'DOCUMENTS', recursive: true });
  } catch (e1) {
    console.log('[adapter fs] DOCUMENTS write failed, fallback DATA:', e1 && e1.message);
    return await CapFilesystem.writeFile({ path: 'Downloads/' + safe, data: b64, directory: 'DATA', recursive: true });
  }
}
async function netDownload(url, dir, name) {
  try {
    fireDlProgress({ name, received: 0, total: 0 });
    const r = await CapacitorHttp.request({ url, method: 'GET', responseType: 'arraybuffer', connectTimeout: 20000, readTimeout: 180000 });
    let b64 = r && r.data;
    if (b64 == null) throw new Error('响应为空');
    if (typeof b64 !== 'string') {
      if (b64 instanceof ArrayBuffer) {
        const bytes = new Uint8Array(b64);
        let bin = ''; const CH = 0x8000;
        for (let i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
        b64 = btoa(bin);
      } else if (typeof b64 === 'object' && b64.base64) b64 = b64.base64;
      else if (typeof b64 === 'object' && typeof b64.data === 'string') b64 = b64.data;
      else throw new Error('无法识别的二进制响应: ' + Object.prototype.toString.call(b64));
    }
    const wr = await writeFileB64(DL_SUBDIR, name, b64);   // name 渲染层已带 .mp3 后缀
    const size = Math.floor(b64.length * 3 / 4);
    fireDlProgress({ name, received: size, total: size });
    console.log('[adapter net:download] ok ' + wr.uri + ' (' + size + ' bytes)');
    return { ok: true, path: wr.uri };
  } catch (e) {
    console.log('[adapter net:download] failed:', e && e.message);
    return { ok: false, err: (e && e.message) || String(e) };
  }
}

/* ------------------------------ 卡片保存 + 系统分享（M2：Filesystem + Share） ------------------------------ */
async function cardSave(dataUrl, name) {
  try {
    const s = String(dataUrl || '');
    const comma = s.indexOf(',');
    if (!s.startsWith('data:') || comma < 0) throw new Error('dataUrl 无效');
    const mime = s.slice(5, comma).split(';')[0];  // 如 image/png（去掉 ;base64 参数，否则扩展名变 png;base64）
    const b64 = s.slice(comma + 1);
    const ext = (mime.split('/')[1] || 'png').replace('jpeg', 'jpg');
    const base = safeFileName(String(name || 'card').replace(/\.(png|jpe?g|webp)$/i, ''), 'card');
    let wr;
    try {
      wr = await CapFilesystem.writeFile({ path: CARD_SUBDIR + '/' + base + '.' + ext, data: b64, directory: 'DOCUMENTS', recursive: true });
    } catch (e1) {
      wr = await CapFilesystem.writeFile({ path: 'Cards/' + base + '.' + ext, data: b64, directory: 'DATA', recursive: true });
    }
    // 系统分享面板（微信/QQ 等）；用户取消不算失败
    try { await CapShare.share({ title: 'MusicHub', files: [wr.uri], dialogTitle: '分享卡片' }); }
    catch (e2) { console.log('[adapter cardSave] share skipped:', e2 && e2.message); }
    console.log('[adapter cardSave] ok ' + wr.uri);
    return { ok: true, path: wr.uri };
  } catch (e) {
    console.log('[adapter cardSave] failed:', e && e.message);
    return { ok: false, err: (e && e.message) || String(e) };
  }
}

/* ------------------------------ 桌面专属能力：安全 stub ------------------------------ */
/* ------------------------------ 账号登录（M3 方案A：应用内登录窗） ------------------------------ */
// 桌面版=扫码（需第二台设备）；同一台手机扫不了自己的屏 → 原生 LoginWebActivity
// 打开网易云官方登录页（与桌面扫码抽屉同页 music.163.com/#/login），轮询全局
// CookieManager，MUSIC_U 出现即登录成功，cookie 回传后与扫码登录完全等价。
const NE_CK_KEY = 'mh_netease_cookie';
const NE_UID_KEY = '***';

function neCookies() { try { return localStorage.getItem(NE_CK_KEY) || ''; } catch (e) { return ''; } }
function neHasLogin() { const c = neCookies(); const i = c.indexOf('MUSIC_U='); return i >= 0 && c.length > i + 10; }
function neSetCookies(s) { try { if (s) localStorage.setItem(NE_CK_KEY, s); else localStorage.removeItem(NE_CK_KEY); } catch (e) {} }

// uid：account/get（POST+Cookie）→ data.account.id，缓存 localStorage（歌单接口要 uid）
async function neUid(ck) {
  let uid = '';
  try { uid = localStorage.getItem(NE_UID_KEY) || ''; } catch (e) {}
  if (uid) return uid;
  try {
    const acc = await netJson('https://music.163.com/api/nuser/account/get', {
      method: 'POST', body: {}, headers: { Cookie: ck, 'Content-Type': 'application/json' },
    });
    const id = acc && acc.data && acc.data.account && acc.data.account.id;
    if (id) { uid = String(id); try { localStorage.setItem(NE_UID_KEY, uid); } catch (e) {} }
  } catch (e) {}
  return uid;
}

// playlist/detail 曲目 → 应用内 track 形状（ar/al/dt 字段与搜索结果的 artists/album 不同）
function nePlTrack(it, coverMap) {
  return {
    onlineId: String(it.id),
    trackName: it.name || '',
    artistName: (it.ar || []).map(a => a.name).join('/'),
    artistIds: (it.ar || []).map(a => String(a.id || '')).filter(Boolean),
    collectionName: (it.al && it.al.name) || '',
    duration: it.dt || 0,
    cover: coverMap ? (coverMap[it.id] || '') : ((it.al && it.al.picUrl) || ''),
  };
}

// 渲染层 S 在 IIFE 闭包里够不着 → 登录态变化走 onAuthChanged 回调（渲染层收到后
// 自动切歌单页 + doSyncPlaylists，与桌面扫码成功后的行为一致）
let authChangedCb = null;
function onAuthChanged(cb) { authChangedCb = cb || null; return () => { authChangedCb = null; }; }
function emitAuthChanged(loggedIn) {
  if (authChangedCb) { try { authChangedCb({ loggedIn: !!loggedIn, name: '' }); } catch (e) {} }
}

async function authOpen() {
  let btn = null, origText = '';
  try { btn = document.querySelector('#authLoginBtn'); if (btn) { origText = btn.textContent; btn.textContent = '…登录窗已打开'; btn.disabled = true; } } catch (e) {}
  const restore = () => { try { if (btn) { btn.textContent = origText; btn.disabled = false; } } catch (e) {} };
  try {
    const r = await LoginWeb.webLogin({ url: 'https://music.163.com/#/login' });
    if (r && r.ok && r.cookies && r.cookies.indexOf('MUSIC_U=') >= 0) {
      neSetCookies(r.cookies);
      try { localStorage.removeItem(NE_UID_KEY); } catch (e) {}
      neUid(r.cookies); // 预取 uid（尽力而为，不阻塞登录完成）
      emitAuthChanged(true); // 渲染层 render() 会重建按钮，无需手动恢复文案
      return { ok: true, loggedIn: true };
    }
    restore();
    return { ok: false, cancelled: !!(r && r.cancelled) };
  } catch (e) {
    restore();
    return { ok: false, error: String((e && e.message) || e) };
  }
}

async function authStatus() { return { loggedIn: neHasLogin(), name: '' }; }

async function authLogout() {
  neSetCookies('');
  try { localStorage.removeItem(NE_UID_KEY); } catch (e) {}
  try { await LoginWeb.clearCookies(); } catch (e) {}
  emitAuthChanged(false);
  return { ok: true };
}

async function authSync() {
  const ck = neCookies();
  if (!neHasLogin()) return { playlists: [], loggedIn: false };
  try {
    const uid = await neUid(ck);
    if (!uid) return { playlists: [], loggedIn: true };
    const r = await netJson('https://music.163.com/api/user/playlist?uid=' + encodeURIComponent(uid) + '&limit=200&offset=0', { headers: { Cookie: ck } });
    const arr = (r && r.playlist) || [];
    const playlists = arr.filter(p => p && p.id).map(p => ({ id: String(p.id), name: p.name || '歌单', count: p.trackCount || 0, cover: p.coverImgUrl || '' }));
    return { playlists, loggedIn: true };
  } catch (e) { return { playlists: [], loggedIn: true }; }
}

async function authPlaylistTracks(plId) {
  const ck = neCookies();
  const id = plId && (plId.id || plId);
  if (!id) return { tracks: [], name: '' };
  try {
    const r = await netJson('https://music.163.com/api/playlist/detail?id=' + encodeURIComponent(id), { headers: ck ? { Cookie: ck } : {} });
    const pl = r && r.playlist;
    const arr = (pl && pl.tracks) || [];
    const ids = arr.map(t => t && t.id).filter(Boolean);
    const cmap = await batchCover(ids);
    const tracks = arr.filter(t => t && t.id).map(t => nePlTrack(t, cmap));
    return { tracks, name: (pl && pl.name) || '' };
  } catch (e) { return { tracks: [], name: '' }; }
}

const noop = () => {};
const onStub = () => noop; // 事件订阅桩：返回退订函数
function unsupported(msg) { return Promise.resolve({ ok: false, err: msg + '（安卓版暂不支持）' }); }
const emptyLists = () => Promise.resolve({ playlists: [], tracks: [] });

/* ------------------------------ window.desktop（preload.js 72 方法对应面） ------------------------------ */
window.desktop = {
  isDesktop: true, // 渲染层以 window.desktop 存在判定 isDesktop；能力差异逐方法兜底

  /* --- 窗口控制 --- */
  minimize: noop,
  maximize: noop,
  hide: noop,
  close: () => { try { CapApp.exitApp(); } catch (e) { /* ignore */ } }, // 安卓语义：退出应用
  isMaximized: () => false,
  onMaxState: onStub,
  winShow: noop,

  /* --- 本地库（M3：SAF 存储访问框架 + JS ID3 解析） --- */
  pickLibrary,                          // A4：SAF 导入（渲染层 if (!res) return → 取消安全）
  rescanFolder,
  importLibFiles: async () => null,     // 拖拽导入为桌面专属（安卓无 drag/drop）
  onLibChanged,
  readLrc,
  localPlayUrl,                         // A4 新增：本地曲目 blob 播放地址（渲染层播放点守卫调用）
  importLoginState,                    // B2：SAF 导入桌面导出的登录态 JSON
  rawTags: async () => ({}),
  writeTags: async () => [],

  /* --- 网易云网络（M1 已实现，逐行移植 main.js） --- */
  netSearch,
  netPlayUrl,
  netLyric,
  netTlyric,
  netArtists,
  netArtistSongs,
  netRecPlaylists,
  netPlaylistTracks,
  netSongDetails,
  netImage,
  netImport,

  /* --- QQ 音乐网络（M1 已实现；登录同步 M3） --- */
  qqSearch,
  qqPlayUrl,
  qqLyric,
  qqSync,
  qqPlaylistTracks,

  /* --- 账号登录（M3 方案A：应用内登录窗抓 cookie，等价桌面扫码） --- */
  authOpen,
  authStatus,
  authLogout,
  authSync,
  authPlaylistTracks,
  authCancelLogin: noop,
  onAuthChanged,
  onQrImage: onStub,
  onQrError: onStub,
  onQrRestore: onStub,
  onQrState: onStub,
  qqAuthOpen,
  qqAuthStatus,
  qqAuthCancel: noop,
  qqAuthRefresh: noop,
  qqAuthLogout,
  onQQAuthChanged,

  /* --- 下载（M2：CapacitorHttp 二进制 + Filesystem 写盘） --- */
  pickDownloadDir,
  netDownload,
  onDlProgress,
  pickImage: async () => null,

  /* --- 卡片保存 + 系统分享（M2：Filesystem + Share） --- */
  cardSave,

  /* --- 托盘/迷你窗：桌面专属，no-op（渲染层按钮点击无副作用） --- */
  trayState: noop,
  onTrayCtrl: onStub,
  miniToggle: async () => null,
  miniState: async () => null,
  onMiniCmd: onStub,
  onMiniToggle: onStub,

  /* --- 桌面歌词：lyricToggle 省略 → 渲染层守卫提示"仅桌面版可用" --- */
  lyricLine: noop,
  onLyricClosed: onStub,

  /* --- 缓存统计：cacheInfo/cacheClear 省略 → 渲染层守卫提示"仅桌面版可用" --- */

  /* --- 歌单自动同步 + 切歌通知（M3：local-notifications） --- */
  autoSync: emptyLists,
  notifyTrack: noop,

  /* --- 早起闹钟（M3：local-notifications 定时通知） --- */
  armWake,
  disarmWake,
  onWake,

  /* --- 自动更新（M3：GitHub Releases 检查 + 浏览器下载 APK） --- */
  checkUpdate: noop,
  updateInstall: noop,
  onUpdateState: onStub,
};

window.__ANDROID_MH__ = true;
console.log('[adapter] MusicHub Android adapter loaded — 网络核心已启用，桌面专属能力已降级');