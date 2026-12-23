// 一键验收：构建 + 类型检查 + 测试 + 预设校验
// 顺序有依赖：server/mcp 的类型检查要读 core 的 dist/*.d.ts，所以先 build。
import { execSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const steps = [
  ['构建三包', 'pnpm build:all'],
  ['类型检查 core', 'cd packages/core && npx tsc --noEmit'],
  ['类型检查 store', 'cd packages/store && npx tsc --noEmit'],
  ['类型检查 server', 'cd packages/server && npx tsc --noEmit'],
  ['类型检查 mcp', 'cd packages/mcp && npx tsc --noEmit'],
  ['类型检查前端', 'npx tsc --noEmit'],
  ['测试 core', 'cd packages/core && npx vitest run'],
  ['测试 store', 'cd packages/store && npx vitest run'],
  ['测试 server', 'cd packages/server && npx vitest run'],
  ['测试 mcp', 'cd packages/mcp && npx vitest run'],
  ['校验预设', 'node --experimental-strip-types scripts/validate-workflows.ts'],
  ['构建前端', 'npx vite build'],
];

let failed = 0;
for (const [name, cmd] of steps) {
  process.stdout.write(('▶ ' + name).padEnd(24));
  try {
    execSync(cmd, { stdio: 'pipe', cwd: ROOT });
    console.log('✅');
  } catch (e) {
    console.log('❌');
    console.log(String(e.stdout || e.message).slice(-800));
    failed++;
  }
}
console.log('');
console.log(failed === 0 ? '全部通过' : failed + ' 步失败');
process.exit(failed === 0 ? 0 : 1);
