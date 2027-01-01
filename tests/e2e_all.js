/* e2e_all.js — 音集 MusicHub 全量闸门（2027-01-01）
 * 静态 8 项（tests/static_checks.js）+ 运行时 7 脚本，一条命令、退出码判定。
 * 收敛纪律：改完代码 → 跑这个 → 全绿才算完。
 * 用法：node tests/e2e_all.js
 * 注：static_checks 内的 exec() 入参均为脚本内静态串（文件名/固定命令），无外部输入。
 */
const { execSync, spawnSync } = require('child_process');
const path = require('path');
const ROOT = path.join(__dirname, '..');

/* ── 静态闸门 ── */
console.log('════════ 静态闸门 ════════');
let staticFail = 1;
try {
  const out = execSync('node tests/static_checks.js', { cwd: ROOT, stdio: 'pipe', encoding: 'utf8', shell: true });
  process.stdout.write(out);
  staticFail = 0;
} catch (e) {
  process.stdout.write((e.stdout || '') + (e.stderr || ''));
  staticFail = 1;
}

/* ── 运行时闸门：7 脚本 ── */
const SCRIPTS = ['batch2', 'features', 'particles2', 'stage', 'v108', 'mini_lyric', 'optimize'];
console.log('\n════════ 运行时闸门 ════════');
let rtFails = [];
for (const s of SCRIPTS) {
  const t0 = Date.now();
  let out = '';
  try {
    out = execSync(`node tests/e2e_${s}.js`, { cwd: ROOT, stdio: 'pipe', encoding: 'utf8', timeout: 150000, shell: true });
  } catch (e) {
    out = (e.stdout || '') + (e.stderr || '');
  }
  const dt = ((Date.now() - t0) / 1000).toFixed(1);
  // 判定：optimize 打 "N pass / M fail"；其余打 E2E_PASS true/false
  let pass = null, note = '';
  const pm = out.match(/(\d+) pass \/ (\d+) fail/);
  if (pm) { pass = pm[2] === '0' && +pm[1] > 0; note = `${pm[1]}/${pm[2]}`; }
  else {
    const fm = out.match(/E2E_PASS (\w+)/);
    if (fm) pass = fm[1] === 'true';
    const res = out.match(/E2E_(?:RESULT|FAILS|ERROR)[^\n]{0,70}/);
    if (res && !pass) note = res[0].slice(0, 70);
  }
  const ok = pass === true;
  if (!ok) rtFails.push(s);
  console.log(`${ok ? '✓' : '✗'} e2e_${s}${note ? '  — ' + note : ''}  (${dt}s)`);
}

console.log('\n════════ 判定 ════════');
const total = rtFails.length + staticFail;
if (total === 0) console.log('✅ ALL GREEN — 静态 + 7 脚本全过');
else { console.log(`❌ ${total} 项失败` + (rtFails.length ? '：' + rtFails.join(', ') : '')); }
process.exit(total === 0 ? 0 : 1);