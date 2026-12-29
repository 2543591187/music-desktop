/* sync-www.js — 把桌面版 index.html 同步为安卓 WebView 资产并打包适配层
 * 1. 复制 ../index.html → www/index.html（桌面版 UI 单一来源，安卓侧零改动复用）
 * 2. 注入移动端 viewport meta
 * 3. esbuild 打包 scripts/adapter.js（window.desktop 适配层）→ www/adapter.bundle.js
 * 4. 在应用内联 <script> 之前注入 <script src="adapter.bundle.js">
 * 用法：node scripts/sync-www.js（CI 与本地通用；需先 npm install）
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');          // mobile/
const desktopRoot = path.join(root, '..');        // music-desktop/
const wwwDir = path.join(root, 'www');

let html = fs.readFileSync(path.join(desktopRoot, 'index.html'), 'utf8');

// CSP 检查：桌面版若有 CSP meta 需确认不拦截同源脚本（仅提示，不自动改）
const csp = html.match(/<meta[^>]*Content-Security-Policy[^>]*>/i);
if (csp) console.log('WARN: index.html 含 CSP meta，注入脚本若被拦需调整：', csp[0].slice(0, 120));

// 1. viewport meta（桌面版无，移动端必须）
const VIEWPORT = '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">';
if (!/name="viewport"/i.test(html)) {
  html = html.replace('<head>', '<head>\n' + VIEWPORT);
}

// 1.5 移动端 CSS（M2）：复制 mobile.css → www/ 并注入 <link>（规则全部限定 html.mh-mobile）
fs.mkdirSync(wwwDir, { recursive: true });
fs.copyFileSync(path.join(__dirname, 'mobile.css'), path.join(wwwDir, 'mobile.css'));
// 1.6 桌面版外置资产（2026-12-29 外置化：styles.css/app.js 从 index.html 拆出）：
//     必须同步复制进 www/，否则安卓 WebView 引用缺失文件整页裸奔。
//     文件不存在则跳过（兼容旧内联版桌面源）。
for (const f of ['styles.css', 'app.js']) {
  const src = path.join(desktopRoot, f);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(wwwDir, f));
    console.log('SYNC OK: copied', f);
  }
}
if (!html.includes('mobile.css')) {
  const CSS_LINK = '<link rel="stylesheet" href="mobile.css">';
  html = /name="viewport"/i.test(html)
    ? html.replace(/(<meta[^>]*name="viewport"[^>]*>)/i, '$1\n' + CSS_LINK)
    : html.replace('<head>', '<head>\n' + CSS_LINK);
}

// 2. esbuild 打包适配层（IIFE → window.desktop 由 adapter 内部挂载）
const esbuild = require('esbuild');
fs.mkdirSync(wwwDir, { recursive: true });
esbuild.buildSync({
  entryPoints: [path.join(__dirname, 'adapter.js')],
  bundle: true,
  format: 'iife',
  outfile: path.join(wwwDir, 'adapter.bundle.js'),
  minify: true,
  target: ['chrome100'],
  logLevel: 'info',
});

// 3. 注入 adapter（须在 app.js 之前执行：app.js 依赖 adapter 挂载的 window.desktop）
//    2026-12-29 桌面版外置化后 index.html 无裸 <script>，注入点改为 <script src="app.js">；
//    回退裸 <script> 兼容旧内联版。
const markers = ['<script src="app.js"', '<script>'];
if (!html.includes('adapter.bundle.js')) {
  let idx = -1;
  for (const m of markers) {
    const i = html.indexOf(m);
    if (i >= 0) { idx = i; break; }
  }
  if (idx < 0) throw new Error('未找到 <script> 注入点（app.js 外置引用与内联 <script> 都不存在）');
  html = html.slice(0, idx) + '<script src="adapter.bundle.js"></script>\n' + html.slice(idx);
}

fs.writeFileSync(path.join(wwwDir, 'index.html'), html);
console.log('SYNC OK: www/index.html', html.length, 'chars; www/adapter.bundle.js', fs.statSync(path.join(wwwDir, 'adapter.bundle.js')).size, 'bytes');