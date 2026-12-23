const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'release', 'novel-agent');

function rm(p) { if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true }); }
function cp(src, dst) { fs.cpSync(src, dst, { recursive: true }); }

console.log('清理', OUT);
rm(OUT);
fs.mkdirSync(OUT, { recursive: true });

console.log('复制 Electron 运行时');
cp(path.join(ROOT, 'node_modules/electron/dist'), OUT);

const appDir = path.join(OUT, 'resources', 'app');
fs.mkdirSync(appDir, { recursive: true });

console.log('复制应用文件');
cp(path.join(ROOT, 'dist'), path.join(appDir, 'dist'));
// 整个 electron 目录一起复制，避免以后加文件忘了同步
cp(path.join(ROOT, 'electron'), path.join(appDir, 'electron'));
// 打包后自检：关键文件必须在
for (const must of ['electron/main.cjs', 'electron/backup.cjs', 'scripts/serve.ts', 'packages/server/dist/index.js', 'packages/store/dist/index.js']) {
  const f = path.join(appDir, must);
  if (!fs.existsSync(f)) { console.error('打包缺少文件: ' + must); process.exit(1); }
}
fs.mkdirSync(path.join(appDir, 'data'), { recursive: true });
// 先 checkpoint：WAL 里的最新写入不在主文件里，直接 copy 会打出一个旧库当 seed
try {
  const Database = require('better-sqlite3');
  const tmp = new Database(path.join(ROOT, 'data/novel.db'));
  try { tmp.pragma('wal_checkpoint(TRUNCATE)'); } finally { tmp.close(); }
  console.log('已 checkpoint，seed 是完整库');
} catch (e) {
  console.log('checkpoint 跳过（库打不开或不是 sqlite）:', e && e.message);
}
fs.copyFileSync(path.join(ROOT, 'data/novel.db'), path.join(appDir, 'data/novel.db'));

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const slim = {
  name: pkg.name, version: pkg.version, main: 'electron/main.cjs',
  type: 'commonjs', dependencies: { 'better-sqlite3': pkg.devDependencies['better-sqlite3'] || '^13.2.0' }
};
fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify(slim, null, 2));

console.log('复制 better-sqlite3');
const nm = path.join(appDir, 'node_modules');
fs.mkdirSync(nm, { recursive: true });
const bs = fs.realpathSync(path.join(ROOT, 'node_modules/better-sqlite3'));
cp(bs, path.join(nm, 'better-sqlite3'));
rm(path.join(nm, 'better-sqlite3/src'));
rm(path.join(nm, 'better-sqlite3/deps'));
rm(path.join(nm, 'better-sqlite3/build'));

console.log('改名 exe');
const exe = path.join(OUT, 'electron.exe');
const target = path.join(OUT, 'novel-agent.exe');
if (fs.existsSync(exe)) fs.renameSync(exe, target);

const size = (p) => { let s = 0; for (const f of fs.readdirSync(p, { withFileTypes: true })) { const q = path.join(p, f.name); s += f.isDirectory() ? size(q) : fs.statSync(q).size; } return s; };
console.log('完成:', target, Math.round(size(OUT) / 1024 / 1024) + ' MB');