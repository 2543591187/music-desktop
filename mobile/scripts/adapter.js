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
import { CapacitorHttp } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';

/* ------------------------------ 底层请求（移植 main.js netJson/qqJson） ------------------------------ */
const NE_UA = 'Mozilla/5.0'; // main.js netJson 同款（勿"优化"，端点可能校验）
const QQ_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function parseBody(d) {
  if (typeof d === 'string') { try { return JSON.parse(d); } catch (e) { return d; } }
  return d;
}

async function netJson(url) {
  // 15s 超时（对齐 main.js AbortController）
  const r = await CapacitorHttp.request({
    url, method: 'GET',
    headers: { 'User-Agent': NE_UA, 'Referer': 'https://music.163.com/' },
    connectTimeout: 15000, readTimeout: 15000,
  });
  return parseBody(r.data);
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
    const j = await netJson(`https://api.qijieya.cn/meting/?type=song&id=${encodeURIComponent(id)}`);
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

// 整曲地址：musicu.fcg vkey（main.js 1270-1299；安卓 M1 未登录 → uin '0' 仅免费歌）
async function qqPlayUrl(mid) {
  try {
    const uin = '0';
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
    const r = await CapacitorHttp.request({
      url: 'https://u.y.qq.com/cgi-bin/musicu.fcg',
      method: 'POST',
      headers: {
        'User-Agent': QQ_UA, 'Referer': 'https://y.qq.com/',
        'content-type': 'application/json;charset=UTF-8',
      },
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

/* ------------------------------ 桌面专属能力：安全 stub ------------------------------ */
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
  pickLibrary: async () => null,       // 渲染层 if (!res) return → 安全
  rescanFolder: async () => null,
  importLibFiles: async () => null,
  onLibChanged: onStub,
  readLrc: async () => null,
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
  netImport: async () => ({ tracks: [], skipped: 0, playlistUrl: '' }), // M2：歌单文本解析移植

  /* --- QQ 音乐网络（M1 已实现；登录同步 M3） --- */
  qqSearch,
  qqPlayUrl,
  qqLyric,
  qqSync: emptyLists,
  qqPlaylistTracks: async () => ({ tracks: [] }),

  /* --- 账号登录（M3：网易云扫码可移植；QQ 扫码 WebView 受限） --- */
  authOpen: noop,
  authStatus: async () => ({ loggedIn: false }),
  authLogout: async () => null,
  authSync: emptyLists,
  authPlaylistTracks: async () => ({ tracks: [] }),
  authCancelLogin: noop,
  onAuthChanged: onStub,
  onQrImage: onStub,
  onQrError: onStub,
  onQrRestore: onStub,
  onQrState: onStub,
  qqAuthOpen: noop,
  qqAuthStatus: async () => ({ loggedIn: false }),
  qqAuthCancel: noop,
  qqAuthRefresh: noop,
  qqAuthLogout: async () => null,
  onQQAuthChanged: onStub,

  /* --- 下载（M2：Filesystem 插件） --- */
  pickDownloadDir: async () => null,
  netDownload: (url, dir, name) => unsupported('下载'),
  onDlProgress: onStub,
  pickImage: async () => null,

  /* --- 卡片分享（M2：Share 插件） --- */
  cardSave: (dataUrl, name) => unsupported('卡片保存'),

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
  armWake: noop,
  disarmWake: noop,
  onWake: onStub,

  /* --- 自动更新（M3：GitHub Releases 检查 + 浏览器下载 APK） --- */
  checkUpdate: noop,
  updateInstall: noop,
  onUpdateState: onStub,
};

window.__ANDROID_MH__ = true;
console.log('[adapter] MusicHub Android adapter loaded — 网络核心已启用，桌面专属能力已降级');