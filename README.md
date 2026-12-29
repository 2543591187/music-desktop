# 音集 MusicHub — 桌面音乐应用

Electron 桌面应用，深色玻璃拟态界面，零 API 密钥。

## 界面
- 自绘无边框标题栏（最小化 / 最大化 / 关闭）
- 左侧栏：搜索框 + 发现音乐 / 我的收藏 / 本地音乐 / 播放队列四个视图
- 主区：歌曲列表（封面、标题、艺人、专辑、时长、收藏）
- 底部播放条：播放/暂停、全部播放、上一/下一、随机、重复、进度拖动、歌词开关、音量/静音
- 播放中的歌曲行内显示动态均衡器，队列视图顶部显示「正在播放」横幅
- 歌词面板：右下角浮层，随播放进度实时高亮当前行

## 功能
- 🔍 搜索（中英文均可，自动防抖 450ms）
- ▶️ 三套在线源 + 本地库：
  - **网易云**（默认，免 key）：整首在线播放，每页 50 首 + 「加载更多」真分页
  - **QQ 音乐**：扫码登录解锁会员曲库，整首播放（登录态本地保存）
  - **免费音乐（Audius）**：免 key 开放目录，整曲 MP3（独立/电子/嘻哈为主）
  - **本地音乐**：选文件夹整首播放（mp3/flac/m4a/aac/ogg/wav/opus/wma，递归子目录）
- ▶️ 全部播放：一键把当前列表整页放进队列并从第一首连播
- 📜 歌词：浮层歌词 + 全屏歌词（**粒子**/正常双模式、**逐字点唱**、底部频谱联动）
- 🎤 舞台输出：全屏头部「投」→ 第二屏无边框黑底歌词窗（同步主窗、自身静音、Esc 关窗）
- 💿 本地库管理：批量导入（文本/文件）、标签编辑（写回文件、改前备份）、评分、下载、封面
- 🎧 队列管理 + 自动切歌 + 随机/重复 + 定时停止 + 闹钟
- 💗 收藏/播放历史/收听统计（localStorage 持久化）
- ⌨️ 快捷键：空格=播放/暂停，Ctrl+←/→=切歌，F11=全屏

## 运行
```bash
cd C:/Users/25435/music-desktop
npm install        # 首次
npm start          # 或双击 启动.bat
```

## 结构
- `main.js` — Electron 主进程（无边框窗口、IPC 窗口控制、本地音乐扫描、网易云在线整曲 IPC）
- `preload.js` — contextBridge 暴露窗口控制 + 本地音乐库 + 网易云在线整曲（netSearch/netPlayUrl/netLyric）
- `index.html` — 页面骨架（UI 结构；样式/脚本自 2026-12-29 起外置）
- `app.js` — 全部渲染层逻辑（搜索/播放/全部播放/队列/收藏/本地库/歌词面板），纳入 eslint 门禁
- `styles.css` — 全部样式

## 技术说明
- 网易云搜索: `https://music.163.com/api/search/get?s=...&limit=50&offset=...`（真分页）；封面批量 `/api/song/detail?ids=[...]`
- QQ 音乐: `u.y.qq.com`  CGI（search/music.u.pc.fcg.playurl 等），扫码登录 v3（qq.com 域 cookie 作用域）
- 免费源: Audius `api.audius.co/v1/tracks/search` + `/tracks/{id}/stream`（302 签名节点 → 整曲 MP3，免 key，需自报 app_name）
- 在线歌词: 网易云 LRC（`api.vkeys.cn` 中转）；本地歌词读同名 `.lrc`（utf8 失败回落 gb18030）
- 安全基线：全窗口 contextIsolation + nodeIntegration=false；远程 URL 一律 esc() 后入 DOM；窗内导航拦截（登录抽屉仅放行 163/qq 域）；权限请求一律拒绝；出网请求统一 fetchT 超时（默认 15s）
- 缓存：搜索短缓存（3min/80 条）+ 歌词文件缓存（userData/lyric-cache.json，600 条上限）
- 本地音频: `file://` 源播放本地文件（同源，支持整首 + 拖动进度）
- 整曲地址经第三方解析代理提供，仅供学习/个人使用，版权归各平台与原作者

## 发版（CI 自动）
推 `v*` 标签触发 `.github/workflows/desktop-release.yml`：windows-latest 上 `npm ci` → electron-builder 打 NSIS 包 → 自动发布到 GitHub Release（含 `latest.yml`/blockmap，electron-updater 依赖）。手动 dispatch 只构建不发布。
