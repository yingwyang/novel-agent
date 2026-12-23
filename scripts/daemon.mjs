/**
 * 后台起服务：detached + unref，父进程退出后子进程继续跑。
 * 起之前先探端口：被占就直接报错，否则 serve 会自动 +1，客户端连的还是旧实例。
 * 用法：NOVEL_API_KEY=xxx node scripts/daemon.mjs [port]
 */
import { spawn } from 'node:child_process';
import { openSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.argv[2] || '4000');

function probe(p) {
  return new Promise((res) => {
    const s = createServer();
    s.once('error', () => res(false));
    s.once('listening', () => s.close(() => res(true)));
    s.listen(p, '127.0.0.1');
  });
}

if (!(await probe(port))) {
  console.error('端口 ' + port + ' 已被占用。先停掉旧实例：');
  console.error('  powershell -Command "Get-CimInstance Win32_Process -Filter \\"Name=\'node.exe\\" | Where CommandLine -like \'*serve.ts*\' | ForEach { Stop-Process -Id $_.ProcessId -Force }"');
  process.exit(1);
}

const out = openSync(resolve(ROOT, 'serve.log'), 'w');
const err = openSync(resolve(ROOT, 'serve.err.log'), 'w');

const child = spawn(process.execPath, ['--experimental-strip-types', resolve(ROOT, 'scripts/serve.ts'), String(port)], {
  cwd: ROOT,
  detached: true,
  windowsHide: true,
  stdio: ['ignore', out, err],
  env: process.env,
});
child.unref();
console.log('daemon started, pid=' + child.pid + ' port=' + port);
