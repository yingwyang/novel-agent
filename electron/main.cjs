/**
 * 桌面壳：只做三件事——起本地服务、开窗口、退出时收尸。
 *
 * 数据、规则、工作流全在 packages/server 里，渲染层走 HTTP。
 * 这里不再有第二个 DataSource，也没有 IPC 通道。
 */
const { app, BrowserWindow, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.NOVEL_PORT || 47821);

let serverProc = null;
let quitting = false;

/** 每天首次启动把各本书的库复制一份——桌面不再直连数据库，只能按文件备份 */
function backupBooks() {
  try {
    const booksRoot = process.env.NOVEL_HOME || path.join(ROOT, '..', 'books');
    if (!fs.existsSync(booksRoot)) return;
    const day = new Date().toISOString().slice(0, 10);
    const dest = path.join(booksRoot, '.backups', day);
    if (fs.existsSync(dest)) return;
    fs.mkdirSync(dest, { recursive: true });
    for (const dir of fs.readdirSync(booksRoot)) {
      const db = path.join(booksRoot, dir, 'book.db');
      if (fs.existsSync(db)) {
        fs.copyFileSync(db, path.join(dest, dir + '.db'));
      }
    }
  } catch (e) {
    console.error('[backup] 跳过:', e.message);
  }
}

/** Electron 自带的 Node 以 RUN_AS_NODE 模式跑 serve.ts，不必依赖系统装了 node */
function startServer() {
  return new Promise((resolve, reject) => {
    const serveTs = path.join(ROOT, 'scripts', 'serve.ts');
    if (!fs.existsSync(serveTs)) return reject(new Error('找不到 scripts/serve.ts'));

    serverProc = spawn(process.execPath, ['--experimental-strip-types', serveTs, String(PORT)], {
      cwd: ROOT,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) { settled = true; reject(new Error('服务启动超时（20s）')); }
    }, 20000);

    let buf = '';
    serverProc.stdout.on('data', (d) => {
      buf += String(d);
      const m = /NOVEL_URL=(\S+)/.exec(buf);
      if (m && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    serverProc.stderr.on('data', (d) => {
      const t = String(d);
      if (!/ExperimentalWarning|trace-warnings/.test(t)) process.stderr.write('[server] ' + t);
    });
    serverProc.on('exit', (code) => {
      if (!settled) { settled = true; clearTimeout(timer); reject(new Error('服务退出，code=' + code)); }
      if (!quitting) console.error('[server] 意外退出，code=' + code);
    });
  });
}

function createWindow(url) {
  const win = new BrowserWindow({
    width: 1360,
    height: 900,
    backgroundColor: '#1B1A18',
    title: 'novel-agent',
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  Menu.setApplicationMenu(null);
  win.loadURL(url);
  return win;
}

app.whenReady().then(async () => {
  backupBooks();
  try {
    const url = await startServer();
    createWindow(url);
  } catch (e) {
    const { dialog } = require('electron');
    dialog.showErrorBox('启动失败', String(e && e.message ? e.message : e));
    app.quit();
  }
});

app.on('window-all-closed', () => { app.quit(); });

app.on('before-quit', () => {
  quitting = true;
  if (serverProc && !serverProc.killed) {
    try { serverProc.kill(); } catch { /* 已退出 */ }
  }
});
