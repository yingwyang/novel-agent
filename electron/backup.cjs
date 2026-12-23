const fs = require('node:fs');
const path = require('node:path');

/**
 * 每日备份：为 dbPath 建一份 date 命名的副本，保留最近 keep 份。
 * 用 WAL checkpoint 保证副本里是完整数据。
 * @returns {{ skipped?: boolean; created?: string; pruned: string[]; error?: string }}
 */
function backupDaily(dbPath, opts = {}) {
  const keep = opts.keep ?? 7;
  const dir = opts.dir || path.join(path.dirname(dbPath), 'backups');
  const now = opts.now || new Date();
  const pruned = [];

  try {
    if (!fs.existsSync(dbPath)) return { pruned, error: 'db 不存在' };
    fs.mkdirSync(dir, { recursive: true });

    const day = now.getFullYear()
      + String(now.getMonth() + 1).padStart(2, '0')
      + String(now.getDate()).padStart(2, '0');
    const target = path.join(dir, 'novel-' + day + '.db');

    // 先清理超量的旧备份（即使今天已经备份过也要清）
    const pruneNow = () => {
      const files = fs.readdirSync(dir)
        .filter(f => /^novel-\d{8}\.db$/.test(f))
        .sort();
      while (files.length > keep) {
        const old = files.shift();
        fs.unlinkSync(path.join(dir, old));
        pruned.push(old);
      }
    };

    if (fs.existsSync(target)) {
      pruneNow();
      return { skipped: true, pruned };
    }

    // checkpoint：把 WAL 里的数据合并回主库，副本才完整。
    // 失败不阻断备份——库文件损坏时反而更该留个副本。
    try {
      const Database = require('better-sqlite3');
      const tmp = new Database(dbPath);
      try { tmp.pragma('wal_checkpoint(TRUNCATE)'); } finally { tmp.close(); }
    } catch { /* 不是有效库或打不开，直接复制原文件 */ }

    fs.copyFileSync(dbPath, target);

    pruneNow();
    return { created: path.basename(target), pruned };
  } catch (e) {
    return { pruned, error: e && e.message ? e.message : String(e) };
  }
}

/** 清理备份目录里误留的 -shm / -wal（打开过备份文件会生成） */
function cleanSidecars(dir) {
  const removed = [];
  try {
    for (const f of fs.readdirSync(dir)) {
      if (/^novel-\d{8}\.db-(shm|wal)$/.test(f)) {
        fs.unlinkSync(path.join(dir, f));
        removed.push(f);
      }
    }
  } catch { /* 目录不存在就算了 */ }
  return removed;
}

/** 列出已有备份，按日期倒序 */
function listBackups(opts = {}) {
  const dbPath = opts.dbPath;
  const dir = opts.dir || (dbPath ? path.join(path.dirname(dbPath), 'backups') : null);
  if (!dir || !fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(f => /^novel-\d{8}\.db$/.test(f))
    .sort()
    .reverse()
    .map(f => {
      const st = fs.statSync(path.join(dir, f));
      const d = f.match(/novel-(\d{4})(\d{2})(\d{2})\.db/);
      return {
        file: f,
        date: d ? d[1] + '-' + d[2] + '-' + d[3] : '',
        size: st.size,
        mtime: st.mtimeMs,
      };
    });
}

/**
 * 从备份恢复数据库。
 * 恢复前会先把当前库存一份 pre-restore 副本，避免恢复错了没法回头。
 */
function restoreBackup(dbPath, file, opts = {}) {
  const dir = opts.dir || path.join(path.dirname(dbPath), 'backups');
  const src = path.join(dir, file);
  if (!/^novel-\d{8}\.db$/.test(file)) return { error: '文件名不合法' };
  if (!fs.existsSync(src)) return { error: '备份不存在：' + file };

  try {
    // 先给当前库留个后路
    const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
    const safety = path.join(dir, 'pre-restore-' + stamp + '.db');
    if (fs.existsSync(dbPath)) fs.copyFileSync(dbPath, safety);

    // 清掉 -wal/-shm，否则恢复后可能读到旧 WAL
    for (const ext of ['-wal', '-shm']) {
      const side = dbPath + ext;
      if (fs.existsSync(side)) fs.unlinkSync(side);
    }

    fs.copyFileSync(src, dbPath);
    cleanSidecars(dir);
    return { ok: true, safety: path.basename(safety), restored: file };
  } catch (e) {
    return { error: e && e.message ? e.message : String(e) };
  }
}

module.exports = { backupDaily, cleanSidecars, listBackups, restoreBackup };