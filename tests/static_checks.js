/* static_checks.js — 音集 MusicHub 静态闸门（2027-01-01）
 * 8 项：语法/lint、IPC 三向（调用方集合含 tests/）、重复注册、glue、乱码、死符号、id 交叉、git 卫生。
 * 用法：node tests/static_checks.js   （exit 0 = 全过）
 */
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const R = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const app = R('app.js'), main = R('main.js'), pre = R('preload.js');
const mini = fs.existsSync(path.join(ROOT, 'mini-preload.js')) ? R('mini-preload.js') : '';
const html = R('index.html');
const testsSrc = fs.readdirSync(path.join(ROOT, 'tests')).filter(f => f.endsWith('.js'))
  .map(f => fs.readFileSync(path.join(ROOT, 'tests', f), 'utf8')).join('\n');
const allExt = app + main + pre + mini + html + testsSrc;
const results = [];
const chk = (name, ok, detail) => results.push({ name, ok, detail });

/* ── 1. 语法 + lint ── */
try {
  for (const f of ['app.js', 'main.js', 'preload.js', 'mini-preload.js']) execSync(`node --check "${path.join(ROOT, f)}"`, { stdio: 'pipe' });
  const lint = execSync(`npm run lint`, { cwd: ROOT, stdio: 'pipe', encoding: 'utf8', shell: true });
  const errs = (lint.match(/error|warning/g) || []).length;
  chk('1 语法+lint', errs === 0, `lint 命中 ${errs}`);
} catch (e) { chk('1 语法+lint', false, String(e.message).slice(0, 90)); }

