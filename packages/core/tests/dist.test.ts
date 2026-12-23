import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(HERE, '../dist');

describe('发布产物', () => {
  it('dist/index.js 存在且是 ESM（有 export 语句）', () => {
    const p = resolve(DIST, 'index.js');
    expect(existsSync(p)).toBe(true);
    const s = readFileSync(p, 'utf8');
    expect(s).toContain('export {');
    // 关键符号都在
    for (const sym of ['check', 'runWorkflow', 'Registry', 'validateWorkflow', 'evalCondition', 'canvasToGraph']) {
      expect(s, sym + ' 未导出').toContain(sym);
    }
  });

  it('dist/index.d.ts 存在并导出 11 个模块', () => {
    const p = resolve(DIST, 'index.d.ts');
    expect(existsSync(p)).toBe(true);
    const s = readFileSync(p, 'utf8');
    expect((s.match(/export /g) || []).length).toBe(12);   // 加了 cache
  });

  it('每个源码模块都有对应 .d.ts', () => {
    for (const m of ['rules', 'engine', 'nodes', 'nodes-extra', 'nodes-p1', 'diff', 'types', 'workflow', 'registry', 'expr', 'canvas']) {
      expect(existsSync(resolve(DIST, m + '.d.ts')), m + '.d.ts 缺失').toBe(true);
    }
  });

  it('package.json 的 main/types 指向 dist', () => {
    const pkg = JSON.parse(readFileSync(resolve(HERE, '../package.json'), 'utf8'));
    expect(pkg.main).toBe('./dist/index.js');
    expect(pkg.types).toBe('./dist/index.d.ts');
    expect(pkg.dependencies).toEqual({});
    expect(pkg.exports['.'].import).toBe('./dist/index.js');
  });

  it('dist/index.js 不含裸模块导入（零依赖）', () => {
    const s = readFileSync(resolve(DIST, 'index.js'), 'utf8');
    const imports = s.match(/^import .* from ['"][^.'"][^'"]*['"]/gm) || [];
    expect(imports).toEqual([]);
  });
});