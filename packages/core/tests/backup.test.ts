import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readdirSync, existsSync, copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { backupDaily, cleanSidecars, listBackups, restoreBackup } = require('../../../electron/backup.cjs');

let dir: string;
let dbPath: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bk-'));
  dbPath = join(dir, 'novel.db');
  writeFileSync(dbPath, 'FAKE-DB-CONTENT');
});
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

const dateOf = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12, 0, 0);

describe('每日备份', () => {
  it('首次调用创建当天备份', () => {
    const r = backupDaily(dbPath, { now: dateOf(2026, 11, 21) });
    expect(r.created).toBe('novel-20261121.db');
    expect(existsSync(join(dir, 'backups', 'novel-20261121.db'))).toBe(true);
  });

  it('同一天再调用会跳过', () => {
    backupDaily(dbPath, { now: dateOf(2026, 11, 21) });
    const r = backupDaily(dbPath, { now: dateOf(2026, 11, 21) });
    expect(r.skipped).toBe(true);
    expect(r.created).toBeUndefined();
  });

  it('备份内容是原文件的完整副本', () => {
    backupDaily(dbPath, { now: dateOf(2026, 11, 21) });
    const { readFileSync } = require('node:fs');
    const copy = readFileSync(join(dir, 'backups', 'novel-20261121.db'), 'utf8');
    expect(copy).toBe('FAKE-DB-CONTENT');
  });

  it('本地日期而非 UTC：深夜和凌晨算同一天', () => {
    // 北京 2026-11-21 03:00 = UTC 2026-11-20 19:00
    const lateNight = new Date(2026, 10, 21, 3, 0, 0);
    const r = backupDaily(dbPath, { now: lateNight });
    expect(r.created).toBe('novel-20261121.db');
  });

  it('超过保留数时清理最旧的', () => {
    const bdir = join(dir, 'backups');
    mkdirSync(bdir, { recursive: true });
    for (let d = 1; d <= 10; d++) {
      writeFileSync(join(bdir, 'novel-202611' + String(d).padStart(2, '0') + '.db'), 'old');
    }
    const r = backupDaily(dbPath, { now: dateOf(2026, 11, 21), keep: 7 });
    expect(r.created).toBe('novel-20261121.db');
    const left = readdirSync(bdir).filter(f => f.endsWith('.db')).sort();
    expect(left.length).toBe(7);
    expect(left[0]).toBe('novel-20261105.db');   // 前 4 份被删
    expect(left[left.length - 1]).toBe('novel-20261121.db');
  });

  it('保留数内的不删', () => {
    const bdir = join(dir, 'backups');
    mkdirSync(bdir, { recursive: true });
    for (let d = 18; d <= 20; d++) {
      writeFileSync(join(bdir, 'novel-202611' + d + '.db'), 'old');
    }
    const r = backupDaily(dbPath, { now: dateOf(2026, 11, 21), keep: 7 });
    expect(r.pruned).toEqual([]);
    expect(readdirSync(bdir).filter(f => f.endsWith('.db')).length).toBe(4);
  });

  it('不碰命名规则外的文件', () => {
    const bdir = join(dir, 'backups');
    mkdirSync(bdir, { recursive: true });
    writeFileSync(join(bdir, 'important.txt'), 'keep me');
    writeFileSync(join(bdir, 'other.db'), 'keep me too');
    backupDaily(dbPath, { now: dateOf(2026, 11, 21) });
    expect(existsSync(join(bdir, 'important.txt'))).toBe(true);
    expect(existsSync(join(bdir, 'other.db'))).toBe(true);
  });

  it('db 不存在时返回错误不崩', () => {
    const r = backupDaily(join(dir, 'nope.db'));
    expect(r.error).toBeTruthy();
  });

  it('cleanSidecars 清掉 -shm/-wal', () => {
    const bdir = join(dir, 'backups');
    mkdirSync(bdir, { recursive: true });
    writeFileSync(join(bdir, 'novel-20261121.db'), 'x');
    writeFileSync(join(bdir, 'novel-20261121.db-shm'), 'x');
    writeFileSync(join(bdir, 'novel-20261121.db-wal'), 'x');
    const removed = cleanSidecars(bdir);
    expect(removed.length).toBe(2);
    expect(readdirSync(bdir)).toEqual(['novel-20261121.db']);
  });
  it('今天已备份但历史超量时，跳过创建但仍然清理', () => {
    const bdir = join(dir, 'backups');
    mkdirSync(bdir, { recursive: true });
    // 已有今天的备份
    writeFileSync(join(bdir, 'novel-20261121.db'), 'today');
    // 再加 10 份历史，共 11 份，超出 keep=7
    for (let d = 1; d <= 10; d++) {
      writeFileSync(join(bdir, 'novel-202611' + String(d).padStart(2, '0') + '.db'), 'old');
    }
    const r = backupDaily(dbPath, { now: dateOf(2026, 11, 21), keep: 7 });
    expect(r.skipped).toBe(true);
    expect(r.pruned.length).toBe(4);
    const left = readdirSync(bdir).filter(f => f.endsWith('.db')).sort();
    expect(left.length).toBe(7);
    expect(left[0]).toBe('novel-20261105.db');
    expect(left[left.length - 1]).toBe('novel-20261121.db');
  });
  it('listBackups 按日期倒序返回', () => {
    const bdir = join(dir, 'backups');
    mkdirSync(bdir, { recursive: true });
    for (const d of ['20261101', '20261115', '20261108']) {
      writeFileSync(join(bdir, 'novel-' + d + '.db'), 'x');
    }
    const list = listBackups({ dbPath });
    expect(list.length).toBe(3);
    expect(list[0].date).toBe('2026-11-15');
    expect(list[2].date).toBe('2026-11-01');
    expect(list[0].size).toBeGreaterThan(0);
  });

  it('listBackups：目录不存在返回空数组', () => {
    expect(listBackups({ dbPath })).toEqual([]);
  });

  it('restoreBackup 恢复并留下 pre-restore 副本', () => {
    const bdir = join(dir, 'backups');
    mkdirSync(bdir, { recursive: true });
    writeFileSync(join(bdir, 'novel-20261101.db'), 'RESTORED-CONTENT');
    const r = restoreBackup(dbPath, 'novel-20261101.db');
    expect(r.ok).toBe(true);
    expect(r.restored).toBe('novel-20261101.db');
    const { readFileSync } = require('node:fs');
    expect(readFileSync(dbPath, 'utf8')).toBe('RESTORED-CONTENT');
    // 原来的 FAST-DB-CONTENT 被存成 pre-restore
    expect(r.safety).toMatch(/^pre-restore-/);
    expect(readFileSync(join(bdir, r.safety), 'utf8')).toBe('FAKE-DB-CONTENT');
  });

  it('restoreBackup 拒绝非法文件名（防路径穿越）', () => {
    expect(restoreBackup(dbPath, '../../../etc/passwd').error).toBe('文件名不合法');
    expect(restoreBackup(dbPath, 'evil.db').error).toBe('文件名不合法');
  });

  it('restoreBackup 备份不存在时报错', () => {
    const r = restoreBackup(dbPath, 'novel-20991231.db');
    expect(r.error).toContain('不存在');
  });

  it('restoreBackup 会清掉 -wal/-shm 避免读到旧数据', () => {
    const bdir = join(dir, 'backups');
    mkdirSync(bdir, { recursive: true });
    writeFileSync(join(bdir, 'novel-20261101.db'), 'NEW');
    writeFileSync(dbPath + '-wal', 'stale-wal');
    writeFileSync(dbPath + '-shm', 'stale-shm');
    const r = restoreBackup(dbPath, 'novel-20261101.db');
    expect(r.ok).toBe(true);
    expect(existsSync(dbPath + '-wal')).toBe(false);
    expect(existsSync(dbPath + '-shm')).toBe(false);
  });
});