/* ── 2. IPC 三向（调用方集合 = app + tests/）── */
const handles = new Set([...main.matchAll(/ipcMain\.handle\('([^']+)'/g)].map(m => m[1]));
const ones = new Set([...main.matchAll(/ipcMain\.on\('([^']+)'/g)].map(m => m[1]));
const pInv = new Set([...pre.matchAll(/ipcRenderer\.invoke\('([^']+)'/g)].map(m => m[1]));
const pSend = new Set([...pre.matchAll(/ipcRenderer\.send\('([^']+)'/g)].map(m => m[1]));
const pOn = new Set([...pre.matchAll(/ipcRenderer\.on\('([^']+)'/g)].map(m => m[1]));
const missH = [...handles].filter(c => !(pInv.has(c) || pSend.has(c) || pOn.has(c)));
chk('2a handler 全有桥', missH.length === 0, missH.join(',') || `${handles.size} 个`);
const missS = [...pOn].filter(c => !new RegExp(`send\\(\\s*'${c}'`).test(main));
chk('2b on 订阅全有 main send', missS.length === 0, missS.join(',') || `${pOn.size} 个`);
const api = new Set([...pre.matchAll(/^  (\w+):/gm)].map(m => m[1]));
const appApi = new Set([...(app + testsSrc).matchAll(/window\.desktop\.(\w+)/g)].map(m => m[1]));
const missApi = [...appApi].filter(n => !api.has(n) && n !== 'importLoginState' && n !== 'localPlayUrl');
chk('2c 调用方全有 API（含 tests/）', missApi.length === 0, missApi.join(',') || `api=${api.size}`);
const deadApi = [...api].filter(n => !new RegExp(`\\b${n}\\b`).test(allExt));
chk('2d API 无死桥', deadApi.length === 0, deadApi.join(',') || '');

/* ── 3. 重复注册 ── */
const dup = (list) => { const c = {}; list.forEach(x => c[x] = (c[x] || 0) + 1); return Object.entries(c).filter(([, v]) => v > 1); };
chk('3a handle 无重复', dup([...main.matchAll(/ipcMain\.handle\('([^']+)'/g)].map(m => m[1])).length === 0, '');
chk('3b on 无重复', dup([...main.matchAll(/ipcMain\.on\('([^']+)'/g)].map(m => m[1])).length === 0, '');
chk('3c preload 键无重复', dup([...pre.matchAll(/^  (\w+):/gm)].map(m => m[1])).length === 0, '');
const fnC = {};
for (const m of app.matchAll(/^(\s+)function (\w+)\(/gm)) { const k = m[1] + m[2]; fnC[k] = (fnC[k] || 0) + 1; }
chk('3d app 函数同层无重复', Object.values(fnC).every(v => v === 1), `${Object.keys(fnC).length} 个`);

/* ── 4. glue（真粘连签名：} + 2空格+标识符 / }标识符 / , 4空格+标识符）── */
const glue = [];
[['app', app], ['main', main], ['pre', pre], ['mini', mini]].forEach(([f, txt]) => {
  txt.split('\n').forEach((l, i) => {
    if (/\{2\}|\{\d|\\\d|\$\{|\/\^/.test(l)) return; // 正则/模板豁免
    if (/\}\s{2,}[A-Za-z_$]|\}[A-Za-z_$]|,\s{4,}[A-Za-z_$]/.test(l)) glue.push(`${f} L${i + 1}| ${l.trim().slice(0, 80)}`);
  });
});
chk('4 glue 零残留', glue.length === 0, glue.join(' ; ') || '');

/* ── 5. 乱码（硬模式：——? / ?20xx / （? / ）? / ?，）── */
const mo = [];
[['app', app], ['main', main]].forEach(([f, txt]) => {
  txt.split('\n').forEach((l, i) => {
    if (/——\?|\?20\d\d|（\?|）\?|\?，/.test(l)) mo.push(`${f} L${i + 1}| ${l.trim().slice(0, 80)}`);
  });
});
chk('5 乱码零残留', mo.length === 0, mo.join(' ; ') || '');

/* ── 6. 死符号（调用方集合含 tests/ + html）── */
const dead = [];
[['app', app], ['main', main]].forEach(([f, txt]) => {
  for (const m of txt.matchAll(/^  (?:async )?function (\w+)\(/gm)) {
    if ((allExt.match(new RegExp(`\\b${m[1]}\\b`, 'g')) || []).length <= 1) dead.push(`${f}:fn ${m[1]}`);
  }
  for (const m of txt.matchAll(/^  (?:const|let) (\w+) =/gm)) {
    if (/^[A-Z_]{2,}$/.test(m[1])) continue;
    if ((allExt.match(new RegExp(`\\b${m[1]}\\b`, 'g')) || []).length <= 1) dead.push(`${f}:var ${m[1]}`);
  }
});
chk('6 死符号（含 tests/）', dead.length === 0, dead.join(', ') || '');

/* ── 7. id 交叉引用 ── */
const idsHtml = new Set([...html.matchAll(/id="([\w-]+)"/g)].map(m => m[1]));
const idsDyn = new Set([
  ...[...app.matchAll(/\.id = '([\w-]+)'/g)].map(m => m[1]),
  ...[...app.matchAll(/id="([\w-]+)"/g)].map(m => m[1]),
  ...[...app.matchAll(/syncId: '([\w-]+)'/g)].map(m => m[1]),
]);
const idsJs = new Set([
  ...[...app.matchAll(/\$\('#([\w-]+)'\)/g)].map(m => m[1]),
  ...[...app.matchAll(/getElementById\('([\w-]+)'\)/g)].map(m => m[1]),
  ...[...app.matchAll(/querySelector\('#([\w-]+)/g)].map(m => m[1]),
]);
const missId = [...idsJs].filter(x => !idsHtml.has(x) && !idsDyn.has(x));
chk('7 id 交叉引用', missId.length === 0, missId.join(',') || `${idsJs.size} 个`);

/* ── 8. git 卫生 ── */
try {
  const dc = execSync('git diff --check', { cwd: ROOT, stdio: 'pipe', encoding: 'utf8', shell: true }).trim();
  chk('8 git diff --check', dc.length === 0, dc.split('\n')[0] || '干净');
} catch (e) { chk('8 git diff --check', false, String(e.message).slice(0, 60)); }

/* ── 输出 ── */
let fails = 0;
for (const r of results) {
  if (!r.ok) fails++;
  console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
}
console.log(fails === 0 ? 'STATIC ALL PASS' : `STATIC ${fails} FAIL`);
process.exit(fails === 0 ? 0 : 1);