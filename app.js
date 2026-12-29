
(() => {
  const $ = (s) => document.querySelector(s);
  let audio = $('#audio');
  // 双音频元素（2026-12-06 crossfade）：audioA=初始主元素，audioB=备用元素；
  // audio 始终指向"当前激活"元素，淡入淡出结束时交换两者引用
  const audioA = audio;
  const audioB = document.createElement('audio');
  audioB.preload = 'metadata';
  const jls = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return (v === null || v === undefined) ? d : v; } catch { return d; } };   // localStorage 安全读取：坏 JSON 不再白屏启动（2026-12-25 详细排查）
  const S = {
    view: 'discover',
    results: [],
    queue: [],
    favorites: jls('mh_favs', []),
    currentIndex: -1,
    mode: localStorage.getItem('mh_mode') || 'order',   // 播放模式三态 order/one/shuffle（2026-10-25）
    artists: [], artist: null, artistSongs: [],          // 艺人搜索（2026-10-25）
    lastQuery: '',   // 每日推荐并入发现音乐（2026-12-10）：发现页默认展示每日推荐，不再自动恢复上次搜索词
    library: [],
    libDir: '',
    page: 1,
    hasMore: true,
    total: 0,
    online: [],
    onlineQuery: '',
    playlist: [],
    auth: { loggedIn: false, name: '' },
    qqAuth: { loggedIn: false },
    syncedPlaylists: [],
    qqPlaylist: [],
    qqSyncedPlaylists: [],
    qqOpenPlaylist: null,
    myPlaylists: jls('mh_mypls', []),   // 自建歌单（2026-10-21）
    myOpenPl: null,
    history: jls('mh_history', []),     // 播放历史（2026-10-21）
    rate: (parseFloat(localStorage.getItem('mh_rate')) || 1),           // 播放速度（2026-10-21）
    dlSelect: false, dlSel: new Set(),                                  // 批量下载选择态（2026-10-25，不持久化）
    libFilter: '',                                                       // 本地库筛选词（2026-10-25，不持久化）
    libGroup: ['none', 'folder', 'artist'].includes(localStorage.getItem('mh_libgroup')) ? localStorage.getItem('mh_libgroup') : 'none',   // 本地库分组方式（2026-12-07）
    recent: jls('mh_recent', []),       // 最近搜索（2026-10-25）
    abA: 0, abB: 0,                                                      // A-B 循环点（2026-10-25，不持久化）
    stats: jls('mh_stats', {}),         // 播放统计（2026-11-15）
    ratings: jls('mh_ratings', {}),      // 歌曲评分 1-5 星（2026-12-10）
    trackReg: jls('mh_trackreg', {}),
    favSort: localStorage.getItem('mh_favsort') === 'rating' ? 'rating' : 'default',  // 收藏排序（2026-12-10）
    hideDup: localStorage.getItem('mh_hidedup') === '1',                  // 本地库隐藏重复（2026-12-10）
    album: null, albumFrom: null,                                         // 专辑视图（2026-12-10）
    timerEnd: null,                                                       // 定时器到期时间戳（2026-11-15）
    stopAfterCurrent: false,                                                    // 播完即停（2026-12-18）：当前曲播完自动停止（易失，不落盘）
    timerActive: false,                                                  // 定时是否激活（2026-11-15）
    timerNotify: null,                                                   // 定时通知命令（2026-11-15）
    lyricOff: jls('mh_lyroff', {}),     // 每首歌词偏移秒数（2026-11-20）
    lastSyncAt: jls('mh_sync_at', {}),  // 各来源最近歌单同步时间（2026-11-20）
    notifyOn: localStorage.getItem('mh_notify') !== '0',                // 切歌系统通知开关（2026-11-20）
    xfade: [0, 3, 6, 10].includes(+localStorage.getItem('mh_xfade')) ? +localStorage.getItem('mh_xfade') : 0,   // 淡入淡出秒数（2026-12-06）
  };

  async function pickLibFolder() {
    const res = await window.desktop.pickLibrary();
    if (!res) return;
    S.libDir = res.dir;
    S.library = res.tracks;
    render();
  }

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fmt = (sec) => { if (!isFinite(sec)) return '--:--'; sec = Math.max(0, Math.floor(sec||0)); return Math.floor(sec/60) + ':' + String(sec%60).padStart(2,'0'); };
  const art = (t, px=600) => (t.artworkUrl100 || '').replace('100x100', px+'x'+px);

  /* ---------- 标题栏---------- */
  const isDesktop = typeof window.desktop !== 'undefined';
  if (isDesktop) {
    $('#tbHide').onclick = () => window.desktop.hide();
    $('#tbMin').onclick = () => window.desktop.minimize();
    $('#tbMax').onclick = () => window.desktop.maximize();
    $('#tbClose').onclick = () => window.desktop.close();
    window.desktop.onMaxState((v) => { $('#tbMax').textContent = v ? '' : ''; });
  } else {
    $('#tbHide').style.display = 'none';
    $('#tbMin').style.display = 'none';
    $('#tbMax').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    $('#tbClose').style.display = 'none';
  }

  /* ---------- 本地库自动重扫（2026-10-25）：主进程 fs.watch 检测到文件增删 → 自动刷新列表 ---------- */
  if (isDesktop && window.desktop.onLibChanged) {
    window.desktop.onLibChanged((d) => {
      if (!d || d.dir !== S.libDir || !Array.isArray(d.tracks)) return;
      const oldCount = S.library.length;
      S.library = d.tracks;
      const badge = $('#libBadge'); if (badge) badge.textContent = S.library.length;
      if (S.view === 'library') render();
      if (d.tracks.length !== oldCount) toast('本地库自动刷新：' + d.tracks.length + ' 首（文件夹里文件有变化）');
    });
  }

  /* ---------- 睡眠定时（2026-11-15）--------- */
  // 2026-11-28：倒计时定点刷新（只动滚轮数字+文案），不再每秒整视图重建
  function updateTimerRoll() {
    const rollC = document.getElementById('rollContainer');
    if (!rollC || !S.timerEnd) return;
    const descEl = document.getElementById('timerDesc');
    const remaining = S.timerEnd - Date.now();
    if (remaining <= 0) return;
    const hrs = Math.floor(remaining / 3600000);
    const mins = Math.floor((remaining % 3600000) / 60000);
    const secs = Math.floor((remaining % 60000) / 1000);
    const pad = (n) => String(n).padStart(2, '0');
    const timeStr = `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
    let digitPos = 0;
    for (let pos = 0; pos < timeStr.length; pos++) {
      if (timeStr[pos] === ':') continue;
      const idx = parseInt(timeStr[pos]);
      const colEl = document.getElementById('rd' + digitPos);
      if (colEl) {
        const digitInner = colEl.querySelector('.roll-digit');
        if (digitInner) digitInner.style.transform = `translateY(-${idx}em)`;
      }
      digitPos++;
    }
    if (descEl) descEl.textContent = `定时关闭将在 ${hrs ? hrs + '小时' + mins + '分钟' : mins + '分钟'} 后执行`;
  }
  let _timerInterval = null;
  function startTimerCheck() {
    if (_timerInterval) clearInterval(_timerInterval);
    _timerInterval = setInterval(() => {
      if (!S.timerActive || !S.timerEnd) { clearInterval(_timerInterval); _timerInterval = null; return; }
      if (Date.now() >= S.timerEnd) {
        S.timerActive = false; S.timerEnd = null;
        if (typeof audio !== 'undefined' && !audio.paused) { audio.pause(); audio.currentTime = 0; }
        toast('定时关闭：播放已停止');
        clearInterval(_timerInterval); _timerInterval = null;
        persistSession(); render();
      } else if (S.view === 'timer') {
        updateTimerRoll(); // 2026-11-28：定点刷新，不再每秒全量 render
      }
    }, 1000);
  }
  // 取消定时
  function cancelTimer() {
    S.timerActive = false; S.timerEnd = null; S.timerNotify = null;
    persistSession(); render(); toast('已取消定时');
  }
  // 监听取消按钮（动态渲染时绑定）?
  document.addEventListener('click', (e) => {
    if (e.target.id === 'cancelTimer') cancelTimer();
  });

  /* ---------- 视图切换 ---------- */
  document.querySelectorAll('.nav-item').forEach(el => {
    el.onclick = () => {
      document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
      el.classList.add('active');
      switchView(el.dataset.view);
    };
  });

  function switchView(v) {
    S.view = v;
    render();
  }

  const tid = (t) => t.trackId || t.onlineId || t.path;   // 曲目唯一标识
  const coverOf = (t) => t.artworkUrl100 || t.cover || '';
  const isOnline = (t) => !!t.onlineId;
  // 种子注册表（2026-12-11）：从已知对象充实体填充注册表，智能歌单立即可用
  try {
    (S.history || []).forEach(h => { if (h && h.t) { const id = tid(h.t); if (id && !S.trackReg[id]) S.trackReg[id] = Object.assign({}, h.t, { _ts: h.at || Date.now() }); } });
    (S.myPlaylists || []).forEach(pl => (pl.tracks || []).forEach(t => { const id = tid(t); if (id && !S.trackReg[id]) S.trackReg[id] = Object.assign({}, t, { _ts: Date.now() }); }));
    persistTrackReg();
  } catch {}

  function isFav(t) { return S.favorites.some(f => tid(f) === tid(t)); }
  function toggleFav(t) {
    const i = S.favorites.findIndex(f => tid(f) === tid(t));
    if (i >= 0) S.favorites.splice(i, 1); else S.favorites.push(t);
    localStorage.setItem('mh_favs', JSON.stringify(S.favorites));
    $('#favBadge').textContent = S.favorites.length;
    render();
  }

  /* ---------- 持久化：播放历史 / 我的歌单 / 会话队列（2026-10-21）--------- */
  function persistMyPl() { try { localStorage.setItem('mh_mypls', JSON.stringify(S.myPlaylists)); } catch {} }
  function persistRatings() { try { localStorage.setItem('mh_ratings', JSON.stringify(S.ratings)); } catch {} }
  // —— 歌曲评分（2026-12-10）：1-5 星本地持久化；评分 ≥4 星自动加入收藏 ——
  function persistTrackReg() { try { localStorage.setItem('mh_trackreg', JSON.stringify(S.trackReg)); } catch {} }
  function regAdd(t) {
    if (!t) return;
    const id = tid(t); if (!id) return;
    S.trackReg[id] = Object.assign({}, t, { _ts: Date.now() });
    const ks = Object.keys(S.trackReg);
    if (ks.length > 450) { ks.sort((a, c) => (S.trackReg[a]._ts || 0) - (S.trackReg[c]._ts || 0)); ks.slice(0, ks.length - 350).forEach(x => delete S.trackReg[x]); }
    persistTrackReg();
  }
  const SMART_DEFS = [
    { kind: 'recent', name: '最近播放', icon: '🕒' },
    { kind: 'most', name: '我常听的', icon: '🔥' },
    { kind: 'rated', name: '高分歌曲', icon: '⭐' },
  ];
  function smartTracks(kind) {
    if (kind === 'recent') return (S.history || []).map(h => h.t).filter(Boolean).slice(0, 30);
    if (kind === 'most') {
      const pc = (S.stats && S.stats.playCounts) || {};
      const keys = Object.keys(pc).sort((x, y) => pc[y] - pc[x]);
      const out = []; const seen = new Set();
      for (const key of keys) { if (out.length >= 30) break;
        let found = null;
        for (const id in S.trackReg) { const e = S.trackReg[id]; if ((e.onlineId && String(e.onlineId) === String(key)) || (e.trackName && e.trackName === key)) { found = e; break; } }
        if (found && !seen.has(tid(found))) { seen.add(tid(found)); out.push(found); } }
      return out;
    }
    if (kind === 'rated') {
      const rt = S.ratings || {};
      const ids = Object.keys(rt).filter(id => rt[id] >= 3).sort((x, y) => rt[y] - rt[x]);
      const out = [];
      for (const id of ids) { if (out.length >= 30) break; const e = S.trackReg[id]; if (e) out.push(e); }
      return out;
    }
    return [];
  }
  function setRating(t, n, rowEl) {
    regAdd(t);
    const id = tid(t);
    const cur = S.ratings[id] || 0;
    if (cur === n) delete S.ratings[id]; else S.ratings[id] = n;
    persistRatings();
    const nv = S.ratings[id] || 0;
    if (rowEl) rowEl.querySelectorAll('.rate i').forEach(el => el.classList.toggle('on', +el.dataset.star <= nv));
    if (nv >= 4 && !isFav(t)) { toggleFav(t); toast('评分 ≥4 星，已自动加入收藏'); }
  }
  function persistHistory() { try { localStorage.setItem('mh_history', JSON.stringify(S.history)); } catch {} }
  // 会话保存 1s 防抖（2026-10-24）：大歌单频繁切歌时每次全量写整个队列 JSON（数十 KB）
  let _sessTimer = null;
  function persistSessionNow() { try { localStorage.setItem('mh_session', JSON.stringify({ q: S.queue, i: S.currentIndex })); } catch {} }
  function persistSession() {
    if (_sessTimer) return;
    _sessTimer = setTimeout(() => { _sessTimer = null; persistSessionNow(); }, 1000);
  }
  // 窗口关闭（用户点 X → 主进程 win.close()）时 flush 未落的会话，防丢
  window.addEventListener('pagehide', () => { if (_sessTimer) { clearTimeout(_sessTimer); _sessTimer = null; persistSessionNow(); } });
  // 封面回填（2026-10-22）：旧版本歌单同步粘贴导入的歌曲没有封面字段，
  // 启动时按网易云数字 onlineId 批量拉取并写回（队列/收藏/我的歌单/历史 全部副本）
  async function backfillCovers() {
    try {
      if (!window.desktop || !window.desktop.netSongDetails) return;
      const all = [];
      (S.queue || []).forEach(t => all.push(t));
      (S.favorites || []).forEach(t => all.push(t));
      (S.myPlaylists || []).forEach(p => (p.tracks || []).forEach(t => all.push(t)));
      (S.history || []).forEach(h => { if (h && h.t) all.push(h.t); });
      const need = all.filter(t => t && t.onlineId && /^\d+$/.test(String(t.onlineId)) && !t.cover);
      if (!need.length) return;
      const ids = [...new Set(need.map(t => String(t.onlineId)))];
      const map = await window.desktop.netSongDetails(ids);
      if (!map) return;
      let n = 0;
      need.forEach(t => {
        const d = map[String(t.onlineId)];
        if (!d) return;
        if (d.cover) { t.cover = d.cover; n++; }
        if (!t.duration && d.duration) t.duration = d.duration;
        if (!t.collectionName && d.album) t.collectionName = d.album;
      });
      if (n) {
        persistSession();
        try { localStorage.setItem('mh_favs', JSON.stringify(S.favorites)); } catch {}
        persistMyPl();
        persistHistory();
        // 正在播放的曲目同步刷新 banner/托盘封面（自动播放续播早于回填完成，彼时还没有封面）
        const cur = S.queue[S.currentIndex];
        if (cur && coverOf(cur)) {
          const coverUrl = cur.artworkUrl100 ? art(cur) : coverOf(cur).replace('100x100', '600x600');
          $('#npCover').src = coverUrl;
          $('#npCover').style.visibility = 'visible';
          sendTray();
        }
        render();
      }
    } catch (e) { console.log('[backfill] covers failed:', e.message); }
  }
  function pushHistory(t) {
    const id = tid(t);
    S.history = S.history.filter(h => tid(h.t) !== id);
    S.history.unshift({ t, at: Date.now() });
    S.history = S.history.slice(0, 50);
    persistHistory();
  }

  /* ---------- 下载到本地（2026-10-21）：复用播放地址链，主进程写文件 ---------- */
  let dlProgEl = null;
  async function downloadTrack(t) {
    if (!isDesktop) return;
    if (t.path) { toast('这本来就是本地文文件'); return; }
    let dir = localStorage.getItem('mh_dl_dir');
    if (!dir) {
      dir = await window.desktop.pickDownloadDir();
      if (!dir) return;
      localStorage.setItem('mh_dl_dir', dir);
    }
    let url = t._resolvedUrl;
    if (!url) {
      toast('正在解析播放地址…');
      const r = await resolvePlayUrl(t);
      if (!r.url) { toast('取不到播放地址，无法下载', 'err'); return; }
      url = r.url;
    }
    const name = (t.trackName + (t.artistName ? ' - ' + t.artistName : '')).trim() + '.mp3';
    toast('⬇ 开始下载：' + t.trackName);
    const res = await window.desktop.netDownload(url, dir, name);
    if (res && res.ok) toast('⬇ 已下载：' + res.path);
    else toast('下载失败：' + ((res && res.err) || '未知错误'), 'err');
  }
  if (isDesktop && window.desktop.onDlProgress) window.desktop.onDlProgress((d) => {
    const mb = (d.received / 1048576).toFixed(1);
    const pct = d.total ? ' ' + Math.min(100, Math.round(d.received / d.total * 100)) + '%' : '';
    if (!dlProgEl || !dlProgEl.isConnected) dlProgEl = toast('?' + d.name + ' ' + mb + 'MB' + pct);
    else dlProgEl.textContent = '?' + d.name + ' ' + mb + 'MB' + pct;
    // 批量下载面板同步百分比（2026-10-25，按文件名精确匹配当前项）?
    const it = typeof dlItems !== 'undefined' ? dlItems.find(x => !x.done && x.file && x.file === d.name) : null;
    if (it && d.total) { it.pct = Math.min(100, Math.round(d.received / d.total * 100)); renderDlPanel(); }
  });

  /* ---------- 批量下载（2026-10-25）：选择模式多选 → 依次解析+下载（串行，进度面板 + 可取消） ---------- */
  let dlBusy = false, dlCancel = false, dlPaused = false, dlItems = [];
  function renderDlPanel() {
    const p = $('#dlPanel');
    if (!p) return;
    if (!dlItems.length) { p.style.display = 'none'; return; }
    p.style.display = 'block';
    const lw = $('#dpLibWrap');
    if (lw) lw.style.display = S.libDir ? '' : 'none';   // 无本地库时隐藏「存到本地库」（2026-10-25）
    const done = dlItems.filter(x => x.done).length;
    $('#dpTitle').textContent = '批量下载 ' + done + '/' + dlItems.length + (dlBusy ? (dlPaused ? '（已暂停…' : '（进行中…') : '（已结束）');
    $('#dpList').innerHTML = dlItems.map(x => {
      const st = x.done ? (x.ok ? '<span class="st ok">✓ 完成</span>' : '<span class="st bad">✗ ' + esc(x.err || '失败') + '</span>')
        : x.phase === 'resolve' ? '<span class="st">解析中…</span>'
        : x.pct >= 0 ? '<span class="st">' + x.pct + '%</span>' : '<span class="st">等待中…</span>';
      return '<div class="dp-item"><span class="nm">' + esc(x.name) + '</span>' + st + '</div>';
    }).join('');
  }
  // 单首下载：解析地址→下载→写回 item 状态（成功返回 true）；batchDownload 与 resumeDl 共用（2026-12-13）
  async function dlOne(t, it, dir) {
    it.phase = 'resolve'; renderDlPanel();
    try {
      let url = t._resolvedUrl;
      if (!url) {
        const r = await resolvePlayUrl(t);
        if (!r.url) { it.done = true; it.ok = false; it.err = '无播放地址'; console.log('[batchDL] no url for ' + t.trackName); return false; }
        t._resolvedUrl = url = r.url;
      }
      const name = (t.trackName + (t.artistName ? ' - ' + t.artistName : '')).trim() + '.mp3';
      it.file = name; it.phase = 'dl'; renderDlPanel();
      const res = await window.desktop.netDownload(url, dir, name);
      if (res && res.ok) { it.done = true; it.ok = true; return true; }
      it.done = true; it.ok = false; it.err = (res && res.err) || '未知错误'; console.log('[batchDL] ' + t.trackName + ': ' + ((res && res.err) || 'unknown')); return false;
    } catch (e) { it.done = true; it.ok = false; it.err = e.message; console.log('[batchDL]', e.message); return false; }
  }
  // 持久队列（2026-12-13）：批量下载进度写 localStorage，重启后可恢复未完成项
  function saveDlQueue(dir, toLib) {
    try {
      if (!dlItems.length) { localStorage.removeItem('mh_dlqueue'); return; }
      localStorage.setItem('mh_dlqueue', JSON.stringify({
        dir, toLib: !!toLib, ts: Date.now(),
        items: dlItems.map(x => ({ name: x.name, file: x.file, done: !!x.done, ok: !!x.ok, err: x.err, meta: x.t ? { source: x.t.source, onlineId: x.t.onlineId, trackName: x.t.trackName, artistName: x.t.artistName } : null }))
      }));
    } catch {}
  }
  // 下载面板按钮：暂停/继续 + 取消（batchDownload 与 resumeDl 共用）
  function wireDlButtons() {
    const pb = $('#dpPause');
    if (pb) { pb.textContent = dlPaused ? '▶ 继续' : '⏸ 暂停'; pb.onclick = () => { dlPaused = !dlPaused; pb.textContent = dlPaused ? '▶ 继续' : '⏸ 暂停'; toast(dlPaused ? '已暂停：当前这首下完后停' : '已继续下载'); }; }
    const cb = $('#dpCancel');
    if (cb) cb.onclick = () => { dlCancel = true; toast('批量下载已取消（当前这首会下完）'); };
  }
  // 续传未完成下载（2026-12-13）：从持久化元数据重建 track→重新解析地址→继续下载（跳过已完成项）
  async function resumeDl(data) {
    if (dlBusy) { toast('批量下载正在进行中'); return; }
    const dir = data.dir, toLib = !!data.toLib;
    dlBusy = true; dlCancel = false; dlPaused = false;
    dlItems = data.items.map(x => ({ name: x.name, file: x.file || '', phase: 'wait', pct: -1, done: !!x.done, ok: !!x.ok, err: x.err || '', t: x.meta ? { source: x.meta.source, onlineId: x.meta.onlineId, trackName: x.meta.trackName, artistName: x.meta.artistName } : null }));
    renderDlPanel();
    wireDlButtons();
    let ok = 0, fail = 0;
    for (let i = 0; i < dlItems.length; i++) {
      const it = dlItems[i], t = it.t;
      if (it.done) { if (it.ok) ok++; else fail++; continue; }
      while (dlPaused && !dlCancel) await new Promise(r => setTimeout(r, 250));
      if (dlCancel) { it.done = true; it.ok = false; it.err = '已取消'; fail++; renderDlPanel(); saveDlQueue(dir, toLib); continue; }
      if (!t) { it.done = true; it.ok = false; it.err = '缺少歌曲信息'; fail++; renderDlPanel(); saveDlQueue(dir, toLib); continue; }
      if (await dlOne(t, it, dir)) ok++; else fail++;
      renderDlPanel();
      saveDlQueue(dir, toLib);
    }
    dlBusy = false;
    localStorage.removeItem('mh_dlqueue');
    setTimeout(() => { if (!dlBusy) renderDlPanel(); }, 60000);
    toast('继续下载完成：' + ok + ' 首' + (fail ? '，失败 ' + fail + ' 首' : ''), ok ? 'ok' : 'err');
  }
  // 启动时检查未完成下载队列→常驻提示条（点「继续下载」续传，「忽略」清除）
  function promptRestoreDl() {
    let data = null;
    try { data = JSON.parse(localStorage.getItem('mh_dlqueue') || 'null'); } catch {}
    if (!data || !Array.isArray(data.items) || !data.items.length) return;
    const pending = data.items.filter(x => !x.done && x.meta);
    if (!pending.length) { localStorage.removeItem('mh_dlqueue'); return; }
    if (data.ts && Date.now() - data.ts > 7 * 86400000) { localStorage.removeItem('mh_dlqueue'); return; }
    if (document.getElementById('dlRestoreBar')) return;
    const bar = document.createElement('div');
    bar.id = 'dlRestoreBar';
    bar.setAttribute('style', 'position:fixed;left:50%;transform:translateX(-50%);bottom:96px;z-index:61;display:flex;align-items:center;gap:10px;background:rgba(15,15,22,.97);border:1px solid var(--border);border-radius:12px;padding:10px 14px;font-size:13px;color:var(--text);box-shadow:0 8px 30px rgba(0,0,0,.5);');
    bar.innerHTML = '<span>⬇ 上次有 ' + pending.length + ' 首未下载完</span><button id="dlRestoreGo" style="background:var(--accent);border:none;color:#fff;border-radius:8px;padding:5px 12px;cursor:pointer;font-size:12px;">继续下载</button><button id="dlRestoreNo" style="background:none;border:none;color:var(--muted);cursor:pointer;font-size:12px;">忽略</button>';
    document.body.appendChild(bar);
    document.getElementById('dlRestoreGo').onclick = () => { bar.remove(); resumeDl(data); };
    document.getElementById('dlRestoreNo').onclick = () => { bar.remove(); localStorage.removeItem('mh_dlqueue'); };
  }
  async function batchDownload() {
    if (dlBusy) { toast('批量下载正在进行中'); return; }
    const sel = S.queue.filter(t => S.dlSel.has(t) && isOnline(t));
    if (!sel.length) { toast('没有可下载的选中歌曲（本地歌曲无需下载）', 'err'); return; }
    const toLib = S.libDir && $('#dpToLib') && $('#dpToLib').checked;   // 存到本地库（2026-10-25）：下完 fs.watch 自动收录
    let dir = toLib ? S.libDir : localStorage.getItem('mh_dl_dir');
    if (!dir) {
      dir = await window.desktop.pickDownloadDir();
      if (!dir) { toast('已取消选择下载目录'); return; }
      localStorage.setItem('mh_dl_dir', dir);
    }
    dlBusy = true; dlCancel = false; dlPaused = false;
    dlItems = sel.map(t => ({ t, name: t.trackName, file: '', phase: 'wait', pct: -1, done: false, ok: false, err: '' }));
    renderDlPanel();
    wireDlButtons();
    saveDlQueue(dir, toLib);
    let ok = 0, fail = 0;
    for (let i = 0; i < sel.length; i++) {
      const t = sel[i], it = dlItems[i];
      while (dlPaused && !dlCancel) await new Promise(r => setTimeout(r, 250));
      if (dlCancel) { it.done = true; it.ok = false; it.err = '已取消'; fail++; renderDlPanel(); saveDlQueue(dir, toLib); continue; }
      if (await dlOne(t, it, dir)) ok++; else fail++;
      renderDlPanel();
      saveDlQueue(dir, toLib);
    }
    dlBusy = false;
    S.dlSel.clear(); S.dlSelect = false;
    localStorage.removeItem('mh_dlqueue');
    render();
    setTimeout(() => { if (!dlBusy) renderDlPanel(); }, 60000);   // 面板 60s 后自动收起
    toast('批量下载完成：' + ok + ' ' + (fail ? '，失败 ' + fail + ' ' : ''), ok ? 'ok' : 'err');
  }

  /* ---------- 托盘同步（2026-10-21）：图标/tooltip/菜单反映当前歌曲 ---------- */
  function sendTray() {
    if (!isDesktop || !window.desktop.trayState) return;
    const cur = S.queue[S.currentIndex];
    window.desktop.trayState({
      name: cur ? (cur.trackName + (cur.artistName ? ' · ' + cur.artistName : '')) : '',
      cover: cur ? coverOf(cur) : '',
      playing: cur ? !audio.paused : false,
      mode: S.mode,
      link: (() => {
        const id = String((cur && (cur.trackId || cur.onlineId)) || '');
        if (/^\d+$/.test(id)) return 'https://music.163.com/#/song?id=' + id;
        if (/^0[0-9A-Za-z]{10,}$/.test(id)) return 'https://y.qq.com/n/yqq/song/' + id + '.html';
        return '';
      })(),
    });
  }

  // 切歌系统通知（#3，2026-11-20）：用户可在播放栏 🔔 开关
  function notifyTrack() {
    if (!S.notifyOn || !isDesktop || !window.desktop.notifyTrack) return;
    const cur = S.queue[S.currentIndex];
    if (!cur) return;
    try {
      window.desktop.notifyTrack({
        title: cur.trackName || '',
        artist: (cur.artistName || '') + (cur.collectionName ? ' · ' + cur.collectionName : ''),
      });
    } catch {}
  }

  // 歌单同步时间显示（#1，2026-11-20）
  function persistSyncAt() { try { localStorage.setItem('mh_sync_at', JSON.stringify(S.lastSyncAt)); } catch {} }
  const syncTag = (at) => (at ? ' · 同步于 ' + new Date(at).toLocaleTimeString('zh-CN', { hour12: false }) : '');
  if (isDesktop && window.desktop.onTrayCtrl) window.desktop.onTrayCtrl((a) => {
    if (a === 'toggle') togglePlay();
    else if (a === 'next') step(1);
    else if (a === 'prev') step(-1);
    else if (a === 'mini') { if (window.desktop.miniToggle) window.desktop.miniToggle().catch(() => {}); }
    else if (typeof a === 'string' && a.indexOf('mode:') === 0) { setMode(a.slice(5)); toast('播放模式：' + MODE_LABEL[S.mode]); }
  });

  /* ---------- 加入我的歌单（2026-10-21）--------- */
  let plAddTarget = null;
  function openPlAdd(t) {
    if (!isDesktop) return;
    plAddTarget = t;
    renderPlAdd();
    $('#plAddModal').classList.add('show');
  }
  function renderPlAdd() {
    const box = $('#plAddBox');
    if (!box) return;
    const t = plAddTarget;
    let html = t ? `<div class="tip" style="margin-bottom:8px">ℹ️ <b>${esc(t.trackName)}</b> 加入我的歌单</div>` : '';
    if (S.myPlaylists.length) {
      html += S.myPlaylists.map(pl => `<button class="auth-btn" data-id="${pl.id}" style="margin:3px 4px 3px 0">${esc(pl.name)}（${pl.tracks.length} 首）</button>`).join('');
    } else html += '<div class="tip">还没有自建歌单，先在下方创建一个</div>';
    html += `<div style="display:flex;gap:8px;margin-top:10px"><input id="plAddNewInput" placeholder="新建歌单名称" style="flex:1;background:var(--bg);border:1px solid var(--border);border-radius:10px;padding:9px 12px;color:var(--text);font-size:13px;outline:none"><button class="btn" id="plAddNewBtn">创建并加入</button></div>`;
    box.innerHTML = html;
    box.querySelectorAll('[data-id]').forEach(b => b.onclick = () => {
      const pl = S.myPlaylists.find(p => p.id === b.dataset.id);
      if (pl && plAddTarget && !pl.tracks.some(x => tid(x) === tid(plAddTarget))) pl.tracks.push(plAddTarget);
      persistMyPl();
      closePlAdd();
      if (pl) toast('已加入「' + pl.name + '」'); else toast('加入失败', 'err');
      render();
    });
    const nb = box.querySelector('#plAddNewBtn');
    if (nb) nb.onclick = () => {
      const name = box.querySelector('#plAddNewInput').value.trim();
      if (!name) { toast('先给歌单起个名字', 'err'); return; }
      const pl = { id: 'pl_' + Date.now(), name, tracks: plAddTarget ? [plAddTarget] : [] };
      S.myPlaylists.push(pl);
      persistMyPl();
      closePlAdd();
      toast('已创建「' + name + '」并加入歌曲');
      render();
    };
  }
  function closePlAdd() {
    plAddTarget = null;
    const m = $('#plAddModal');
    if (m) m.classList.remove('show');
  }

  /* ---------- 行模板---------- */
  function rowHTML(t, i, extra = {}) {
    const active = S.currentIndex >= 0 && S.queue[S.currentIndex] && tid(S.queue[S.currentIndex]) === tid(t);
    const playing = active && !audio.paused;
    const fav = isFav(t);
    const local = !!t.path;
    return `
      <div class="row ${active ? 'active' : ''}" data-idx="${i}" data-id="${esc(tid(t))}">
        <span class="idx">${i + 1}</span>
        <span class="play-ic ${playing ? 'playing' : ''}">${playing
          ? '<span class="bars" style="height:12px"><i style="height:55%"></i><i style="height:100%"></i><i style="height:45%"></i><i style="height:80%"></i></span>'
          : ''}</span>
        ${local
          ? '<div class="cover local-ic"></div>'
          : `<img class="cover" src="${esc((t.artworkUrl100 || t.cover || '').replace('100x100','200x200'))}" loading="lazy" alt="" draggable="false" onerror="this.style.visibility='hidden'">`}
        <div class="t-name" title="${esc(t.trackName)}">${esc(t.trackName)}</div>
        <div class="t-artist">${local ? (t.artistName ? esc(t.artistName) : '本地文件') : (t.artistIds && t.artistIds[0] ? '<span class="artist-link" data-act="artist">' + esc(t.artistName || '') + '</span>' : esc(t.artistName || ''))}</div>
        <div class="t-album">${local ? (t.album ? esc(t.album) : (t.folder ? esc(t.folder) : '本地')) : (t.collectionName ? `<span class="album-link" data-act="album" title="查看专辑">${esc(t.collectionName)}</span>` : '')}${extra.dup ? '<span class="dup-badge" title="疑似重复文件">重复</span>' : ''}</div>
        <div class="t-dur">${local ? '' : fmt(isOnline(t) ? (t.duration / 1000) : (t.trackTimeMillis / 1000))}</div>
        <div class="act">
          <span class="rate" title="评分（点亮星数，再点取消）">${[1, 2, 3, 4, 5].map(n => `<i data-star="${n}" class="${(S.ratings[tid(t)] || 0) >= n ? 'on' : ''}">★</i>`).join('')}</span>
          <button class="icon-btn" data-act="fav" title="${fav ? '取消收藏' : '收藏'}">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="${fav ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="M12 20s-7-4.6-9.2-9A5.2 5.2 0 0 1 12 6.5 5.2 5.2 0 0 1 21.2 11C19 15.4 12 20 12 20z"/></svg>
          </button>
          ${t.path ? '' : '<button class="icon-btn" data-act="dl" title="下载歌曲到本地" style="font-size:13px;font-weight:700">⬇</button>'}
          <button class="icon-btn" data-act="pl" title="加入我的歌单" style="font-size:13px;font-weight:700">＋</button>
        </div>
      </div>`;
  }
  // 2026-11-28：当前播放行定点更新（playing/pause 不再触发整视图 render）
  function updatePlayingRow() {
    const cur = S.currentIndex >= 0 ? S.queue[S.currentIndex] : null;
    const curId = cur ? tid(cur) : null;
    const playing = !audio.paused;
    document.querySelectorAll('#viewRoot .row').forEach(rowEl => {
      const isCur = curId != null && rowEl.dataset.id === curId;
      rowEl.classList.toggle('active', isCur);
      const ic = rowEl.querySelector('.play-ic');
      if (ic) {
        if (isCur && playing) {
          if (!ic.classList.contains('playing')) {
            ic.classList.add('playing');
            ic.innerHTML = '<span class="bars" style="height:12px"><i style="height:55%"></i><i style="height:100%"></i><i style="height:45%"></i><i style="height:80%"></i></span>';
          }
        } else {
          ic.classList.remove('playing');
          ic.innerHTML = '';
        }
      }
    });
  }

  /* ---------- 使用统计（2026-11-15）---------- */
  function recordPlay(t) {
    if (!t) return;
    const key = t.onlineId || t.trackName || 'unknown';
    const now = Date.now();
    if (!S.stats.playCounts) S.stats.playCounts = {};
    S.stats.playCounts[key] = (S.stats.playCounts[key] || 0) + 1;
    regAdd(t);
    // 记录播放时间（最多 100 条）
    if (!S.stats.history) S.stats.history = [];
    S.stats.history.unshift({ t: now, track: key, name: t.trackName || '', artist: t.artistName || '' });
    if (S.stats.history.length > 100) S.stats.history = S.stats.history.slice(0, 100);
    try { localStorage.setItem('mh_stats', JSON.stringify(S.stats)); } catch {}
  }

  /* ---------- 导出功能（2026-11-15）--------- */
  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
  }
  function exportStats() {
    const data = getStats();
    const json = JSON.stringify({ exportedAt: new Date().toISOString(), stats: data }, null, 2);
    downloadFile('music-hub-stats-' + Date.now() + '.json', json, 'application/json');
    toast('📊 统计已导出');
  }
  function applyBackup(data) {
    if (!data || typeof data !== 'object') { toast('备份格式无效', 'err'); return; }
    if (Array.isArray(data.favorites)) { S.favorites = data.favorites; try { localStorage.setItem('mh_favs', JSON.stringify(S.favorites)); } catch {} }
    if (Array.isArray(data.history)) { S.history = data.history; try { localStorage.setItem('mh_history', JSON.stringify(S.history)); } catch {} }
    if (Array.isArray(data.playlists)) { S.myPlaylists = data.playlists; try { localStorage.setItem('mh_mypls', JSON.stringify(S.myPlaylists)); } catch {} }
    if (data.stats && typeof data.stats === 'object') { S.stats = data.stats; try { localStorage.setItem('mh_stats', JSON.stringify(S.stats)); } catch {} }
    if (Array.isArray(data.library)) { S.library = data.library; }
    if (data.ratings && typeof data.ratings === 'object') { S.ratings = data.ratings; try { localStorage.setItem('mh_ratings', JSON.stringify(S.ratings)); } catch {} }
    S.myOpenPl = null; S.smartOpen = null; S.album = null;
    render();
    toast('备份已恢复');
  }
  function exportAllData() {
    const allData = {
      exportedAt: new Date().toISOString(),
      favorites: S.favorites || [],
      history: S.history || [],
      playlists: S.myPlaylists || [],
      stats: S.stats || {},
      library: S.library || [],
      ratings: S.ratings || {},
    };
    downloadFile('music-hub-backup-' + Date.now() + '.json', JSON.stringify(allData, null, 2), 'application/json');
    toast('全部数据已导出');
  }
  function exportPlaylistAsCSV(playlist, filename) {
    if (!playlist || !playlist.tracks || !playlist.tracks.length) { toast('歌单为空', 'err'); return; }
    let csv = '标题,艺人,专辑,时长(秒),在线ID\n';
    playlist.tracks.forEach(t => {
      const row = [t.trackName, t.artistName, t.collectionName, t.duration ? (t.duration / 1000).toFixed(0) : '', t.onlineId || ''];
      csv += row.map(v => '"' + String(v || '').replace(/"/g, '""') + '"').join(',') + '\n';
    });
    downloadFile(filename, '\ufeff' + csv, 'text/csv;charset=utf-8');   // BOM：中文 Excel 直开不乱码（2026-12-26 审计）
    toast('📤 歌单已导出为 CSV');
  }
  function exportPlaylistAsM3U(playlist, filename) {
    if (!playlist || !playlist.tracks || !playlist.tracks.length) { toast('歌单为空', 'err'); return; }
    let m3u = '#EXTM3U\n';
    playlist.tracks.forEach(t => {
      const dur = t.duration ? Math.floor(t.duration / 1000) : 0;
      m3u += '#EXTINF:' + dur + ',' + (t.trackName || '未知') + ' - ' + (t.artistName || '未知艺人') + '\n';
      if (t.onlineId) m3u += '# 在线曲目（仅 MusicHub 内可播）: ' + (t.trackName || '未知') + ' - ' + (t.artistName || '未知艺人') + '\n';   // 2026-12-26 审计：原写 netease api url 非可播地址，播放器必报错；改注释行
      else if (t.path) m3u += t.path.replace(/\\/g, '/') + '\n';
    });
    downloadFile(filename, m3u, 'audio/x-mpegurl');
    toast('📤 歌单已导出为 M3U');
  }
  function exportPlaylistAsJSON(playlist, filename) {
    if (!playlist || !playlist.tracks) { toast('歌单为空', 'err'); return; }
    const data = { name: playlist.name, trackCount: playlist.tracks.length, exportedAt: new Date().toISOString(), tracks: playlist.tracks };
    downloadFile(filename, JSON.stringify(data, null, 2), 'application/json');
    toast('📤 歌单已导出为 JSON');
  }

  function getStats() {
    const sc = S.stats.playCounts || {};
    // 从队列/收藏/历史中提取曲目信息
    const trackMap = new Map();
    (S.queue || []).forEach(t => { if (t && t.trackName) trackMap.set(t.trackName || t.onlineId || '', t); });
    (S.favorites || []).forEach(t => { if (t && t.trackName) trackMap.set(t.trackName || t.onlineId || '', t); });
    const sorted = Object.entries(sc).sort((a, b) => b[1] - a[1]);
    const playCounts = sorted.slice(0, 20).map(([key, count]) => {
      const t = [...trackMap.values()].find(x => (x.onlineId || '') === key || (x.trackName || '') === key);
      let name = (t && t.trackName) || '';
      if (!name) {
        const h = (S.stats.history || []).find(h => h.track === key && h.name);
        name = h ? h.name : key;
      }
      return { name: name || key, count, track: t };
    });
    // 艺人统计
    const artistCounts = {};
    (S.favorites || []).forEach(t => {
      (t.artistName || '').split('/').forEach(a => {
        const n = (a || '').trim();
        if (n) artistCounts[n] = (artistCounts[n] || 0) + 1;
      });
    });
    (S.history || []).forEach(h => {
      if (h && h.t && h.t.artistName) {
        h.t.artistName.split('/').forEach(a => {
          const n = (a || '').trim();
          if (n) artistCounts[n] = (artistCounts[n] || 0) + 1;
        });
      }
    });
    const artistList = Object.entries(artistCounts).sort((a, b) => b[1] - a[1]).slice(0, 20)
      .map(([name, count]) => ({ name, count }));
    // 本地音乐统计
    const localStats = S.libDir ? (() => {
      const folders = 1;
      const totalSize = 'N/A';  // 需要主进程协助
      const formats = {};
      S.library.forEach(t => {
        if (t && t.path) {
          const ext = t.path.split('.').pop().toUpperCase();
          formats[ext] = (formats[ext] || 0) + 1;
        }
      });
      const formatStr = Object.entries(formats).map(([k,v]) => `${k}: ${v}`).join(', ') || '';
      const totalDuration = fmt(S.library.reduce((sum, t) => sum + (t.duration || 0), 0));
      return { folders, totalSize, formats: formatStr, totalDuration };
    })() : null;
    // —— 本周统计（2026-12-07）：近 7 天播放记录（mh_stats.history 只保留最近 100 条，
    // 听得多时实际覆盖可能不足 7 天，界面已标注）。时长按曲目 duration 估算 ——
    const weekAgo = Date.now() - 7 * 86400000;
    const wk = (S.stats.history || []).filter(h => h && h.t >= weekAgo);
    const durMap = new Map();
    const addDur = (t) => { const k = t && (t.onlineId || t.trackName); if (k && t.duration) durMap.set(k, t.duration); };
    (S.queue || []).forEach(addDur);
    (S.favorites || []).forEach(addDur);
    (S.history || []).forEach(h => addDur(h && h.t));
    const wkSongs = {}, wkArtists = {};
    let weekMs = 0;
    wk.forEach(h => {
      const k = h.name || h.track || 'unknown';
      wkSongs[k] = (wkSongs[k] || 0) + 1;
      const a = String(h.artist || '').split('/')[0].trim();
      if (a) wkArtists[a] = (wkArtists[a] || 0) + 1;
      weekMs += durMap.get(h.track) || 0;
    });
    const week = {
      plays: wk.length,
      ms: weekMs,
      songs: Object.entries(wkSongs).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name, count]) => ({ name, count })),
      artists: Object.entries(wkArtists).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, count]) => ({ name, count })),
    };
    return {
      localCount: S.library.length,
      favCount: S.favorites.length,
      historyCount: S.history.length,
      playCounts,
      artistCounts: artistList,
      localStats,
      week,
    };
  }

  /* ---------- 渲染 ---------- */
  const root = $('#viewRoot');
  function render() {
    // 持久化计时器容器：在 clear root 之前保存引用，之后恢复
    let savedTimer = null;
    if (window._timerContainer) {
      savedTimer = window._timerContainer;
      if (root.contains(savedTimer)) {
        root.removeChild(savedTimer);
      }
    }
    root.innerHTML = '';
    $('#emptyBox').style.display = 'none';
    $('#favBadge').textContent = S.favorites.length;
    $('#queueBadge').textContent = S.queue.length;
    $('#libBadge').textContent = S.library.length;
    $('#plBadge').textContent = S.playlist.length;
    $('#qqplBadge').textContent = S.qqPlaylist.length;
  $('#myplBadge').textContent = S.myPlaylists.length;
    curList = [];

    if (S.view === 'discover') {
      $('#viewTitle').textContent = '发现音乐';
      if (!S.lastQuery) {
        // 每日推荐并入发现音乐（2026-12-10）：无搜索词时展示每日推荐
        renderRecommendInto();
      } else {
        $('#viewSub').textContent = `「${S.lastQuery}」· ${S.results.length} 首`;
        // 返回每日推荐（2026-12-10）：搜索态一键回到发现页默认推荐
        const backRec = document.createElement('button');
        backRec.className = 'ah-back';
        backRec.textContent = '← 返回每日推荐';
        backRec.style.marginBottom = '10px';
        backRec.onclick = () => {
          S.lastQuery = '';
          S.results = []; S.artists = []; S.hasMore = false; S._searching = false;
          render();
        };
        root.appendChild(backRec);
        // 说明横幅
        const banner = document.createElement('div');
        banner.className = 'fulltrack-banner';
        banner.innerHTML = isDesktop
          ? 'ℹ️ 这里支持<b>整首在线播放</b>（网易云公开接口，免 key）。点「全部播放」从第一首连播'
          : 'ℹ️ 桌面版支持整首在线播放（网页版仅部分功能）';
        root.appendChild(banner);
        if (S.artists.length) {   // 艺人区（2026-10-25，仅网易云源）?
          const aRow = document.createElement('div');
          aRow.className = 'chips';
          const lab = document.createElement('span');
          lab.style.cssText = 'font-size:12px;color:var(--muted);align-self:center;margin-right:2px';
          lab.textContent = '艺人页';
          aRow.appendChild(lab);
          S.artists.forEach(a => {
            const c = document.createElement('span');
            c.className = 'chip artist-chip';
            c.innerHTML = (a.avatar ? `<img src="${esc(a.avatar)}" onerror="this.style.display='none'">` : '') + esc(a.name);
            c.onclick = () => openArtist(a);
            aRow.appendChild(c);
          });
          root.appendChild(aRow);
        }
        if (S.results.length) {
          root.appendChild(listHead());
          const list = document.createElement('div');
          list.className = 'list';
          list.innerHTML = S.results.map((t, i) => rowHTML(t, i)).join('');
          wireList(list);
          root.appendChild(list);
          curList = S.results;
          if (S.hasMore) {
            const more = document.createElement('button');
            more.className = 'more-btn';
            more.textContent = S._searching ? '正在加载更多…' : '加载更多…';
            more.onclick = () => doSearch(S.lastQuery, true);
            root.appendChild(more);
          }
        } else if (S._searching) {
          const skel = document.createElement('div');
          skel.className = 'list';
          skel.innerHTML = Array.from({ length: 8 }).map(() =>
            '<div class="row skel"><span class="idx"></span><div class="skel-rect"></div><div class="skel-line"></div><div class="skel-line s2"></div><div class="skel-line s3"></div></div>').join('');
          root.appendChild(skel);
        } else if (S.lastQuery) {
          showEmpty('🔍', `没有找到与「${esc(S.lastQuery)}」相关的歌曲，换个词试试？`);
        } else {
          showEmpty('🔍', '输入关键词开始搜索，整首在线播放<br>数据来自网易云公开解析接口（免费、无需密钥）');
        }
      }
    }
    else if (S.view === 'artist') {   // 艺人页（2026-10-25）
      $('#viewTitle').textContent = (S.artist && S.artist.name) || '艺人';
      const n = S.artistSongs.length;
      $('#viewSub').textContent = (S.artist && S.artist.songCount ? '共 ' + S.artist.songCount + ' 首 · ' : '')
        + (n ? (n >= 30 ? '显示最多 30 首' : n + ' 首') : (S._artistLoading ? '加载中…' : ''));
      const head = document.createElement('div');
      head.className = 'artist-head';
      head.innerHTML = (S.artist && S.artist.avatar
        ? `<img src="${esc(S.artist.avatar)}" onerror="this.style.display='none'">`
        : '<span class="av"></span>')
        + `<div class="ah-meta"><b>${esc((S.artist && S.artist.name) || '')}</b></div><button class="ah-back" id="artistBack">← 返回搜索结果</button>`;
      root.appendChild(head);
      const backEl = head.querySelector('#artistBack');
      if (backEl) backEl.onclick = () => { S.artist = null; S.artistSongs = []; goDiscover(); };
      // 艺人专辑芯片（2026-12-10）：按专辑聚合已加载歌曲，点击进专辑视图
      if (n) {
        const albums = new Map();
        S.artistSongs.forEach(t => {
          const an = String(t.collectionName || '').trim();
          if (!an) return;
          if (!albums.has(an)) albums.set(an, { name: an, artist: (S.artist && S.artist.name) || '', tracks: [] });
          albums.get(an).tracks.push(t);
        });
        if (albums.size) {
          const chips = document.createElement('div');
          chips.className = 'recent-chips';
          chips.style.display = 'flex';
          const alist = [...albums.values()];
          chips.innerHTML = alist.map((a, i) => `<span class="chip album-chip" data-album="${i}" title="查看专辑">💿 ${esc(a.name)} · ${a.tracks.length} 首</span>`).join('');
          root.appendChild(chips);
          chips.querySelectorAll('[data-album]').forEach(b => {
            b.onclick = () => {
              const a = alist[+b.dataset.album];
              S.album = { name: a.name, artist: a.artist, tracks: a.tracks };
              S.albumFrom = 'artist';
              S.view = 'album';
              render();
            };
          });
        }
        root.appendChild(listHead());
        const list = document.createElement('div');
        list.className = 'list';
        list.innerHTML = S.artistSongs.map((t, i) => rowHTML(t, i)).join('');
        wireList(list, S.artistSongs);
        root.appendChild(list);
        curList = S.artistSongs;
      } else if (!S._artistLoading) {
        showEmpty('🎤', '没拿到这位艺人的歌曲列表，稍后再试');
      }
    }
    else if (S.view === 'album') {   // 专辑视图（2026-12-10）：按专辑聚合浏览
      const al = S.album;
      $('#viewTitle').textContent = '专辑';
      $('#viewSub').textContent = al ? `${al.name}${al.artist ? ' · ' + al.artist : ''} · ${al.tracks.length} 首` : '';
      if (!al) { showEmpty('💿', '未找到专辑'); }
      else {
        const back = document.createElement('button');
        back.className = 'ah-back';
        back.textContent = '← 返回';
        back.onclick = () => { S.album = null; S.view = (S.albumFrom === 'artist' && S.artist) ? 'artist' : 'discover'; render(); };
        root.appendChild(back);
        const head = document.createElement('div');
        head.className = 'album-head';
        const cvT = al.tracks.find(t => coverOf(t));
        const cvUrl = cvT ? coverOf(cvT).replace('100x100', '300x300') : '';
        head.innerHTML = (cvUrl ? `<img class="album-cover" src="${esc(cvUrl)}" onerror="this.style.visibility='hidden'">` : '<div class="album-cover local-ic"></div>')
          + `<div class="album-info"><div class="album-name">${esc(al.name)}</div><div class="album-artist">${esc(al.artist || '')}</div><div class="album-count">${al.tracks.length} 首</div></div>`;
        const playBtn = document.createElement('button');
        playBtn.className = 'auth-btn';
        playBtn.textContent = '▶ 全部播放';
        playBtn.disabled = !al.tracks.length;
        playBtn.onclick = () => { if (!al.tracks.length) return; S.queue = al.tracks.slice(); S.currentIndex = 0; loadAndPlay(S.queue[0]); render(); };
        const searchBtn = document.createElement('button');
        searchBtn.className = 'auth-btn';
        searchBtn.textContent = '🔍 在平台搜索';
        searchBtn.onclick = () => doSearch(al.name);
        head.appendChild(playBtn);
        head.appendChild(searchBtn);
        root.appendChild(head);
        if (al.tracks.length) {
          root.appendChild(listHead());
          const list = document.createElement('div');
          list.className = 'list';
          list.innerHTML = al.tracks.map((t, i) => rowHTML(t, i)).join('');
          wireList(list, al.tracks);
          root.appendChild(list);
          curList = al.tracks;
        } else showEmpty('💿', '当前数据里只有这一首<br>点「在平台搜索」加载更多');
      }
    }
    else if (S.view === 'favorites') {
      $('#viewTitle').textContent = '我的收藏';
      $('#viewSub').textContent = `${S.favorites.length} 首`;
      if (S.favorites.length) {
        // 排序条（2026-12-10）：默认 / 按评分
        const sbar = document.createElement('div');
        sbar.className = 'queue-tools';
        sbar.innerHTML = [['default', '☰ 默认'], ['rating', '⭐ 按评分']].map(([g, label]) =>
          '<button class="auth-btn' + (S.favSort === g ? ' primary' : '') + '" data-fs="' + g + '">' + label + '</button>').join('');
        root.appendChild(sbar);
        sbar.querySelectorAll('[data-fs]').forEach(b => {
          b.onclick = () => {
            S.favSort = b.dataset.fs;
            try { localStorage.setItem('mh_favsort', S.favSort); } catch {}
            render();
          };
        });
        const favArr = S.favSort === 'rating'
          ? S.favorites.slice().sort((a, b) => (S.ratings[tid(b)] || 0) - (S.ratings[tid(a)] || 0))
          : S.favorites;
        const list = document.createElement('div');
        list.className = 'list';
        list.innerHTML = favArr.map((t, i) => rowHTML(t, i)).join('');
        wireList(list, favArr);
        root.appendChild(list);
        curList = favArr;
      } else showEmpty('💗', '还没有收藏<br>点击歌曲右侧的 💗 图标即可收藏');
    }
    else if (S.view === 'library') {
      $('#viewTitle').textContent = '本地音乐';
      if (S.library.length) {
        // —— 本地库筛选框（2026-10-25）——
        const fw = document.createElement('div');
        fw.className = 'lib-filter-wrap';
        fw.innerHTML = '<input id="libFilter" placeholder="按歌名 / 文件夹筛选" spellcheck="false" value="' + esc(S.libFilter) + '">';
        const finp = fw.querySelector('#libFilter');
        finp.oninput = () => {
          S.libFilter = finp.value;
          const pos = finp.selectionStart;
          render();
          const n = $('#libFilter');
          if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch {} }
        };
        root.appendChild(fw);
        const fterm = S.libFilter.trim().toLowerCase();
        const shown0 = fterm ? S.library.filter(t => ((t.trackName || '') + ' ' + (t.folder || '')).toLowerCase().includes(fterm)) : S.library;
        // —— 重复检测（2026-12-10）：按歌名归一化（去尾部序号/扩展名/大小写）分组，≥2 首标「重复」 ——
        const dupMap = new Map();
        S.library.forEach(t => {
          const key = String(t.trackName || '').trim().toLowerCase().replace(/\s*\(\d+\)\s*$/, '').replace(/\.(mp3|flac|m4a|wav|ape|ogg|wma|opus|aac|wma)$/i, '');
          if (!dupMap.has(key)) dupMap.set(key, []);
          dupMap.get(key).push(t);
        });
        const dupSet = new Set();
        let dupCount = 0;
        dupMap.forEach(arr => { if (arr.length >= 2) { dupCount += arr.length; arr.forEach(t => dupSet.add(t)); } });
        const shown = S.hideDup ? shown0.filter(t => !dupSet.has(t)) : shown0;
        // tid→全局索引：避免每行 S.library.indexOf 的 O(n²) 扫描；首现优先，语义同 indexOf
        const libIdx = new Map();
        S.library.forEach((t, gi) => { const id = tid(t); if (!libIdx.has(id)) libIdx.set(id, gi); });
        $('#viewSub').textContent = S.libDir ? `${shown.length}${fterm ? '/' : ''}${S.library.length}${fterm ? '（筛选中）' : ''} · ${S.libDir}` : '选择文件夹后整首播放';
        // —— 分组栏（2026-12-07）：不分组 / 按文件夹 / 按艺人（文件名「艺人 - 歌名」启发式）——
        const gbar = document.createElement('div');
        gbar.className = 'queue-tools';
        gbar.innerHTML = [['none', '☰ 不分组'], ['folder', '📁 按文件夹'], ['artist', '🎤 按艺人（文件名猜测）']].map(([g, label]) =>
          '<button class="auth-btn' + (S.libGroup === g ? ' primary' : '') + '" data-g="' + g + '">' + label + '</button>').join('');
        root.appendChild(gbar);
        gbar.querySelectorAll('[data-g]').forEach(b => {
          b.onclick = () => {
            S.libGroup = b.dataset.g;
            try { localStorage.setItem('mh_libgroup', S.libGroup); } catch {}
            render();
          };
        });
        // 隐藏重复开关（2026-12-10）
        if (dupSet.size) {
          const dupBtn = document.createElement('button');
          dupBtn.className = 'auth-btn' + (S.hideDup ? ' primary' : '');
          dupBtn.style.marginLeft = '8px';
          dupBtn.textContent = S.hideDup ? `🧹 显示全部（已隐藏 ${dupCount} 首重复）` : `🧹 隐藏重复（${dupCount} 首）`;
          dupBtn.onclick = () => { S.hideDup = !S.hideDup; try { localStorage.setItem('mh_hidedup', S.hideDup ? '1' : '0'); } catch {} render(); };
          gbar.appendChild(dupBtn);
        }
        // 标签写回入口（2026-12-18）：本地 MP3 空标签补全（title←文件名 / album←文件夹名）
        const tagBtn = document.createElement('button');
        tagBtn.className = 'auth-btn';
        tagBtn.style.marginLeft = '8px';
        tagBtn.textContent = '🏷 标签写回';
        tagBtn.onclick = () => openTagWriteback();
        gbar.appendChild(tagBtn);
        if (shown.length) {
          const list = document.createElement('div');
          list.className = 'list';
          if (S.libGroup === 'none') {
            root.appendChild(listHead());
            list.innerHTML = shown.map((t, i) => rowHTML(t, libIdx.get(tid(t)), { dup: dupSet.has(t) })).join('');
          } else {
            // 分组：按所选维度聚合 → 组内数量降序 → 组头（名称+数量+▶播放该组）+ 行（2026-12-07）。
            // 本地曲无标签元数据，艺人维度只能从文件名「艺人 - 歌名」启发式猜测，匹配不到的归「未知艺人」
            const groups = new Map();
            shown.forEach(t => {
              let key = '未知';
              if (S.libGroup === 'folder') key = t.folder || '未知文件夹';
              else {
                const m = String(t.trackName || '').match(/^(.+?)\s*-\s*.+$/);
                key = m ? m[1].trim() : '未知艺人';
              }
              if (!groups.has(key)) groups.set(key, []);
              groups.get(key).push(t);
            });
            [...groups.entries()].sort((a, b) => b[1].length - a[1].length).forEach(([name, tracks]) => {
              const head = document.createElement('div');
              head.className = 'lib-group-head';
              head.innerHTML = '<span class="lg-name" title="' + esc(name) + '">' + esc(name) + '</span>'
                + '<span class="lg-count">' + tracks.length + ' 首</span>'
                + '<button class="auth-btn lg-play">▶ 播放该组</button>';
              head.querySelector('.lg-play').onclick = () => {
                const seen = new Set();
                S.queue = tracks.filter(t => { const id = tid(t); if (seen.has(id)) return false; seen.add(id); return true; });
                S.currentIndex = 0;
                loadAndPlay(S.queue[0]);
                render();
              };
              list.appendChild(head);
              tracks.forEach(t => {
                const tmp = document.createElement('div');
                tmp.innerHTML = rowHTML(t, libIdx.get(tid(t)), { dup: dupSet.has(t) });
                list.appendChild(tmp.firstChild);
              });
            });
          }
          wireList(list, S.library);
          root.appendChild(list);
          curList = S.library;
        } else {
          showEmpty('📁', '本地库中没有匹配「' + esc(S.libFilter) + '」的歌曲');
        }
      } else {
        $('#viewSub').textContent = '选择文件夹后整首播放';
        const btn = document.createElement('button');
        btn.className = 'btn lib-btn';
        btn.textContent = isDesktop ? '📁 选择音乐文件夹（支持整首播放）' : '桌面版支持本地音乐，请用 npm start 运行';
        btn.style.cssText = 'margin:10px 0 22px;';
        if (isDesktop) btn.onclick = pickLibFolder;
        root.appendChild(btn);
        showEmpty('📁', '选择你电脑上的音乐文件夹<br>支持 mp3 / flac / m4a / wav / ogg / opus，可整首播放并拖动进队列');
      }
    }
    else if (S.view === 'queue') {
      $('#viewTitle').textContent = '播放队列';
      $('#viewSub').textContent = `${S.queue.length} 首`;
      const cur = S.queue[S.currentIndex];
      if (cur) {
        const banner = document.createElement('div');
        banner.className = 'now-playing-banner ' + (audio.paused ? 'paused' : '');
        const coverHtml = coverOf(cur)
          ? `<img src="${esc(cur.artworkUrl100 ? art(cur) : coverOf(cur).replace('100x100', '600x600'))}" onerror="this.style.visibility='hidden'" alt="">`
          : '<div class="cover local-ic" style="width:74px;height:74px;font-size:28px"></div>';
        banner.innerHTML = `
          ${coverHtml}
          <div>
            <div class="npi-title">${esc(cur.trackName)}</div>
            <div class="npi-artist">${esc(cur.artistName || '')}${cur.collectionName ? ' · ' + esc(cur.collectionName) : (cur.path ? ' · 本地文件' : '')}</div>
          </div>
          <div class="npi-tag"><span class="bars"><i></i><i></i><i></i><i></i></span> 正在播放</div>`;
        root.appendChild(banner);
      }
      if (S.queue.length) {
        // —— 批量下载选择工具行（2026-10-25）——
        const tools = document.createElement('div');
        tools.className = 'queue-tools';
        const onlineSel = S.queue.filter(t => S.dlSel.has(t) && isOnline(t)).length;
        tools.innerHTML =
          '<button class="auth-btn" id="qDlMode">' + (S.dlSelect ? '✓ 退出选择' : '✓ 选择下载') + '</button>'
          + '<button class="auth-btn" id="qDlAll" style="' + (S.dlSelect ? '' : 'display:none;') + '">全部清空</button>'
          + '<button class="auth-btn primary" id="qDlSel" style="' + (S.dlSelect ? '' : 'display:none;') + '"' + (onlineSel ? '' : ' disabled') + '>下载选中 ' + onlineSel + '</button>'
          + '<span class="auth-hint" style="margin:0">提示：拖拽歌曲行可调整播放顺序</span>'
        tools.querySelector('#qDlMode').onclick = () => {
          S.dlSelect = !S.dlSelect;
          if (!S.dlSelect) S.dlSel.clear();
          render();
        };
        tools.querySelector('#qDlAll').onclick = () => {
          const online = S.queue.filter(isOnline);
          const allSel = online.length > 0 && online.every(t => S.dlSel.has(t));
          if (allSel) S.dlSel.clear(); else online.forEach(t => S.dlSel.add(t));
          render();
        };
        tools.querySelector('#qDlSel').onclick = () => batchDownload();
        root.appendChild(tools);
        const list = document.createElement('div');
        list.className = 'list';
        list.innerHTML = S.queue.map((t, i) => rowHTML(t, i)).join('');
        wireList(list, S.queue, true);
        root.appendChild(list);
        curList = S.queue;
      } else if (!cur) showEmpty('🎧', '队列为空<br>在「发现音乐」中点击歌曲即可播放并加入队列');
    }
    else if (S.view === 'playlist') {
      $('#viewTitle').textContent = '网易云歌单';
      $('#viewSub').textContent = (S.playlist.length ? `${S.playlist.length} 首` : '登录同步或粘贴导入') + syncTag(S.lastSyncAt.ne);   // #1
      // —— 登录同步区 ——
      const authBox = document.createElement('div');
      authBox.className = 'auth-box';
      const st = S.auth || { loggedIn: false, name: '' };
      if (st.loggedIn) {
        authBox.innerHTML = `
          <div class="auth-row">
            <span class="auth-badge on">● 已登录「${esc(st.name || '')}」</span>
            <button class="auth-btn" id="authSyncBtn">🔄 同步我的歌单</button>
            <button class="auth-btn ghost" id="authLogoutBtn">退出登录</button>
          </div>`;
      } else {
        authBox.innerHTML = `
          <div class="auth-row">
            <span class="auth-badge">○ 未登录</span>
            <button class="auth-btn primary" id="authLoginBtn">🔑 登录网易云（扫码同步歌单）</button>
          </div>
          <div class="auth-hint">登录后自动把你创建的歌单拉到下方，点歌单即可整曲导入播放。登录仅对本次会话有效，不保存凭证</div>`;
      }
      root.appendChild(authBox);
      const $auth = authBox;
      const loginBtn = $auth.querySelector('#authLoginBtn');
      const syncBtn = $auth.querySelector('#authSyncBtn');
      const logoutBtn = $auth.querySelector('#authLogoutBtn');
      if (loginBtn) loginBtn.onclick = async () => {
        loginBtn.textContent = '…等待扫码'; loginBtn.disabled = true;
        qrSource = 'ne';
        const t = $('#qrTitle'); if (t) t.textContent = '📱 打开网易云音乐 App 扫码';
        const tip = $('#qrTip'); if (tip) tip.textContent = '扫码后自动登录并同步歌单';
        await window.desktop.authOpen();
      };
      if (syncBtn) syncBtn.onclick = async () => doSyncPlaylists();
      if (logoutBtn) logoutBtn.onclick = async () => { await window.desktop.authLogout(); render(); };
      // ——?同步到的歌单卡片 —?
      if (S.syncedPlaylists && S.syncedPlaylists.length) {
        const cards = document.createElement('div');
        cards.className = 'pl-cards';
        S.syncedPlaylists.forEach(pl => {
          const c = document.createElement('div');
          c.className = 'pl-card';
          c.innerHTML = `
            <div class="pl-cover">${pl.cover ? `<img src="${esc(pl.cover)}" onerror="this.style.visibility='hidden'">` : '<span></span>'}</div>
            <div class="pl-name">${esc(pl.name || '歌单')}</div>
            <div class="pl-count">${pl.count || 0} 首 · <span class="pl-load">加载曲目…</span></div>`;
          c.onclick = () => loadPlaylistTracks(pl, c);
          cards.appendChild(c);
        });
        root.appendChild(cards);
      } else if (st.loggedIn && !(S.syncedPlaylists && S.syncedPlaylists.length)) {
        const hint = document.createElement('div');
        hint.className = 'auth-hint';
        hint.textContent = '点「同步我的歌单」，把你在网易云创建的歌单拉到这里';
        root.appendChild(hint);
      }
      // ——?已导入的歌曲 ——?
      const impBtn = document.createElement('button');
      impBtn.className = 'more-btn pl-import-btn';
      impBtn.textContent = '📋 从网易云粘贴导入';
      impBtn.onclick = () => $('#importModal').classList.add('show');
      root.appendChild(impBtn);
      // 导出按钮（已导入歌单）?
      if (S.playlist.length) {
        const exportRow = document.createElement('div');
        exportRow.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;margin:8px 0;';
        const expBtn = document.createElement('button');
        expBtn.className = 'more-btn';
        expBtn.textContent = '📤 导出为 JSON';
        expBtn.onclick = () => exportPlaylistAsJSON({ name: '网易云导入歌单', tracks: S.playlist }, 'netease-playlist-' + Date.now() + '.json');
        const csvBtn = document.createElement('button');
        csvBtn.className = 'more-btn';
        csvBtn.textContent = '📤 导出为 CSV';
        csvBtn.onclick = () => exportPlaylistAsCSV({ name: '网易云导入歌单', tracks: S.playlist }, 'netease-playlist-' + Date.now() + '.csv');
        const m3uBtn = document.createElement('button');
        m3uBtn.className = 'more-btn';
        m3uBtn.textContent = '📤 导出为 M3U';
        m3uBtn.onclick = () => exportPlaylistAsM3U({ name: '网易云导入歌单', tracks: S.playlist }, 'netease-playlist-' + Date.now() + '.m3u');
        exportRow.appendChild(expBtn);
        exportRow.appendChild(csvBtn);
        exportRow.appendChild(m3uBtn);
        root.appendChild(exportRow);
      }
      if (S.playlist.length) {
        root.appendChild(listHead());
        const list = document.createElement('div');
        list.className = 'list';
        list.innerHTML = S.playlist.map((t, i) => rowHTML(t, i)).join('');
        wireList(list, S.playlist);
        root.appendChild(list);
        curList = S.playlist;
      } else {
        showEmpty('🎵', '登录后同步歌单，或把歌曲列表粘贴进来，即可整首在线播放');
      }
    }
    else if (S.view === 'qqplaylist') {
      $('#viewTitle').textContent = 'QQ 音乐歌单';
      $('#viewSub').textContent = (S.qqOpenPlaylist ? esc(S.qqOpenPlaylist.name) + ` · ${S.qqPlaylist.length} 首` : (S.qqPlaylist.length ? `${S.qqPlaylist.length} 首` : '登录后同步你的 QQ 音乐歌单')) + syncTag(S.lastSyncAt.qq);   // #1
      const qst = S.qqAuth || { loggedIn: false };
      // —— 登录同步区 ——
      const authBox = document.createElement('div');
      authBox.className = 'auth-box';
      if (qst.loggedIn) {
        authBox.innerHTML = `
          <div class="auth-row">
            <span class="auth-badge on">● QQ 音乐已登录</span>
            <button class="auth-btn" id="qqSyncBtn">🔄 同步我的歌单</button>
            <button class="auth-btn ghost" id="qqLogoutBtn">退出登录</button>
          </div>`;
      } else {
        authBox.innerHTML = `
          <div class="auth-row">
            <span class="auth-badge">○ 未登录</span>
            <button class="auth-btn primary" id="qqLoginBtn2">🔑 登录 QQ 音乐（扫码同步歌单）</button>
          </div>
          <div class="auth-hint">登录后自动把你创建的 QQ 音乐歌单拉到下方；VIP 歌曲播放也依赖这次登录（账号需有绿钻会员权益）</div>`;
      }
      root.appendChild(authBox);
      const $auth = authBox;
      const loginBtn = $auth.querySelector('#qqLoginBtn2');
      const syncBtn = $auth.querySelector('#qqSyncBtn');
      const logoutBtn = $auth.querySelector('#qqLogoutBtn');
      if (loginBtn) loginBtn.onclick = async () => {
        loginBtn.textContent = '…等待扫码'; loginBtn.disabled = true;
        qrSource = 'qq';
        const t = $('#qrTitle'); if (t) t.textContent = '📱 打开「QQ」App，点右上角「扫一扫」';
        const tip = $('#qrTip'); if (tip) tip.innerHTML = '⏳ <b>35 秒自动换码</b>，看到新码立即扫（手机 QQ 扫一扫，微信/相机扫会跳下载页）。扫完在 QQ 里马上点「确认登录」，歌单自动同步';
        await window.desktop.qqAuthOpen();
      };
      if (syncBtn) syncBtn.onclick = async () => doQQSync();
      if (logoutBtn) logoutBtn.onclick = async () => { await window.desktop.qqAuthLogout(); render(); };
      // ——?同步到的歌单卡片 —?
      if (S.qqSyncedPlaylists && S.qqSyncedPlaylists.length) {
        const cards = document.createElement('div');
        cards.className = 'pl-cards';
        S.qqSyncedPlaylists.forEach(pl => {
          const c = document.createElement('div');
          c.className = 'pl-card';
          c.innerHTML = `
            <div class="pl-cover"><span></span></div>
            <div class="pl-name">${esc(pl.name || '歌单')}</div>
            <div class="pl-count">${pl.count || 0} 首 · <span class="pl-load">加载曲目…</span></div>`;
          c.onclick = () => loadQQPlaylistTracks(pl, c);
          cards.appendChild(c);
        });
        root.appendChild(cards);
      } else if (qst.loggedIn && !(S.qqSyncedPlaylists && S.qqSyncedPlaylists.length)) {
        const hint = document.createElement('div');
        hint.className = 'auth-hint';
        hint.textContent = '点「同步我的歌单」，把你 QQ 音乐创建的歌单拉到这里';
        root.appendChild(hint);
      }
      // —— 已打开的歌单页 ——
      if (S.qqPlaylist.length) {
        const back = document.createElement('button');
        back.className = 'more-btn pl-import-btn';
        back.textContent = '← 返回歌单列表';
        back.onclick = () => { S.qqOpenPlaylist = null; S.qqPlaylist = []; render(); };
        root.appendChild(back);
        // 导出按钮
        const exportRow2 = document.createElement('div');
        exportRow2.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;margin:8px 0;';
        const expBtn2 = document.createElement('button');
        expBtn2.className = 'more-btn';
        expBtn2.textContent = '📤 导出为 JSON';
        expBtn2.onclick = () => exportPlaylistAsJSON({ name: (S.qqOpenPlaylist && S.qqOpenPlaylist.name) || 'QQ歌单', tracks: S.qqPlaylist }, 'qq-playlist-' + Date.now() + '.json');
        const csvBtn2 = document.createElement('button');
        csvBtn2.className = 'more-btn';
        csvBtn2.textContent = '📤 导出为 CSV';
        csvBtn2.onclick = () => exportPlaylistAsCSV({ name: (S.qqOpenPlaylist && S.qqOpenPlaylist.name) || 'QQ歌单', tracks: S.qqPlaylist }, 'qq-playlist-' + Date.now() + '.csv');
        const m3uBtn2 = document.createElement('button');
        m3uBtn2.className = 'more-btn';
        m3uBtn2.textContent = '📤 导出为 M3U';
        m3uBtn2.onclick = () => exportPlaylistAsM3U({ name: (S.qqOpenPlaylist && S.qqOpenPlaylist.name) || 'QQ歌单', tracks: S.qqPlaylist }, 'qq-playlist-' + Date.now() + '.m3u');
        exportRow2.appendChild(expBtn2);
        exportRow2.appendChild(csvBtn2);
        exportRow2.appendChild(m3uBtn2);
        root.appendChild(exportRow2);
        root.appendChild(listHead());
        const list = document.createElement('div');
        list.className = 'list';
        list.innerHTML = S.qqPlaylist.map((t, i) => rowHTML(t, i)).join('');
        wireList(list, S.qqPlaylist);
        root.appendChild(list);
        curList = S.qqPlaylist;
      } else if (!(S.qqSyncedPlaylists && S.qqSyncedPlaylists.length)) {
        showEmpty('🎵', '登录 QQ 音乐后同步歌单，点歌单卡片即可整首在线播放');
      }
    }
    else if (S.view === 'history') {
      $('#viewTitle').textContent = '播放历史';
      $('#viewSub').textContent = S.history.length ? `${S.history.length} 首` : '还没有播放记录';
      if (!S.history.length) {
        showEmpty('🕘', '还没有播放记录<br>播放过的歌曲会自动记录在这里');
      } else {
        const lastT = S.history[0].t;
        const curT = S.queue[S.currentIndex];
        if (!curT || tid(curT) !== tid(lastT)) {
          const back = document.createElement('button');
          back.className = 'more-btn pl-import-btn';
          back.innerHTML = '↩ 回到上次听的位置</b>' + esc(lastT.trackName) + '</b></button>';
          back.onclick = () => {
            S.queue = [lastT];
            S.currentIndex = 0;
            S.view = 'queue';
            document.querySelectorAll('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.view === 'queue'));
            loadAndPlay(lastT);
            render();
          };
          root.appendChild(back);
        }
        root.appendChild(listHead());
        const list = document.createElement('div');
        list.className = 'list';
        list.innerHTML = S.history.map((h, i) => rowHTML(h.t, i)).join('');
        wireList(list, S.history.map(h => h.t));
        root.appendChild(list);
        curList = S.history.map(h => h.t);
      }
    }
    else if (S.view === 'myplaylist') {
      $('#viewTitle').textContent = '我的歌单';
      $('#viewSub').textContent = S.myOpenPl ? esc(S.myOpenPl.name) + ` · ${S.myOpenPl.tracks.length} 首` : '自建歌单（自动保存）';
      const mbtn = document.createElement('button');
      mbtn.className = 'more-btn pl-import-btn';
      mbtn.textContent = '＋ 新建歌单';
      mbtn.onclick = () => {
        const name = (prompt('歌单名称') || '').trim();
        if (name) { S.myPlaylists.push({ id: 'pl_' + Date.now(), name, tracks: [] }); persistMyPl(); render(); }
      };
      root.appendChild(mbtn);
      if (!S.myOpenPl) {
        const smartHead = document.createElement('div');
        smartHead.textContent = '智能歌单';
        smartHead.style.cssText = 'font-size:12.5px;color:var(--muted);margin:12px 0 6px;';
        root.appendChild(smartHead);
        const smartWrap = document.createElement('div');
        smartWrap.className = 'pl-cards';
        SMART_DEFS.forEach(sd => {
          const tracks = smartTracks(sd.kind);
          const c = document.createElement('div');
          c.className = 'pl-card';
          c.innerHTML = '<div class="pl-cover"><span>' + sd.icon + '</span></div><div class="pl-name">' + sd.name + '</div><div class="pl-count">' + tracks.length + ' 首 · <span class="pl-load">点开…</span></div>';
          c.onclick = () => { if (!tracks.length) { toast('这里还没有内容，多听几首就有了', 'err'); return; } S.myOpenPl = { name: sd.name, tracks: tracks, smart: true }; render(); };
          smartWrap.appendChild(c);
        });
        root.appendChild(smartWrap);
      }
      if (S.myPlaylists.length) {
        const cards = document.createElement('div');
        cards.className = 'pl-cards';
        S.myPlaylists.forEach(pl => {
          const c = document.createElement('div');
          c.className = 'pl-card' + (S.myOpenPl && S.myOpenPl.id === pl.id ? ' active' : '');
          c.innerHTML = `
            <div class="pl-cover">${pl.cover ? `<img src="${esc(pl.cover)}" onerror="this.style.visibility='hidden'">` : (pl.tracks.length && coverOf(pl.tracks[0]) ? `<img src="${esc(coverOf(pl.tracks[0]).replace('100x100', '200x200'))}" onerror="this.style.visibility='hidden'">` : '<span></span>')}</div>
            <div class="pl-name">${esc(pl.name)}</div>
            <div class="pl-count">${pl.tracks.length} 首 · <span class="pl-load">点开…</span></div>
            <button class="pl-menu" title="歌单操作">⋯</button>`;
          c.onclick = () => { S.myOpenPl = pl; render(); };
          // —— 歌单管理菜单（2026-10-25）：重命名 / 清空 / 删除（二次点击确认）——
          c.querySelector('.pl-menu').onclick = (e) => {
            e.stopPropagation();
            const oldM = c.querySelector('.pl-menu-m');
            if (oldM) { oldM.remove(); return; }
            const m = document.createElement('div');
            m.className = 'pl-menu-m';
            m.innerHTML = '<button data-a="cov">🖼 更换封面</button><button data-a="ren">✏ 重命名</button><button data-a="clr">🗑 清空歌曲</button><button data-a="del">🗑 删除歌单</button>';
            c.appendChild(m);
            const dismiss = () => m.remove();
            document.addEventListener('click', dismiss, { once: true });
            const arm = (btn, label, fn) => {
              btn.onclick = (ev) => {
                ev.stopPropagation();
                if (btn.dataset.armed) { dismiss(); fn(); return; }
                btn.dataset.armed = '1';
                btn.textContent = '再点一次确认';
                btn.classList.add('danger');
                setTimeout(() => { btn.textContent = label; btn.dataset.armed = ''; btn.classList.remove('danger'); }, 2500);
              };
            };
            m.querySelector('[data-a="ren"]').onclick = (ev) => {
              ev.stopPropagation();
              dismiss();
              const nm = c.querySelector('.pl-name');
              nm.innerHTML = '<input class="pl-rename" value="' + esc(pl.name) + '" spellcheck="false">';
              const inp = nm.querySelector('input');
              inp.focus(); inp.select();
              let done = false;
              const finish = (save) => {
                if (done) return; done = true;
                const v = inp.value.trim();
                if (save && v) pl.name = v;
                persistMyPl(); render();
              };
              inp.onkeydown = (ev2) => { if (ev2.key === 'Enter') finish(true); if (ev2.key === 'Escape') finish(false); };
              inp.onblur = () => finish(true);
            };
            m.querySelector('[data-a="cov"]').onclick = async (ev) => {
              ev.stopPropagation();
              dismiss();
              if (!window.desktop || !window.desktop.pickImage) { toast('更换封面需要桌面版', 'err'); return; }
              try {
                const r = await window.desktop.pickImage();
                if (!r || !r.ok) { if (r && r.err) toast(r.err, 'err'); return; }
                pl.cover = r.dataUrl;
                persistMyPl(); render();
                toast('封面已更新');
              } catch (err) { toast('选择封面失败：' + err.message, 'err'); }
            };
            arm(m.querySelector('[data-a="clr"]'), '🗑 清空歌曲', () => {
              pl.tracks = []; persistMyPl(); render();
              toast('已清空歌单「' + pl.name + '」');
            });
            arm(m.querySelector('[data-a="del"]'), '删除歌单', () => {
              S.myPlaylists = S.myPlaylists.filter(x => x.id !== pl.id);
              if (S.myOpenPl && S.myOpenPl.id === pl.id) S.myOpenPl = null;
              persistMyPl(); render();
              toast('已删除歌单「' + pl.name + '」');
            });
          };
          cards.appendChild(c);
        });
        root.appendChild(cards);
      }
      if (S.myOpenPl) {
        const back = document.createElement('button');
        back.className = 'more-btn pl-import-btn';
        back.textContent = '← 返回我的歌单';
        back.onclick = () => { S.myOpenPl = null; render(); };
        root.appendChild(back);
        // 导出按钮（我的歌单）
        if (S.myOpenPl && S.myOpenPl.tracks.length) {
          const exportRow3 = document.createElement('div');
          exportRow3.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;margin:8px 0;';
          const expBtn3 = document.createElement('button');
          expBtn3.className = 'more-btn';
          expBtn3.textContent = '📤 导出为 JSON';
          expBtn3.onclick = () => exportPlaylistAsJSON(S.myOpenPl, (S.myOpenPl.name || 'myplaylist') + '-' + Date.now() + '.json');
          const csvBtn3 = document.createElement('button');
          csvBtn3.className = 'more-btn';
          csvBtn3.textContent = '📤 导出为 CSV';
          csvBtn3.onclick = () => exportPlaylistAsCSV(S.myOpenPl, (S.myOpenPl.name || 'myplaylist') + '-' + Date.now() + '.csv');
          const m3uBtn3 = document.createElement('button');
          m3uBtn3.className = 'more-btn';
          m3uBtn3.textContent = '📤 导出为 M3U';
          m3uBtn3.onclick = () => exportPlaylistAsM3U(S.myOpenPl, (S.myOpenPl.name || 'myplaylist') + '-' + Date.now() + '.m3u');
          exportRow3.appendChild(expBtn3);
          exportRow3.appendChild(csvBtn3);
          exportRow3.appendChild(m3uBtn3);
          root.appendChild(exportRow3);
        }
        if (S.myOpenPl && S.myOpenPl.tracks.length) {
          root.appendChild(listHead());
          const list = document.createElement('div');
          list.className = 'list';
          list.innerHTML = S.myOpenPl.tracks.map((t, i) => rowHTML(t, i)).join('');
          wireList(list, S.myOpenPl.tracks);
          root.appendChild(list);
          curList = S.myOpenPl.tracks;
        }
      } else if (!S.myPlaylists.length) {
        showEmpty('🗂', '还没有自建歌单<br>点上方「＋ 新建歌单」创建，或在歌曲行点 ＋ 加入');
      }
    }
    else if (S.view === 'stats') {   // 使用统计（2026-11-15）
      $('#viewTitle').textContent = '使用统计';
      $('#viewSub').textContent = '';
      const statsData = getStats();
      const wrap = document.createElement('div');
      wrap.style.cssText = 'display:flex;flex-direction:column;gap:16px;padding:8px 0;max-width:640px;';
      // 概览卡片
      const summary = document.createElement('div');
      summary.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr);gap:12px;';
      const summaryItems = [
        { label: '本地歌曲', value: statsData.localCount, icon: '💿' },
        { label: '在线收藏', value: statsData.favCount, icon: '❤️' },
        { label: '播放历史', value: statsData.historyCount, icon: '🕘' },
      ];
      summaryItems.forEach(item => {
        const card = document.createElement('div');
        card.style.cssText = 'background:rgba(255,255,255,.04);border:1px solid var(--border);border-radius:12px;padding:16px;text-align:center;';
        card.innerHTML = `<div style="font-size:24px;margin-bottom:6px">${item.icon}</div><div style="font-size:22px;font-weight:700">${item.value}</div><div style="font-size:12px;color:var(--muted);margin-top:4px">${item.label}</div>`;
        summary.appendChild(card);
      });
      wrap.appendChild(summary);
      // 听歌报告（2026-12-18）：按天聚合数据 → 周/年报分享长图
      const rptRow = document.createElement('div');
      rptRow.style.cssText = 'display:flex;gap:10px;align-items:center;';
      const rptBtn = document.createElement('button');
      rptBtn.className = 'more-btn';
      rptBtn.textContent = '📊 生成听歌报告';
      rptBtn.style.cssText = 'padding:10px 22px;font-size:13px;';
      rptBtn.onclick = () => openReport('week');
      rptRow.appendChild(rptBtn);
      wrap.appendChild(rptRow);
      // —— 本周（近 7 天）统计卡（2026-12-07）：播放次数 / 时长 / 歌曲 TOP / 艺人 TOP ——
      {
        const wk = statsData.week || { plays: 0, ms: 0, songs: [], artists: [] };
        const weekCard = document.createElement('div');
        weekCard.style.cssText = 'background:rgba(255,255,255,.04);border:1px solid var(--border);border-radius:12px;padding:16px;';
        weekCard.innerHTML = '<h3 style="margin:0 0 12px;font-size:15px">📅 本周（近 7 天）'
          + '<span style="font-weight:400;font-size:12px;color:var(--muted);margin-left:8px">基于最近 100 条播放记录估算</span></h3>';
        const wkHead = document.createElement('div');
        wkHead.style.cssText = 'display:flex;gap:12px;margin-bottom:12px;';
        wkHead.innerHTML =
          '<div style="flex:1;padding:10px;background:rgba(255,255,255,.03);border-radius:8px;text-align:center"><div style="font-size:20px;font-weight:700">' + wk.plays + '</div><div style="font-size:12px;color:var(--muted);margin-top:2px">播放次数</div></div>'
          + '<div style="flex:1;padding:10px;background:rgba(255,255,255,.03);border-radius:8px;text-align:center"><div style="font-size:20px;font-weight:700">' + fmt(wk.ms / 1000) + '</div><div style="font-size:12px;color:var(--muted);margin-top:2px">收听时长</div></div>';
        weekCard.appendChild(wkHead);
        if (wk.songs.length) {
          const s = document.createElement('div');
          s.style.cssText = 'display:flex;flex-direction:column;gap:6px;font-size:13px;';
          s.innerHTML = '<div style="font-size:13px;font-weight:600;margin-top:4px">🔥 本周歌曲 TOP</div>'
            + wk.songs.map((it, idx) => '<div style="display:flex;gap:10px;align-items:center;padding:2px 0"><span style="width:20px;text-align:center;color:' + (idx < 3 ? 'var(--text)' : 'var(--muted)') + '">' + (idx + 1) + '</span><span style="flex:1">' + esc(it.name) + '</span><b style="color:var(--accent)">' + it.count + '</b></div>').join('');
          weekCard.appendChild(s);
        }
        if (wk.artists.length) {
          const a = document.createElement('div');
          a.style.cssText = 'display:flex;flex-direction:column;gap:6px;font-size:13px;';
          a.innerHTML = '<div style="font-size:13px;font-weight:600;margin-top:8px">🎤 本周艺人 TOP</div>'
            + wk.artists.map((it, idx) => '<div style="display:flex;gap:10px;align-items:center;padding:2px 0"><span style="width:20px;text-align:center;color:var(--muted)">' + (idx + 1) + '</span><span style="flex:1">' + esc(it.name) + '</span><b style="color:#7B5CFF">' + it.count + '</b></div>').join('');
          weekCard.appendChild(a);
        }
        if (!wk.plays) weekCard.appendChild(Object.assign(document.createElement('div'), { textContent: '本周还没有播放记录', style: 'font-size:13px;color:var(--muted)' }));
        wrap.appendChild(weekCard);
      }
      // 导出按钮
      const exportRow = document.createElement('div');
      exportRow.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin:12px 0;';
      const exportBtn = document.createElement('button');
      exportBtn.className = 'more-btn';
      exportBtn.textContent = '📊 导出统计';
      exportBtn.onclick = () => exportStats();
      exportRow.appendChild(exportBtn);
      wrap.appendChild(exportRow);
      // 播放次数 Top 5
      if (statsData.playCounts.length) {
        const topSection = document.createElement('div');
        topSection.style.cssText = 'background:rgba(255,255,255,.04);border:1px solid var(--border);border-radius:12px;padding:16px;';
        topSection.innerHTML = '<h3 style="margin:0 0 12px;font-size:15px">🔥 播放次数 TOP 5</h3>';
        const topList = document.createElement('div');
        topList.style.cssText = 'display:flex;flex-direction:column;gap:8px;';
        statsData.playCounts.slice(0, 5).forEach((item, idx) => {
          const row = document.createElement('div');
          row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:6px 0;font-size:13px;';
          row.innerHTML = `<span style="font-size:14px;color:${idx<3?'var(--text)':'var(--muted)'};width:24px;text-align:center">${idx+1}</span><span style="flex:1">${esc(item.name)}</span><span style="font-weight:600;color:var(--accent)">${item.count}</span>`;
          topList.appendChild(row);
        });
        topSection.appendChild(topList);
        wrap.appendChild(topSection);
      }
      // 艺人 Top 5
      if (statsData.artistCounts.length) {
        const artistSection = document.createElement('div');
        artistSection.style.cssText = 'background:rgba(255,255,255,.04);border:1px solid var(--border);border-radius:12px;padding:16px;';
        artistSection.innerHTML = '<h3 style="margin:0 0 12px;font-size:15px">🎤 收听艺人 TOP 5</h3>';
        const artistList = document.createElement('div');
        artistList.style.cssText = 'display:flex;flex-direction:column;gap:8px;';
        statsData.artistCounts.slice(0, 5).forEach((item, idx) => {
          const row = document.createElement('div');
          row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:6px 0;font-size:13px;';
          row.innerHTML = `<span style="font-size:14px;color:var(--muted);width:24px;text-align:center">${idx+1}</span><span style="flex:1">${esc(item.name)}</span><span style="font-weight:600;color:#7B5CFF">${item.count}</span>`;
          artistList.appendChild(row);
        });
        artistSection.appendChild(artistList);
        wrap.appendChild(artistSection);
      }
      // 本地音乐统计
      if (statsData.localStats) {
        const localStats = document.createElement('div');
        localStats.style.cssText = 'background:rgba(255,255,255,.04);border:1px solid var(--border);border-radius:12px;padding:16px;';
        localStats.innerHTML = '<h3 style="margin:0 0 12px;font-size:15px">💾 本地音乐统计</h3>';
        const statsGrid = document.createElement('div');
        statsGrid.style.cssText = 'display:grid;grid-template-columns:repeat(2,1fr);gap:8px;font-size:13px;';
        statsGrid.innerHTML = `
          <div style="padding:8px;background:rgba(255,255,255,.03);border-radius:8px">📁 文件夹：${statsData.localStats.folders}</div>
          <div style="padding:8px;background:rgba(255,255,255,.03);border-radius:8px">📦 总大小：${statsData.localStats.totalSize}</div>
          <div style="padding:8px;background:rgba(255,255,255,.03);border-radius:8px">📊 格式分布：${statsData.localStats.formats}</div>
          <div style="padding:8px;background:rgba(255,255,255,.03);border-radius:8px">⏱ 总时长：${statsData.localStats.totalDuration}</div>
        `;
        localStats.appendChild(statsGrid);
        wrap.appendChild(localStats);
      }
      root.appendChild(wrap);
    }
    else if (S.view === 'timer') {
      // 睡眠定时（2026-11-15）
      $('#viewTitle').textContent = '睡眠定时';
      $('#viewSub').textContent = '';
      // 创建或复用持久化 timer 容器
      if (!window._timerContainer) {
        // === 首次渲染：创建完整持久化 DOM ===
        window._timerContainer = document.createElement('div');
        window._timerContainer.style.cssText = 'display:flex;flex-direction:column;gap:16px;max-width:500px;align-items:center;';
        // 构建 roll 数字柱
        const rollContainer = document.createElement('div');
        rollContainer.style.cssText = 'display:flex;align-items:center;justify-content:center;gap:0;font-size:64px;font-weight:900;letter-spacing:2px;';
        rollContainer.id = 'rollContainer';
        const slotDefs = [
          { type: 'digit', idx: 0 },
          { type: 'digit', idx: 1 },
          { type: 'sep' },
          { type: 'digit', idx: 2 },
          { type: 'digit', idx: 3 },
          { type: 'sep' },
          { type: 'digit', idx: 4 },
          { type: 'digit', idx: 5 },
        ];
        slotDefs.forEach(slot => {
          if (slot.type === 'sep') {
            const sep = document.createElement('span');
            sep.style.cssText = 'font-weight:900;color:var(--muted);margin:0 8px;font-size:inherit;opacity:0.4;';
            sep.textContent = ':';
            rollContainer.appendChild(sep);
          } else {
            const col = document.createElement('span');
            col.style.cssText = 'position:relative;width:0.75em;height:1em;overflow:hidden;display:inline-flex;justify-content:center;';
            col.id = 'rd' + slot.idx;
            const digitInner = document.createElement('span');
            digitInner.style.cssText = 'position:absolute;left:0;width:100%;display:flex;flex-direction:column;align-items:center;transition:transform 0.5s cubic-bezier(0.4, 0, 0.2, 1);will-change:transform;';
            digitInner.className = 'roll-digit';
            for (let d = 0; d < 10; d++) {
              const sp = document.createElement('span');
              sp.style.cssText = 'height:1em;line-height:1;display:block;text-align:center;width:100%;color:var(--accent);';
              sp.textContent = d;
              digitInner.appendChild(sp);
            }
            col.appendChild(digitInner);
            rollContainer.appendChild(col);
          }
        });
        window._timerContainer.appendChild(rollContainer);
        // 描述文字
        const desc = document.createElement('div');
        desc.style.cssText = 'color:var(--muted);font-size:13px;text-align:center;margin-top:12px;';
        desc.id = 'timerDesc';
        window._timerContainer.appendChild(desc);
        // 取消按钮
        const cancelBtn = document.createElement('button');
        cancelBtn.className = 'more-btn';
        cancelBtn.id = 'cancelTimer';
        cancelBtn.textContent = '取消定时';
        cancelBtn.style.cssText = 'margin-top:16px;';
        window._timerContainer.appendChild(cancelBtn);
        // === 早起闹钟（#9，2026-11-21）：每天到点自动开始播放；主进程每 15s 巡检，不受渲染进程节流影响 ===
        const wakeCard = document.createElement('div');
        wakeCard.id = 'wakeCard';
        wakeCard.style.cssText = 'background:rgba(255,255,255,.04);border:1px solid var(--border);border-radius:14px;padding:18px;text-align:center;margin-top:20px;width:100%;';
        wakeCard.innerHTML = '<h3 style="margin:0 0 8px;font-size:15px">🔔 早起闹钟</h3><p style="font-size:13px;color:var(--muted);margin-bottom:14px">每天在指定时间自动开始播放（需保持应用开着）</p>';
        const wakeRow = document.createElement('div');
        wakeRow.style.cssText = 'display:flex;gap:8px;align-items:center;justify-content:center;';
        const wakeInput = document.createElement('input');
        wakeInput.type = 'time';
        wakeInput.style.cssText = 'background:rgba(255,255,255,.08);border:1px solid var(--border);border-radius:8px;padding:8px 12px;color:var(--text);font-size:14px;';
        const wakeSaveBtn = document.createElement('button');
        wakeSaveBtn.className = 'more-btn'; wakeSaveBtn.textContent = '设定';
        const wakeCancelBtn = document.createElement('button');
        wakeCancelBtn.className = 'more-btn'; wakeCancelBtn.textContent = '取消';
        wakeRow.appendChild(wakeInput); wakeRow.appendChild(wakeSaveBtn); wakeRow.appendChild(wakeCancelBtn);
        wakeCard.appendChild(wakeRow);
        const wakeStatus = document.createElement('div');
        wakeStatus.id = 'wakeStatus';
        wakeStatus.style.cssText = 'margin-top:12px;font-size:13px;color:var(--muted);';
        wakeCard.appendChild(wakeStatus);
        window._timerContainer.appendChild(wakeCard);
        function renderWakeStatus() {
          const v = localStorage.getItem('mh_wake');
          wakeStatus.textContent = v ? '✅ 已设定：每天 ' + v + ' 开始播放' : '未设定';
        }
        wakeSaveBtn.onclick = () => {
          const v = wakeInput.value;
          if (!/^\d{2}:\d{2}$/.test(v)) { toast('请先选择时间', 'err'); return; }
          localStorage.setItem('mh_wake', v);
          if (window.desktop.armWake) window.desktop.armWake(v);
          toast('⏰ 已设定早起闹钟：每天 ' + v + ' 开始播放');
          renderWakeStatus();
        };
        wakeCancelBtn.onclick = () => {
          localStorage.removeItem('mh_wake');
          if (window.desktop.disarmWake) window.desktop.disarmWake();
          toast('已取消早起闹钟');
          renderWakeStatus();
        };
        renderWakeStatus();
        // === 登录态直传（B2，2026-12-19）：桌面导出 JSON（QQ+网易云 cookie）→ 手机 SAF 导入，免重复登录 ===
        if (window.desktop.exportLoginState || window.desktop.importLoginState) {
          const lsCard = document.createElement('div');
          lsCard.id = 'loginStateCard';
          lsCard.style.cssText = 'background:rgba(255,255,255,.04);border:1px solid var(--border);border-radius:14px;padding:18px;text-align:center;margin-top:20px;';
          if (window.desktop.exportLoginState) {
            lsCard.innerHTML = '<h3 style="margin:0 0 8px;font-size:15px">📤 导出登录态</h3><p style="font-size:13px;color:var(--muted);margin-bottom:14px">把电脑上的 QQ 音乐 / 网易云登录态导出为 JSON 文件，传到手机后在手机版「导入登录态」使用，免去重复登录。</p>';
            const lsBtn = document.createElement('button');
            lsBtn.className = 'more-btn'; lsBtn.textContent = '导出…';
            lsBtn.onclick = async () => {
              try {
                const st = await window.desktop.exportLoginState();
                if (!st || (!st.qq && !st.ne)) { toast('电脑上还没有登录任何账号', 'err'); return; }
                const wr = await window.desktop.saveLoginStateFile(JSON.stringify(st));
                if (wr && wr.ok) toast('✅ 登录态已导出');
                else if (!wr || !wr.cancelled) toast('导出失败：' + ((wr && wr.err) || '未知错误'), 'err');
              } catch (e) { toast('导出失败：' + (e && e.message || e), 'err'); }
            };
            lsCard.appendChild(lsBtn);
          } else {
            lsCard.innerHTML = '<h3 style="margin:0 0 8px;font-size:15px">📥 导入登录态</h3><p style="font-size:13px;color:var(--muted);margin-bottom:14px">选择电脑上「导出登录态」生成的 JSON 文件，把登录态搬到手机上（QQ 音乐 / 网易云）。</p>';
            const lsBtn = document.createElement('button');
            lsBtn.className = 'more-btn'; lsBtn.textContent = '选择文件…';
            lsBtn.onclick = async () => {
              try {
                const r = await window.desktop.importLoginState();
                if (!r) return;                                  // 用户取消 → 静默
                if (!r.ok) { toast('导入失败：' + (r.err || '文件无法解析'), 'err'); return; }
                const parts = [];
                if (r.qq) parts.push('QQ 音乐');
                if (r.ne) parts.push('网易云');
                toast(parts.length ? '✅ 已导入 ' + parts.join(' + ') + ' 登录态' : '⚠️ 文件里没有可导入的登录态', parts.length ? '' : 'err');
              } catch (e) { toast('导入失败：' + (e && e.message || e), 'err'); }
            };
            lsCard.appendChild(lsBtn);
          }
          if (window._timerContainer) window._timerContainer.appendChild(lsCard);
        }
        // 初始化所有数字柱归位 0
        for (let i = 0; i < 6; i++) {
          const el = document.getElementById('rd' + i);
          if (el) el.querySelector('.roll-digit').style.transform = 'translateY(0)';
        }
        // 选择时长界面（初始状态）
        const selCard = document.createElement('div');
        selCard.style.cssText = 'background:rgba(255,255,255,.04);border:1px solid var(--border);border-radius:14px;padding:20px;text-align:center;display:none;';
        selCard.id = 'timerSelCard';
        selCard.innerHTML = '<h3 style="margin:0 0 12px;font-size:15px">⏰ 定时关闭音乐</h3><p style="font-size:13px;color:var(--muted);margin-bottom:16px">音乐将在选定时间后自动停止播放</p>';
        const presets = [15, 30, 45, 60, 90, 120];
        const presetRow = document.createElement('div');
        presetRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin-bottom:16px;';
        presets.forEach(min => {
          const btn = document.createElement('button');
          btn.className = 'more-btn';
          btn.textContent = min + ' 分钟';
          btn.onclick = () => startTimer(min * 60);
          presetRow.appendChild(btn);
        });
        selCard.appendChild(presetRow);
        // 自定义时间
        const customRow = document.createElement('div');
        customRow.style.cssText = 'display:flex;gap:8px;align-items:center;justify-content:center;';
        const minInput = document.createElement('input');
        minInput.type = 'number'; minInput.min = '1'; minInput.max = '480';
        minInput.style.cssText = 'width:80px;background:rgba(255,255,255,.08);border:1px solid var(--border);border-radius:8px;padding:8px 12px;color:var(--text);font-size:14px;';
        minInput.placeholder = '分钟';
        const customBtn = document.createElement('button');
        customBtn.className = 'more-btn';
        customBtn.textContent = '设定';
        customBtn.onclick = () => {
          const m = parseInt(minInput.value);
          if (m && m > 0 && m <= 480) startTimer(m * 60);
        };
        customRow.appendChild(minInput);
        customRow.appendChild(customBtn);
        selCard.appendChild(customRow);
        // 播完即停（2026-12-18）：睡眠定时变体——不定点硬切，当前曲播完即停
        const stopRow = document.createElement('div');
        stopRow.style.cssText = 'margin-top:16px;padding-top:14px;border-top:1px solid var(--border);';
        const stopBtn = document.createElement('button');
        stopBtn.className = 'more-btn'; stopBtn.id = 'stopAfterBtn';
        const stopStatus = document.createElement('div');
        stopStatus.id = 'stopAfterStatus';
        stopStatus.style.cssText = 'margin-top:8px;font-size:12px;color:var(--muted);';
        const renderStopAfter = () => {
          stopBtn.textContent = S.stopAfterCurrent ? '🌙 播完即停（已设定 · 点击取消）' : '🌙 播完即停';
          stopStatus.textContent = S.stopAfterCurrent ? '当前歌曲播放结束后将自动停止播放' : '适合睡前听：听完当前这首自然停止，不硬切';
        };
        stopBtn.onclick = () => {
          S.stopAfterCurrent = !S.stopAfterCurrent;
          if (S.stopAfterCurrent && S.timerActive) {
            S.timerActive = false; S.timerEnd = null; S.timerNotify = null;
            if (_timerInterval) { clearInterval(_timerInterval); _timerInterval = null; }
            toast('已切换为播完即停（倒计时已取消）');
          } else {
            toast(S.stopAfterCurrent ? '🌙 播完即停：当前曲播完后停止' : '已取消播完即停');
          }
          renderStopAfter(); render();
        };
        stopRow.appendChild(stopBtn); stopRow.appendChild(stopStatus);
        selCard.appendChild(stopRow);
        renderStopAfter();
        window._timerContainer.appendChild(selCard);
      }
      // 先挂回 DOM，后续 getElementById 才能命中（render 开头会把容器摘除）
      if (!root.contains(window._timerContainer)) root.appendChild(window._timerContainer);
      // 切换显示：计时器 vs 选择界面
      if (S.timerActive) {
        const selCard = document.getElementById('timerSelCard');
        const rollC = document.getElementById('rollContainer');
        const descEl = document.getElementById('timerDesc');
        if (selCard) selCard.style.display = 'none';
        if (rollC) rollC.style.display = 'flex';
        if (descEl) descEl.style.display = 'block';
        updateTimerRoll();
        if (S.timerEnd - Date.now() <= 0) {
          S.timerActive = false; S.timerEnd = null; S.timerNotify = null;
          persistSession();
          render();
          return;
      }
    } else {    const selCard = document.getElementById('timerSelCard');
        const rollC = document.getElementById('rollContainer');
        const descEl = document.getElementById('timerDesc');
        if (selCard) selCard.style.display = 'block';
        if (rollC) rollC.style.display = 'none';
        if (descEl) descEl.style.display = 'none';
      }
      // 确保插入 root
      if (!root.contains(window._timerContainer)) {
        root.appendChild(window._timerContainer);
      }
    // 恢复持久化计时器容器（在 view 分支之后统一恢复）?
  }  // 闭合 timer 分支（view 分发链结束）
    if (S.view === 'export') {
      // 导出面板（2026-11-15）
      $('#viewTitle').textContent = '导出';
      $('#viewSub').textContent = '';
      const wrap = document.createElement('div');
      wrap.style.cssText = 'display:flex;flex-direction:column;gap:16px;max-width:560px;';
      // 全局导出
      const globalCard = document.createElement('div');
      globalCard.style.cssText = 'background:rgba(255,255,255,.04);border:1px solid var(--border);border-radius:14px;padding:20px;';
      globalCard.innerHTML = '<h3 style="margin:0 0 12px;font-size:15px">📤 全局导出</h3><p style="font-size:13px;color:var(--muted);margin-bottom:16px">导出所有本地数据：收藏、歌单、历史、统计、本地库索引</p>';
      const globalBtn = document.createElement('button');
      globalBtn.className = 'more-btn';
      globalBtn.textContent = '导出完整备份 (JSON)';
      globalBtn.onclick = () => exportAllData();
      const restoreBtn = document.createElement('button');
      restoreBtn.className = 'more-btn';
      restoreBtn.textContent = '📥 恢复备份 (JSON)';
      restoreBtn.style.marginLeft = '8px';
      const restoreInput = document.createElement('input');
      restoreInput.type = 'file';
      restoreInput.accept = '.json,application/json';
      restoreInput.style.display = 'none';
      restoreInput.onchange = () => {
        const f = restoreInput.files && restoreInput.files[0];
        if (!f) return;
        const rd = new FileReader();
        rd.onload = () => { try { applyBackup(JSON.parse(rd.result)); } catch (e) { toast('备份文件解析失败：' + e.message, 'err'); } restoreInput.value = ''; };
        rd.onerror = () => { toast('读取备份文件失败', 'err'); restoreInput.value = ''; };
        rd.readAsText(f);
      };
      restoreBtn.onclick = () => { if (!confirm('恢复备份将覆盖当前的收藏/歌单/历史/统计/评分，确定继续？')) return; restoreInput.click(); };
      globalCard.appendChild(globalBtn);
      globalCard.appendChild(restoreBtn);
      globalCard.appendChild(restoreInput);
      wrap.appendChild(globalCard);
      // 导出说明
      const infoCard = document.createElement('div');
      infoCard.style.cssText = 'background:rgba(255,255,255,.03);border-radius:12px;padding:16px;font-size:12px;color:var(--muted);line-height:1.6;';
      infoCard.innerHTML = '<strong>格式说明</strong><br>· JSON：完整结构，可重新导入<br>· CSV：表格格式，Excel/WPS 可直接打开<br>· M3U：标准播放列表格式，支持其他播放器导入';
      wrap.appendChild(infoCard);
      root.appendChild(wrap);
    }
  }


  function startTimer(seconds) {
    S.timerEnd = Date.now() + seconds * 1000;
    S.timerActive = true;
    S.timerNotify = 'stop';
    persistSession();
    startTimerCheck();
    render();
    toast(`将在 ${Math.floor(seconds/60)} 分钟后停止播放`);
  }

  function listHead() {
    const h = document.createElement('div');
    h.className = 'list-head';
    h.innerHTML = '<span>#</span><span></span><span>标题</span><span>艺人</span><span>专辑</span><span class="r">时长</span><span></span>';
    return h;
  }

  function showEmpty(icon, html) {
    const e = $('#emptyBox');
    e.innerHTML = `<div class="big">${icon}</div>${html}`;
    e.style.display = 'block';
  }

  function wireList(list, items, isQueue) {
    const arr = items || S.results;
    list.querySelectorAll('.row').forEach(rowEl => {
      const idx = +rowEl.dataset.idx;
      const t = arr[idx];
      rowEl.onclick = (e) => {
        const starEl = e.target.closest('[data-star]');
        if (starEl) { setRating(t, +starEl.dataset.star, rowEl); return; }
        if (e.target.closest('[data-act="album"]')) { openAlbum(t); return; }
        if (e.target.closest('[data-act="artist"]')) { openArtist({ name: (t.artistName || '').split('/')[0], onlineId: t.artistIds[0] }); return; }
        if (e.target.closest('[data-act="fav"]')) { toggleFav(t); return; }
        if (e.target.closest('[data-act="dl"]')) { downloadTrack(t); return; }
        if (e.target.closest('[data-act="pl"]')) { openPlAdd(t); return; }
        if (isQueue && S.dlSelect) {
          // 选择模式：点击 = 勾选/取消（用于批量下载）
          if (S.dlSel.has(t)) S.dlSel.delete(t); else S.dlSel.add(t);
          render();
          return;
        }
        playIndex(idx, arr);
      };
      if (isQueue) {
        const act = rowEl.querySelector('.act');
        act.innerHTML = '<button class="icon-btn" data-act="rm" title="移出队列" style="font-size:13px;font-weight:700">✕</button>'
          + (t.path ? '' : '<button class="icon-btn" data-act="dl" title="下载歌曲到本地" style="font-size:13px;font-weight:700">⬇</button>')
          + '<button class="icon-btn" data-act="pl" title="加入我的歌单" style="font-size:13px;font-weight:700">＋</button>';
        act.querySelector('[data-act="rm"]').onclick = (e) => {
          e.stopPropagation();
          if (S.dlSel.has(t)) S.dlSel.delete(t);
          S.queue.splice(idx, 1);
          if (idx < S.currentIndex) S.currentIndex--;
          else if (idx === S.currentIndex) stopAll();
          persistSession();
          render();
        };
        // ——?批量下载选择模式（2026-10-25）：序号列变勾选框 ——?
        if (S.dlSelect) {
          const sel = S.dlSel.has(t);
          rowEl.classList.toggle('sel', sel);
          const idxEl = rowEl.querySelector('.idx');
          if (idxEl) idxEl.innerHTML = '<input type="checkbox" class="row-sel" ' + (sel ? 'checked' : '') + ' title="勾选后批量下载">';
        }
        // —— 拖拽排序（2026-10-25）：选择模式下禁用拖拽 ——
        if (!S.dlSelect) {
          rowEl.draggable = true;
          rowEl.style.cursor = 'grab';
        }
      }
    });
    if (isQueue && !S.dlSelect) {
      // —— 队列拖拽排序：dragstart/dragover/drop 委托到列表（2026-10-25）——
      let dragFrom = -1;
      const clearMarks = () => list.querySelectorAll('.drag-src, .drag-over, .drag-over-b')
        .forEach(el => el.classList.remove('drag-src', 'drag-over', 'drag-over-b'));
      list.addEventListener('dragstart', (e) => {
        const rowEl = e.target.closest ? e.target.closest('.row') : null;
        if (!rowEl) return;
        if (e.target.closest('.act')) { e.preventDefault(); return; }   // 从按钮上不起拖
        dragFrom = +rowEl.dataset.idx;
        rowEl.classList.add('drag-src');
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', String(dragFrom)); } catch {}
      });
      list.addEventListener('dragover', (e) => {
        if (dragFrom < 0) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const rowEl = e.target.closest ? e.target.closest('.row') : null;
        if (!rowEl) return;
        const idx = +rowEl.dataset.idx;
        if (idx === dragFrom) return;
        const r = rowEl.getBoundingClientRect();
        const before = e.clientY < (r.top + r.height / 2);
        rowEl.classList.toggle('drag-over', before);
        rowEl.classList.toggle('drag-over-b', !before);
        rowEl.dataset.dropBefore = String(before);
      });
      list.addEventListener('drop', (e) => {
        if (dragFrom < 0) { clearMarks(); return; }
        e.preventDefault();
        const from = dragFrom; dragFrom = -1;
        clearMarks();
        const rowEl = e.target.closest ? e.target.closest('.row') : null;
        if (!rowEl) return;
        const idx = +rowEl.dataset.idx;
        const before = rowEl.dataset.dropBefore !== 'false';
        let to = before ? idx : idx + 1;
        if (to === from || to === from + 1) return;   // 落点等价原位，不动
        const curTid = (S.currentIndex >= 0 && S.queue[S.currentIndex]) ? tid(S.queue[S.currentIndex]) : null;
        const item = S.queue.splice(from, 1)[0];
        let finalTo = (from < to) ? to - 1 : to;
        if (finalTo < 0) finalTo = 0;
        if (finalTo > S.queue.length) finalTo = S.queue.length;
        S.queue.splice(finalTo, 0, item);
        if (curTid) { const ni = S.queue.findIndex(q => tid(q) === curTid); if (ni >= 0) S.currentIndex = ni; }
        persistSession();
        render();
      });
      list.addEventListener('dragend', () => { dragFrom = -1; clearMarks(); });
    }
  }

  /* ---------- 当前渲染列表（全部播放用）?---------- */
  let curList = [];

  /* ---------- toast 提示（替代 alert：alert 会阻塞整个渲染器进程）---------- */
  function toast(msg, kind) {
    const wrap = document.getElementById('toastWrap');
    if (!wrap) { console.log('[toast]', msg); return null; }
    const el = document.createElement('div');
    el.className = 'toast' + (kind ? ' ' + kind : '');
    el.textContent = msg;
    wrap.appendChild(el);
    while (wrap.children.length > 5) wrap.firstChild.remove();
    setTimeout(() => { el.style.transition = 'opacity .4s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 420); }, kind === 'err' ? 6000 : 3500);
    return el;
  }

  /* ---------- 播放 ---------- */
  window.__loadAndPlay = async (t) => loadAndPlay(t);   // 调试钩子（E2E 验证用）
  window.__resolvePlayUrl = async (t) => resolvePlayUrl(t);   // 调试钩子
  window.__skipTest = { S, skipFailedTrack };   // 调试钩子（自动跳过，E2E 验证用）
  window.__e2eSetLib = async (dir) => {   // 调试钩子（E2E 验证用）：把指定目录设为本地库
    if (!window.desktop || !window.desktop.rescanFolder) throw new Error('需要桌面环境');
    const res = await window.desktop.rescanFolder(dir);
    if (!res) throw new Error('扫描失败: ' + dir);
    S.libDir = res.dir;
    S.library = res.tracks;
    const badge = $('#libBadge'); if (badge) badge.textContent = res.tracks.length;
    return res.tracks.length;
  };
  function playIndex(idx, arr) {
    const t = arr[idx];
    let qi = S.queue.findIndex(q => tid(q) === tid(t));
    if (qi < 0) { S.queue.push(t); qi = S.queue.length - 1; }
    S.currentIndex = qi;
    loadAndPlay(t);
    render();
  }

  // 全部播放：把当前视图整页列表放入队列并从第一首开始
  $('#playAllBtn').onclick = () => {
    if (!curList.length) { toast('歌单是空的', 'err'); return; }
    const seen = new Set();
    S.queue = curList.filter(t => { const id = tid(t); if (seen.has(id)) return false; seen.add(id); return true; });
    S.currentIndex = 0;
    loadAndPlay(S.queue[0]);
    render();
  };

  // —— 每日推荐核心（2026-12-06）：种子=收藏/历史艺人，日期定种子洗牌选 20 首 ——
  const REC_FALLBACK_ARTISTS = ['周杰伦', '陈奕迅', '李荣浩', '邓紫棋', '华晨宇', '薛之谦', '五月天', '林俊杰', '蔡健雅', '品冠'];
  function recSeedArtists() {
    const names = [], seen = new Set();
    const push = (n) => {
      n = String(n || '').split(/[\/&、,，]/)[0].trim();
      if (n && !seen.has(n)) { seen.add(n); names.push(n); }
    };
    (S.favorites || []).forEach(t => push(t && t.artistName));
    (S.history || []).forEach(h => push(h && h.t && h.t.artistName));
    return names.length ? names.slice(0, 8) : REC_FALLBACK_ARTISTS.slice();
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function strSeed(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  // —— 推荐持久化 + 换一批历史（2026-12-07）：写入 mh_rec，重启同一天直接恢复不再重新搜索；
  // 换一批时旧批次存入 batches（最多留 4 批），可用 ◀▶ 回看。batchIdx=0 为最新批 ——
  function renderRecommendInto() {
    // —— 每日推荐（2026-12-06）：收藏/历史艺人为种子，日期定种子选 20 首，🎲 换一批 ——
    const today = new Date().toISOString().slice(0, 10);
    $('#viewTitle').textContent = '每日推荐';
    const rec = ensureRecommend(false);
    const sel = S._recPlSel;
    // 当前展示批次：歌单选中的曲目 > 推荐批次（batchIdx 回看，2026-12-07）
    const shown = sel ? sel.list : recShownList(rec);
    const ready = rec.date === today && shown.length && !rec.building;
    $('#viewSub').textContent = sel ? `${sel.name} · ${sel.list.length} 首` : (ready ? `${shown.length} 首` : '生成中…');
    const tools = document.createElement('div');
    tools.className = 'queue-tools';
    const nb = sel ? 0 : (rec.batches || []).length;
    const bi = rec.batchIdx || 0;
    tools.innerHTML =
      '<button class="auth-btn primary" id="recPlayAll">▶ 全部播放</button>'
      + '<button class="auth-btn" id="recFavAll">💗 收藏全部</button>'
      + '<button class="auth-btn" id="recReroll">🎲 换一批</button>'
      + (nb ? '<button class="auth-btn" id="recBatchPrev"' + (bi >= nb ? ' disabled' : '') + '>◀ 上一批</button>'
           + '<span class="auth-hint" style="margin:0">第 ' + (nb - bi + 1) + ' / ' + (nb + 1) + ' 批</span>'
           + '<button class="auth-btn" id="recBatchNext"' + (bi <= 0 ? ' disabled' : '') + '>下一批 ▶</button>' : '')
      + '<span class="auth-hint" style="margin:0">根据你的收藏与播放历史生成，当天固定</span>';
    root.appendChild(tools);
    tools.querySelector('#recReroll').onclick = () => { ensureRecommend(true); render(); };
    if (nb) {
      // 批次回看：◀ 往旧批走（batchIdx+1），▶ 回最新批（batchIdx-1）（2026-12-07）
      tools.querySelector('#recBatchPrev').onclick = () => { rec.batchIdx = Math.min((rec.batchIdx || 0) + 1, nb); persistRec(); render(); };
      tools.querySelector('#recBatchNext').onclick = () => { rec.batchIdx = Math.max((rec.batchIdx || 0) - 1, 0); persistRec(); render(); };
    }
    tools.querySelector('#recPlayAll').onclick = () => {
      const arr = shown;
      if (!arr.length) { toast('暂无推荐曲目', 'err'); return; }
      const seen = new Set();
      S.queue = arr.filter(t => { const id = tid(t); if (seen.has(id)) return false; seen.add(id); return true; });
      S.currentIndex = 0;
      loadAndPlay(S.queue[0]);
      render();
    };
    // 收藏全部：未收藏的推荐曲批量入库（2026-12-07）
    tools.querySelector('#recFavAll').onclick = () => {
      if (!shown.length) { toast('暂无推荐曲目', 'err'); return; }
      let n = 0;
      shown.forEach(t => { if (!isFav(t)) { S.favorites.push(t); n++; } });
      if (n) {
        try { localStorage.setItem('mh_favs', JSON.stringify(S.favorites)); } catch {}
        const fb = $('#favBadge'); if (fb) fb.textContent = S.favorites.length;
      }
      toast(n ? '💗 已收藏 ' + n + ' 首' : '这批都已经收藏过了');
      render();
    };
    // —— 推荐歌单（网易云官方榜单，2026-12-06）——
    ensureRecPlaylists();
    const strip = document.createElement('div');
    strip.className = 'rec-pl-strip';
    const pls = (S._recPl && S._recPl.list) || [];
    strip.innerHTML = pls.length
      ? pls.map(p => `
        <div class="rec-pl-card" data-pid="${esc(p.onlineId)}">
          <img src="${esc(p.cover)}" loading="lazy" onerror="this.style.visibility='hidden'" alt="">
          <div class="rec-pl-name">${esc(p.name)}</div>
          <div class="rec-pl-sub">${p.trackCount} 首 · ${esc(p.updateFrequency || '')}</div>
        </div>`).join('')
      : '<div class="rec-pl-card"><div class="rec-pl-name">推荐歌单加载中…</div></div>';
    root.appendChild(strip);
    strip.querySelectorAll('.rec-pl-card[data-pid]').forEach(el => {
      el.onclick = () => openRecPl(el.dataset.pid);
    });
    if (sel && sel.list.length) {
      const bar = document.createElement('div');
      bar.className = 'queue-tools';
      bar.innerHTML =
        '<button class="auth-btn" id="recPlBack">← 返回每日推荐</button>'
        + '<button class="auth-btn primary" id="recPlAdd">➕ 加入队列</button>'
        + '<span class="auth-hint" style="margin:0">' + esc(sel.name) + ' · ' + sel.list.length + ' 首</span>';
      root.appendChild(bar);
      bar.querySelector('#recPlBack').onclick = () => { S._recPlSel = null; render(); };
      // 榜单整单加入队列（2026-12-18）：按 tid 去重追加到队尾，不动当前播放
      bar.querySelector('#recPlAdd').onclick = () => {
        const qids = new Set(S.queue.map(tid));
        let n = 0;
        sel.list.forEach(t => { const id = tid(t); if (!qids.has(id)) { qids.add(id); S.queue.push(t); n++; } });
        persistSession();
        render();
        toast(n ? `➕ 已加入 ${n} 首到队列末尾（共 ${S.queue.length} 首）` : '这个榜单已经全部在队列里了');
      };
      const list = document.createElement('div');
      list.className = 'list';
      list.innerHTML = sel.list.map((t, i) => rowHTML(t, i)).join('');
      wireList(list, sel.list, false);
      curList = sel.list;
      root.appendChild(list);
    } else if (ready) {
      const list = document.createElement('div');
      list.className = 'list';
      list.innerHTML = shown.map((t, i) => rowHTML(t, i)).join('');
      wireList(list, shown, false);
      curList = shown;
      root.appendChild(list);
    } else {
      showEmpty(rec.building ? '⏳' : '✨', rec.building ? '正在根据你常听的歌手生成今日推荐…' : '点击「🎲 换一批」生成今日歌单');
    }
  }

  function persistRec() {
    try {
      const r = S._rec;
      if (r) localStorage.setItem('mh_rec', JSON.stringify({ date: r.date, seed: r.seed, list: r.list, batches: (r.batches || []).slice(-4), batchIdx: r.batchIdx || 0 }));
    } catch {}
  }
  function recShownList(rec) {
    if (!rec) return [];
    const bi = rec.batchIdx || 0;
    if (bi <= 0) return rec.list || [];
    const b = (rec.batches || [])[bi - 1];
    return (b && b.list) || [];
  }
  async function buildRecommend(rec) {
    try {
      const artists = recSeedArtists();
      const recent = new Set((S.history || []).slice(0, 30).map(h => (h && h.t) ? tid(h.t) : ''));
      const results = await Promise.all(artists.map(a =>
        window.desktop.netSearch(a, 1, 30).then(r => (r && r.tracks) || []).catch(() => [])
      ));
      const pool = [], seen = new Set();
      results.forEach(tracks => tracks.forEach(t => {
        const id = tid(t);
        if (!id || seen.has(id) || recent.has(id)) return;
        seen.add(id);
        pool.push(t);
      }));
      const rnd = mulberry32(rec.seed);
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        const tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
      }
      rec.list = pool.slice(0, 20);
    } catch (e) { rec.list = []; }
    rec.building = false;
    persistRec();
    if (S.view === 'discover') render();
  }
  function ensureRecommend(reroll) {
    const today = new Date().toISOString().slice(0, 10);
    let rec = S._rec;
    if (rec && rec.date !== today) rec = null;   // 跨天：丢弃旧缓存重建
    if (!rec) {
      // 同日持久化恢复（2026-12-07）：重启直接读 mh_rec，不发网络请求
      let saved = null;
      try { saved = JSON.parse(localStorage.getItem('mh_rec') || 'null'); } catch {}
      if (saved && saved.date === today && Array.isArray(saved.list) && saved.list.length) {
        rec = S._rec = {
          date: today, seed: saved.seed, list: saved.list,
          batches: Array.isArray(saved.batches) ? saved.batches : [],
          batchIdx: saved.batchIdx || 0,
          building: false
        };
        return rec;
      }
      rec = S._rec = {
        date: today,
        seed: strSeed('mh-rec-' + today),
        building: true,
        list: [],
        batches: [],
        batchIdx: 0
      };
      buildRecommend(rec);
      return rec;
    }
    if (reroll) {
      // 换一批：当前批次存入历史（最多 4 批），新种子重新生成（2026-12-07）
      if (rec.list && rec.list.length) {
        rec.batches = rec.batches || [];
        rec.batches.push({ seed: rec.seed, list: rec.list });
        if (rec.batches.length > 4) rec.batches = rec.batches.slice(-4);
      }
      rec.seed = (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0;
      rec.batchIdx = 0;
      rec.building = true;
      buildRecommend(rec);
    }
    return rec;
  }
  // —— 推荐歌单（网易云官方榜单）：拉取与进入歌单（2026-12-06）——
  function ensureRecPlaylists() {
    if (S._recPl && (S._recPl.list.length || S._recPl.loading)) return;
    if (typeof window.desktop.netRecPlaylists !== 'function') return;
    S._recPl = { list: [], loading: true };
    window.desktop.netRecPlaylists().then(r => {
      S._recPl.list = (r && r.playlists) || [];
      S._recPl.loading = false;
      if (S.view === 'discover') render();
    }).catch(() => { S._recPl.list = []; S._recPl.loading = false; });
  }
  function openRecPl(pid) {
    if (typeof window.desktop.netPlaylistTracks !== 'function') return;
    window.desktop.netPlaylistTracks(pid).then(r => {
      S._recPlSel = { id: String(pid), name: (r && r.name) || '', list: (r && r.tracks) || [] };
      render();
    }).catch(() => toast('歌单加载失败', 'err'));
  }

  // 播放地址解析：主音源失败时自动回退到另一平台（歌名+歌手匹配），VIP 锁定的歌经常另一平台能放
  async function resolvePlayUrl(t) {
    const tryOne = async (src, id) => {
      try {
        return src === 'qq' ? await window.desktop.qqPlayUrl(id) : src === 'free' ? await window.desktop.freePlayUrl(id) : await window.desktop.netPlayUrl(id);
      } catch { return null; }
    };
    let url = await tryOne(t.source, t.onlineId);
    if (url) return { url, id: t.onlineId, src: t.source, fallback: false };
    // 回退：拿「歌名+歌手」去另一个平台搜，取歌手+歌名都匹配的第一首
    const fallbackSrc = t.source === 'qq' ? 'ne' : 'qq';
    const q = (t.trackName + ' ' + (t.artistName || '')).trim().slice(0, 50);
    let res = null;
    try {
      res = fallbackSrc === 'ne'
        ? await window.desktop.netSearch(q, 1, 20)
        : await window.desktop.qqSearch(q, 1, 20);
    } catch { res = null; }
    const list = (res && res.tracks) || [];
    const nm = t.trackName || '';
    const am = (t.artistName || '').split('/')[0];
    const hit = list.find(x => {
      const xn = x.trackName || '', xa = x.artistName || '';
      return xn.includes(nm) && (!am || xa.split('/')[0].includes(am)) && x.onlineId;
    });
    if (hit) {
      const u = await tryOne(fallbackSrc, hit.onlineId);
      if (u) return { url: u, id: hit.onlineId, src: fallbackSrc, fallback: true };
    }
    return { url: null, id: t.onlineId, src: t.source, fallback: false };
  }

  // 源兜底（2026-12-29）：在线歌曲播不了（free 搬运曲 Audius 节点已死 403 / ne-qq 版权锁定）时，
  // 拿「歌名+歌手」去其它平台搜，匹配规则与 resolvePlayUrl 的回退一致；找到可播版本就替换当前队列项接着播。
  // free→kw酷我解析(oiapi，能解周杰伦等VIP锁定曲)+qq+ne；qq→kw+ne；kw→qq+ne；ne→kw+qq。都找不到就返回 false，交给 skipFailedTrack 跳歌。
  async function sourceFallback(t) {
    const nm = t.trackName || '';
    if (!nm) return false;
    const am = (t.artistName || '').split('/')[0];
    const q = (nm + ' ' + (am || '')).trim().slice(0, 50);
    const order = t.source === 'free' ? ['kw', 'qq', 'ne']
                : t.source === 'qq'   ? ['kw', 'ne']
                : t.source === 'kw'   ? ['qq', 'ne']
                :                       ['kw', 'qq'];
    const guard = () => { const i = S.currentIndex; return i >= 0 && S.queue[i] && tid(S.queue[i]) === tid(t); };
    for (const src of order) {
      let nt = null;
      if (src === 'kw') {
        // 酷我解析源（oiapi.net）：关键词搜索+播放地址一体，能解 QQ/网易 VIP 锁定的曲目
        // 查询串多试词序：oiapi 对个别「歌名 歌手」串返回 code=-2（限流/后端抽风），换「歌手 歌名」常能解（2026-12-29 实测《断了的弦》）
        const kwQueries = [q, ((am || '') + ' ' + nm).trim()].filter((v, i, a) => v && a.indexOf(v) === i);
        let r = null;
        for (const v of kwQueries) {
          try { r = await window.desktop.kwResolve(v, '320k'); } catch { r = null; }
          if (r && r.url && (!nm || (r.trackName || '').includes(nm))) break;
          r = null;
        }
        if (r && r.url) {
          nt = Object.assign({}, r, { trackName: t.trackName, artistName: t.artistName, cover: t.cover || r.cover });
          nt._resolvedUrl = r.url;
        }
      } else {
        let res = null;
        try { res = src === 'ne' ? await window.desktop.netSearch(q, 1, 20) : await window.desktop.qqSearch(q, 1); } catch { res = null; }
        const list = (res && res.tracks) || [];
        const hit = list.find(x => {
          const xn = x.trackName || '', xa = x.artistName || '';
          return xn.includes(nm) && (!am || xa.split('/')[0].includes(am)) && x.onlineId;
        });
        if (hit) {
          let u = null;
          try { u = src === 'qq' ? await window.desktop.qqPlayUrl(hit.onlineId) : await window.desktop.netPlayUrl(hit.onlineId); } catch { u = null; }
          if (u) {
            nt = Object.assign({}, hit, { trackName: t.trackName, artistName: t.artistName, cover: t.cover || hit.cover });
            nt._resolvedUrl = u;
          }
        }
      }
      if (!nt) continue;
      if (!guard()) return false;   // 等待期间用户已切歌，放弃
      nt._urlRetry = false; nt._srcFallback = false;
      const idx = S.currentIndex;
      S.queue[idx] = nt;
      const srcName = src === 'kw' ? '酷我音乐' : src === 'qq' ? 'QQ音乐' : '网易云';
      console.log('[play] source fallback: ' + t.source + ' → ' + src + ' (' + (nt.trackName || nm) + (nt.artistName ? ' - ' + nt.artistName : '') + ')');
      toast('原音源不可用，已换到' + srcName + '继续播放');
      await loadAndPlay(nt);
      return true;
    }
    return false;
  }

  // 播放失败自动跳歌：把失败歌曲移出队列再播下一首（移出是为了避免循环重试；队列空了就停下）
  function skipFailedTrack(reason) {
    const t = S.queue[S.currentIndex];
    if (!t) { stopAll(); return; }
    let idx = S.currentIndex;
    S.queue.splice(idx, 1);
    if (!S.queue.length) {
      toast('播放失败：' + t.trackName + '（' + reason + '），队列里没有下一首了', 'err');
      stopAll();
      return;
    }
    if (idx >= S.queue.length) idx = 0;   // 删的是最后一首则回到第一首
    S.currentIndex = idx;
    toast('播放失败：' + t.trackName + '（' + reason + '），已自动跳到下一首', 'err');
    loadAndPlay(S.queue[idx]);
    render();
  }

  // 统一 audio.play() 入口：被拒（解码失败/自动播放限制）时同样走自动跳过
  function startAudio(t) {
    audio.volume = (+$('#volume').value) / 100;
    audio.playbackRate = S.rate;
    const p = audio.play();
    if (p) p.catch(e => {
      // 只在该歌曲仍是当前歌曲时才处理，避免快速切歌时的误杀
      if (S.currentIndex >= 0 && S.queue[S.currentIndex] && tid(S.queue[S.currentIndex]) === tid(t)) {
        if (e && e.name === 'NotAllowedError') {
          // 自动播放被拦（如启动时会话恢复尚无用户手势）：首次点击窗口恢复
          toast('点一下窗口即可继续播放');
          const once = () => { audio.play().catch(() => {}); };
          window.addEventListener('pointerdown', once, { once: true });
          return;
        }
        const r = (e && e.name === 'NotSupportedError') ? '无法解码该文件' : '播放启动失败：' + (e && e.name || '未知原因');
        // 源兜底已在进行（error 处理器已置 _srcFallback）：别跳歌，让兜底去换源（2026-12-29 实测 free 死曲被这里抢跑跳过）
        if (t._srcFallback) return;
        if (S.queue.length > 1) skipFailedTrack(r);
        else toast(r, 'err');
      }
    });
  }

  async function loadAndPlay(t) {
    cancelXfade();          // 取消进行中的淡入淡出（2026-12-06）
    S._xfadeFor = null;     // 重置新曲的淡入淡出触发标记
    pushHistory(t);
    recordPlay(t);   // 记录播放统计（2026-11-15）
    persistSession();
    sendTray();
    notifyTrack();   // 切歌系统通知（#3，2026-11-20）
    S.abA = S.abB = 0;   // 切歌重置 A-B 循环点（?2026-10-25）
    document.querySelectorAll('.ab-btn').forEach(b => b.classList.remove('on'));
    $('#npTitle').textContent = t.trackName;
    $('#npArtist').textContent = (t.artistName || '') + (t.collectionName ? ' · ' + t.collectionName : '') || (t.path ? '本地文件' : '');
    const cov = coverOf(t);
    $('#npCover').src = cov ? (t.artworkUrl100 ? art(t) : cov.replace('100x100', '600x600')) : '';
    $('#npCover').style.visibility = cov ? 'visible' : 'hidden';
    updateMediaMeta(t);   // 系统媒体控制元数据（任务栏/锁屏进度条）
    pushMiniState();      // 迷你窗同步（2026-10-25）
    render();
    if (isOnline(t)) {
      if (t._resolvedUrl) {
        // 歌词跟真实音源走（可能是回退后的平台/id?
        loadLyric(t, t._fallbackId, t._fallbackSrc);
        const fu = await eqRouteFor(t._resolvedUrl);   // 音图已建时在线源转 blob（#5 #6）
        if (S.currentIndex < 0 || !S.queue[S.currentIndex] || tid(S.queue[S.currentIndex]) !== tid(t)) return;
        audio.src = fu;
        startAudio(t);
        return;
      }
      // 解析整曲地址（网易云 / QQ 音乐 CDN，免 key）；主音源失败自动回退另一平台
      const r = await resolvePlayUrl(t);
      // 等待期间用户已切换，放弃本次解析结果
      if (S.currentIndex < 0 || !S.queue[S.currentIndex] || tid(S.queue[S.currentIndex]) !== tid(t)) return;
      if (!r.url) {
        loadLyric(t);   // 没声音也先尽力加载歌词
        const msg = (t.source === 'qq' && S.qqAuth && !S.qqAuth.loggedIn)
          ? '该歌曲需要登录 QQ 音乐才能播放（网易云也没有可播的音源）。请先到「QQ 音乐歌单」页点「登录 QQ 音乐」扫码'
          : '未取到该歌曲的播放地址（两个平台都试过了），可能暂不可用';
        if (S.queue.length > 1) skipFailedTrack(msg);
        else toast(msg, 'err');
        return;
      }
      if (r.fallback) {
        t._fallbackId = r.id;   // 记录回退后的真实音源 id，歌词随之切
        t._fallbackSrc = r.src;
        console.log('[play] fallback to ' + r.src + ':' + r.id);
      }
      const finalUrl = await eqRouteFor(r.url);   // 音图已建时在线源转 blob（#5 #6）
      if (S.currentIndex < 0 || !S.queue[S.currentIndex] || tid(S.queue[S.currentIndex]) !== tid(t)) return;
      t._resolvedUrl = finalUrl;
      // 加载歌词（异步，不阻塞播放）——跟真实音源 id ?
      loadLyric(t, r.fallback ? r.id : null, r.fallback ? r.src : null);
      audio.src = finalUrl;
      startAudio(t);
    } else {
      loadLyric(t);   // 本地文件歌词
      // Windows 反斜杠必须转 /，否则 file:// URL 带 %5C 导致加载失败（error 4，2026-10-25 E2E 发现）
      audio.src = t.previewUrl || (window.desktop.localPlayUrl ? await window.desktop.localPlayUrl(t) : null) || 'file://' + encodeURI(t.path.replace(/\\/g, '/'));
      startAudio(t);
    }
  }

  // 会话恢复（2026-10-21）：切回队列视图并从上次位置续播（若被自动播放策略拦下，首次点击窗口恢复）
  function resumeFromSession() {
    const t = S.queue[S.currentIndex];
    if (!t) { render(); return; }
    S.view = 'queue';
    document.querySelectorAll('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.view === 'queue'));
    render();
    toast('已恢复上次播放：' + t.trackName);
    loadAndPlay(t);
  }

  function stopAll() {
    cancelXfade();
    const _oth = (audio === audioA) ? audioB : audioA;
    try { _oth.pause(); } catch {}
    audio.pause(); audio.removeAttribute('src');
    S._xfadeFor = null;
    S.currentIndex = -1;
    document.querySelector('#playIc path').setAttribute('d', PLAY_PATH);
    document.getElementById('playBtn').title = '播放';
    $('#npTitle').textContent = '未在播放';
    $('#npArtist').textContent = '选择一首歌开始播放';
    pushMiniState();
    persistSession();
    sendTray();
    render();
  }

  function togglePlay() {
    if (S.currentIndex < 0) return;
    if (_xfading) cancelXfade();   // 淡入淡出中暂停：取消切换，保留当前曲（2026-12-06）
    if (audio.paused) audio.play().catch(() => {}); else audio.pause();
  }

  function step(dir) {
    if (!S.queue.length) return;
    // 电台（2026-12-16/17 修复）：顺序模式末曲播完不回头循环，续相似歌曲。
    // 预取命中→零等待续播；未命中→先正常切歌（零等待）+后台补加，绝不卡在网络上等。
    if (radioOn && dir > 0 && S.mode !== 'shuffle' && S.currentIndex === S.queue.length - 1) {
      const lastT = S.queue[S.queue.length - 1];
      if (S._radioPre && S._radioPreFor === tid(lastT) && S._radioPre.length) {
        const list = S._radioPre;
        S._radioPre = null;
        const startIdx = S.queue.length;
        S.queue.push(...list);
        persistSession(); render();
        toast('📻 电台：接着播 ' + list.length + ' 首相似歌曲');
        S.currentIndex = startIdx;
        loadAndPlay(S.queue[startIdx]);
        return;
      }
      stepNow(dir);
      addSimilarToQueue(lastT);
      return;
    }
    stepNow(dir);
  }
  function stepNow(dir) {
    if (!S.queue.length) return;
    let i;
    if (S.mode === 'shuffle') {
      do { i = Math.floor(Math.random() * S.queue.length); }
      while (S.queue.length > 1 && i === S.currentIndex);
    } else {
      i = S.currentIndex + dir;
      if (i < 0) i = S.queue.length - 1;
      if (i >= S.queue.length) i = 0;
    }
    S.currentIndex = i;
    loadAndPlay(S.queue[i]);
  }

  /* ---------- 相似歌曲电台（2026-12-16） ----------
     网易云相似歌曲接口已死（api/discovery/similar/song 404，实测），改用歌手名搜索后过滤同歌手。
     播放栏 📻 切换：开启即追加一批，且顺序模式队列播完自动续相似歌曲（step() 末尾拦截）。 */
  let radioOn = false;
  try { radioOn = localStorage.getItem('mh_radio') === '1'; } catch {}
  let _radioBusy = false;
  function renderRadioBtn() { const b = $('#radioBtn'); if (b) b.classList.toggle('on', radioOn); }
  async function fetchSimilarFor(t) {
    const artist = String((t && t.artistName) || '').split(/[\/&,，、]/)[0].trim();
    if (!artist || !window.desktop || !window.desktop.netSearch) return [];
    const res = await window.desktop.netSearch(artist, 1, 30);
    const list = (res && res.tracks) || [];
    const seen = new Set(S.queue.map(x => String(x.onlineId || x.path || '')));
    const me = String((t && t.onlineId) || '');
    const out = [];
    for (const x of list) {
      if (!String(x.artistName || '').includes(artist)) continue;
      const id = String(x.onlineId || '');
      if (!id || id === me || seen.has(id)) continue;
      seen.add(id); out.push(x);
      if (out.length >= 20) break;
    }
    return out;
  }
  // 追加相似歌曲到队尾（不打断当前播放）。2026-12-17 重构：原 extendRadio 在末曲切歌时
  // 同步等网络（搜索挂起=最长 15s 卡切歌，用户实测反馈「切歌很慢」）；现在切歌路径零网络等待。
  async function addSimilarToQueue(t, quiet) {
    if (_radioBusy || !t) return 0;
    _radioBusy = true;
    let added = 0;
    try {
      const list = await fetchSimilarFor(t);
      added = list.length;
      if (added) { S.queue.push(...list); persistSession(); render(); }
    } catch (e) { console.log('[radio] add failed:', e && e.message); }
    finally { _radioBusy = false; }
    if (!added) { if (!quiet) toast('电台：没找到相似歌曲', 'err'); }
    else if (!quiet) toast('📻 已加入 ' + added + ' 首相似歌曲');
    return added;
  }
  $('#radioBtn').onclick = () => {
    radioOn = !radioOn;
    try { localStorage.setItem('mh_radio', radioOn ? '1' : '0'); } catch {}
    renderRadioBtn();
    if (!radioOn) { S._radioPre = null; toast('电台已关闭'); return; }
    if (S.currentIndex < 0 || !S.queue.length) { toast('📻 电台已开启：播放一首歌后，队列播完会自动续相似歌曲'); return; }
    toast('📻 电台已开启：队列播完自动续相似歌曲（再点关闭）');
    addSimilarToQueue(S.queue[S.currentIndex]);
  };
  renderRadioBtn();
  /* ---------- 淡入淡出 crossfade（2026-12-06）：双音频元素真重叠 ----------
     旧曲渐弱 + 新曲渐强同时进行（rAF 逐帧、element.volume），到点交换激活引用 audio=nxt；
     两元素都接进同一 EQ 滤波链（eqSrcNodes），过图后 element.volume 斜坡依然生效；
     触发：100ms 定时器检测剩 S.xfade 秒时自动调 crossfadeTo(下一首)。 */
  let _xfading = false, _xfadeTok = 0, _xfadePrevIdx = -1;
  function cancelXfade() {
    if (!_xfading) return;
    _xfadeTok++;
    _xfading = false;
    [audioA, audioB].forEach(el => { if (el !== audio) { try { el.pause(); } catch {} } });
    // 取消时还原激活元素音量并回滚索引（2026-12-06）：避免中途取消后残留半音量
    try { audio.volume = (+$('#volume').value) / 100; } catch {}
    if (_xfadePrevIdx >= 0) { S.currentIndex = _xfadePrevIdx; _xfadePrevIdx = -1; }
  }
  async function crossfadeTo(idx) {
    const t = S.queue[idx];
    if (!t || _xfading) return;
    _xfadePrevIdx = S.currentIndex;   // 记录旧索引，取消时回滚
    _xfading = true;
    const tok = ++_xfadeTok;
    const old = audio;
    const nxt = (old === audioA) ? audioB : audioA;
    S.currentIndex = idx;
    // 与 loadAndPlay 头部一致的状态/界面更新（用户立刻看到新曲信息）
    pushHistory(t);
    recordPlay(t);
    persistSession();
    sendTray();
    notifyTrack();
    S.abA = S.abB = 0;
    document.querySelectorAll('.ab-btn').forEach(b => b.classList.remove('on'));
    $('#npTitle').textContent = t.trackName;
    $('#npArtist').textContent = (t.artistName || '') + (t.collectionName ? ' · ' + t.collectionName : '') || (t.path ? '本地文件' : '');
    const cov = coverOf(t);
    $('#npCover').src = cov ? (t.artworkUrl100 ? art(t) : cov.replace('100x100', '600x600')) : '';
    $('#npCover').style.visibility = cov ? 'visible' : 'hidden';
    updateMediaMeta(t);
    pushMiniState();
    render();
    try {
      let url = null;
      if (isOnline(t)) {
        if (t._resolvedUrl) {
          url = t._resolvedUrl;   // 命中预载缓存（剩 3s 预载已填好）
        } else {
          const r = await resolvePlayUrl(t);
          if (tok !== _xfadeTok) return;
          // cancelXfade 会把索引回滚到旧曲（2026-12-07 修复）：回退后必须重新指向本次目标 idx，
          // 否则 loadAndPlay 播新曲而 currentIndex 停在旧曲，高亮/tid 守卫/跳曲全部错位
          if (!r.url) { cancelXfade(); S.currentIndex = idx; loadAndPlay(t); return; }
          if (r.fallback) { t._fallbackId = r.id; t._fallbackSrc = r.src; }
          url = r.url;
        }
        loadLyric(t, t._fallbackId || null, t._fallbackSrc || null);
      } else {
        loadLyric(t);
        url = t.previewUrl || (window.desktop.localPlayUrl ? await window.desktop.localPlayUrl(t) : null) || 'file://' + encodeURI(t.path.replace(/\\/g, '/'));
      }
      // 音图已建时在线源转 blob 入图（与 eqRouteFor 同逻辑，但作用于备用元素）
      let fu = url;
      if (audioCtx && /^https?:/.test(url) && !/blob:/.test(url)) {
        try { fu = URL.createObjectURL(await (await fetch(url, { mode: 'no-cors' })).blob()); }
        catch (e) { console.log('[xfade] blob convert failed', e); }
      }
      if (tok !== _xfadeTok) return;
      t._resolvedUrl = fu;
      // 备用元素起播：从 0 音量开始，与旧曲重叠渐强
      nxt.playbackRate = S.rate;
      nxt.volume = 0;
      nxt.src = fu;
      const p = nxt.play();
      if (p && p.then) {
        const e = await p.catch(err => err);
        if (e) { if (tok !== _xfadeTok) return; cancelXfade(); S.currentIndex = idx; toast('淡入淡出切换失败，直接切歌', 'err'); loadAndPlay(t); return; }
      }
      if (tok !== _xfadeTok) return;
      // rAF 渐强渐弱：旧曲 master*(1-p)、新曲 master*p；到点交换激活引用
      const dur = S.xfade * 1000;
      const t0 = performance.now();
      const ramp = () => {
        if (tok !== _xfadeTok) return;
        const p2 = dur > 0 ? Math.min(1, (performance.now() - t0) / dur) : 1;
        const master = (+$('#volume').value) / 100;
        try { old.volume = master * (1 - p2); nxt.volume = master * p2; } catch {}
        if (p2 < 1) { requestAnimationFrame(ramp); return; }
        old.pause();
        old.volume = master;   // 还原，下次它作为旧曲被渐弱时从 master 起
        audio = nxt;           // 交换激活引用——此后所有 audio.* 都指向新曲
        _xfading = false;
        _xfadePrevIdx = -1;
        sendTray(); pushMiniState();
      };
      requestAnimationFrame(ramp);
    } catch (e) {
      console.log('[xfade] err', e);
      if (tok !== _xfadeTok) return;
      cancelXfade();
      S.currentIndex = idx;   // 同上：cancelXfade 回滚索引后重新指向本次目标（2026-12-07）
      loadAndPlay(t);
    }
  }

  // 双元素事件挂接（2026-12-06）：只有当前激活 audio 的事件生效；
  // 备用元素在淡入淡出中出错时联动取消本次切换
  function audioEv(type, fn) {
    const h = (e) => {
      if (e.currentTarget === audio) { fn(e); return; }
      if (type === 'error' && _xfading) cancelXfade();
    };
    audioA.addEventListener(type, h);
    audioB.addEventListener(type, h);
  }

  /* ---------- 听歌按天聚合（2026-12-18）：mh_daily 日报，30 秒规则计一次播放 ----------
     { 'YYYY-MM-DD': { plays, secs, hours[24], artists:{}, tracks:{} } }，最多保留 420 天。
     时长以 30s 粒度累计（暂停时间经 pz 补偿扣除），供「听歌报告」周/年报使用。 ---------- */
  let _dayAcc = null;   // { key, name, artist, date, hour, t0, counted, pz }
  function dayStr(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function mhDailyGet() { try { return JSON.parse(localStorage.getItem('mh_daily') || '{}'); } catch { return {}; } }
  function dayRecord(acc, withPlay) {
    try {
      const db = mhDailyGet();
      const day = db[acc.date] || (db[acc.date] = { plays: 0, secs: 0, hours: Array(24).fill(0), artists: {}, tracks: {} });
      if (withPlay) {
        day.plays++;
        day.hours[acc.hour] = (day.hours[acc.hour] || 0) + 1;
        day.artists[acc.artist] = (day.artists[acc.artist] || 0) + 1;
        day.tracks[acc.name] = (day.tracks[acc.name] || 0) + 1;
      }
      day.secs += 30;
      const keys = Object.keys(db).sort();
      while (keys.length > 420) delete db[keys.shift()];
      localStorage.setItem('mh_daily', JSON.stringify(db));
    } catch {}
  }

  /* ---------- 事件 ---------- */
  const PLAY_PATH = 'M8 5v14l11-7z';
  const PAUSE_PATH = 'M7 5h3.6v14H7zM13.4 5H17v14h-3.6z';
  // 注意：?play' 事件触发瞬间 audio.paused 可能尚未翻转，故按事件语义直接设图标
  audioEv('playing', () => {
    document.querySelector('#playIc path').setAttribute('d', PAUSE_PATH);
    document.getElementById('playBtn').title = '暂停';
    if (ms) { try { ms.playbackState = 'playing'; } catch {} }   // 手动同步：窗口被遮挡时 Chromium 不自动同步 playbackState
    pushMiniState();
    sendTray();
    updatePlayingRow();   // 2026-11-28：只更新当前行图标，不做全量 render
    if (_dayAcc && _dayAcc.pz) { _dayAcc.t0 += Date.now() - _dayAcc.pz; _dayAcc.pz = 0; }   // 恢复播放：扣除暂停时长（2026-12-18）
  });
  audioEv('pause', () => {
    document.querySelector('#playIc path').setAttribute('d', PLAY_PATH);
    document.getElementById('playBtn').title = '播放';
    if (ms) { try { ms.playbackState = 'paused'; } catch {} }   // 手动同步（同上）
    pushMiniState();
    sendTray();
    updatePlayingRow();   // 2026-11-28：只更新当前行图标，不做全量 render
    if (_dayAcc) _dayAcc.pz = Date.now();   // 听歌日报：记暂停时刻（2026-12-18）
  });
  audioEv('ended', () => {
    if (_xfading) return;   // 淡入淡出中旧曲到点：由 crossfadeTo 接管，勿重复切歌（2026-12-06）
    // 播完即停（2026-12-18）：优先于单曲循环/切歌——用户明确要求听完这首就停
    if (S.stopAfterCurrent) {
      S.stopAfterCurrent = false;
      try { audio.pause(); audio.currentTime = 0; } catch {}
      toast('🌙 播完即停：播放已结束，晚安');
      render();
      return;
    }
    if (S.mode === 'one') { audio.currentTime = 0; audio.play(); return; }
    step(1);
  });
  audioEv('timeupdate', () => {
    highlightLyric();
    // A-B 循环（2026-10-25）：过了 B 点自动跳回 A
    if (S.abB > S.abA && !audio.paused && audio.currentTime >= S.abB) {
      audio.currentTime = S.abA;
      audio.play().catch(() => {});
    }
  });
  // 进度/时间每 100ms 定时器刷新（rAF 在窗口不可见时被浏览器节流，后台听歌进度会卡死；
  // 定时器后台至少 1Hz 触发，窗口可见时 10Hz 足够平滑
  setInterval(() => {
    if (audio.duration) {
      const p = audio.currentTime / audio.duration * 100;
      $('#progFill').style.width = p + '%';
      $('#progKnob').style.left = p + '%';
      $('#curTime').textContent = fmt(audio.currentTime);
      $('#totTime').textContent = fmt(audio.duration);
      // Media Session 进度 2s 节流，供任务栏/锁屏进度条）
      if (ms && ms.setPositionState && Date.now() - _msPosAt > 2000) {
        _msPosAt = Date.now();
        try { ms.setPositionState({ duration: audio.duration, playbackRate: audio.playbackRate, position: audio.currentTime }); } catch {}
      }
      // 迷你窗进度同步（2026-10-25）1s 节流，仅播放中有进度时推送
      if (isDesktop && window.desktop.miniState && audio.currentTime > 0 && Date.now() - _miniPushAt > 1000) {
        _miniPushAt = Date.now();
        pushMiniState();
      }
      // 下一首预载（#2，2026-11-20）：顺序模式剩 3 秒时解析下一首在线地址，切歌零空白
      // 2026-11-28：shuffle 模式也预载——随机抽一首（排除当前），URL 缓存到 t._resolvedUrl，实际被选中时零等待
      if ((S.mode === 'order' || S.mode === 'shuffle') && S.queue.length > 1 && S.currentIndex >= 0 && !audio.paused) {
        const remain = audio.duration - audio.currentTime;
        if (remain > 0 && remain <= 3) {
          let nt;
          if (S.mode === 'order') {
            nt = S.queue[(S.currentIndex + 1) % S.queue.length];
          } else {
            let pi;
            do { pi = Math.floor(Math.random() * S.queue.length); } while (S.queue.length > 1 && pi === S.currentIndex);
            nt = S.queue[pi];
          }
          if (nt && isOnline(nt) && !nt._resolvedUrl && !nt._preloading) {
            nt._preloading = true;
            resolvePlayUrl(nt).then(r => {
              nt._preloading = false;
              if (r.url) { nt._resolvedUrl = r.url; if (r.fallback) { nt._fallbackId = r.id; nt._fallbackSrc = r.src; } }
            }).catch(() => { nt._preloading = false; });
          }
        }
        // 淡入淡出触发（2026-12-06）：剩 S.xfade 秒时开始真重叠渐强渐弱（每首只触发一次）
        // 电台开启且顺序模式末曲：不淡入淡出回头循环，留给 ended→step 走预取续播/后台补加（2026-12-16/17）
        const _radioWrap = radioOn && S.mode === 'order' && S.currentIndex === S.queue.length - 1;
        if (S.xfade > 0 && S.mode !== 'one' && S.queue.length > 1 && S.currentIndex >= 0 && !_xfading &&
            remain > 0 && remain <= S.xfade && S._xfadeFor !== tid(S.queue[S.currentIndex]) && !_radioWrap) {
          S._xfadeFor = tid(S.queue[S.currentIndex]);
          let ni;
          if (S.mode === 'order') ni = (S.currentIndex + 1) % S.queue.length;
          else { do { ni = Math.floor(Math.random() * S.queue.length); } while (S.queue.length > 1 && ni === S.currentIndex); }
          crossfadeTo(ni);
        }
        // 电台预取（2026-12-17）：末曲在播时后台预拉相似歌曲，末曲切歌零等待（按曲目 tid 键控，队列变动自动失效）
        if (radioOn && S.mode !== 'shuffle' && S.queue.length > 1 && S.currentIndex === S.queue.length - 1 &&
            !_radioBusy && !S._radioPre && S._radioPreFor !== tid(S.queue[S.currentIndex])) {
          S._radioPreFor = tid(S.queue[S.currentIndex]);
          fetchSimilarFor(S.queue[S.currentIndex])
            .then(list => { if (list && list.length) S._radioPre = list; })
            .catch(() => {});
        }
        // 听歌按天聚合（2026-12-18）：连续播放满 30s 记一次播放，之后每满 30s 续记时长（暂停已补偿）
        if (S.currentIndex >= 0 && S.queue[S.currentIndex]) {
          const _dt = S.queue[S.currentIndex];
          const _dk = tid(_dt);
          if (!_dayAcc || _dayAcc.key !== _dk) {
            _dayAcc = { key: _dk, name: _dt.trackName || '未知', artist: _dt.artistName || '未知歌手', date: dayStr(), hour: new Date().getHours(), t0: Date.now(), counted: false, pz: 0 };
          } else if (!audio.paused && Date.now() - _dayAcc.t0 >= 30000) {
            dayRecord(_dayAcc, !_dayAcc.counted);
            _dayAcc.counted = true;
            _dayAcc.t0 = Date.now();
          }
        }
      }
    }
  }, 100);
  audioEv('error', () => {
    if (!audio.currentSrc) return;   // 停播/切歌重置 src 触发 error 忽略
    const m = { 1: '加载被中止', 2: '网络错误', 3: '解码失败', 4: '媒体不受支持/无版权' }[(audio.error && audio.error.code) || 0] || '未知错误';
    // CDN 播放地址有时效（126 CDN）：已解析过的在线歌曲出错时清掉旧地址重新解析重试一次（2026-10-24）
    // 注意：重解析只对 ne/qq 有意义（CDN 直链有时效，重解析能换新链）。free 的 freePlayUrl 恒返回同一 Audius 直链，
    // 节点已死时重解析无用，且会经 startAudio 的 play() 失败直接跳歌、绕过源兜底（2026-12-29 实测《断了的弦》）→ free 直接走源兜底。
    const t = (S.currentIndex >= 0 && S.queue[S.currentIndex]) || null;
    if (t && isOnline(t) && t.source !== 'free' && t._resolvedUrl && !t._urlRetry) {
      t._urlRetry = true;
      t._resolvedUrl = null; t._fallbackId = null; t._fallbackSrc = null;
      console.log('[play] url dead (' + m + '), re-resolving once');
      loadAndPlay(t);
      return;
    }
    // 源兜底（2026-12-29）：重解析仍无效（free 搬运曲 Audius 节点已死 403 / ne-qq 版权锁）→ 去其它平台搜同名曲接着播
    if (t && isOnline(t) && !t._srcFallback) {
      t._srcFallback = true;
      sourceFallback(t).then(ok => { if (!ok) skipOrFail(m); });
      return;
    }
    skipOrFail(m);
  });
  function skipOrFail(m) {
    if (S.currentIndex >= 0 && S.queue.length > 1) skipFailedTrack('播放出错：' + m);
    else toast('播放出错：' + m, 'err');
  }
  audioEv('loadedmetadata', () => { $('#totTime').textContent = fmt(audio.duration); });

  /* ---------- Media Session：系统媒体键 + 任务栏媒体控制（2026-10-24）----------
     Chromium 把页面媒体会话注册进 Windows SMTC：硬件播放/暂停/上一首/下一首/快进快退
     按键由系统路由到本应用，任务栏/锁屏显示带封面标题的媒体按钮；处理器直接复用现有播放逻辑（与界面按钮完全同路径），零新增依赖 */
  const ms = ('mediaSession' in navigator) ? navigator.mediaSession : null;
  let _msPosAt = 0;
  if (ms) {
    try {
      ms.setActionHandler('play', () => { if (audio.paused) audio.play().catch(() => {}); });
      ms.setActionHandler('pause', () => { if (!audio.paused) audio.pause(); });
      ms.setActionHandler('previoustrack', () => { if (audio.currentTime > 3) { audio.currentTime = 0; return; } step(-1); });
      ms.setActionHandler('nexttrack', () => step(1));
      ms.setActionHandler('seekbackward', () => { if (audio.duration) audio.currentTime = Math.max(0, audio.currentTime - 10); });
      ms.setActionHandler('seekforward', () => { if (audio.duration) audio.currentTime = Math.min(audio.duration, audio.currentTime + 10); });
      ms.setActionHandler('seekto', (d) => { if (d && typeof d.seekTime === 'number' && audio.duration) audio.currentTime = Math.min(Math.max(0, d.seekTime), audio.duration); });
    } catch (e) { console.log('[media-session] handler err', e.message); }
  }
  function updateMediaMeta(t) {
    if (!ms) return;
    try {
      const cov = coverOf(t);
      const artUrl = cov ? (t.artworkUrl100 ? art(t) : cov.replace('100x100', '600x600')) : '';
      // artwork 必须是 http(s) 绝对地址；本地文件无在线封面则不设 artwork
      const m = new MediaMetadata({
        title: t.trackName || '未知标题',
        artist: (t.artistName || '') + (t.collectionName ? ' · ' + t.collectionName : ''),
        album: '音集 MusicHub',
        artwork: /^https?:/.test(artUrl) ? [{ src: artUrl, sizes: '600x600', type: 'image/jpeg' }] : [],
      });
      ms.metadata = m;
    } catch (e) { console.log('[media-session] meta err', e.message); }
  }

  // 拖进度条（2026-12-20 用户报：全屏歌词不能拖进度条）：pointer capture，拖中带跟+seek
  {
    const pb = $('#progBar');
    let scrubbing = false;
    const fmt = (sec) => { if (!isFinite(sec)) return '--:--'; return Math.floor(sec / 60) + ':' + String(Math.floor(sec % 60)).padStart(2, '0'); };
    const seekTo = (e) => {
      if (!audio.duration) return;
      const r = pb.getBoundingClientRect();
      const f = Math.min(Math.max((e.clientX - r.left) / r.width, 0), 1);
      audio.currentTime = f * audio.duration;
      const fill = document.getElementById('progFill'), knob = document.getElementById('progKnob'), ct = document.getElementById('curTime');
      if (fill) fill.style.width = (f * 100) + '%';
      if (knob) knob.style.left = (f * 100) + '%';
      if (ct) ct.textContent = fmt(f * audio.duration);
    };
    pb.addEventListener('pointerdown', (e) => {
      if (!audio.duration) return;
      scrubbing = true;
      try { pb.setPointerCapture(e.pointerId); } catch (_) {}
      seekTo(e);
      e.preventDefault();
    });
    pb.addEventListener('pointermove', (e) => { if (scrubbing) seekTo(e); });
    pb.addEventListener('pointerup', (e) => { scrubbing = false; try { pb.releasePointerCapture(e.pointerId); } catch (_) {} });
    pb.addEventListener('pointercancel', () => { scrubbing = false; });
    pb.addEventListener('click', (e) => { if (!audio.duration) return; seekTo(e); });   // 点按跳转保留
  }

  const _v0 = localStorage.getItem('mh_vol');
  const _vL = parseFloat(localStorage.getItem('mh_lastvol'));
  // 2026-12-26 审计：恢复值校验（坏 localStorage 不再把 volume 设成 NaN 抛错）+ 静音态可恢复（_lastVol 有底）
  if (_v0 !== null && isFinite(parseFloat(_v0))) {
    const _c = Math.max(0, Math.min(100, parseFloat(_v0)));
    $('#volume').value = String(_c); audio.volume = _c / 100;
    S._lastVol = (isFinite(_vL) && _vL > 0) ? String(Math.min(100, _vL)) : (_c > 0 ? String(_c) : '50');
  } else {
    S._lastVol = '50';
  }
  let _volTimer = null, _volPending = null;
  $('#volume').addEventListener('input', (e) => {
    audio.volume = e.target.value / 100;   // 音量即时生效
    _volPending = e.target.value;
    if (_volTimer) return;   // 拖拽中不写盘
    _volTimer = setTimeout(() => { _volTimer = null; try { localStorage.setItem('mh_vol', _volPending); if (+_volPending > 0) localStorage.setItem('mh_lastvol', _volPending); } catch {} }, 400);
  });
  $('#muteBtn').onclick = () => {
    const v = $('#volume');
    S._lastVol = S._lastVol || v.value;
    v.value = v.value ? 0 : S._lastVol;
    audio.volume = v.value / 100;
    try { localStorage.setItem('mh_vol', v.value); } catch {}   // 静音态也持久化（重启不丢）
  };
  $('#playBtn').onclick = togglePlay;
  $('#nextBtn').onclick = () => step(1);
  $('#prevBtn').onclick = () => { if (audio.currentTime > 3) { audio.currentTime = 0; return; } step(-1); };
  // 播放模式三态：顺序 ?单曲循环 ?随机（2026-10-25，取代原 shuffle/repeat 双开关）
  const MODES = ['order', 'one', 'shuffle'];
  const MODE_LABEL = { order: '顺序', one: '单曲循环', shuffle: '随机' };
  function setMode(m) {
    S.mode = MODES.includes(m) ? m : 'order';
    const b = $('#modeBtn');
    b.textContent = MODE_LABEL[S.mode];
    b.title = '播放模式三' + MODE_LABEL[S.mode] + '（点击切换）';
    try { localStorage.setItem('mh_mode', S.mode); } catch {}
    try { sendTray(); } catch {}
  }
  setMode(S.mode);
  $('#modeBtn').onclick = () => { setMode(MODES[(MODES.indexOf(S.mode) + 1) % MODES.length]); toast('播放模式：' + MODE_LABEL[S.mode]); };
  // 淡入淡出切换（2026-12-06）：0→3→6→10 秒循环，持久化 mh_xfade
  const XFADES = [0, 3, 6, 10];
  const xfadeBtn = document.createElement('button');
  xfadeBtn.className = 'cbtn';
  xfadeBtn.id = 'xfadeBtn';
  xfadeBtn.title = '淡入淡出：切歌时重叠渐强渐弱';
  xfadeBtn.style.cssText = 'width:auto;padding:0 10px;font-size:12px;font-weight:700';
  function setXfade(sec) {
    S.xfade = sec;
    xfadeBtn.textContent = sec ? ('淡' + sec + 's') : '淡入';
    try { localStorage.setItem('mh_xfade', String(sec)); } catch {}
  }
  setXfade(S.xfade);
  xfadeBtn.onclick = () => {
    const i = XFADES.indexOf(S.xfade);
    setXfade(XFADES[(i + 1) % XFADES.length]);
    toast(S.xfade ? ('淡入淡出：' + S.xfade + ' 秒') : '淡入淡出：关');
  };
  $('#modeBtn').after(xfadeBtn);
  // 播放速度（点击切换）?2026-10-21）：1× ，1.25× ，1.5× ，2× ，0.75× ，0.5× 循环
  const RATES = [1, 1.25, 1.5, 2, 0.75, 0.5];
  const rateBtn = document.createElement('button');
  rateBtn.className = 'cbtn';
  rateBtn.id = 'rateBtn';
  rateBtn.title = '播放速度（点击切换）';
  rateBtn.style.cssText = 'width:auto;padding:0 10px;font-size:12px;font-weight:700';
  if (!RATES.includes(S.rate)) S.rate = 1;
  audio.playbackRate = S.rate;
  rateBtn.textContent = (Math.round(S.rate * 100) / 100) + '×';
  rateBtn.onclick = () => {
    const i = RATES.indexOf(S.rate);
    S.rate = RATES[(i + 1) % RATES.length];
    localStorage.setItem('mh_rate', String(S.rate));
    audio.playbackRate = S.rate;
    rateBtn.textContent = (Math.round(S.rate * 100) / 100) + '×';
  };
  $('#playerbar .right').prepend(rateBtn);

  /* ---------- 均衡器 + 频谱（#5 #6，2026-11-20）
     音图: audio → 5×BiquadFilter → analyser → destination
     关键约束：跨域在线源不能直接进 createMediaElementSource（输出永久静音且不可逆）。
     因此音图建成后，在线歌曲先 fetch→blob: URL（同源）再接入；本地 file:// 源可直接接入
     （已用本 Electron 版本实测通过）。滑块默认 0dB = 声学中性，不影响未调过的听感。 */
  let audioCtx = null, eqSrcNodes = [], eqFilters = [], eqAnalyser = null, eqComp = null;
  // 夜间压缩（2026-12-18）：本地库音量忽大忽小——开=软压缩压峰值，关=透明参数不干预
  let nightComp = false;
  try { nightComp = localStorage.getItem('mh_night') === '1'; } catch {}
  function applyNightComp() {
    if (!eqComp) return;
    if (nightComp) { eqComp.threshold.value = -20; eqComp.knee.value = 24; eqComp.ratio.value = 4; eqComp.attack.value = 0.01; eqComp.release.value = 0.25; }
    else { eqComp.threshold.value = 0; eqComp.knee.value = 0; eqComp.ratio.value = 1; eqComp.attack.value = 0.001; eqComp.release.value = 0.01; }
  }
  async function toggleNightComp() {
    nightComp = !nightComp;
    try { localStorage.setItem('mh_night', nightComp ? '1' : '0'); } catch {}
    if (nightComp) {
      if (!eqGraphReady()) { toast('音频引擎初始化失败', 'err'); nightComp = false; try { localStorage.setItem('mh_night', '0'); } catch {} return; }
      // 在线源须转 blob 才能入图（跨域直进 MediaElementSource = 永久静音）
      const src = audio.currentSrc || audio.src;
      if (/^https?:/.test(src) && !/blob:/.test(src)) {
        const bu = await eqBlobIfOnline(src, audio.currentTime);
        if (bu && S.currentIndex >= 0 && S.queue[S.currentIndex]) S.queue[S.currentIndex]._resolvedUrl = bu;
      }
      toast('🌙 夜间模式：音量压缩开，安静听不扰邻');
    } else toast('🌙 夜间模式已关闭');
    applyNightComp();
  }
  let specOn = false, specRaf = 0, eqPanel = null, eqCanvas = null, eqSpecCtx = null;
  const EQ_BANDS = [
    { f: 60, type: 'lowshelf', label: '60' },
    { f: 250, type: 'peaking', label: '250' },
    { f: 1000, type: 'peaking', label: '1k' },
    { f: 4000, type: 'peaking', label: '4k' },
    { f: 12000, type: 'highshelf', label: '12k' },
  ];
  const EQ_PRESETS = { '均衡': [0, 0, 0, 0, 0], '流行': [0, 3, 5, 3, 0], '摇滚': [-1, 2, 5, 6, 2], '低音增强': [7, 4, 1, 0, -1], '高音增强': [-1, -2, -3, 4, 6] };
  let eqVals = [0, 0, 0, 0, 0];
  try {
    const _eqSaved = JSON.parse(localStorage.getItem('mh_eq') || 'null');
    if (Array.isArray(_eqSaved) && _eqSaved.length === 5) eqVals = _eqSaved.map(x => (isFinite(x) ? Math.max(-12, Math.min(12, x)) : 0));
  } catch {}

  function eqGraphReady() {
    if (audioCtx) return true;
    try {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      // 双元素源节点（2026-12-06 crossfade）：audioA/audioB 都接进同一滤波链，
      // 交换后无论哪个是激活元素都走 EQ；过图后 element.volume 斜坡依然生效
      eqSrcNodes = [audioA, audioB].map(el => audioCtx.createMediaElementSource(el));
      eqFilters = EQ_BANDS.map(b => {
        const f = audioCtx.createBiquadFilter();
        f.type = b.type; f.frequency.value = b.f;
        f.Q.value = b.type === 'peaking' ? 0.8 : 0;
        f.gain.value = 0;
        return f;
      });
      eqAnalyser = audioCtx.createAnalyser();
      eqAnalyser.fftSize = 64;
      eqAnalyser.smoothingTimeConstant = 0.75;
      eqSrcNodes.forEach(n => n.connect(eqFilters[0]));
      for (let i = 0; i < eqFilters.length - 1; i++) eqFilters[i].connect(eqFilters[i + 1]);
      // 夜间压缩入图（2026-12-18）：末级滤波 → 压缩器 → 分析器
      eqComp = audioCtx.createDynamicsCompressor();
      eqFilters[eqFilters.length - 1].connect(eqComp);
      eqComp.connect(eqAnalyser);
      eqAnalyser.connect(audioCtx.destination);
      applyNightComp();
      applyEqVals();
      return true;
    } catch (e) { console.log('[eq] init failed', e); return false; }
  }
  function applyEqVals() { if (eqFilters.length) eqFilters.forEach((f, i) => { f.gain.value = eqVals[i]; }); }
  function persistEq() { try { localStorage.setItem('mh_eq', JSON.stringify(eqVals)); } catch {} }

  // 音图已建时把在线源转成 blob:（同源才可入图）；保留当前播放位置
  async function eqBlobIfOnline(url, pos0) {
    if (!/^https?:/.test(url) || /blob:/.test(url)) return url;
    try {
      const pos = (typeof pos0 === 'number' && isFinite(pos0) && pos0 > 0) ? pos0 : audio.currentTime;
      const playing = !audio.paused;
      const r = await fetch(url, { mode: 'no-cors' });
      const bu = URL.createObjectURL(await r.blob());
      audio.pause();
      audio.src = bu;
      await new Promise((res, rej) => {
        audio.addEventListener('loadedmetadata', res, { once: true });
        setTimeout(() => rej(new Error('blob metadata timeout')), 20000);
      });
      audio.currentTime = Math.min(pos, audio.duration || 0);
      if (playing) audio.play().catch(() => {});
      return bu;
    } catch (e) { console.log('[eq] blob convert failed', e); return url; }
  }
  // 切歌前调用（loadAndPlay 内）：音图已建时保证音源可入图
  async function eqRouteFor(url) {
    // 夜间压缩已开启 → 懒建音图，保证压缩链恒生效（2026-12-18）
    if (nightComp && !audioCtx) { try { eqGraphReady(); } catch {} }
    if (!audioCtx) return url;
    return eqBlobIfOnline(url, 0);
  }

  function startSpec() {
    if (!specOn || !eqCanvas || !eqAnalyser) return;
    cancelAnimationFrame(specRaf);
    const buf = new Uint8Array(eqAnalyser.frequencyBinCount);
    const W = eqCanvas.width, H = eqCanvas.height, N = 16;
    const bw = W / N;
    const step = Math.max(1, Math.floor(buf.length / N));
    const draw = () => {
      specRaf = requestAnimationFrame(draw);
      try {
        eqAnalyser.getByteFrequencyData(buf);
        eqSpecCtx.clearRect(0, 0, W, H);
        for (let i = 0; i < N; i++) {
          let v = 0;
          for (let k = 0; k < step; k++) v = Math.max(v, buf[i * step + k]);
          const h = Math.max(2, (v / 255) * (H - 4));
          eqSpecCtx.fillStyle = 'hsl(' + (335 - Math.round(i * 100 / N)) + ' 85% 62%)';
          eqSpecCtx.fillRect(i * bw + 1, H - h, bw - 2, h);
        }
      } catch {}
    };
    draw();
  }
  function stopSpec() { specOn = false; cancelAnimationFrame(specRaf); specRaf = 0; }

  function openEqPanel() {
    if (!eqPanel) {
      eqPanel = document.createElement('div');
      eqPanel.id = 'eqPanel';
      eqPanel.style.cssText = 'position:fixed;right:14px;bottom:78px;width:300px;background:rgba(16,16,24,.97);border:1px solid var(--border);border-radius:14px;padding:14px;z-index:99;box-shadow:0 10px 40px rgba(0,0,0,.55);font-size:12px;';
      const head = document.createElement('div');
      head.style.cssText = 'display:flex;align-items:center;gap:8px;margin-bottom:10px;';
      const title = document.createElement('span');
      title.style.cssText = 'font-weight:700;font-size:13px;flex:1;';
      title.textContent = '🎚 均衡器 / 频谱';
      const specBtn = document.createElement('button');
      specBtn.className = 'more-btn';
      specBtn.id = 'eqSpecBtn';
      specBtn.textContent = '频谱: 关';
      specBtn.style.cssText = 'padding:4px 10px;font-size:11px;';
      const nightBtn = document.createElement('button');
      nightBtn.className = 'more-btn';
      nightBtn.id = 'eqNightBtn';
      nightBtn.textContent = '夜间: ' + (nightComp ? '开' : '关');
      nightBtn.style.cssText = 'padding:4px 10px;font-size:11px;';
      nightBtn.onclick = () => { toggleNightComp(); nightBtn.textContent = '夜间: ' + (nightComp ? '开' : '关'); };
      const closeBtn = document.createElement('button');
      closeBtn.className = 'more-btn';
      closeBtn.id = 'eqCloseBtn';
      closeBtn.textContent = '✕';
      closeBtn.style.cssText = 'padding:4px 10px;font-size:11px;';
      head.appendChild(title); head.appendChild(specBtn); head.appendChild(nightBtn); head.appendChild(closeBtn);
      eqPanel.appendChild(head);
      // 5 段滑块
      const rows = document.createElement('div');
      rows.style.cssText = 'display:flex;flex-direction:column;gap:6px;';
      const valEls = [];
      const sls = [];
      EQ_BANDS.forEach((b, i) => {
        const row = document.createElement('div');
        row.style.cssText = 'display:grid;grid-template-columns:44px 1fr 44px;gap:8px;align-items:center;';
        const lab = document.createElement('span');
        lab.textContent = b.label + ' Hz';
        lab.style.cssText = 'color:var(--muted);';
        const sl = document.createElement('input');
        sl.type = 'range'; sl.min = '-12'; sl.max = '12'; sl.step = '0.5'; sl.value = String(eqVals[i]);
        sl.style.cssText = 'width:100%';
        sl.addEventListener('input', () => {
          eqVals[i] = parseFloat(sl.value);
          applyEqVals();
          valEls[i].textContent = (eqVals[i] > 0 ? '+' : '') + eqVals[i].toFixed(1);
          persistEq();
        });
        const valEl = document.createElement('span');
        valEl.textContent = (eqVals[i] > 0 ? '+' : '') + eqVals[i].toFixed(1);
        valEl.style.cssText = 'text-align:right;font-variant-numeric:tabular-nums;';
        row.appendChild(lab); row.appendChild(sl); row.appendChild(valEl);
        rows.appendChild(row);
        sls.push(sl); valEls.push(valEl);
      });
      eqPanel.appendChild(rows);
      // 预设
      const prRow = document.createElement('div');
      prRow.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;margin-top:10px;';
      Object.keys(EQ_PRESETS).forEach(name => {
        const b = document.createElement('button');
        b.className = 'more-btn';
        b.textContent = name;
        b.style.cssText = 'padding:4px 10px;font-size:11px;';
        b.onclick = () => {
          eqVals = EQ_PRESETS[name].slice();
          applyEqVals();
          persistEq();
          sls.forEach((sl, i) => { sl.value = String(eqVals[i]); valEls[i].textContent = (eqVals[i] > 0 ? '+' : '') + eqVals[i].toFixed(1); });
        };
        prRow.appendChild(b);
      });
      eqPanel.appendChild(prRow);
      // 频谱画布
      const cv = document.createElement('canvas');
      cv.width = 270; cv.height = 72;
      cv.style.cssText = 'width:100%;height:72px;margin-top:10px;border-radius:8px;background:rgba(255,255,255,.04);display:block;';
      eqPanel.appendChild(cv);
      eqCanvas = cv;
      eqSpecCtx = cv.getContext('2d');
      document.body.appendChild(eqPanel);
      // 按钮绑定
      closeBtn.onclick = () => {
        eqPanel.style.display = 'none';
        if (specOn) stopSpec();
      };
      specBtn.onclick = () => {
        specOn = !specOn;
        specBtn.textContent = '频谱: ' + (specOn ? '开' : '关');
        if (specOn) {
          if (!audioCtx) {
            if (!eqGraphReady()) { toast('音频引擎初始化失败，频谱不可用', 'err'); specOn = false; specBtn.textContent = '频谱: 关'; return; }
            const cur = (S.currentIndex >= 0 && S.queue[S.currentIndex]) || null;
            const src = audio.currentSrc || audio.src;
            if (cur && src && /^https?:/.test(src) && !/blob:/.test(src)) {
              const idx = S.queue.findIndex(x => tid(x) === tid(cur));
              eqBlobIfOnline(src, audio.currentTime).then(bu => { if (idx >= 0 && S.queue[idx]) S.queue[idx]._resolvedUrl = bu; });
            }
            audioCtx.resume().catch(() => {});
          }
          startSpec();
        } else stopSpec();
      };
    }
    eqPanel.style.display = 'block';
    if (!audioCtx) {
      if (!eqGraphReady()) return;   // 频谱按钮里会再试并提示
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      // 当前在线源必须转 blob 才能入图出声
      const cur = (S.currentIndex >= 0 && S.queue[S.currentIndex]) || null;
      const src = audio.currentSrc || audio.src;
      if (cur && src && /^https?:/.test(src) && !/blob:/.test(src)) {
        const idx = S.queue.findIndex(x => tid(x) === tid(cur));
        eqBlobIfOnline(src, audio.currentTime).then(bu => { if (idx >= 0 && S.queue[idx]) S.queue[idx]._resolvedUrl = bu; });
      }
      applyEqVals();
    }
    if (specOn) startSpec();
  }

  // 播放栏按钮：均衡器 + 切歌通知开关（2026-11-20）
  const eqBtn = document.createElement('button');
  eqBtn.className = 'cbtn';
  eqBtn.id = 'eqBtn';
  eqBtn.title = '均衡器 / 频谱';
  eqBtn.style.cssText = 'width:auto;padding:0 10px;font-size:12px;font-weight:700';
  eqBtn.textContent = 'EQ';
  eqBtn.onclick = () => { if (eqPanel && eqPanel.style.display !== 'none') { eqPanel.style.display = 'none'; if (specOn) stopSpec(); } else openEqPanel(); };
  const notifyBtn = document.createElement('button');
  notifyBtn.className = 'cbtn';
  notifyBtn.id = 'notifyBtn';
  notifyBtn.title = '切歌系统通知（点击开关）';
  notifyBtn.style.cssText = 'width:auto;padding:0 10px;font-size:12px;font-weight:700;opacity:' + (S.notifyOn ? '1' : '.4');
  notifyBtn.textContent = '🔔';
  notifyBtn.onclick = () => {
    S.notifyOn = !S.notifyOn;
    try { localStorage.setItem('mh_notify', S.notifyOn ? '1' : '0'); } catch {}
    notifyBtn.style.opacity = S.notifyOn ? '1' : '.4';
    toast(S.notifyOn ? '切歌通知：开' : '切歌通知：关');
  };
  $('#playerbar .right').prepend(eqBtn);
  $('#playerbar .right').prepend(notifyBtn);

  /* ---------- 主题强调色（2026-12-13）：播放栏 🎨 弹色板，覆盖 --accent/--accent-2/--grad ---------- */
  const THEME_PRESETS = {
    '默认': ['#ff5e8a', '#7b5cff'],
    '青蓝': ['#22d3ee', '#3b82f6'],
    '翠绿': ['#34d399', '#10b981'],
    '橙金': ['#fb923c', '#f59e0b'],
    '品红': ['#e879f9', '#a855f7'],
    '中国红': ['#ff4d4f', '#ff7875'],
  };
  const THEME_DEFAULT = ['#ff5e8a', '#7b5cff'];
  function applyAccent(a, a2, persist) {
    const r = document.documentElement.style;
    r.setProperty('--accent', a);
    r.setProperty('--accent-2', a2);
    r.setProperty('--grad', 'linear-gradient(120deg, ' + a + ', ' + a2 + ')');
    if (persist) { try { localStorage.setItem('mh_accent', JSON.stringify([a, a2])); } catch {} }
  }
  function shiftHue(hex, deg) {
    let r = parseInt(hex.slice(1, 3), 16) / 255, g = parseInt(hex.slice(3, 5), 16) / 255, b = parseInt(hex.slice(5, 7), 16) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b); let h = 0, s = 0; const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
      else if (max === g) h = ((b - r) / d + 2) / 6;
      else h = ((r - g) / d + 4) / 6;
    }
    h = (h + deg / 360) % 1;
    const hue2rgb = (p, q, t) => { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; };
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s; const p = 2 * l - q;
    const rr = Math.round(hue2rgb(p, q, h + 1 / 3) * 255), gg = Math.round(hue2rgb(p, q, h) * 255), bb = Math.round(hue2rgb(p, q, h - 1 / 3) * 255);
    return '#' + [rr, gg, bb].map(x => x.toString(16).padStart(2, '0')).join('');
  }
  // 启动时恢复已存主题
  try {
    const _th = JSON.parse(localStorage.getItem('mh_accent') || 'null');
    if (Array.isArray(_th) && _th.length === 2 && /^#[0-9a-fA-F]{6}$/.test(_th[0]) && /^#[0-9a-fA-F]{6}$/.test(_th[1])) applyAccent(_th[0], _th[1], false);
  } catch {}
  let themePanel = null;
  function openThemePanel() {
    if (!themePanel) {
      themePanel = document.createElement('div');
      themePanel.id = 'themePanel';
      themePanel.style.cssText = 'position:fixed;right:14px;bottom:78px;width:250px;background:rgba(16,16,24,.97);border:1px solid var(--border);border-radius:14px;padding:14px;z-index:99;box-shadow:0 10px 40px rgba(0,0,0,.55);font-size:12px;';
      const head = document.createElement('div');
      head.style.cssText = 'display:flex;align-items:center;gap:8px;margin-bottom:10px;';
      const title = document.createElement('span');
      title.style.cssText = 'font-weight:700;font-size:13px;flex:1;';
      title.textContent = '🎨 主题色';
      const closeBtn = document.createElement('button');
      closeBtn.className = 'more-btn';
      closeBtn.textContent = '✕';
      closeBtn.style.cssText = 'padding:4px 10px;font-size:11px;';
      closeBtn.onclick = () => { themePanel.style.display = 'none'; };
      head.appendChild(title); head.appendChild(closeBtn);
      themePanel.appendChild(head);
      const grid = document.createElement('div');
      grid.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr);gap:8px;';
      Object.keys(THEME_PRESETS).forEach(name => {
        const pr = THEME_PRESETS[name];
        const b = document.createElement('button');
        b.className = 'more-btn';
        b.style.cssText = 'padding:8px 4px;font-size:11px;display:flex;flex-direction:column;align-items:center;gap:5px;';
        const sw = document.createElement('span');
        sw.style.cssText = 'width:100%;height:14px;border-radius:7px;background:linear-gradient(120deg,' + pr[0] + ',' + pr[1] + ');';
        const lb = document.createElement('span');
        lb.textContent = name;
        b.appendChild(sw); b.appendChild(lb);
        b.onclick = () => { applyAccent(pr[0], pr[1], true); toast('主题色：' + name); };
        grid.appendChild(b);
      });
      themePanel.appendChild(grid);
      const customRow = document.createElement('div');
      customRow.style.cssText = 'display:flex;align-items:center;gap:8px;margin-top:12px;';
      const customColor = document.createElement('input');
      customColor.type = 'color';
      customColor.value = THEME_DEFAULT[0];
      customColor.style.cssText = 'width:36px;height:28px;border:none;background:none;cursor:pointer;padding:0;';
      const customLabel = document.createElement('span');
      customLabel.style.cssText = 'color:var(--muted);flex:1;';
      customLabel.textContent = '自定义主色';
      const customApply = document.createElement('button');
      customApply.className = 'more-btn';
      customApply.textContent = '应用';
      customApply.style.cssText = 'padding:4px 10px;font-size:11px;';
      customApply.onclick = () => { applyAccent(customColor.value, shiftHue(customColor.value, 60), true); toast('自定义主题色'); };
      customRow.appendChild(customColor); customRow.appendChild(customLabel); customRow.appendChild(customApply);
      themePanel.appendChild(customRow);
      const resetBtn = document.createElement('button');
      resetBtn.className = 'more-btn';
      resetBtn.textContent = '恢复默认';
      resetBtn.style.cssText = 'width:100%;margin-top:10px;padding:6px;font-size:11px;';
      resetBtn.onclick = () => { applyAccent(THEME_DEFAULT[0], THEME_DEFAULT[1], true); toast('已恢复默认主题'); };
      themePanel.appendChild(resetBtn);
      document.body.appendChild(themePanel);
    }
    themePanel.style.display = 'block';
  }
  const themeBtn = document.createElement('button');
  themeBtn.className = 'cbtn';
  themeBtn.id = 'themeBtn';
  themeBtn.title = '主题色';
  themeBtn.style.cssText = 'width:auto;padding:0 10px;font-size:13px;';
  themeBtn.textContent = '🎨';
  themeBtn.onclick = () => { if (themePanel && themePanel.style.display !== 'none') { themePanel.style.display = 'none'; } else openThemePanel(); };
  $('#playerbar .right').prepend(themeBtn);
  // 桌面歌词开关按钮（2026-12-13）
  const dlyricBtn = document.createElement('button');
  dlyricBtn.className = 'cbtn';
  dlyricBtn.id = 'dlyricBtn';
  dlyricBtn.title = '桌面歌词（置顶悬浮当前歌词）';
  dlyricBtn.style.cssText = 'width:auto;padding:0 10px;font-size:13px;';
  dlyricBtn.textContent = '🎤';
  dlyricBtn.onclick = async () => {
    if (!isDesktop || !window.desktop.lyricToggle) { toast('桌面歌词仅桌面版可用'); return; }
    try {
      const on = await window.desktop.lyricToggle();
      desktopLyricOn = !!on;
      dlyricBtn.classList.toggle('on', desktopLyricOn);
      toast(desktopLyricOn ? '桌面歌词已开启（可拖动，悬停关闭）' : '桌面歌词已关闭');
      if (desktopLyricOn) {
        if (S.currentIndex >= 0 && lyricLines.length && !audio.paused) highlightLyric();
        else window.desktop.lyricLine({ text: '', trans: '', title: '', artist: '' });
      }
    } catch (e) { toast('桌面歌词开启失败'); }
  };
  $('#playerbar .right').prepend(dlyricBtn);
  // 歌词窗被手动关闭（✕）时同步按钮状态（2026-12-13）
  if (isDesktop && window.desktop.onLyricClosed) window.desktop.onLyricClosed(() => {
    desktopLyricOn = false;
    dlyricBtn.classList.remove('on');
  });
  // 缓存清理按钮（2026-12-13）
  const cacheBtn = document.createElement('button');
  cacheBtn.className = 'cbtn';
  cacheBtn.id = 'cacheBtn';
  cacheBtn.title = '缓存清理（Chromium 缓存，不影响已下载音乐/收藏/歌单）';
  cacheBtn.style.cssText = 'width:auto;padding:0 10px;font-size:13px;';
  cacheBtn.textContent = '🗑';
  cacheBtn.onclick = async () => {
    if (!isDesktop || !window.desktop.cacheInfo) { toast('缓存清理仅桌面版可用'); return; }
    try {
      const info = await window.desktop.cacheInfo();
      const mb = ((info.total || 0) / 1048576).toFixed(1);
      if ((info.total || 0) < 1048576) { toast('应用缓存很小（' + mb + ' MB），无需清理'); return; }
      if (!confirm('应用缓存 ' + mb + ' MB，清理可释放空间；不影响已下载音乐、收藏和歌单。确定清理？')) return;
      const res = await window.desktop.cacheClear();
      toast('🧹 缓存已清理，释放 ' + (((res && res.freed) || 0) / 1048576).toFixed(1) + ' MB');
    } catch (e) { toast('缓存清理失败', 'err'); }
  };
  $('#playerbar .right').prepend(cacheBtn);

  /* ---------- 歌词 ---------- */
  let lyricLines = [];   // [{time:， text}]
  let lyricTrans = [];   // 翻译歌词（2026-10-25），同时间戳对齐
  let lyricShow = false;
  let desktopLyricOn = false;  // 桌面歌词窗口开关（2026-12-13）
  const lyricPanel = $('#lyricPanel');

  function parseLrc(text) {
    if (!text) return [];
    const out = [];
    for (const raw of text.split(/\r?\n/)) {
      const m = raw.match(/^\[(\d{1,2}):(\d{1,2})[.:](\d{1,3})\](.*)$/);
      if (!m) { if (raw.trim()) out.push({ time: -1, text: raw.trim() }); continue; }
      // [mm:ss.x|xx|xxx] -> seconds（小数位数不定，按长度换算）
      const frac = parseInt(m[3], 10) / Math.pow(10, m[3].length);
      const timeSec = (+m[1]) * 60 + (+m[2]) + frac;
      out.push({ time: timeSec, text: m[4].trim() });
    }
    out.sort((a, b) => a.time - b.time);
    return out;
  }

  /* ---------- 歌词缓存（2026-12-16）：「搜索歌词」应用结果与本地兜底结果按曲目 key 存 localStorage，
     下次播放直接命中不再联网。key：在线歌 id:onlineId，本地歌 q:歌名|歌手 ---------- */
  function lyricKey(t) {
    if (!t) return '';
    return t.onlineId ? (t.source || 'ne') + ':id:' + t.onlineId : 'q:' + String(t.trackName || '') + '|' + String(t.artistName || '');   // 2026-12-26 审计：加源前缀防 ne/qq 数字 ID 撞号拿错歌词（旧缓存键失效自动重拉一次，缓存属一次性数据无迁移成本）
  }
  function lyricCacheGet(t) {
    // 2026-12-29：迁到主进程文件缓存（userData/lyric-cache.json），不再占 localStorage 5MB 配额
    try { return window.desktop.lyricCacheGet(lyricKey(t)); } catch { return Promise.resolve(null); }
  }
  function lyricCacheSet(t, v) {
    try { return window.desktop.lyricCacheSet(lyricKey(t), v); } catch { return Promise.resolve(false); }
  }
  // 一次性清理旧 localStorage 歌词缓存（属一次性数据，无迁移成本，2026-12-29）
  try { localStorage.removeItem('mh_lyric_cache'); } catch {}

  async function loadLyric(t, fbId, fbSrc) {
    // 缓存命中：之前用「搜索歌词」应用过的歌词直接用，不联网（2026-12-16；2026-12-29 起为异步文件缓存）
    const _cached = await lyricCacheGet(t);
    if (_cached && _cached.lrc) {
      lyricLines = parseLrc(_cached.lrc);
      lyricTrans = _cached.tlyric ? parseLrc(_cached.tlyric) : [];
      lastLyricIdx = -1;
      renderLyric();
      return;
    }
    lyricLines = [];
    lyricTrans = [];
    renderLyric();
    let lrc = null;
    const effId = fbId || t.onlineId;
    const effSrc = fbSrc || t.source;
    console.log('[lyric] loadLyric called, track:', t.trackName, 'id:', effId, 'src:', effSrc);
    if (isOnline(t)) {
      try {
        if (effSrc === 'qq') {
          lrc = await window.desktop.qqLyric(effId);
        } else {
          // 原词+翻译并行拉（2026-10-25；翻译仅部分中文歌曲有）
          const [l, tr] = await Promise.all([
            window.desktop.netLyric(effId),
            (window.desktop.netTlyric ? window.desktop.netTlyric(effId) : Promise.resolve(null)),
          ]);
          lrc = l;
          lyricTrans = tr ? parseLrc(tr) : [];
        }
        console.log('[lyric] lyric returned:', typeof lrc, lrc ? 'length=' + lrc.length : 'null');
      } catch (e) {
        console.log('[lyric] error calling lyric:', e);
      }
    } else if (t.path && isDesktop) {
      try {
        console.log('[lyric] calling window.desktop.readLrc with path:', t.path);
        lrc = await window.desktop.readLrc(t.path);
        console.log('[lyric] readLrc returned:', typeof lrc, lrc ? 'length=' + lrc.length : 'null');
      } catch (e) {
        console.log('[lyric] readLrc failed:', e.message);
        lrc = null;
      }
      // 兜底：本地无 .lrc → 按"歌名 歌手"在线搜索歌词（2026-12-06，移植安卓端）
      if (!lrc) {
        try {
          const q = [t.trackName, t.artistName].filter(x => x && String(x).trim()).join(' ').trim();
          if (q) {
            console.log('[lyric] no local lrc, fallback search:', q);
            const res = await window.desktop.netSearch(q, 1, 20);
            const list = (res && res.tracks) || [];
            let best = null;
            for (const x of list) {
              const tn = String(x.trackName || '').trim();
              const an = String(x.artistName || '').split('/')[0].trim();
              if (tn === t.trackName) { best = x; break; }
              if (an && t.artistName && an === String(t.artistName).split('/')[0].trim()) { best = x; break; }
            }
            if (!best && list.length) best = list[0];
            if (best && best.onlineId) {
              const [l, tr] = await Promise.all([
                window.desktop.netLyric(best.onlineId),
                window.desktop.netTlyric ? window.desktop.netTlyric(best.onlineId) : Promise.resolve(null),
              ]);
              lrc = l;
              lyricTrans = tr ? parseLrc(tr) : [];
              if (lrc) lyricCacheSet(t, { lrc: lrc, tlyric: tr || '' });   // 缓存（2026-12-16）：下次不再重搜
              console.log('[lyric] fallback lyric from', best.onlineId, lrc ? 'ok' : 'null');
            }
          }
        } catch (e) { console.log('[lyric] fallback failed', e.message); }
      }
    }
    lyricLines = parseLrc(lrc);
    console.log('[lyric] parseLrc result lines:', lyricLines.length);
    if (lyricLines.length > 0) {
      console.log('[lyric] first parsed line:', JSON.stringify(lyricLines[0]));
    }
    renderLyric();
  }

  // 歌词偏移（#7，2026-11-20）：按歌曲存偏移秒数（localStorage），±0.5s 微调
  function lyricOffOf(t) {
    if (!t) return 0;
    const v = S.lyricOff ? S.lyricOff[tid(t)] : 0;
    return (typeof v === 'number' && isFinite(v)) ? v : 0;
  }
  function setLyricOff(delta) {
    const t = S.queue[S.currentIndex];
    if (!t) return;
    const key = tid(t);
    S.lyricOff[key] = Math.max(-60, Math.min(60, Math.round((lyricOffOf(t) + delta) * 10) / 10));
    try { localStorage.setItem('mh_lyroff', JSON.stringify(S.lyricOff)); } catch {}
    lastLyricIdx = -1;
    renderLyric();
  }
  function renderLyric() {
    if (!lyricShow) { lyricPanel.classList.remove('show'); lyricPanel.innerHTML = ''; if (lyricFullOn) renderLyricFull(); return; }
    if (!lyricLines.length) {
      lyricPanel.classList.add('show');
      lyricPanel.innerHTML = '<div class="lyric-empty">这首歌暂无歌词</div>';
      if (lyricFullOn) renderLyricFull();
      return;
    }
    const tmap = {};   // 翻译对齐（2026-10-25）：按时间戳精确匹配
    lyricTrans.forEach(x => { if (x.time >= 0) tmap[x.time.toFixed(3)] = x.text; });
    // 歌词偏移条（#7，2026-11-20）
    const off = lyricOffOf(S.queue[S.currentIndex]);
    const offBar = '<div class="lyric-offbar" style="display:flex;align-items:center;gap:8px;padding:4px 6px;font-size:11px;color:var(--muted);">' +
      '<span>歌词偏移 ' + (off > 0 ? '+' : '') + off + 's</span>' +
      '<button class="lyric-offbtn" data-d="-0.5" style="cursor:pointer;background:none;border:1px solid var(--border);border-radius:6px;padding:1px 6px;font-size:11px">-0.5s</button>' +
      '<button class="lyric-offbtn" data-d="0.5" style="cursor:pointer;background:none;border:1px solid var(--border);border-radius:6px;padding:1px 6px;font-size:11px">+0.5s</button>' +
      (off !== 0 ? '<button class="lyric-offbtn" data-d="0" style="cursor:pointer;background:none;border:1px solid var(--border);border-radius:6px;padding:1px 6px;font-size:11px">重置</button>' : '') +
      '</div>';
    lyricPanel.innerHTML = offBar + lyricLines.map((l, i) =>
      `<div class="lyric-line${l.time >= 0 ? ' seek' : ''}" data-i="${i}" ${l.time >= 0 ? `data-t="${l.time.toFixed(3)}"` : ''} title="${l.time >= 0 ? '点击跳转到这里' : ''}">${l.time < 0 ? `<span class="lyric-meta">${esc(l.text)}</span>` : esc(l.text) + (tmap[l.time.toFixed(3)] ? `<div class="lyric-trans">${esc(tmap[l.time.toFixed(3)])}</div>` : '')}</div>`
    ).join('');
    lyricPanel.classList.add('show');
    // 切歌后定位到当前句（不管是否暂停），不再每次从顶部开始
    const ct = audio.currentTime + off;   // 含歌词偏移（#7）
    let i0 = 0;
    for (let i = lyricLines.length - 1; i >= 0; i--) { if (lyricLines[i].time >= 0 && lyricLines[i].time <= ct) { i0 = i; break; } }
    const el0 = lyricPanel.querySelector(`.lyric-line[data-i="${i0}"]`);
    if (el0) el0.scrollIntoView({ block: 'center' });
    highlightLyric();
    if (lyricFullOn) renderLyricFull();   // 全屏歌词同步（2026-11-21）
  }

  let lastLyricIdx = -1;
  // 推送当前歌词行到桌面歌词窗口（2026-12-13）
  function pushDesktopLyric(idx) {
    if (!isDesktop || !window.desktop.lyricLine) return;
    const l = lyricLines[idx];
    if (!l) return;
    let trans = '';
    if (l.time >= 0) {
      const key = l.time.toFixed(3);
      for (const x of lyricTrans) { if (x.time >= 0 && x.time.toFixed(3) === key) { trans = x.text; break; } }
    }
    const cur = S.queue[S.currentIndex];
    try {
      window.desktop.lyricLine({
        text: l.text || '',
        trans: trans,
        title: cur ? (cur.trackName || '') : '',
        artist: cur ? (cur.artistName || '') : '',
      });
    } catch {}
  }
  function highlightLyric() {
    if ((lyricShow || desktopLyricOn) && lyricLines.length && !audio.paused) {
      const cur = audio.currentTime + lyricOffOf(S.queue[S.currentIndex]);   // 含歌词偏移（#7）
      let idx = -1;
      for (let i = 0; i < lyricLines.length; i++) {
        const tt = lyricLines[i].time;
        if (tt >= 0 && tt <= cur) idx = i;
      }
      if (idx >= 0 && idx !== lastLyricIdx) {
        lastLyricIdx = idx;
        if (lyricShow) {
          lyricPanel.querySelectorAll('.lyric-line').forEach(el => el.classList.remove('cur'));
          const el = lyricPanel.querySelector(`.lyric-line[data-i="${idx}"]`);
          if (el) { el.classList.add('cur'); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
        }
        if (desktopLyricOn) pushDesktopLyric(idx);
      }
    }
    if (lyricFullOn) highlightLyricFull();   // 全屏歌词同步（2026-11-21）
  }

  // 点击歌词行，跳转到该句起点（暂停中也允许点，点了自动起播）
  lyricPanel.addEventListener('click', (e) => {
    // 歌词偏移按钮（#7，2026-11-20）
    const offBtn = e.target.closest('.lyric-offbtn');
    if (offBtn) {
      const d = parseFloat(offBtn.dataset.d);
      if (!isFinite(d)) return;
      if (d === 0) {
        const t = S.queue[S.currentIndex];
        if (t) {
          delete S.lyricOff[tid(t)];
          try { localStorage.setItem('mh_lyroff', JSON.stringify(S.lyricOff)); } catch {}
          lastLyricIdx = -1;
          renderLyric();
        }
      } else setLyricOff(d);
      return;
    }
    const el = e.target.closest('.lyric-line.seek');
    if (!el || !audio.src) return;
    const t = parseFloat(el.dataset.t);
    if (!isFinite(t) || t < 0) return;
    audio.currentTime = t;
    lastLyricIdx = -1;   // 强制重新高亮
    highlightLyric();
    if (audio.paused) audio.play().catch(() => {});
  });

  $('#lyricToggle').onclick = () => {
    lyricShow = !lyricShow;
    lastLyricIdx = -1;
    $('#lyricToggle').classList.toggle('on', lyricShow);
    if (S.currentIndex >= 0) loadLyric(S.queue[S.currentIndex]);
    else renderLyric();
  };

  /* ---------- 全屏歌词（2026-11-21） ---------- */
  const lyricFullEl = $('#lyricFull');
  const lyricFullBody = $('#lyricFullBody');
  const lyricFullTitle = $('#lyricFullTitle');
  let lyricFullOn = false;
  let lastLyricFullIdx = -1;

  function renderLyricFull() {
    if (!lyricFullOn) return;
    const t = S.queue[S.currentIndex];
    lyricFullTitle.textContent = t ? (t.trackName || '') : '';
    $('#lfArtist').textContent = t && t.artistName ? t.artistName : '';
    // 沉浸式背景：模糊封面 + 缓慢漂移（2026-11-23）
    const covFull = t ? (t.artworkUrl100 ? art(t) : coverOf(t).replace('100x100', '600x600')) : '';
    if (covFull) {
      $('#lfCover').src = covFull; $('#lfCover').style.display = 'block';
      $('#lfBg').classList.add('has-art'); $('#lfBg').style.setProperty('--lf-art', `url("${covFull}")`);
      lfLoadPalette(covFull);   // 换曲即跟随封面换色（不等行 tick）
    } else {
      $('#lfCover').style.display = 'none'; $('#lfBg').classList.remove('has-art');
    }
    if (!lyricLines.length) {
      lyricFullBody.innerHTML = '<div class="lyric-full-empty"><span class="big">🖤</span>这首歌暂无歌词<br><small style="opacity:.6">可退出全屏继续收听，或搜索现场版歌词</small><br><button class="ls-btn" id="lyricSearchBtn">🔍 搜索歌词</button></div>';
      return;
    }
    const tmap = {};   // 翻译对齐（同小面板逻辑）
    lyricTrans.forEach(x => { if (x.time >= 0) tmap[x.time.toFixed(3)] = x.text; });
    lyricFullBody.innerHTML = lyricLines.map((l, i) =>
      `<div class="lyric-line${l.time >= 0 ? ' seek' : ''}" data-i="${i}" ${l.time >= 0 ? `data-t="${l.time.toFixed(3)}"` : ''} title="${l.time >= 0 ? '点击跳转到这里' : ''}">${l.time < 0 ? `<span class="lyric-meta">${esc(l.text)}</span>` : `<span class="lyric-main">${[...l.text].map(c => `<span class="ch">${esc(c)}</span>`).join('')}</span>` + (tmap[l.time.toFixed(3)] ? `<div class="lyric-trans">${esc(tmap[l.time.toFixed(3)])}</div>` : '')}</div>`   // 字符 span 化=逐字点唱（2026-12-20）
    ).join('');
    // 定位到当前句（含歌词偏移）
    const off = t ? lyricOffOf(t) : 0;
    const ct = audio.currentTime + off;
    let i0 = 0;
    for (let i = lyricLines.length - 1; i >= 0; i--) { if (lyricLines[i].time >= 0 && lyricLines[i].time <= ct) { i0 = i; break; } }
    const el0 = lyricFullBody.querySelector(`.lyric-line[data-i="${i0}"]`);
    if (el0) el0.scrollIntoView({ block: 'center' });
    highlightLyricFull();
  }

  function highlightLyricFull() {
    if (!lyricFullOn || !lyricLines.length) return;
    const cur = audio.currentTime + lyricOffOf(S.queue[S.currentIndex] || {});   // 含歌词偏移（#7）
    let idx = -1;
    for (let i = 0; i < lyricLines.length; i++) {
      const tt = lyricLines[i].time;
      if (tt >= 0 && tt <= cur) idx = i;
    }
    if (idx < 0) return;
    // 同 idx 但 DOM 里没有 .cur（换曲/换歌词重建过 DOM）也要强制重高亮，否则空感到下一句（2026-12-25 审计）
    if (idx === lastLyricFullIdx && lyricFullBody.querySelector('.lyric-line.cur')) return;
    if (lfMode === 'normal') {   // 间奏空行不抢高亮：保持上一句（2026-12-20）
      const elT = lyricFullBody.querySelector(`.lyric-line[data-i="${idx}"]`);
      if (elT && !(elT.textContent || '').trim()) return;
    }
    lastLyricFullIdx = idx;
    lyricFullBody.querySelectorAll('.lyric-line').forEach(el => {
      el.classList.remove('cur');
      el.querySelectorAll('.ch.lit').forEach(s => s.classList.remove('lit'));   // 换行清点亮（2026-12-20）
      const d = Math.abs(parseInt(el.dataset.i, 10) - idx);
      if (d > 0) { if (lfMode === 'normal') el.style.opacity = ''; else el.style.opacity = String(Math.max(0.12, 0.45 - (d - 1) * 0.1)); }   // 正常模式暗显靠 CSS 色值，inline opacity 会再乘一层变太暗（2026-12-20）
    });
    const el = lyricFullBody.querySelector(`.lyric-line[data-i="${idx}"]`);
    if (el) { el.classList.add('cur'); el.style.opacity = '1';
      if (lfMode === 'normal') {   // 正常模式：offsetTop 公式平滑居中（对齐视口中心）+ 回中兜底（后续滚动会盖掉一次落点，2026-12-20）
        const br = lyricFullBody.getBoundingClientRect();
        const top = el.offsetTop + el.offsetHeight / 2 - (window.innerHeight * 0.56 - br.top);   // 56% 屏高（2026-12-20 用户定标）
        lyricFullBody.scrollTo({ top, behavior: 'smooth' });
        setTimeout(lfCenterCur, 500); setTimeout(lfCenterCur, 900);
      } else el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      lfSetLine(el); }   // 粒子从该行发出（2026-11-24）
  }

  /* 逐字点唱（2026-12-20）：行内字符按行间隔插值时间轴，唱到哪亮到哪；两模式通用 */
  function lfKaraokeTick() {
    if (!lyricFullOn) return;
    const cur = lyricFullBody.querySelector('.lyric-line.cur');
    if (!cur) return;
    const t0 = parseFloat(cur.dataset.t || '');
    if (!(t0 >= 0)) return;
    let t1 = t0 + 8;
    for (let i = parseInt(cur.dataset.i, 10) + 1; i < lyricLines.length; i++) { if (lyricLines[i].time >= 0) { t1 = lyricLines[i].time; break; } }
    const span = Math.max(0.8, t1 - t0);
    const ct = audio.currentTime + lyricOffOf(S.queue[S.currentIndex] || {});
    const chs = cur.querySelectorAll('.ch');
    const n = chs.length;
    if (!n) return;
    const lit = Math.max(0, Math.min(n, Math.floor(n * (ct - t0) / span)));
    for (let j = 0; j < n; j++) chs[j].classList.toggle('lit', j < lit);
  }
  setInterval(lfKaraokeTick, 120);

  function openLyricFull() {
    lyricFullOn = true;
    lyricFullEl.classList.add('show');
    $('#lyricFullBtn').classList.add('on');
    applyLfMode();   // 打开即应用模式（2026-12-20 两种歌词）
    // 底栏按钮初始态与播放状态同步（2026-11-23）
    $('#lfPlay').classList.toggle('paused', audio.paused);
    $('#lfCover').classList.toggle('spinning', !audio.paused);
    lfParticlesStart();   // 歌词粒子：从当前高亮行发出（系统减弱动效时自动跳过）
    const t = S.queue[S.currentIndex];
    if (t && !lyricLines.length) loadLyric(t, t._fallbackId, t._fallbackSrc);   // 还没加载过就先拉歌词（完成后 renderLyric→renderLyricFull 自动同步）
    renderLyricFull();
  }
  function closeLyricFull() {
    lyricFullOn = false;
    lfParticlesStop();   // 停止并清空粒子动画（释放 rAF）
    lastLyricFullIdx = -1;
    lyricFullEl.classList.remove('show');
    $('#lyricFullBtn').classList.remove('on');
    lyricFullBody.innerHTML = '';
  }

  $('#lyricFullBtn').onclick = () => lyricFullOn ? closeLyricFull() : openLyricFull();
  $('#lyricFullClose').onclick = closeLyricFull;
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (STAGE_MODE) { if (window.desktop && window.desktop.stageClose) window.desktop.stageClose(); return; }   // 舞台窗 Esc=关窗回主窗（无边框+skipTaskbar 没有别的关闭途径，2026-12-20 审片）
    // 弹窗优先于全屏歌词（2026-12-16；报告弹窗 2026-12-18 置顶）
    const _rptDlg = $('#rptDlg');
    if (_rptDlg && _rptDlg.classList.contains('show')) { _rptDlg.classList.remove('show'); return; }
    const _twDlg = document.getElementById('tagDlg');
    if (_twDlg) { _twDlg.remove(); return; }
    const _lsDlg = $('#lyricSearchDlg');
    if (_lsDlg && _lsDlg.classList.contains('show')) { _lsDlg.classList.remove('show'); return; }
    const _cdDlg = $('#cardDlg');
    if (_cdDlg && _cdDlg.classList.contains('show')) { _cdDlg.classList.remove('show'); return; }
    if (lyricFullOn) closeLyricFull();
  });

  /* ---------- 全屏歌词字号（2026-12-16）：Aa 循环 4 档，localStorage 持久化 ---------- */
  const LFS_STEPS = [1, 1.25, 1.5, 0.85];
  const LFS_NAMES = ['标准', '大', '特大', '小'];
  let lfsIdx = 0;
  try { const v = parseFloat(localStorage.getItem('mh_lfs')); const ix = LFS_STEPS.indexOf(v); if (ix >= 0) lfsIdx = ix; } catch {}
  function applyLfs() {
    document.documentElement.style.setProperty('--lfs', String(LFS_STEPS[lfsIdx]));
  }
  applyLfs();
  $('#lfFontBtn').onclick = () => {
    lfsIdx = (lfsIdx + 1) % LFS_STEPS.length;
    try { localStorage.setItem('mh_lfs', String(LFS_STEPS[lfsIdx])); } catch {}
    applyLfs();
    toast('歌词字号：' + LFS_NAMES[lfsIdx]);
  };
  $('#lfStageBtn').onclick = () => { if (window.desktop && window.desktop.stageOpen) window.desktop.stageOpen(); };
  $('#lfModeBtn').onclick = () => {
    lfMode = lfMode === 'normal' ? 'particle' : 'normal';
    try { localStorage.setItem('mhLfMode', lfMode); } catch {}
    applyLfMode();
    toast(lfMode === 'normal' ? '歌词：正常（多行滚动）' : '歌词：粒子重组');
  };

  /* ---------- 歌词搜索（2026-12-16）：按「歌名 + 歌手」搜索，结果应用到当前曲目并缓存 ---------- */
  function openLyricSearch() {
    const t = S.queue[S.currentIndex];
    if (!t) { toast('先播放一首歌再搜歌词', 'err'); return; }
    const dlg = $('#lyricSearchDlg');
    $('#lsTitle').textContent = '🔍 搜索歌词';
    $('#lsSub').textContent = '当前：' + (t.trackName || '') + ' · ' + (t.artistName || '');
    $('#lsList').innerHTML = '<div class="ls-loading">搜索中…</div>';
    dlg.classList.add('show');
    const q = [t.trackName, t.artistName].filter(x => x && String(x).trim()).join(' ').trim();
    window.desktop.netSearch(q, 1, 15).then(res => {
      const list = ((res && res.tracks) || []).filter(x => x && x.onlineId).slice(0, 10);
      if (!list.length) { $('#lsList').innerHTML = '<div class="ls-loading">没搜到相关歌曲</div>'; return; }
      $('#lsList').innerHTML = list.map((x, i) =>
        `<div class="ls-row" data-i="${i}"><div class="ls-row-t"><b>${esc(x.trackName)}</b><span>${esc(x.artistName)}</span></div><div class="ls-row-a">${esc(x.collectionName || '')}</div><div class="ls-row-go">应用</div></div>`
      ).join('');
      $('#lsList').querySelectorAll('.ls-row').forEach(el => {
        el.onclick = () => applySearchedLyric(list[+el.dataset.i]);
      });
    }).catch(() => { $('#lsList').innerHTML = '<div class="ls-loading">搜索失败，请重试</div>'; });
  }
  async function applySearchedLyric(x) {
    if (!x || !x.onlineId) return;
    $('#lsList').innerHTML = '<div class="ls-loading">拉取歌词中…</div>';
    try {
      const [l, tr] = await Promise.all([
        window.desktop.netLyric(x.onlineId),
        window.desktop.netTlyric ? window.desktop.netTlyric(x.onlineId) : Promise.resolve(null),
      ]);
      if (!l) { $('#lsList').innerHTML = '<div class="ls-loading">这首也没拉到歌词，换一首试试</div>'; return; }
      const t = S.queue[S.currentIndex];
      if (t) lyricCacheSet(t, { lrc: l, tlyric: tr || '' });   // 缓存：下次播放直接命中
      lyricLines = parseLrc(l);
      lyricTrans = tr ? parseLrc(tr) : [];
      lastLyricIdx = -1;
      renderLyric();   // 小面板 + 全屏歌词同步
      $('#lyricSearchDlg').classList.remove('show');
      toast('✅ 歌词已应用：' + (x.trackName || ''));
    } catch (e) {
      $('#lsList').innerHTML = '<div class="ls-loading">歌词拉取失败，请重试</div>';
    }
  }
  $('#lfSearchBtn').onclick = openLyricSearch;
  $('#lsClose').onclick = () => $('#lyricSearchDlg').classList.remove('show');
  $('#lyricSearchDlg').addEventListener('click', (e) => { if (e.target === $('#lyricSearchDlg')) $('#lyricSearchDlg').classList.remove('show'); });
  // 空状态「搜索歌词」按钮（innerHTML 每次重建 → 事件委托）
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('#lyricSearchBtn')) openLyricSearch(); });
  /* ---------- 歌词卡片（2026-12-16）：封面 + 当前歌词句 + 歌名 → 900×500 PNG ----------
     封面经主进程 net:image 代理（canvas 跨域污染）；无封面画占位渐变，绝不阻塞出图。 */
  function currentLyricText() {
    if (!lyricLines.length) return '';
    let idx = lastLyricIdx;
    if (idx < 0 || !lyricLines[idx] || lyricLines[idx].time < 0) {
      const cur = audio.currentTime + lyricOffOf(S.queue[S.currentIndex]);
      idx = -1;
      for (let i = 0; i < lyricLines.length; i++) { const tt = lyricLines[i].time; if (tt >= 0 && tt <= cur) idx = i; }
    }
    const l = lyricLines[idx >= 0 ? idx : 0];
    return (l && l.text) || '';
  }
  function wrapCanvasText(g, text, maxW) {
    const out = []; let cur = '';
    for (const ch of String(text)) {
      if (cur && g.measureText(cur + ch).width > maxW) { out.push(cur); cur = ch; }
      else cur += ch;
    }
    if (cur) out.push(cur);
    return out;
  }
  let _cardDataUrl = '';
  let _cardCtx = null;   // { coverImg, line, t, accent }——模板切换只重绘不重拉封面（2026-12-18）
  let _cardStyle = 'neon';
  try { const _cs = localStorage.getItem('mh_card_style'); if (_cs === 'clean' || _cs === 'grad' || _cs === 'neon') _cardStyle = _cs; } catch {}
  function markTplBtns() {
    document.querySelectorAll('#cardTplRow .cd-tpl-btn').forEach(x => x.classList.toggle('on', x.dataset.st === _cardStyle));
  }
  function showCardPreview(dataUrl) {
    _cardDataUrl = dataUrl;
    $('#cardImg').src = dataUrl;
    markTplBtns();
    $('#cardDlg').classList.add('show');
  }
  // 按当前模板绘制卡片（neon=深色光晕 / clean=浅色简洁 / grad=accent 渐变），900×500（2026-12-18 模板化）
  function drawCardTo() {
    if (!_cardCtx) return '';
    const { coverImg, line, t, accent } = _cardCtx;
    const clean = _cardStyle === 'clean', grad = _cardStyle === 'grad';
    const cv = document.createElement('canvas'); cv.width = 900; cv.height = 500;
    const g = cv.getContext('2d');
    // 背景
    if (clean) {
      g.fillStyle = '#f6f7f9'; g.fillRect(0, 0, 900, 500);
      const glow = g.createRadialGradient(780, 60, 20, 780, 60, 460);
      glow.addColorStop(0, accent + '14'); glow.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = glow; g.fillRect(0, 0, 900, 500);
    } else if (grad) {
      const bg = g.createLinearGradient(0, 0, 900, 500);
      bg.addColorStop(0, accent); bg.addColorStop(1, '#12101f');
      g.fillStyle = bg; g.fillRect(0, 0, 900, 500);
      const glow = g.createRadialGradient(780, 60, 20, 780, 60, 460);
      glow.addColorStop(0, 'rgba(255,255,255,.28)'); glow.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = glow; g.fillRect(0, 0, 900, 500);
    } else {
      const bg = g.createLinearGradient(0, 0, 900, 500);
      bg.addColorStop(0, '#151226'); bg.addColorStop(1, '#0a0a12');
      g.fillStyle = bg; g.fillRect(0, 0, 900, 500);
      const glow = g.createRadialGradient(780, 60, 20, 780, 60, 460);
      glow.addColorStop(0, accent + '2e'); glow.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = glow; g.fillRect(0, 0, 900, 500);
    }
    // 左侧封面 350×350 圆角（cover-fit 裁切；无封面画占位）
    const CX = 50, CY = 75, CS = 350, CR = 24;
    g.save();
    g.beginPath();
    if (g.roundRect) g.roundRect(CX, CY, CS, CS, CR); else g.rect(CX, CY, CS, CS);
    g.clip();
    if (coverImg) {
      const ir = coverImg.width / coverImg.height;
      let sw = coverImg.width, sh = coverImg.height, sx = 0, sy = 0;
      if (ir > 1) { sw = coverImg.height; sx = (coverImg.width - sw) / 2; } else { sh = coverImg.width; sy = (coverImg.height - sh) / 2; }
      g.drawImage(coverImg, sx, sy, sw, sh, CX, CY, CS, CS);
    } else {
      const pg = g.createLinearGradient(CX, CY, CX + CS, CY + CS);
      if (clean) { pg.addColorStop(0, '#e8e9ee'); pg.addColorStop(1, '#d8dade'); }
      else { pg.addColorStop(0, '#232038'); pg.addColorStop(1, '#141221'); }
      g.fillStyle = pg; g.fillRect(CX, CY, CS, CS);
      g.fillStyle = clean ? 'rgba(0,0,0,.18)' : 'rgba(255,255,255,.25)'; g.font = '120px serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('♪', CX + CS / 2, CY + CS / 2);
    }
    g.restore();
    g.strokeStyle = clean ? 'rgba(0,0,0,.10)' : 'rgba(255,255,255,.12)'; g.lineWidth = 1;
    g.beginPath();
    if (g.roundRect) g.roundRect(CX + .5, CY + .5, CS - 1, CS - 1, CR); else g.rect(CX, CY, CS, CS);
    g.stroke();
    // 右侧：accent 短条 + 歌词句（自动缩字号，最多 3 行）+ 歌名·歌手 + 水印
    const TX = 448, TW = 900 - TX - 50;
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.fillStyle = accent; g.fillRect(TX, 118, 44, 5);
    let fs = 46;
    g.font = `800 ${fs}px "Microsoft YaHei", sans-serif`;
    let lines = wrapCanvasText(g, line, TW);
    while (lines.length > 3 && fs > 24) { fs -= 4; g.font = `800 ${fs}px "Microsoft YaHei", sans-serif`; lines = wrapCanvasText(g, line, TW); }
    g.fillStyle = clean ? '#1a1a22' : '#fff';
    if (!clean) { g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = 12; g.shadowOffsetY = 3; }
    let ty = 180;
    for (const ln of lines.slice(0, 3)) { g.fillText(ln, TX, ty); ty += Math.round(fs * 1.42); }
    g.shadowColor = 'transparent'; g.shadowBlur = 0; g.shadowOffsetY = 0;
    const meta = '《' + (t.trackName || '') + '》 · ' + (t.artistName || '');
    let mfs = 20; g.font = `${mfs}px "Microsoft YaHei", sans-serif`;
    while (g.measureText(meta).width > TW && mfs > 13) { mfs -= 1; g.font = `${mfs}px "Microsoft YaHei", sans-serif`; }
    g.fillStyle = clean ? 'rgba(0,0,0,.55)' : 'rgba(255,255,255,.6)';
    g.fillText(meta, TX, 420);
    g.font = '13px "Microsoft YaHei", sans-serif'; g.fillStyle = clean ? 'rgba(0,0,0,.30)' : 'rgba(255,255,255,.28)'; g.textAlign = 'right';
    g.fillText('音集 MusicHub', 860, 462);
    return cv.toDataURL('image/png');
  }
  async function makeLyricCard() {
    const t = S.queue[S.currentIndex];
    if (!t) { toast('先播放一首歌再生成卡片', 'err'); return; }
    const btn = $('#lfCardBtn'); btn.disabled = true;
    try {
      // 封面：主进程代理拉取转 dataURL；失败/无封面走占位，绝不阻塞出图
      let coverImg = null;
      const covUrl = t.artworkUrl100 ? art(t) : coverOf(t);
      const cov600 = covUrl ? String(covUrl).replace('100x100', '600x600') : '';
      if (cov600 && window.desktop.netImage) {
        try {
          const durl = await window.desktop.netImage(cov600);
          if (durl) coverImg = await new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = durl; });
        } catch {}
      }
      const line = currentLyricText() || t.trackName || '♪';
      let accent = (getComputedStyle(document.documentElement).getPropertyValue('--accent') || '').trim();
      if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(accent)) accent = '#ff006e';
      _cardCtx = { coverImg, line, t, accent };
      showCardPreview(drawCardTo());
    } catch (e) {
      console.log('[card] make failed:', e && e.message);
      toast('卡片生成失败', 'err');
    } finally { btn.disabled = false; }
  }
  $('#lfCardBtn').onclick = makeLyricCard;
  // 模板切换（2026-12-18）：弹窗内按钮 → 只重绘 canvas，不重拉封面
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('.cd-tpl-btn');
    if (!b || !b.dataset.st) return;
    _cardStyle = b.dataset.st;
    try { localStorage.setItem('mh_card_style', _cardStyle); } catch {}
    markTplBtns();
    if (_cardCtx) { const durl = drawCardTo(); if (durl) { _cardDataUrl = durl; $('#cardImg').src = durl; } }
  });
  $('#cardCloseBtn').onclick = () => $('#cardDlg').classList.remove('show');
  $('#cardDlg').addEventListener('click', (e) => { if (e.target === $('#cardDlg')) $('#cardDlg').classList.remove('show'); });
  $('#cardSaveBtn').onclick = async () => {
    if (!_cardDataUrl) return;
    const btn = $('#cardSaveBtn'); btn.disabled = true;
    try {
      const r = await window.desktop.cardSave(_cardDataUrl, 'MusicHub歌词卡片');
      if (r && r.ok) { toast('💾 已保存：' + r.path); $('#cardDlg').classList.remove('show'); }
      else if (r && r.err) toast('保存失败：' + r.err, 'err');
    } finally { btn.disabled = false; }
  };
  /* ---------- 听歌报告（2026-12-18）：mh_daily 聚合 → 750×1680 分享长图（本周/过去一年） ---------- */
  function rptAggregate(range) {
    const db = mhDailyGet();
    const days = range === 'year' ? 365 : 7;
    const now = new Date();
    const start = new Date(now.getTime() - (days - 1) * 86400000);
    const out = { plays: 0, secs: 0, artists: {}, tracks: {}, hours: Array(24).fill(0), heatMax: 0, rangeLabel: dayStr(start) + ' ~ ' + dayStr(now) };
    for (let k = 0; k < days; k++) {
      const key = dayStr(new Date(start.getTime() + k * 86400000));
      const rec = db[key];
      if (!rec) continue;
      out.plays += rec.plays || 0;
      out.secs += rec.secs || 0;
      out.heatMax = Math.max(out.heatMax, rec.plays || 0);
      (rec.hours || []).forEach((v, h) => { if (h >= 0 && h < 24) out.hours[h] += v || 0; });
      for (const n in (rec.artists || {})) out.artists[n] = (out.artists[n] || 0) + rec.artists[n];
      for (const n in (rec.tracks || {})) out.tracks[n] = (out.tracks[n] || 0) + rec.tracks[n];
    }
    return out;
  }
  function rptTop(obj, n) { return Object.entries(obj).sort((a, b) => b[1] - a[1]).slice(0, n); }
  function rptDur(secs) {
    const h = Math.floor(secs / 3600), m = Math.round((secs % 3600) / 60);
    return h > 0 ? h + ' 小时 ' + m + ' 分' : (m > 0 ? m + ' 分钟' : '不足 1 分钟');
  }
  let _rptDataUrl = '', _rptRange = 'week';
  function drawReport(range) {
    const A = rptAggregate(range);
    let accent = (getComputedStyle(document.documentElement).getPropertyValue('--accent') || '').trim();
    if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(accent)) accent = '#ff006e';
    const hex2 = (a) => accent + Math.max(0, Math.min(255, Math.round(a * 255))).toString(16).padStart(2, '0');
    const F = (w, sz) => w + ' ' + sz + 'px "Microsoft YaHei", sans-serif';
    const W = 750, H = 1680;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    // 背景：深色渐变 + 双 accent 光晕（与歌词卡片同世界观）
    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#151226'); bg.addColorStop(1, '#0a0a12');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    const glow = g.createRadialGradient(650, 90, 20, 650, 90, 520);
    glow.addColorStop(0, hex2(0.22)); glow.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = glow; g.fillRect(0, 0, W, H);
    const glow2 = g.createRadialGradient(80, 1560, 20, 80, 1560, 480);
    glow2.addColorStop(0, hex2(0.10)); glow2.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = glow2; g.fillRect(0, 0, W, H);
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    // 标题区
    g.fillStyle = '#fff'; g.font = F(900, 46);
    g.fillText('🎵 听歌报告', 60, 112);
    g.fillStyle = 'rgba(255,255,255,.5)'; g.font = F(400, 20);
    g.fillText((range === 'year' ? '过去一年' : '本周') + ' · ' + A.rangeLabel, 60, 150);
    g.fillStyle = accent; g.fillRect(60, 172, 64, 6);
    if (A.plays === 0) {
      g.fillStyle = 'rgba(255,255,255,.45)'; g.font = F(400, 26); g.textAlign = 'center';
      g.fillText('这个时间段还没有听歌记录', W / 2, 700);
      g.fillText('播放几首歌、听满 30 秒，就会开始积累数据', W / 2, 745);
      g.textAlign = 'left';
    } else {
      // 大数字：播放首数 / 累计时长
      g.fillStyle = accent; g.font = F(900, 66);
      g.fillText(String(A.plays), 60, 300);
      g.fillStyle = 'rgba(255,255,255,.4)'; g.font = F(400, 19);
      g.fillText('首播放（听满 30 秒计一次）', 60, 334);
      g.fillStyle = '#fff'; g.font = F(900, 46);
      g.fillText(rptDur(A.secs), 330, 296);
      g.fillStyle = 'rgba(255,255,255,.4)'; g.font = F(400, 19);
      g.fillText('累计收听时长', 330, 334);
      // TOP3 歌手（accent 横条 ∝ 次数）
      let y = 420;
      g.fillStyle = '#fff'; g.font = F(700, 26);
      g.fillText('🎤 常听歌手', 60, y); y += 26;
      const arts = rptTop(A.artists, 3);
      const aMax = arts.length ? arts[0][1] : 1;
      arts.forEach((ent, i) => {
        y += 52;
        const bw = Math.max(40, Math.round((W - 320) * ent[1] / aMax));
        g.fillStyle = hex2(0.16);
        g.beginPath();
        if (g.roundRect) g.roundRect(60, y - 28, bw, 40, 10); else g.rect(60, y - 28, bw, 40);
        g.fill();
        g.fillStyle = hex2(0.9); g.font = F(900, 22);
        g.fillText(String(i + 1), 76, y);
        g.fillStyle = '#fff'; g.font = F(700, 23);
        let nm = ent[0];
        while (g.measureText(nm).width > W - 460 && nm.length > 4) nm = nm.slice(0, -2) + '…';
        g.fillText(nm, 110, y);
        g.fillStyle = 'rgba(255,255,255,.55)'; g.font = F(400, 20); g.textAlign = 'right';
        g.fillText(ent[1] + ' 首', W - 60, y); g.textAlign = 'left';
      });
      y += 76;
      // TOP5 歌曲
      g.fillStyle = '#fff'; g.font = F(700, 26);
      g.fillText('🎧 最常听的歌', 60, y); y += 20;
      const tks = rptTop(A.tracks, 5);
      tks.forEach((ent, i) => {
        y += 50;
        g.fillStyle = hex2(0.85); g.font = F(900, 21);
        g.fillText(String(i + 1).padStart(2, '0'), 60, y);
        g.fillStyle = 'rgba(255,255,255,.92)'; g.font = F(400, 22);
        let nm = ent[0];
        while (g.measureText(nm).width > W - 220 && nm.length > 4) nm = nm.slice(0, -2) + '…';
        g.fillText(nm, 110, y);
        g.fillStyle = 'rgba(255,255,255,.5)'; g.font = F(400, 19); g.textAlign = 'right';
        g.fillText(ent[1] + ' 次', W - 60, y); g.textAlign = 'left';
      });
      y += 74;
      // 时段分布（24 柱，高峰高亮）
      g.fillStyle = '#fff'; g.font = F(700, 26);
      g.fillText('🕐 时段分布', 60, y); y += 30;
      const hMax = Math.max(1, ...A.hours);
      const chartH = 120, base = y + chartH;
      const bw2 = (W - 120) / 24;
      let peak = 0;
      A.hours.forEach((v, h) => { if (v > A.hours[peak]) peak = h; });
      A.hours.forEach((v, h) => {
        const bh = Math.max(3, Math.round(v / hMax * chartH));
        g.fillStyle = h === peak ? hex2(0.95) : hex2(0.4);
        const x = 60 + h * bw2;
        g.beginPath();
        if (g.roundRect) g.roundRect(x + 2, base - bh, bw2 - 5, bh, 4); else g.rect(x + 2, base - bh, bw2 - 5, bh);
        g.fill();
      });
      g.fillStyle = 'rgba(255,255,255,.4)'; g.font = F(400, 16);
      [0, 6, 12, 18, 23].forEach(h => { g.textAlign = 'center'; g.fillText(h + '时', 60 + h * bw2 + bw2 / 2, base + 26); });
      g.textAlign = 'left';
      g.fillStyle = hex2(0.95); g.font = F(700, 17);
      g.fillText('高峰：' + peak + ':00 - ' + (peak + 1) + ':00', 60, base + 56);
      y = base + 100;
      // 热力图（近 90 天，15×6 格，色深 ∝ 播放次数，格内标数字）
      g.fillStyle = '#fff'; g.font = F(700, 26);
      g.fillText('🔥 近 90 天热力图', 60, y); y += 24;
      const db90 = mhDailyGet();
      const cell = 34, cgap = 7;
      const nowD = new Date();
      for (let k = 89; k >= 0; k--) {
        const idx = 89 - k;
        const d = new Date(nowD.getTime() - k * 86400000);
        const rec = db90[dayStr(d)];
        const pp = rec ? rec.plays || 0 : 0;
        const cx = 60 + (idx % 15) * (cell + cgap);
        const cy = y + Math.floor(idx / 15) * (cell + cgap);
        g.fillStyle = pp > 0 ? hex2(0.18 + 0.82 * Math.min(1, pp / Math.max(1, A.heatMax))) : 'rgba(255,255,255,.06)';
        g.beginPath();
        if (g.roundRect) g.roundRect(cx, cy, cell, cell, 7); else g.rect(cx, cy, cell, cell);
        g.fill();
        if (pp > 0) {
          g.fillStyle = pp / Math.max(1, A.heatMax) > 0.55 ? 'rgba(0,0,0,.75)' : 'rgba(255,255,255,.8)';
          g.font = F(700, 15); g.textAlign = 'center';
          g.fillText(String(pp), cx + cell / 2, cy + cell / 2 + 5);
          g.textAlign = 'left';
        }
      }
      y += 6 * (cell + cgap) + 16;
      g.fillStyle = 'rgba(255,255,255,.4)'; g.font = F(400, 16);
      g.fillText('颜色越深听得越多，格内数字 = 当天播放次数', 60, y);
    }
    // 页脚
    g.fillStyle = 'rgba(255,255,255,.14)'; g.fillRect(60, H - 92, W - 120, 1);
    g.fillStyle = 'rgba(255,255,255,.45)'; g.font = F(700, 19); g.textAlign = 'center';
    g.fillText('音集 MusicHub', W / 2, H - 52);
    g.fillStyle = 'rgba(255,255,255,.28)'; g.font = F(400, 15);
    g.fillText('生成于 ' + dayStr() + ' · 数据来自本机播放记录', W / 2, H - 26);
    g.textAlign = 'left';
    return cv.toDataURL('image/png');
  }
  function openReport(range) {
    _rptRange = range === 'year' ? 'year' : 'week';
    try { _rptDataUrl = drawReport(_rptRange); } catch (e) { console.log('[report] draw failed:', e && e.message); toast('报告生成失败', 'err'); return; }
    $('#rptImg').src = _rptDataUrl;
    document.querySelectorAll('#rptDlg .cd-tpl-btn').forEach(x => x.classList.toggle('on', x.dataset.rg === _rptRange));
    $('#rptDlg').classList.add('show');
    if (!Object.keys(mhDailyGet()).length) toast('📊 听歌统计从今天开始积累——先听几首，明天报告更有料');
  }
  document.querySelectorAll('#rptDlg .cd-tpl-btn').forEach(x => { x.onclick = () => openReport(x.dataset.rg); });
  $('#rptCloseBtn').onclick = () => $('#rptDlg').classList.remove('show');
  $('#rptDlg').addEventListener('click', (e) => { if (e.target === $('#rptDlg')) $('#rptDlg').classList.remove('show'); });
  $('#rptSaveBtn').onclick = async () => {
    if (!_rptDataUrl) return;
    const btn = $('#rptSaveBtn'); btn.disabled = true;
    try {
      const r = await window.desktop.cardSave(_rptDataUrl, 'MusicHub听歌报告');
      if (r && r.ok) { toast('💾 已保存：' + r.path); $('#rptDlg').classList.remove('show'); }
      else if (r && r.err) toast('保存失败：' + r.err, 'err');
    } finally { btn.disabled = false; }
  };
  /* ---------- 标签写回（2026-12-18，阶段②）：本地 MP3 空标签补全 ----------
     只填空不覆盖：title←清洗后的文件名（去前导曲号），album←上级文件夹名；已有标签一律不动。
     写入前主进程自动备份原文件（应用数据 tag-backups 目录）。仅 MP3，其它格式不列出。 ---------- */
  let _tagDlg = null;
  function cleanTitleForTag(name) {
    return String(name || '').replace(/^\s*\d{1,3}\s*[-_.、]\s*/, '').trim();
  }
  function openTagWriteback() {
    if (!S.library.length) { toast('本地库为空——先添加文件夹', 'err'); return; }
    if (typeof window.desktop.rawTags !== 'function') { toast('当前环境不支持标签写回', 'err'); return; }
    const mps = S.library.filter(t => t.path && /\.mp3$/i.test(t.path));
    if (!mps.length) { toast('本地库里没有 MP3 文件（写回暂只支持 MP3）', 'err'); return; }
    if (_tagDlg) { _tagDlg.remove(); _tagDlg = null; }
    _tagDlg = document.createElement('div');
    _tagDlg.className = 'ls-dlg show';
    _tagDlg.id = 'tagDlg';
    _tagDlg.innerHTML = '<div class="cd-box" style="max-width:720px;width:92vw;max-height:84vh;display:flex;flex-direction:column">'
      + '<div style="padding:16px 20px 8px;font-size:15px;font-weight:700">🏷 标签写回 <span id="twCount" style="font-weight:400;font-size:12px;color:var(--muted)"></span></div>'
      + '<div id="twList" style="flex:1;overflow-y:auto;padding:0 20px;min-height:120px"></div>'
      + '<div style="padding:12px 20px 16px;display:flex;gap:10px;align-items:center;border-top:1px solid var(--border)">'
      + '<button class="auth-btn" id="twAll">全选</button>'
      + '<button class="auth-btn primary" id="twGo" style="margin-left:auto">写回</button>'
      + '<button class="auth-btn" id="twClose">关闭</button></div></div>';
    document.body.appendChild(_tagDlg);
    $('#twClose').onclick = () => { _tagDlg.remove(); _tagDlg = null; };
    _tagDlg.addEventListener('click', (e) => { if (e.target === _tagDlg) { _tagDlg.remove(); _tagDlg = null; } });
    const listEl = $('#twList');
    listEl.innerHTML = '<div style="padding:30px;text-align:center;color:var(--muted);font-size:13px">正在读取文件标签…（大库首次读取需几秒）</div>';
    window.desktop.rawTags(mps.map(t => t.path)).then(raw => {
      const rows = [];
      mps.forEach(t => {
        const r = raw[t.path];
        if (!r) return;   // 解析失败跳过
        const newTitle = r.title ? '' : cleanTitleForTag(t.trackName);
        const newAlbum = r.album ? '' : String(t.folder || '').trim();
        if (!newTitle && !newAlbum) return;   // 标签已完整，无需写回
        rows.push({ t, r, newTitle, newAlbum });
      });
      if (!rows.length) {
        listEl.innerHTML = '<div style="padding:30px;text-align:center;color:var(--muted);font-size:13px">🎉 MP3 标签都很完整，无需写回</div>';
        $('#twCount').textContent = '';
        $('#twGo').style.display = 'none';
        $('#twAll').style.display = 'none';
        return;
      }
      $('#twCount').textContent = `已扫描 ${mps.length} 个 MP3，${rows.length} 个有空标签可补全`;
      listEl.innerHTML = rows.map((row, i) => {
        const t = row.t;
        return '<label style="display:flex;gap:10px;align-items:center;padding:8px 4px;border-bottom:1px solid var(--border);font-size:13px;cursor:pointer">'
          + '<input type="checkbox" class="tw-ck" data-i="' + i + '" checked style="accent-color:var(--accent)">'
          + '<div style="flex:1;min-width:0"><div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(t.trackName || '（未知）') + '</div>'
          + '<div style="font-size:11px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(t.path || ' ') + '</div></div>'
          + '<div style="font-size:12px;color:var(--accent);white-space:nowrap;text-align:right">'
          + (row.newTitle ? '标题→' + esc(row.newTitle) : '') + (row.newTitle && row.newAlbum ? '<br>' : '') + (row.newAlbum ? '专辑→' + esc(row.newAlbum) : '')
          + '</div></label>';
      }).join('');
      const updateCount = () => {
        const n = listEl.querySelectorAll('.tw-ck:checked').length;
        $('#twGo').textContent = `写回 ${n} 个文件`;
      };
      listEl.addEventListener('change', updateCount);
      updateCount();
      $('#twAll').onclick = () => { listEl.querySelectorAll('.tw-ck').forEach(c => { c.checked = true; }); updateCount(); };
      let armed = false, armTimer = 0;
      $('#twGo').onclick = async () => {
        const picked = [...listEl.querySelectorAll('.tw-ck:checked')].map(c => rows[+c.dataset.i]).filter(Boolean);
        if (!picked.length) { toast('请勾选要写回的文件', 'err'); return; }
        if (!armed) {
          armed = true;
          $('#twGo').textContent = `确认写回 ${picked.length} 个文件？（原文件先备份）`;
          clearTimeout(armTimer);
          armTimer = setTimeout(() => { armed = false; updateCount(); }, 4000);
          return;
        }
        clearTimeout(armTimer); armed = false;
        const btn = $('#twGo'); btn.disabled = true; btn.textContent = '写回中…';
        try {
          const items = picked.map(row => ({ path: row.t.path, title: row.newTitle || undefined, album: row.newAlbum || undefined }));
          const results = await window.desktop.writeTags(items);
          const okN = (results || []).filter(r => r && r.ok).length;
          const failN = (results || []).length - okN;
          if (okN) toast(`🏷 已写回 ${okN} 个文件` + (failN ? `，${failN} 个失败` : '') + '（原文件备份在应用数据 tag-backups）');
          else toast('写回失败：' + ((results && results[0] && results[0].err) || '未知错误'), 'err');
          if (_tagDlg) { _tagDlg.remove(); _tagDlg = null; }
        } catch (e) {
          toast('写回异常：' + (e && e.message), 'err');
          btn.disabled = false; updateCount();
        }
      };
    }).catch(() => { listEl.innerHTML = '<div style="padding:30px;text-align:center;color:var(--muted);font-size:13px">读取文件标签失败</div>'; });
  }
  // 双击空白处退出（点在歌词行上则不关，避免误触）
  lyricFullEl.addEventListener('dblclick', (e) => { if (e.target.closest('.lyric-line')) return; closeLyricFull(); });
  // 点击歌词行跳转（同小面板逻辑；暂停中也允许，点了自动起播）
  lyricFullBody.addEventListener('click', (e) => {
    const el = e.target.closest('.lyric-line.seek');
    if (!el || !audio.src) return;
    const t = parseFloat(el.dataset.t);
    if (!isFinite(t) || t < 0) return;
    audio.currentTime = t;
    lastLyricIdx = -1; lastLyricFullIdx = -1;   // 强制重新高亮
    highlightLyric();
    if (audio.paused) audio.play().catch(() => {});
  });

  /* ---------- 全屏歌词底栏控制（2026-11-23）---------- */
  $('#lfPrev').onclick = () => step(-1);
  $('#lfNext').onclick = () => step(1);
  $('#lfPlay').onclick = () => togglePlay();
  audioEv('play', () => { $('#lfPlay').classList.remove('paused'); if ($('#lfCover').style.display !== 'none') $('#lfCover').classList.add('spinning'); });
  audioEv('pause', () => { $('#lfPlay').classList.add('paused'); $('#lfCover').classList.remove('spinning'); });

  /* ---------- 全屏歌词粒子 v3：歌词行本身由粒子组成，换句流动重组，颜色从封面取色（2026-12-20）---------- */
  const lfCanvas = document.getElementById('lfParticles');
  const lfCtx = lfCanvas && lfCanvas.getContext ? lfCanvas.getContext('2d') : null;
  const lfNoMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const lfFallbackPal = [[255,94,138],[255,255,255],[255,158,184],[255,214,224]];
  const lfMonoWhite = true;   // 2026-12-20 用户：粒子黑底白字（纯白点阵+纯黑底；封面取色代码保留，改 false 可复开）
  let lfParts = [], lfRaf = null, lfLastTs = 0, lfSrc = null;
  let lfAnchor = { x: 0, y: 0 }, lfTrans = null, lfGlyphOn = false;
  let lfSettledAt = 0, lfRestFadeAt = 0;
  let lfSpecBuf = null, lfSpecFill = '';   // 全屏频谱联动（2026-12-20）
  let lfPalette = null, lfPalSrc = '';

  function lfResize() {
    if (!lfCanvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    lfCanvas.width = Math.round(window.innerWidth * dpr); lfCanvas.height = Math.round(window.innerHeight * dpr);
    if (lfCtx) lfCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // 封面取色：crossOrigin 重试采样主色；失败/画布被污染回退默认粉白系
  function lfLoadPalette(src) {
    if (!src || src === lfPalSrc) return;
    lfPalSrc = src;
    if (lfMonoWhite) { lfPalette = [[255,255,255],[242,242,246],[255,255,255],[214,214,222]]; return; }
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = c.height = 48;
        const g = c.getContext('2d'); g.drawImage(im, 0, 0, 48, 48);
        const d = g.getImageData(0, 0, 48, 48).data;
        const bk = {};
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i], gg = d[i + 1], b = d[i + 2];
          const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
          if (mx < 60 || (mx - mn) / mx < 0.28) continue;   // 跳过过暗/过灰像素
          const key = (r >> 5) + ',' + (gg >> 5) + ',' + (b >> 5);
          const o = bk[key] || (bk[key] = { n: 0, r: 0, g: 0, b: 0 });
          o.n++; o.r += r; o.g += gg; o.b += b;
        }
        const top = Object.values(bk).sort((a, b2) => b2.n - a.n).slice(0, 5)
          .map(o => [Math.round(o.r / o.n), Math.round(o.g / o.n), Math.round(o.b / o.n)]);
        // 提艳：饱和×1.7+0.12、亮度钳 0.42-0.68 —— 封面派生的鲜明色而非原始暗色
        const boost = ([r, g, b]) => {
          const mx = Math.max(r, g, b) / 255, mn = Math.min(r, g, b) / 255, l = (mx + mn) / 2;
          if (mx === mn) return [r, g, b];
          const d = mx - mn;
          const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
          let h = mx === r / 255 ? ((g - b) / 255 / d + (g < b ? 6 : 0)) : mx === g / 255 ? ((b - r) / 255 / d + 2) : ((r - g) / 255 / d + 4);
          h /= 6;
          const s2 = Math.min(1, s * 1.7 + 0.12), l2 = Math.min(0.68, Math.max(0.42, l * 1.35 + 0.18));
          const c2 = (1 - Math.abs(2 * l2 - 1)) * s2, hh = h * 6, x = c2 * (1 - Math.abs((hh % 2) - 1));
          let r2, g2, b2;
          if (hh < 1) { r2 = c2; g2 = x; b2 = 0; } else if (hh < 2) { r2 = x; g2 = c2; b2 = 0; }
          else if (hh < 3) { r2 = 0; g2 = c2; b2 = x; } else if (hh < 4) { r2 = 0; g2 = x; b2 = c2; }
          else if (hh < 5) { r2 = x; g2 = 0; b2 = c2; } else { r2 = c2; g2 = 0; b2 = x; }
          const m = l2 - c2 / 2;
          return [Math.round((r2 + m) * 255), Math.round((g2 + m) * 255), Math.round((b2 + m) * 255)];
        };
        lfPalette = top.length >= 2 ? top.map(boost) : lfFallbackPal;
      } catch (e) { lfPalette = lfFallbackPal; }
    };
    im.onerror = () => { lfPalette = lfFallbackPal; };
    im.src = src;
  }

  // 字形采样：文字渲染到离屏 canvas 按步进取像素 → 粒子目标点（局部坐标，文字中心为原点）；步长自适应控粒子数
  function lfSample(text, px, weight, family) {
    const oc = document.createElement('canvas');
    const g = oc.getContext('2d');
    g.font = weight + ' ' + px + 'px ' + family;
    const w = Math.ceil(g.measureText(text).width) + 8, h = Math.ceil(px * 1.5);
    oc.width = w; oc.height = h;
    g.font = weight + ' ' + px + 'px ' + family;
    g.textBaseline = 'middle'; g.textAlign = 'left'; g.fillStyle = '#fff';
    g.fillText(text, 4, h / 2);
    const d = g.getImageData(0, 0, w, h).data;
    const cap = window.innerWidth < 640 ? 800 : 3200;
    let n2 = 0;
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) if (d[(y * w + x) * 4 + 3] > 160) n2++;   // 160 阈：剔字形 AA 边缘散点（2026-12-20 锐化）
    // 整数步长逼近目标密度（分数步长会让 Uint8ClampedArray 取到 undefined → 采样全空，2026-12-20 踩坑）
    const step = Math.max(1, Math.round(1.2 * Math.sqrt(Math.max(n2, 1) / cap)));   // 1.2 系数（2026-12-20 用户：字再清楚一些：点密到自连成笔画）
    const pts = [];
    for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) if (d[(y * w + x) * 4 + 3] > 160) pts.push({ x: x - w / 2, y: y - h / 2 });
    return pts;
  }

  // 行锚点：Range 取主歌词文本节点的精确包围盒（不含翻译子行）
  function lfTextRect(el) {
    const main = el && el.querySelector('.lyric-main');   // 字符 span 化后主文本在 .lyric-main 里（2026-12-20 逐字点唱改造遗留回归：firstChild 已不是文本节点，粒子全哑）
    if (main) {
      const rgM = document.createRange(); rgM.selectNodeContents(main);
      const rM = rgM.getBoundingClientRect();
      return (rM.width > 4 && rM.height > 4) ? rM : null;
    }
    const tn = el && el.firstChild;
    if (!tn || tn.nodeType !== 3) return null;
    const rg = document.createRange(); rg.selectNodeContents(tn);
    const r = rg.getBoundingClientRect();
    return (r.width > 4 && r.height > 4) ? r : null;
  }

  // 两种歌词模式（2026-12-20 用户）：particle=粒子重组 / normal=多行滚动页，localStorage 记忆
  let lfMode = 'particle';
  try { if (localStorage.getItem('mhLfMode') === 'normal') lfMode = 'normal'; } catch {}
  // 正常模式当前句居中：offsetTop 标准公式（padding box 自洽，2026-12-20）
  function lfCenterCur() {
    const cur = lyricFullBody.querySelector('.lyric-line.cur');
    if (!cur) return;
    const br = lyricFullBody.getBoundingClientRect();
    // 当前句落到视口垂直中心：scrollport 顶=br.top，目标 scrollport 内坐标=vh/2-br.top（2026-12-20 用户：太往下）
    lyricFullBody.scrollTop = cur.offsetTop + cur.offsetHeight / 2 - (window.innerHeight * 0.56 - br.top);   // 56% 屏高：中线太高、body 中心太低取中（2026-12-20 用户两轮定标）
  }

  function applyLfMode() {
    const normal = lfMode === 'normal';
    lyricFullEl.classList.toggle('lf-normal', normal);
    lyricFullEl.classList.remove('lf-rest-on');
    const cv = document.getElementById('lfParticles');
    if (normal) {
      lyricFullEl.classList.remove('lf-glyph-on'); lfGlyphOn = false;   // 变量同步：切回粒子时 lfGlyphTo 才会补加类
      lfParts.length = 0; lfTrans = null; lfSettledAt = 0; lfRestFadeAt = 0;
      if (cv) cv.style.display = 'none';
    } else {
      if (cv) cv.style.display = '';
      if (lyricFullOn) { const el = lyricFullBody.querySelector('.lyric-line.cur'); if (el) lfSetLine(el); }   // 切回粒子：当前行重新凝聚
    }
    requestAnimationFrame(() => lfCenterCur());   // 模式切换即居中当前句
    setTimeout(lfCenterCur, 300); setTimeout(lfCenterCur, 900); setTimeout(lfCenterCur, 1600);   // open 时 .cur 可能还没挂上：兜底回中
    const btn = document.getElementById('lfModeBtn');
    if (btn) { btn.textContent = normal ? '✦' : '文'; btn.title = normal ? '切换粒子歌词' : '切换正常歌词（多行滚动）'; }
  }

  // 换行钩子（highlightLyricFull 调用）：刷新封面色板 + 触发流动重组
  function lfSetLine(el) {
    if (!el || lfNoMotion || !lfCtx) return;
    const cov = $('#lfCover');
    if (cov && cov.style.display !== 'none' && cov.src) lfLoadPalette(cov.src);
    lfGlyphTo(el);
  }

  // 流动重组：旧粒子按 (y,x) 排序映射到新目标点，从左到右交错延迟 + 飞行横向摆动 = 「流动」感
  function lfGlyphTo(el) {
    if (lfMode === 'normal') return;   // 正常模式不发粒子（2026-12-20）
    const tr = lfTextRect(el);
    if (!tr) return;
    const cs = getComputedStyle(el);
    const text = ((el.querySelector('.lyric-main') || el).textContent || '').trim();   // span 化后取整行文本（2026-12-20）
    if (!text || text.length > 60) return;
    const px = parseFloat(cs.fontSize) || 31;
    // 2026-12-29：删除死变量 lfCur（只写不读，粒子渲染从未消费；$('#lfCur') 是 DOM id 同名巧合）
    let targets = lfSample(text, px, cs.fontWeight || 800, cs.fontFamily || 'sans-serif');
    if (!targets.length) return;
    if (targets.length < 150) {   // 字体未就绪采样漏：最多重试 3 次（原无限 600ms 重试空转，2026-12-20）
      el.__lfRetry = (el.__lfRetry || 0) + 1;
      if (el.__lfRetry <= 3) setTimeout(() => { if (lyricFullOn) lfGlyphTo(el); }, 600);
      return;
    }
    const pal = lfPalette || lfFallbackPal;
    const ax = tr.left + tr.width / 2, ay = tr.top + tr.height / 2;
    lfAnchor = { x: ax, y: ay };
    lfSrc = { x: tr.left, y: tr.top, w: tr.width, h: tr.height };
    const nowMs = performance.now();
    let txMin = 1e9, txMax = -1e9;
    for (const t of targets) { if (t.x < txMin) txMin = t.x; if (t.x > txMax) txMax = t.x; }
    const txSpan = Math.max(1, txMax - txMin);
    // 左入右出（2026-12-20 用户）：新粒子自左侧灌入、左→右按字序点亮；旧粒子右漂淡出、右侧先散
    const cap = window.innerWidth < 640 ? 900 : 4600;
    for (const p of lfParts) {
      if (p.dead) continue;
      p.dead = true; p.t0 = nowMs;
      p.sx = p.x; p.sy = p.y;
      p.fs = (1 - (p.tx - ax - txMin) / txSpan) * 300 + Math.random() * 100;   // 右侧先散
      p.tx = p.tx + 60 + Math.random() * 160; p.ty = p.ty + (Math.random() - 0.5) * 30;   // 出=向右漂
      p.delay = Math.random() * 100; p.dur = 150 + Math.random() * 100;
      p.wob = 3; p.wp = Math.random() * 6.283; p.pc = p.col || pal[0];
    }
    // 槽位保护（2026-12-20 实证 bug）：旧粒子未淡出完占池，长行目标点超出剩余槽位
    // 会让右半拿不到粒子（只左半淡入）——stride 全行均匀抽稀，不缺侧
    const avail = Math.max(800, cap * 2 - lfParts.length);
    const stride = Math.max(1, Math.ceil(targets.length / avail));
    for (let k = 0; k < targets.length; k += stride) {
      const t = targets[k];
      const tx = ax + t.x, ty = ay + t.y;
      const xin = 60 + Math.random() * 180;
      const jy = (Math.random() - 0.5) * 40;
      // 弧线控制点（2026-12-20 用户：更自然）：中点+垂直偏移，直线路径太机械
      const len0 = Math.hypot(xin, jy) || 1, off0 = (Math.random() - 0.5) * 80;
      const cx = tx - xin / 2 + (-jy / len0) * off0, cy = ty + jy / 2 + (xin / len0) * off0;
      const p = { x: tx - xin, y: ty + jy,
        sx: tx - xin, sy: ty + jy, tx: tx, ty: ty, cx: cx, cy: cy,
        r: 1.7 + Math.random() * 1.3, phase: Math.random() * 6.283, tw: 2 + Math.random() * 4,
        dead: false, age: 0, delay: ((tx - ax - txMin) / txSpan) * 350 + Math.random() * 120, dur: 550 + Math.random() * 250,
        wob: 3, wp: Math.random() * 6.283, pc: pal[(Math.random() * pal.length) | 0],
        col: pal[(Math.random() * pal.length) | 0], t0: nowMs, hx: undefined, hy: undefined, fc: 0,
        spin: 0, bulge: 14 };
      p.pc = p.col;
      lfParts.push(p);
    }
    if (lfParts.length > 12000) lfParts.splice(0, lfParts.length - 12000);   // 池硬上限：快换行/搓进度条时旧粒子不落定不清理，无界涨会掉帧（2026-12-25 soak 实测 59 次换行涨到 4.6 万）
    lfTrans = { t0: nowMs, dur: 900 }; lfSettledAt = nowMs / 1000; lfRestFadeAt = 0; lyricFullEl.classList.remove('lf-rest-on');   // 落定度自切换起算：光带扫过+点径胀在聚拢期同步开跑（实测可读性更好）
    if (!lfGlyphOn) { lfGlyphOn = true; lyricFullEl.classList.add('lf-glyph-on'); }
  }

  function lfParticlesStart() {
    if (!lfCtx || lfNoMotion || lfRaf) return;
    lfResize();
    try { eqGraphReady(); } catch {}   // 频谱联动：开全屏即建音图拿 analyser（在线源入图实测有信号不静音，2026-12-20）
    lfLastTs = performance.now();
    const stepFn = (ts) => {
      if (!lyricFullOn) { lfRaf = null; return; }
      const dt = Math.min(0.05, (ts - lfLastTs) / 1000); lfLastTs = ts;
      const k = audio.paused ? 0.35 : 1;   // 暂停时粒子减速但不消失
      const now = ts / 1000;
      // 过渡期重新锚定（smooth scroll 移动行位置）：整体平移跟随
      if (lfTrans) {
        const el = lyricFullBody.querySelector('.lyric-line.cur');
        const tr = el && lfTextRect(el);
        if (tr) {
          const nx = tr.left + tr.width / 2, ny = tr.top + tr.height / 2;
          const dx = nx - lfAnchor.x, dy = ny - lfAnchor.y;
          if (dx || dy) { lfAnchor = { x: nx, y: ny }; for (const q of lfParts) { q.tx += dx; q.ty += dy; q.sx += dx; q.sy += dy; } }
        }
        if (ts - lfTrans.t0 > lfTrans.dur + 400) lfTrans = null;
      }
      lfCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      // 全屏频谱联动（2026-12-20）：底部低饱和频谱条 + bass 能量驱动粒子点径
      let lfBass = 0;
      if (eqAnalyser) {
        if (!lfSpecBuf || lfSpecBuf.length !== eqAnalyser.frequencyBinCount) lfSpecBuf = new Uint8Array(eqAnalyser.frequencyBinCount);
        eqAnalyser.getByteFrequencyData(lfSpecBuf);
        for (let bi = 0; bi < 5 && bi < lfSpecBuf.length; bi++) lfBass += lfSpecBuf[bi];
        lfBass = Math.min(1, (lfBass / (5 * 255)) * 1.7);
        const W = window.innerWidth, H = window.innerHeight, NS = lfSpecBuf.length;
        const bw = W / NS;
        lfSpecFill = (getComputedStyle(document.documentElement).getPropertyValue('--accent') || '').trim() || lfSpecFill || '#8ab4ff';
        lfCtx.save();
        lfCtx.globalAlpha = 0.14;
        lfCtx.fillStyle = lfSpecFill;
        for (let si = 0; si < NS; si++) {
          const v = lfSpecBuf[si] / 255;
          const hh = Math.max(2, v * v * H * 0.2);
          lfCtx.fillRect(si * bw + 1, H - hh, bw - 2, hh);
        }
        lfCtx.restore();
      }
      // 落定度：trans 结束 0.4s 后 0.5s 淡入实字（now 单位=秒）
      const restK = lfSettledAt ? Math.max(0, Math.min(1, (now - lfSettledAt - 0.05) / 0.6)) : 0;   // 光带扫过进度
      if (!lfTrans && !lfSettledAt && lfParts.length) lfSettledAt = now;
      if (!lfTrans && !lfRestFadeAt && lfParts.length) { lfRestFadeAt = now; lyricFullEl.classList.add('lf-rest-on'); }
      for (let i = lfParts.length - 1; i >= 0; i--) {
        const p = lfParts[i];
        p.age += dt * k;
        let x, y, a;
        const pr0 = lfTrans ? Math.min(1, Math.max(0, (ts - p.t0 - p.delay) / p.dur)) : 1;
        const pr = 1 - Math.pow(1 - pr0, 3);   // cubic-out 滑入渐停（in-out 起步火箭感不自然，2026-12-20）
        if (pr0 < 1) {
          // 爆发重组路径：旧字形→爆发点→新字形 二次 Bezier（槽位重叠时轨迹依然可见）
          const bx = p.bx !== undefined ? p.bx : (p.cx !== undefined ? p.cx : (p.sx + p.tx) / 2);
          const by = p.by !== undefined ? p.by : (p.cy !== undefined ? p.cy : (p.sy + p.ty) / 2);
          const u = 1 - pr;
          x = u * u * p.sx + 2 * u * pr * bx + pr * pr * p.tx;
          y = u * u * p.sy + 2 * u * pr * by + pr * pr * p.ty;
          a = p.dead ? Math.max(0, 1 - (ts - p.t0 - (p.fs || 0)) / 700) : Math.max(0, Math.min(1, (ts - p.t0 - p.delay) / 300));   // dead=切换起线性淡出(右侧先散)；新=点燃后 300ms 渐亮
        } else {
          x = p.tx + Math.sin(now * p.tw + p.phase) * 0.12;   // 静止微漂（0.12 更稳，2026-12-20）
          y = p.ty + Math.cos(now * p.tw * 0.8 + p.phase) * 0.12;
          a = p.dead ? Math.max(0, 1 - (ts - p.t0 - (p.fs || 0)) / 700) : Math.min(1, p.age * 3);   // dead 全程同一条淡出直线（无跳变）
        }
        let tf = 0;   // 溶解进度（雾版 2026-12-20）：硬圆点叠实字=硬边双影被否，先胀成雾再平方衰减
        if (lfRestFadeAt) { tf = Math.min(1, Math.max(0, (now - lfRestFadeAt - 0.15 - (p.phase % 0.35)) / 0.55)); a *= (1 - tf) * (1 - tf); }
        if (a <= 0.004 && (p.dead || lfRestFadeAt)) { lfParts.splice(i, 1); continue; }   // 零 alpha 即splice：dead 快换行时也清池（原 !lfTrans 阻断→池饱和 20k+→新行 stride 饿到 800=交接破碎空帧，2026-12-20）
        const tw = 0.90 + 0.10 * Math.sin(now * p.tw * 2.2 + p.phase);
        const cr = Math.round(p.pc[0] + (p.col[0] - p.pc[0]) * pr);
        const cg = Math.round(p.pc[1] + (p.col[1] - p.pc[1]) * pr);
        const cb = Math.round(p.pc[2] + (p.col[2] - p.pc[2]) * pr);
        // 运动拖尾：3 帧 streak 光带 = 流线感（2026-12-20 增强：单帧尾太短看不见）
        if (p.hx !== undefined && (Math.abs(x - p.hx) > 0.5 || Math.abs(y - p.hy) > 0.5)) {
          lfCtx.strokeStyle = 'rgba(' + cr + ',' + cg + ',' + cb + ',' + (a * tw * 0.32).toFixed(3) + ')';
          lfCtx.lineWidth = Math.max(0.6, p.r * 0.8);
          lfCtx.beginPath(); lfCtx.moveTo(p.hx, p.hy); lfCtx.lineTo(x, y); lfCtx.stroke();
        }
        p.fc = (p.fc || 0) + 1;
        if (p.hx === undefined || p.fc % 4 === 0) { p.hx = x; p.hy = y; }
        p.x = x; p.y = y;
        lfCtx.beginPath(); lfCtx.arc(x, y, p.r * (1 + 0.35 * restK + 1.6 * Math.sqrt(tf)) * (1 + 0.25 * lfBass), 0, 6.2832);   // 落定点径胀 0.35（用户验收值）；溶解期胀成雾软边（硬点双影被否，2026-12-20）；bass 驱动 +25%（2026-12-20）
        lfCtx.fillStyle = 'rgba(' + cr + ',' + cg + ',' + cb + ',' + (a * tw * (0.95 + 0.05 * restK)).toFixed(3) + ')'; lfCtx.fill();   // 落定全 alpha=边缘实（2026-12-20 锐化）
      }
      // 换行光带扫过（0.6s 左→右，加色低 alpha）
      if (restK > 0 && restK < 1 && lfSrc) {
        const sx0 = lfSrc.x - 70 + (lfSrc.w + 140) * restK;
        const pw = (lfPalette || lfFallbackPal)[2] || [255, 255, 255];
        const gr = lfCtx.createLinearGradient(sx0 - 45, 0, sx0 + 45, 0);
        gr.addColorStop(0, 'rgba(' + pw[0] + ',' + pw[1] + ',' + pw[2] + ',0)');
        gr.addColorStop(0.5, 'rgba(' + pw[0] + ',' + pw[1] + ',' + pw[2] + ',' + (Math.sin(restK * Math.PI) * 0.08).toFixed(3) + ')');
        gr.addColorStop(1, 'rgba(' + pw[0] + ',' + pw[1] + ',' + pw[2] + ',0)');
        lfCtx.globalCompositeOperation = 'lighter';
        lfCtx.fillStyle = gr;
        lfCtx.fillRect(sx0 - 45, lfSrc.y - 20, 90, lfSrc.h + 40);
        lfCtx.globalCompositeOperation = 'source-over';
      }
      lfCtx.globalCompositeOperation = 'source-over';
      lfRaf = requestAnimationFrame(stepFn);
    };
    lfRaf = requestAnimationFrame(stepFn);
  }
  function lfParticlesStop() {
    if (lfRaf) { cancelAnimationFrame(lfRaf); lfRaf = null; }
    lfParts = []; lfSrc = null; lfTrans = null; lfGlyphOn = false; lfRestFadeAt = 0;
    lyricFullEl.classList.remove('lf-glyph-on'); lyricFullEl.classList.remove('lf-rest-on');
    if (lfCtx && lfCanvas.width) lfCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  }
  window.addEventListener('resize', () => {
    if (!lyricFullOn) return;
    lfResize();
    const el = lyricFullBody.querySelector('.lyric-line.cur');
    if (el && lfGlyphOn) lfGlyphTo(el);   // 窗口缩放后重新流式聚合
  });
  // 测试钩子（2026-12-20）：内联脚本非全局作用域，CDP 演示/验证需显式暴露入口
  window.__lf = {
    open: openLyricFull, close: closeLyricFull, setLine: lfSetLine, pal: lfLoadPalette,
    parts: () => lfParts.length, palette: () => lfPalette,
    setLines: (a) => { lyricLines = a; }, setTrans: (a) => { lyricTrans = a; }, render: renderLyricFull,
    sample: lfSample, textRect: lfTextRect,
    t: () => audio.currentTime, seek: (v) => { audio.currentTime = v; }, lines: () => lyricLines.length, mode: () => lfMode,
    cacheSet: (t, v) => lyricCacheSet(t, v),   // e2e 预置歌词缓存用（绕开在线 fetch 竞态，2026-12-25）   // 探针用：读时间/跳时间/行数（2026-12-20）
    eqBuild: () => { try { return !!eqGraphReady(); } catch (e) { return 'err:' + e.message; } },
    specSum: () => { if (!eqAnalyser) return -1; const b = new Uint8Array(eqAnalyser.frequencyBinCount); eqAnalyser.getByteFrequencyData(b); let s = 0, m = 0; for (const v of b) { s += v; if (v > m) m = v; } return s + ':' + m; },
    dbg: () => ({ pool: lfParts.length, live: lfParts.filter(p => !p.dead).length, anchor: lfAnchor, trans: !!lfTrans, glyphOn: lfGlyphOn, hasCur: !!lyricFullBody.querySelector('.lyric-line.cur') }),
  };

  /* 舞台歌词输出（2026-12-20）：?stage=1 第二屏全屏歌词窗——静音、时间轴/歌词由主窗 IPC 推送 */
  const STAGE_MODE = new URLSearchParams(location.search).get('stage') === '1';
  if (STAGE_MODE) {
    try { audioA.muted = true; audioB.muted = true; } catch {}   // 舞台窗不出声，防与主窗双播
    document.body.classList.add('stage-mode');
    let stageT = 0, stagePlaying = false, stageTrackId = -1;
    const patchEl = (el) => {
      Object.defineProperty(el, 'currentTime', { get: () => stageT, set: () => {}, configurable: true });
      Object.defineProperty(el, 'paused', { get: () => !stagePlaying, configurable: true });
    };
    try { patchEl(audioA); patchEl(audioB); } catch {}
    setInterval(() => { if (stagePlaying) stageT += 0.1; }, 100);
    lyricFullOn = true;
    lyricFullEl.classList.add('show');
    applyLfMode();
    lfParticlesStart();
    window.desktop && window.desktop.onStageState && window.desktop.onStageState((st) => {
      if (!st) return;
      stagePlaying = !!st.playing;
      stageT = st.t;
      window.__stageLast = st;   // 诊断钩子
      if (st.mode && st.mode !== lfMode) { lfMode = st.mode; applyLfMode(); renderLyricFull(); }   // 模式跟随主窗
      if (st.trackId !== stageTrackId) {
        stageTrackId = st.trackId;
        lyricLines = st.lines || [];
        lyricTrans = st.trans || [];
        lyricFullTitle.textContent = st.name || '';
        const la = document.getElementById('lfArtist'); if (la) la.textContent = st.artist || '';
        renderLyricFull();
      }
      highlightLyricFull();
    });
  } else if (window.desktop && window.desktop.stageSend) {
    // 主窗：250ms 推送播放状态+歌词给舞台窗
    setInterval(() => {
      const t = S.queue[S.currentIndex] || {};
      window.desktop.stageSend({
        t: audio.currentTime, playing: !audio.paused,
        mode: lfMode,   // 模式跟随：主窗切粒子/正常舞台同步（2026-12-25 审计）
        trackId: (S.currentIndex || -1) + ':' + (t.onlineId || t.path || t.trackName || ''),
        name: t.trackName || '', artist: t.artistName || '',
        lines: lyricLines, trans: lyricTrans,
      });
    }, 250);
  }
  // 全屏歌词进度条拖拽+点击（2026-12-20 用户报：全屏不能拖进度栏；.lf-bar 原本无任何交互）
  {
    const lb = document.querySelector('#lyricFull .lf-bar');
    const lfFmt = (sec) => Math.floor(sec / 60) + ':' + String(Math.floor(sec % 60)).padStart(2, '0');
    let lscrub = false;
    const lfSeek = (e) => {
      if (!audio.duration || !lb) return;
      const r = lb.getBoundingClientRect();
      const f = Math.min(Math.max((e.clientX - r.left) / r.width, 0), 1);
      audio.currentTime = f * audio.duration;
      $('#lfFill').style.width = (f * 100) + '%';
      $('#lfCur').textContent = lfFmt(f * audio.duration);
    };
    if (lb) {
      lb.addEventListener('pointerdown', (e) => {
        if (!audio.duration) return;
        lscrub = true;
        try { lb.setPointerCapture(e.pointerId); } catch (_) {}
        lfSeek(e);
        e.preventDefault();
      });
      lb.addEventListener('pointermove', (e) => { if (lscrub) lfSeek(e); });
      lb.addEventListener('pointerup', (e) => { lscrub = false; try { lb.releasePointerCapture(e.pointerId); } catch (_) {} });
      lb.addEventListener('pointercancel', () => { lscrub = false; });
      lb.addEventListener('click', (e) => { if (audio.duration) lfSeek(e); });
    }
  }
  setInterval(() => {
    if (!lyricFullOn || !audio.duration) return;
    const p = Math.min(100, audio.currentTime / audio.duration * 100);
    $('#lfFill').style.width = p + '%';
    $('#lfCur').textContent = fmt(audio.currentTime);
    $('#lfTotal').textContent = fmt(audio.duration);
  }, 300);

  /* ---------- 歌单导入 ---------- */
  const importModal = $('#importModal');
  $('#importCancel').onclick = () => importModal.classList.remove('show');
  importModal.addEventListener('click', (e) => { if (e.target === importModal) importModal.classList.remove('show'); });
  $('#plAddClose').onclick = closePlAdd;
  $('#plAddModal').addEventListener('click', (e) => { if (e.target.id === 'plAddModal') closePlAdd(); });
  $('#importGo').onclick = async () => {
    const text = $('#importText').value;
    if (!text.trim()) { $('#importMsg').textContent = '先粘贴内容'; return; }
    const btn = $('#importGo');
    btn.disabled = true;
    let n = 0;
    $('#importMsg').textContent = '正在解析…';
    try {
      const res = await window.desktop.netImport(text);
      S.playlist = res.tracks;
      $('#importText').value = '';
      const skipped = res.skipped;
      $('#importMsg').textContent = `导入 ${res.tracks.length} 首` + (skipped ? `，跳过 ${skipped} 条无法识别` : '');
      if (res.tracks.length) {
        S.view = 'playlist';
        document.querySelectorAll('.nav-item').forEach(ni =>
          ni.classList.toggle('active', ni.dataset.view === 'playlist'));
        render();
      }
      n = res.tracks.length;
    } catch { $('#importMsg').textContent = '导入失败，请重试'; }
    btn.disabled = false;
    if (!n) setTimeout(() => importModal.classList.remove('show'), 1200);
  };

  /* ---------- 搜索（发现音乐：网易云 / QQ 音乐，均免 key 整首在线播放）--------- */
  const PAGE_SIZE = 50;
  let src = localStorage.getItem('mh_src') || 'ne';   // 'ne' 网易云 | 'qq' QQ 音乐
  function setSrc(s) {
    src = (s === 'qq' || s === 'free') ? s : 'ne';
    localStorage.setItem('mh_src', src);
    document.querySelectorAll('.src-btn').forEach(b => b.classList.toggle('active', b.dataset.src === src));
  }
  document.querySelectorAll('.src-btn').forEach(b => {
    b.onclick = () => {
      if (b.dataset.src === src) return;
      setSrc(b.dataset.src);
      S.results = []; S.page = 1; S.total = 0;
      if (S.view === 'discover' && S.lastQuery) doSearch(S.lastQuery);
    };
  });
  setSrc(src);
  /* ---------- 最近搜索（2026-10-25）：最近 8 条，点击即搜 ---------- */
  function renderRecentChips() {
    const box = $('#recentChips');
    if (!box) return;
    if (S.recent.length) {
      box.style.display = 'flex';
      box.innerHTML = S.recent.map(q => `<span class="chip" data-q="${esc(q)}">${esc(q)}</span>`).join('')
        + '<span class="rc-clear" id="rcClear">清除</span>';
      box.querySelectorAll('.chip').forEach(c => c.onclick = () => doSearch(c.dataset.q));
      const cl = $('#rcClear');
      if (cl) cl.onclick = () => { S.recent = []; try { localStorage.removeItem('mh_recent'); } catch {} renderRecentChips(); };
    } else box.style.display = 'none';
  }

  /* ---------- A-B 循环（2026-10-25）：播放中按 A 记起点、B 记终点，自动回跳 ---------- */
  function abMark(a) {
    if (audio.paused && !audio.currentTime) return;
    const t = audio.currentTime;
    if (a) S.abA = t; else S.abB = t;
    $('#abA').classList.toggle('on', S.abA > 0);
    $('#abB').classList.toggle('on', S.abB > S.abA);
    if (S.abB > S.abA) toast('A-B 循环点（' + fmt(S.abA) + ' ，' + fmt(S.abB));
  }
  $('#abA').onclick = () => abMark(true);
  $('#abB').onclick = () => abMark(false);
  $('#abOff').onclick = () => {
    S.abA = S.abB = 0;
    document.querySelectorAll('.ab-btn').forEach(b => b.classList.remove('on'));
    toast('已退出 A-B 循环');
  };

  /* ---------- 迷你窗状态推送（2026-10-25）---------- */
  function pushMiniState() {
    if (!isDesktop || !window.desktop.miniState) return;
    const t = S.currentIndex >= 0 ? S.queue[S.currentIndex] : null;
    const cov = t ? coverOf(t) : '';
    window.desktop.miniState({
      title: t ? t.trackName : '未在播放',
      artist: t ? (t.artistName || '') : '',
      cover: cov ? (t.artworkUrl100 ? art(t) : cov.replace('100x100', '600x600')) : '',
      playing: !!t && !audio.paused,
      cur: audio.currentTime || 0, dur: audio.duration || 0,   // 迷你窗进度条（2026-10-25）
    });
  }
  let _miniPushAt = 0;
  if (isDesktop && window.desktop.miniToggle) $('#tbMini').onclick = () => window.desktop.miniToggle();
  if (isDesktop && window.desktop.onMiniCmd) window.desktop.onMiniCmd((c) => {
    if (c === 'pp') togglePlay();
    else if (c === 'next') step(1);
    else if (c === 'prev') step(-1);
    else if (c && typeof c.seek === 'number' && audio.duration) {   // 迷你窗进度条点击定位（2026-10-25）
      audio.currentTime = Math.max(0, Math.min(1, c.seek)) * audio.duration;
      if (audio.paused) audio.play().catch(() => {});
    }
  });
  // 全局热键 Ctrl+Shift+M：主进程发 mini:toggle，渲染层打开/关闭迷你窗
  if (isDesktop && window.desktop.miniToggle) {
    window.desktop.onMiniToggle(() => { window.desktop.miniToggle(); });
  }

  // 艺人页（2026-10-25）：点艺人 chip，拉最近歌曲列表
  function goDiscover() {
    S.view = 'discover';
    document.querySelectorAll('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.view === 'discover'));
    render();
  }
  async function openArtist(a) {
    S.view = 'artist'; S.artist = a; S.artistSongs = []; S._artistLoading = true;
    document.querySelectorAll('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.view === 'discover'));
    render();
    try {
      const r = await window.desktop.netArtistSongs(a.onlineId, a.name, 30);
      if (S.view === 'artist' && S.artist && S.artist.onlineId === a.onlineId) S.artistSongs = (r && r.tracks) || [];
    } catch (e) { console.log('[artist] failed:', e.message); }
    S._artistLoading = false;
    if (S.view === 'artist' && S.artist && S.artist.onlineId === a.onlineId) render();
  }
  // —— 专辑视图（2026-12-10）：从各数据池按专辑名聚合曲目 ——
  function collectAlbumTracks(name) {
    const key = String(name || '').trim().toLowerCase();
    const seen = new Set();
    const out = [];
    const pools = [S.results, S.artistSongs, S.queue, S.playlist, S.qqPlaylist, S.favorites];
    (S.myPlaylists || []).forEach(p => pools.push(p.tracks || []));
    pools.forEach(arr => (arr || []).forEach(t => {
      if (!t || String(t.collectionName || '').trim().toLowerCase() !== key) return;
      const id = tid(t);
      if (!seen.has(id)) { seen.add(id); out.push(t); }
    }));
    return out;
  }
  function openAlbum(t) {
    const name = String(t.collectionName || '').trim();
    if (!name) return;
    S.album = { name, artist: t.artistName || '', tracks: collectAlbumTracks(name) };
    S.albumFrom = S.view === 'artist' ? 'artist' : 'discover';
    S.view = 'album';
    document.querySelectorAll('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.view === 'discover'));
    render();
  }

  let _searchSeq = 0;
  async function doSearch(q, loadMore = false) {
    q = (q || '').trim();
    if (!q) return;
    const my = ++_searchSeq;   // 请求序号：快打字/切页时旧响应作废（2026-12-26 审计）
    $('#searchInput').value = q;
    if (!loadMore) { S.page = 1; S.total = 0; }
    S.lastQuery = q;
    localStorage.setItem('mh_lastq', q);
    if (!loadMore) {   // 记录最近搜索（2026-10-25）
      S.recent = [q, ...S.recent.filter(x => x !== q)].slice(0, 8);
      try { localStorage.setItem('mh_recent', JSON.stringify(S.recent)); } catch {}
      renderRecentChips();
    }
    S.view = 'discover';
    document.querySelectorAll('.nav-item').forEach(n =>
      n.classList.toggle('active', n.dataset.view === 'discover'));
    $('#loader').style.display = 'block';
    S._searching = !loadMore;
    if (!loadMore) { root.innerHTML = ''; $('#emptyBox').style.display = 'none'; S.results = []; }
    try {
      const artistP = (src === 'ne' && !loadMore && window.desktop.netArtists)
        ? window.desktop.netArtists(q, 8).catch(() => ({ artists: [], total: 0 }))
        : null;
      let res;
      if (src === 'qq') res = await window.desktop.qqSearch(q, S.page);
      else if (src === 'free') res = await window.desktop.freeSearch(q, S.page);
      else res = await window.desktop.netSearch(q, S.page, PAGE_SIZE);
      if (my !== _searchSeq) return;   // 已有更新的搜索发出：旧响应作废（2026-12-26 审计）
      if (artistP) S.artists = (await artistP).artists || [];   // 艺人搜索（2026-10-25）
      else S.artists = [];
      const { tracks, total } = res;
      if (!loadMore) S.total = total;
      const seen = new Set(S.results.map(t => tid(t)));
      tracks.forEach(t => { if (!seen.has(tid(t))) { S.results.push(t); seen.add(tid(t)); } });
      // 网易云歌单 total 是真实总数；QQ 接口无总数，按「满页且有更多」判断
      S.hasMore = (src === 'qq') ? (tracks.length >= PAGE_SIZE) : (S.results.length < total && tracks.length > 0);
      if (S.hasMore) S.page++;
    } catch (e) {
      console.log('[search] failed:', e.message);
      if (my !== _searchSeq) return;   // 旧请求失败不清空新结果（2026-12-26 审计）
      if (!loadMore) S.results = [];
    } finally {
      if (my === _searchSeq) { $('#loader').style.display = 'none'; S._searching = false; }   // 旧请求不碰 loading 态（2026-12-26 审计）
    }
    render();
  }

  let searchTimer;
  $('#searchInput').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => doSearch(e.target.value), 450);
    clearTimeout(sugTimer);
    sugTimer = setTimeout(() => fetchSug(e.target.value), 320);
  });
  $('#searchInput').addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;   // IME 组合中：回车=选候选词、方向键=翻候选，不触发搜索/导航（2026-12-26 审计）
    const sugOpen = sugItems.length > 0;
    if (sugOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      sugSel = e.key === 'ArrowDown' ? (sugSel + 1) % sugItems.length : (sugSel <= 0 ? sugItems.length - 1 : sugSel - 1);
      renderSug();
      return;
    }
    if (e.key === 'Enter') {
      clearTimeout(searchTimer);
      if (sugOpen && sugSel >= 0) { applySug(sugSel); return; }
      doSearch(e.target.value);
      return;
    }
    if (e.key === 'Escape') hideSug();
  });
  $('#searchInput').addEventListener('blur', () => setTimeout(hideSug, 150));

  // —— 搜索联想（2026-12-10）：输入即出候选（艺人/歌曲），↑↓ 选择、Enter 确认、Esc 关闭 ——
  let sugTimer = null;
  let sugSeq = 0, sugItems = [], sugSel = -1;
  function hideSug() {
    const d = $('#searchSug');
    if (d) { d.style.display = 'none'; d.innerHTML = ''; }
    sugItems = []; sugSel = -1;
  }
  function renderSug() {
    const d = $('#searchSug');
    if (!d) return;
    if (!sugItems.length) { hideSug(); return; }
    d.style.display = 'block';
    d.innerHTML = sugItems.map((it, i) =>
      `<div class="sg-item${i === sugSel ? ' sel' : ''}" data-i="${i}"><span class="sg-tag">${it.type === 'artist' ? '艺人' : '歌曲'}</span><span class="sg-name">${esc(it.name)}</span>${it.artist ? `<span class="sg-artist">${esc(it.artist)}</span>` : ''}</div>`).join('');
    d.querySelectorAll('.sg-item').forEach(el => {
      el.onmousedown = (ev) => { ev.preventDefault(); applySug(+el.dataset.i); };
    });
  }
  function applySug(i) {
    const it = sugItems[i];
    if (!it) return;
    hideSug();
    $('#searchInput').value = it.name;
    doSearch(it.name);
  }
  async function fetchSug(q) {
    q = (q || '').trim();
    if (!q) { hideSug(); return; }
    const my = ++sugSeq;
    try {
      let artists = [], tracks = [];
      if (src === 'qq') {
        const r = await window.desktop.qqSearch(q, 1);
        tracks = (r && r.tracks) || [];
      } else {
        const rs = await Promise.all([
          window.desktop.netSearch(q, 1, 8).catch(() => ({ tracks: [] })),
          window.desktop.netArtists ? window.desktop.netArtists(q, 4).catch(() => ({ artists: [] })) : Promise.resolve({ artists: [] }),
        ]);
        tracks = rs[0].tracks || [];
        artists = rs[1].artists || [];
      }
      if (my !== sugSeq) return;
      sugItems = [
        ...artists.slice(0, 3).map(a => ({ type: 'artist', name: a.name })),
        ...tracks.slice(0, 6).map(t => ({ type: 'song', name: t.trackName, artist: t.artistName })),
      ];
      sugSel = -1;
      renderSug();
    } catch { if (my === sugSeq) hideSug(); }
  }

  // 快捷键：空格播放/暂停，Ctrl+←/→，F5/F6 切歌（避免和输入框冲突；F5 被拦截，不会刷新页面）?
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
    if (e.ctrlKey && e.key === 'ArrowRight') { e.preventDefault(); step(1); }
    if (e.ctrlKey && e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
    if (e.code === 'F5') { e.preventDefault(); if (S.queue.length) step(1); }
    if (e.code === 'F6') { e.preventDefault(); if (S.queue.length) step(-1); }
  });

  /* ---------- 拖音频文件进窗口 ，导入本地库（2026-10-25）---------- */
  if (isDesktop && window.desktop.importLibFiles) {
    let dragDepth = 0;
    const dropHint = document.createElement('div');
    dropHint.id = 'dropHint';
    dropHint.textContent = '📂 松开以导入音频文件到本地库';
    document.body.appendChild(dropHint);
    const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
    window.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth++;
      dropHint.style.display = 'flex';
    });
    window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
    window.addEventListener('dragleave', (e) => {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) dropHint.style.display = 'none';
    });
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      dragDepth = 0;
      dropHint.style.display = 'none';
      const files = Array.from(e.dataTransfer.files || []).filter(f => /\.(mp3|flac|wav|m4a|ogg|aac)$/i.test(f.name));
      if (!files.length) { toast('未识别到音频文件（支持 mp3 / flac / wav / m4a / ogg）', 'err'); return; }
      const m = document.createElement('div');
      m.className = 'modal-mask show';
      m.innerHTML = `<div class="modal"><h3>导入 ${files.length} 个音频文件</h3><div class="tip">文件会被<b>复制</b>到库文件夹（重名自动加序号），导入后立即可离线整曲播放</div><div style="display:flex;gap:8px;margin-top:12px"><button class="btn" id="dropToLib" ${S.libDir ? '' : 'style="display:none"'}>导入到当前库 ${esc((S.libDir || '').split(/[\\/]/).pop())}"</button><button class="btn" id="dropPickDir">选其他文件夹</button><button class="qr-close" id="dropCancel">取消</button></div>`;
      document.body.appendChild(m);
      const close = () => m.remove();
      const doImport = async (destDir) => {
        const paths = files.map(f => f.path);
        const res = await window.desktop.importLibFiles(paths, destDir);
        close();
        if (!res || !res.ok) { toast('导入失败，请重试' + ((res && res.err) || '未知错误'), 'err'); return; }
        S.libDir = res.dir;
        S.library = res.tracks;
        S.view = 'library';
        document.querySelectorAll('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.view === 'library'));
        render();
        toast('已导入 ' + res.added + ' 个文件' + (res.failed ? '（' + res.failed + ' 个失败）' : ''), res.failed ? 'err' : 'ok');
      };
      const bLib = m.querySelector('#dropToLib');
      if (bLib) bLib.onclick = () => doImport(S.libDir);
      m.querySelector('#dropPickDir').onclick = async () => {
        const p = await window.desktop.pickDownloadDir();
        if (!p) { close(); return; }
        doImport(p);
      };
      m.querySelector('#dropCancel').onclick = close;
    });
  }

  /* ---------- 登录同步 ---------- */
  // 居中二维码模态：主进程推 auth:qr 图片 / auth:qr-error 过期提示；来源（ne/qq）决定标题与取消路由
  const qrModal = $('#qrModal');
  const qrImgWrap = $('#qrImgWrap');
  const qrErr = $('#qrErr');
  const qrCountdown = $('#qrCountdown');
  let qrSource = 'ne';
  let qrCountdownTimer = null;
  const stopQrCountdown = () => { if (qrCountdownTimer) { clearInterval(qrCountdownTimer); qrCountdownTimer = null; } if (qrCountdown) qrCountdown.textContent = ''; };
  // 倒计时：让用户预知码什么时候换新（服务端会话寿命 ~120s；实测 11:23:17、1:25:17 时 ret=65）
  const startQrCountdown = (sec) => {
    if (!qrCountdown) return;
    stopQrCountdown();
    let left = sec;
    const tick = () => {
      left -= 1;
      if (left <= 0) { qrCountdown.textContent = '码已到期，点「换一张新码」或直接等新码'; return; }
      if (left <= 15) qrCountdown.textContent = left + ' 秒后到期（快扫！）';
      else qrCountdown.textContent = '，' + left + ' 秒后到期';
    };
    qrCountdown.textContent = '，' + sec + ' 秒后到期';
    qrCountdownTimer = setInterval(tick, 1000);
  };
  const closeQr = () => { stopQrCountdown(); qrModal.classList.remove('show'); qrErr.style.display = 'none'; qrImgWrap.innerHTML = '<span class="qr-pending">二维码加载中…</span>'; };
  if (qrModal && window.desktop) {
    $('#qrCloseBtn').onclick = () => {
      closeQr();
      if (qrSource === 'qq') { window.desktop.qqAuthCancel && window.desktop.qqAuthCancel(); }
      else { window.desktop.authCancelLogin && window.desktop.authCancelLogin(); }
    };
    const qrRefreshBtn = $('#qrRefreshBtn');
    if (qrRefreshBtn) qrRefreshBtn.onclick = () => {
      qrErr.style.display = 'none';
      qrImgWrap.innerHTML = '<span class="qr-pending">正在换新码…</span>';
      stopQrCountdown();
      if (qrSource === 'qq') { window.desktop.qqAuthRefresh && window.desktop.qqAuthRefresh(); }
      else { window.desktop.neAuthRefresh && window.desktop.neAuthRefresh(); }
    };
    if (window.desktop.onQrImage) window.desktop.onQrImage((data) => {
      qrModal.classList.add('show');
      qrErr.style.display = 'none';
      qrImgWrap.style.opacity = '1'; // ，新码到达：恢复完整显示（可能刚从死帧压暗状态恢复）
      // 标题/提示必须跟着实际收到的码走（防触发路径不同导致标题与码不匹配）?
      qrSource = data.qq ? 'qq' : 'ne';
      const t = $('#qrTitle'), tip = $('#qrTip');
      if (data.qq) {
        if (t) t.textContent = '📱 打开「QQ」App，点右上角「扫一扫」';
        if (tip) tip.innerHTML = '⏳ <b>2 分钟自动换新</b>，看到清晰大图就马上扫，扫完在 QQ 里立刻点「确认登录」。码变暗/提示换码<b>等新码出来再扫</b>（扫旧码会提示过期）';
      } else {
        if (t) t.textContent = '📱 打开网易云音乐 App 扫码';
        if (tip) tip.textContent = '扫码后自动登录并同步歌单';
      }
      const img = document.createElement('img');
      img.alt = '登录二维码';
      // 网易云：{type:'canvas',dataUrl} / {type:'img',src}；QQ：{img:url,qq:true}
      img.src = data.img || (data.type === 'img' ? data.src : data.dataUrl);
      qrImgWrap.innerHTML = '';
      qrImgWrap.appendChild(img);
      // QQ：每收到一张新码都重启 ~120s 倒计时（服务端会话实测寿命 ~120s），并显示手动换码按钮
      if (qrSource === 'qq') { startQrCountdown(118); if (qrRefreshBtn) qrRefreshBtn.style.display = 'block'; }
      else { if (qrRefreshBtn) qrRefreshBtn.style.display = 'none'; }
    });
    if (window.desktop.onQrError) window.desktop.onQrError((msg) => {
      qrErr.textContent = msg;
      qrErr.style.display = 'block';
      qrImgWrap.style.opacity = '0.3'; // 错误（换码/过期）时压暗旧图：防止扫到已失效的死码
    });
    if (window.desktop.onQrRestore) window.desktop.onQrRestore(() => {
      qrImgWrap.style.opacity = '1'; // ，帧回到活码状态：恢复显示
      qrErr.style.display = 'none';
    });
    if (window.desktop.onQrState) window.desktop.onQrState((state) => {
      const el = $('#qrState');
      if (!el) return;
      if (state === 'scanned' || state === 'confirm') stopQrCountdown();
      if (state === 'scanned') el.textContent = '，已扫码，现在请在手机 QQ 里点「确认登录」';
      else if (state === 'confirm') el.textContent = '⏳ 正在确认登录，请稍候…';
      else if (state === 'expired') el.textContent = '⚠ 二维码已过期，正在获取新码…';
      else el.textContent = '';
    });
    // 登录成功（auth:changed / qq:auth:changed）时自动收起
    if (window.desktop.onAuthChanged) window.desktop.onAuthChanged((st) => { if (st && st.loggedIn) closeQr(); });
    if (window.desktop.onQQAuthChanged) window.desktop.onQQAuthChanged((st) => {
      if (st && st.loggedIn) {
        S.qqAuth = { loggedIn: true };
        closeQr();
        // 登录成功：跳到 QQ 歌单视图 + 自动同步一次（不依赖当前在哪个视图）
        S.view = 'qqplaylist';
        S._qqAutoSyncDone = false;   // 允许每次登录都自动同步一次
        render();
        doQQSync();
      } else {
        S.qqAuth = { loggedIn: false };
        S._qqAutoSyncDone = false;
        S.qqSyncedPlaylists = [];
        render();
      }
    });
  }
  async function doSyncPlaylists() {
    const btn = document.querySelector('#authSyncBtn');
    if (btn) { btn.textContent = '…同步中'; btn.disabled = true; }
    try {
      const res = await window.desktop.authSync();
      if (!res.loggedIn) { S.auth = { loggedIn: false, name: '' }; render(); return; }
      S.syncedPlaylists = res.playlists || [];
      S.lastSyncAt.ne = Date.now(); persistSyncAt();   // #1
      if (!S.syncedPlaylists.length) {
        // 接口可能都下线了，退回粘贴导入
        S.syncedPlaylists = [];
      }
    } catch { S.syncedPlaylists = []; }
    render();
  }
  async function loadPlaylistTracks(pl, card) {
    const span = card.querySelector('.pl-load');
    if (span) { span.textContent = '…加载中'; }
    try {
      const res = await window.desktop.authPlaylistTracks(pl.id);
      if (res.tracks && res.tracks.length) {
        S.playlist = res.tracks;
        if (res.name) $('#viewTitle').textContent = res.name;
        render();
      } else {
        if (span) span.textContent = '无法加载（接口需登录态，可能已下线）';
      }
    } catch { if (span) span.textContent = '加载失败'; }
  }
  // ——?QQ 音乐歌单同步 ——?
  async function doQQSync() {
    const btn = document.querySelector('#qqSyncBtn');
    if (btn) { btn.textContent = '…同步中'; btn.disabled = true; }
    try {
      const res = await window.desktop.qqSync();
      if (!res.loggedIn) { S.qqAuth = { loggedIn: false }; S.qqSyncedPlaylists = []; render(); return; }
      S.qqSyncedPlaylists = res.playlists || [];
      S.lastSyncAt.qq = Date.now(); persistSyncAt();   // #1
    } catch { S.qqSyncedPlaylists = []; }
    render();
  }
  async function loadQQPlaylistTracks(pl, card) {
    const span = card.querySelector('.pl-load');
    if (span) { span.textContent = '…加载中'; }
    try {
      const res = await window.desktop.qqPlaylistTracks(pl.id);
      if (res.tracks && res.tracks.length) {
        S.qqOpenPlaylist = { id: pl.id, name: res.name || pl.name };
        S.qqPlaylist = res.tracks;
        render();
      } else {
        if (span) span.textContent = '加载失败（歌单可能已删除或为空）';
      }
    } catch { if (span) span.textContent = '加载失败'; }
  }
  // 上一次已知的登录态，用于判断"刚刚扫码成功"，只自动同步一次
  let lastAuthLogged = !!(S.auth && S.auth.loggedIn);
  if (window.desktop.onAuthChanged) {
    window.desktop.onAuthChanged((st) => {
      const nowLogged = !!(st && st.loggedIn);
      S.auth = st || { loggedIn: false, name: '' };
      // 登录态变化一律重绘当前视图（不再只限歌单页）
      render();
      // 扫码成功且此前未登录 → 切到歌单页并自动同步一次
      if (nowLogged && !lastAuthLogged && !S._authAutoSyncDone) {
        S._authAutoSyncDone = true;
        if (S.view !== 'playlist') { S.view = 'playlist'; render(); }
        doSyncPlaylists();
      }
      // 登出：登录态重置，允许下次再自动同步
      if (!nowLogged) { S._authAutoSyncDone = false; S.syncedPlaylists = []; }
      lastAuthLogged = nowLogged;
    });
  }

  /* ---------- 初始化 ---------- */
  (async () => {
    try { const st = await window.desktop.authStatus(); if (st) S.auth = st; } catch (e) { console.error('[boot] net auth status failed', e); }
    try { if (window.desktop.qqAuthStatus) { const st = await window.desktop.qqAuthStatus(); if (st) S.qqAuth = st; } } catch (e) { console.error('[boot] qq auth status failed', e); }
    // 会话恢复（2026-10-21）：有上次播放队列，直接恢复队列并从上次位置续播；否则恢复搜索词
    let restored = false;
    try {
      const sess = JSON.parse(localStorage.getItem('mh_session') || 'null');
      if (sess && Array.isArray(sess.q) && sess.q.length) {
        S.queue = sess.q;
        S.currentIndex = (typeof sess.i === 'number' && sess.i >= 0 && sess.i < sess.q.length) ? sess.i : 0;
        restored = true;
      }
    } catch {}
    if (restored) resumeFromSession();
    else if (S.lastQuery) doSearch(S.lastQuery);
    else render();
    // 恢复登录态后必须重绘：首屏渲染早于状态恢复（之前导致 UI 一直显示“未登录”）
    render();
    backfillCovers();   // Cover backfill (2026-10-22): async parallel, auto re-render on completion

   // 封面回填（2026-10-22）：异步并行，完成后自动重绘
    // 启动睡眠定时器检查（2026-11-15）
    if (S.timerActive && S.timerEnd && Date.now() < S.timerEnd) startTimerCheck();
    // 歌单自动同步（#1，2026-11-20）：已登录的平台后台刷新歌单并记录同步时间
    if (isDesktop && window.desktop.autoSync) {
      window.desktop.autoSync().then(res => {
        if (res) {
          if (S.auth.loggedIn && res.qq) { S.qqSyncedPlaylists = res.qq; S.lastSyncAt.qq = Date.now(); }
          if (S.auth.loggedIn && res.ne) { S.syncedPlaylists = res.ne; S.lastSyncAt.ne = Date.now(); }
          if (S.lastSyncAt.qq || S.lastSyncAt.ne) { persistSyncAt(); render(); }
        }
      }).catch(() => {});
    }
    // 早起闹钟恢复（#9，2026-11-21）：localStorage 有 mh_wake 就重新武装主进程定时器
    if (isDesktop && window.desktop.armWake) {
      const wv = localStorage.getItem('mh_wake');
      if (wv) window.desktop.armWake(wv);
      // 到点开始播放（顶层一次性注册，任何视图下都生效；2026-11-21 #9）
      window.desktop.onWake(() => {
        if (!S.queue.length) { toast('⏰ 到点了，但队列没有歌曲，无法开始播放', 'err'); return; }
        const idx = S.currentIndex >= 0 ? S.currentIndex : 0;
        const t = S.queue[idx];
        toast('⏰ 到点了：开始播放《' + (t && t.trackName || '音乐') + '》');
        if (window.desktop.winShow) window.desktop.winShow();
        if (audio.paused) { loadAndPlay(t); } else { audio.play().catch(() => {}); }
      });
    }
    // 自动更新状态提示（#12，2026-11-21）：有新版本/出错时 toast；checking/已是最新静默
    if (isDesktop && window.desktop.onUpdateState) {
      window.desktop.onUpdateState((state, detail) => {
        if (state === 'available') toast('🔄 发现新版本 v' + detail + '，正在下载…');
        else if (state === 'downloaded') toast('✅ 新版本 v' + detail + ' 已下载完成');
        else if (state === 'error') toast('⚠️ 检查更新失败：' + detail, 'err');
        else if (state === 'dev') toast(detail || '开发模式：无更新渠道');
      });
    }
    // 下载队列恢复（2026-12-13）：上次有未下载完的，弹常驻提示条（点「继续下载」续传）
    if (isDesktop) promptRestoreDl();
  })();
})();
