// MapNG desktop: the web app in a window, its level export in a full Node
// process (no 4 GB tab heap), the level written straight into BeamNG's mods.
import { app, BrowserWindow, dialog, ipcMain, Menu, net, Notification, protocol, screen, session as electronSession, shell } from 'electron';
import { missingParts, incompleteMessage, inArchiveTemp, softwareGraphics } from './installCheck.js';
import { menuText, updaterText, networkText, startText } from './menuText.js';
import { activityHtml, activityRows, noteHost, watchSession } from './networkActivity.js';
import { allowedUrl, setOwnServer } from './networkGuard.js';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findModsFolder } from './modsFolder.js';
import { listMapngLevels, readZipFile, zipEntries } from './levelLibrary.js';
import { startUpdater } from './updater.js';
import { pendingCrash, prepareReport, sendReport, startCrashReporter } from './crashReports.js';

// ---- who may ask the main process for anything ----
// The window's bridge (preload.cjs) belongs to the window, not to the page in it: were the window
// ever on another page (a link followed, a redirect), that page would have the bridge too. So the
// window is kept on the app's own pages (guardNavigation, below), and every request is turned away
// unless the app's own page sent it.
const APP_ORIGIN = 'app://mapng';
const isAppUrl = (url) => typeof url === 'string' && (url === APP_ORIGIN || url.startsWith(`${APP_ORIGIN}/`));
const fromApp = (event) => { try { return isAppUrl(event.senderFrame?.url); } catch { return false; } };
const handleUnguarded = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, listener) => handleUnguarded(channel, (event, ...args) => {
  if (!fromApp(event)) throw new Error('not allowed');
  return listener(event, ...args);
});
/** Whether `file` is inside one of `roots` (after resolving: no "..", no other drive, no network share). */
const insideAny = (file, roots) => {
  if (typeof file !== 'string' || !file || file.startsWith('\\\\') || file.startsWith('//')) return false;
  const full = path.resolve(file);
  return roots.filter(Boolean).some((root) => { const r = path.resolve(root); return full === r || full.startsWith(r + path.sep); });
};
// What the app's page may load and run. The page holds the bridge to this process, so a script that
// got into it (out of map data, a pasted config, a server's answer) could ask for files and jobs.
// With this policy the page runs only the app's own script files: no script written into the page,
// none from another site, no plug-ins. Pictures and data may come from any https address (map
// tiles, elevation, the user's own Overpass server). The one script named by its hash is the
// quality report page's (services/sourceQuality.js REPORT_SCRIPT), which opens in a window of its own.
export const APP_CONTENT_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' 'sha256-9fg9IAi7LexDVzZ/P9bA7RyNdArj3xePT862wy1NKsI='",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https: data: blob:",
  "font-src 'self' data:",
  "media-src 'self' data: blob:",
  "frame-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');
// A file name the page may write into its job's folder: plain, and never the job's own description
// (Windows reads "JOB.JSON", "job.json." and "job.json::$DATA" as that same file).
const JOB_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/;
const isJobFileName = (name) => typeof name === 'string' && JOB_FILE_NAME.test(name) && !name.endsWith('.') && !/^job\.json/i.test(name);

const HERE = path.dirname(fileURLToPath(import.meta.url));
const API_ORIGIN = process.env.MAPNG_API_ORIGIN || 'https://mapng.com';
// (testing only: /api/share, /api/usage and /api/crash go here instead)
const TEST_API_ORIGIN = process.env.MAPNG_TEST_API_ORIGIN || '';
// (MAPNG_USER_DATA: settings and jobs somewhere else, for tests)
if (process.env.MAPNG_USER_DATA) app.setPath('userData', process.env.MAPNG_USER_DATA);

// Packaged: the built page, the export runner and a Node runtime sit in
// resources/ outside the asar (a separate Node cannot read inside one).
// Development: the repo's dist/, desktop/runner/ and the node on PATH.
const RES = app.isPackaged ? process.resourcesPath : null;
const DIST = RES ? path.join(RES, 'dist') : path.resolve(HERE, '..', 'dist');
const RUNNER_DIR = RES ? path.join(RES, 'runner') : path.join(HERE, 'runner');
const RUNNER = path.join(RUNNER_DIR, 'exportJob.mjs');
const GENERATOR = path.join(RUNNER_DIR, 'generateJob.mjs');
const PREFETCHER = path.join(RUNNER_DIR, 'prefetchJob.mjs');
const NODE = process.env.MAPNG_NODE
  || (RES ? path.join(RES, 'node', process.platform === 'win32' ? 'node.exe' : 'bin/node') : 'node');

// ---- settings ---------------------------------------------------------------

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function readSettings() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch { return {}; }
}
function writeSettings(patch) {
  const next = { ...readSettings(), ...patch };
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 1));
  return next;
}
const modsFolder = () => readSettings().modsFolder || findModsFolder();

async function chooseModsFolder(win) {
  const r = await dialog.showOpenDialog(win, {
    title: updaterText(readSettings().language || app.getLocale()).chooseMods,
    defaultPath: modsFolder() || app.getPath('documents'),
    properties: ['openDirectory', 'createDirectory'],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  writeSettings({ modsFolder: r.filePaths[0] });
  return r.filePaths[0];
}

// ---- the page ---------------------------------------------------------------

protocol.registerSchemesAsPrivileged([{
  scheme: 'app',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
}]);

function servePage() {
  protocol.handle('app', async (request) => {
    const url = new URL(request.url);
    // a generated terrain's files (the page reads them back by URL)
    const session = url.pathname.match(/^\/__terrain\/([\w-]{1,64})\/([\w.-]{1,128})$/);
    if (session) {
      const file = path.join(SESSIONS(), session[1], session[2]);
      if (!fs.existsSync(file)) return new Response(null, { status: 404 });
      return net.fetch(pathToFileURL(file).toString());
    }
    // a level's preview image, out of its zip in the mods folder
    const preview = url.pathname.match(/^\/__levelpreview\/([^/]+)\/([\w.-]{1,128})$/);
    if (preview) {
      const zipName = path.basename(decodeURIComponent(preview[1]));
      const folder = modsFolder();
      const bytes = folder ? (() => { try { return readZipFile(path.join(folder, zipName), `levels/${preview[2]}/preview.png`); } catch { return null; } })() : null;
      return bytes ? new Response(bytes, { headers: { 'content-type': 'image/png', 'cache-control': 'no-store' } }) : new Response(null, { status: 404 });
    }
    // GPXZ elevation asked for by the window (the source comparison): kept in the download cache under the
    // name the generate job looks for (runner/browserShims.mjs sourceKey), so a map generated from GPXZ
    // afterwards reads these tiles instead of spending calls on them again.
    if (request.method === 'GET' && /^\/api\/gpxz\/v1\/elevation\/(hires-raster|points)$/.test(url.pathname)) {
      const rel = `${url.pathname}${url.search}`;
      const key = crypto.createHash('sha1').update(`GET ${rel}  `).digest('hex');
      const metaFile = path.join(SOURCE_CACHE(), `${key}.json`); const bodyFile = path.join(SOURCE_CACHE(), `${key}.bin`);
      try {
        if (fs.existsSync(metaFile) && fs.existsSync(bodyFile)) {
          const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
          const now = new Date(); try { fs.utimesSync(metaFile, now, now); } catch { /* read-only */ }
          return new Response(fs.readFileSync(bodyFile), { status: meta.status, statusText: meta.statusText, headers: meta.headers });
        }
      } catch { /* unreadable entry: asked again */ }
      const live = await net.fetch(`${API_ORIGIN}${rel}`, { method: 'GET', headers: request.headers });
      if (live.status !== 200) return live;
      const bytes = Buffer.from(await live.arrayBuffer());
      const headers = Object.fromEntries([...live.headers.entries()].filter(([k]) => !/^(content-encoding|content-length|transfer-encoding|set-cookie)$/i.test(k)));
      try {
        fs.mkdirSync(SOURCE_CACHE(), { recursive: true });
        fs.writeFileSync(bodyFile, bytes);
        fs.writeFileSync(metaFile, JSON.stringify({ url: rel, method: 'GET', status: 200, statusText: live.statusText, headers, savedAt: Date.now() }));
      } catch { /* not kept: the answer is still used */ }
      return new Response(bytes, { status: 200, statusText: live.statusText, headers });
    }
    if (url.pathname.startsWith('/api/')) {
      // (as on mapng.com: its worker answers /api/*; MAPNG_TEST_API_ORIGIN sends
      // endpoints not yet live there to a local test server)
      const origin = TEST_API_ORIGIN && /^\/api\/(share|usage|crash)(\/|$)/.test(url.pathname) ? TEST_API_ORIGIN : API_ORIGIN;
      return net.fetch(`${origin}${url.pathname}${url.search}`, {
        method: request.method,
        headers: request.headers,
        body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
        duplex: 'half',
      });
    }
    const rel = path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
    let file = path.join(DIST, rel);
    if (!file.startsWith(DIST + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      file = path.join(DIST, 'index.html');
    }
    const served = await net.fetch(pathToFileURL(file).toString());
    // (the app's own page comes with its content policy: APP_CONTENT_POLICY, above)
    if (path.basename(file) !== 'index.html') return served;
    const headers = new Headers(served.headers);
    headers.set('Content-Security-Policy', APP_CONTENT_POLICY);
    return new Response(served.body, { status: served.status, headers });
  });
}

// The window opens as it was closed: its size and place (when that still
// fits on a connected screen) and maximised or full screen.
const MIN_W = 1024, MIN_H = 640;
function savedWindowState() {
  const w = readSettings().window;
  if (!w || !(w.width >= MIN_W) || !(w.height >= MIN_H)) return null;
  // (a monitor that is gone, or moved: only keep the place when most of the
  // window's title bar lands on a screen)
  const onScreen = Number.isFinite(w.x) && Number.isFinite(w.y) && screen.getAllDisplays().some(({ workArea: a }) => (
    w.x + w.width / 2 > a.x && w.x + w.width / 2 < a.x + a.width && w.y >= a.y - 8 && w.y + 40 < a.y + a.height
  ));
  return { width: w.width, height: w.height, ...(onScreen ? { x: w.x, y: w.y } : {}), maximized: !!w.maximized, fullScreen: !!w.fullScreen };
}
function rememberWindowState(win) {
  let timer = null;
  const save = () => {
    if (win.isDestroyed()) return;
    const b = win.getNormalBounds();   // (the size it returns to when un-maximised)
    writeSettings({ window: { x: b.x, y: b.y, width: b.width, height: b.height, maximized: win.isMaximized(), fullScreen: win.isFullScreen() } });
  };
  const later = () => { clearTimeout(timer); timer = setTimeout(save, 400); };
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) win.on(ev, later);
  win.on('close', () => { clearTimeout(timer); save(); });
}

function createWindow() {
  const saved = savedWindowState();
  const win = new BrowserWindow({
    width: saved?.width || 1440,
    height: saved?.height || 900,
    ...(saved && Number.isFinite(saved.x) ? { x: saved.x, y: saved.y } : {}),
    show: false,
    minWidth: MIN_W,
    minHeight: MIN_H,
    title: 'MapNG',
    backgroundColor: '#111111',
    webPreferences: {
      preload: path.join(HERE, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
    },
  });
  // the window stays on the app's own pages: a link to anywhere else opens in the user's browser
  const guardNavigation = (event, url) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    if (/^https?:/.test(url)) shell.openExternal(url);
  };
  win.webContents.on('will-navigate', guardNavigation);
  win.webContents.on('will-redirect', guardNavigation);
  // links out open in the user's browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    // (a page the app makes itself, shown in a window of its own: the elevation sources' quality report.
    // It opens empty and is then given the page; no preload, no access to the app)
    if (url === 'about:blank' || url === '') {
      return { action: 'allow', overrideBrowserWindowOptions: { width: 1100, height: 860, autoHideMenuBar: true, title: 'MapNG', webPreferences: { preload: undefined, sandbox: true, contextIsolation: true, nodeIntegration: false } } };
    }
    return { action: 'deny' };
  });
  // (in such a window: links out go to the user's browser, it opens no windows and goes nowhere but its page)
  win.webContents.on('did-create-window', (child) => {
    child.setMenuBarVisibility(false);
    child.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
    child.webContents.on('will-navigate', (event, url) => {
      if (url.startsWith('blob:')) return;
      event.preventDefault();
      if (/^https?:/.test(url)) shell.openExternal(url);
    });
  });
  // the page crashed or ran out of memory: reload it (at most once a minute,
  // so a crash on load can't loop), and the reloaded page offers a report
  let lastReload = 0;
  win.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || details.reason === 'killed') return;
    lastWindowCrash = { reason: details.reason, exitCode: details.exitCode, at: Date.now() };
    if (Date.now() - lastReload > 60_000 && !win.isDestroyed()) { lastReload = Date.now(); win.loadURL('app://mapng/'); }
  });
  // What the page downloads: Electron asks where to save each file. Two kinds get a ready dialog.
  win.webContents.session.on('will-download', (_event, item) => {
    const name = item.getFilename();
    // (an area's OSM data, "Download" in Map data: Electron asks where to
    // save it; the dialog opens in Downloads with the name filled in)
    if (/\.osm$/i.test(name)) {
      item.setSaveDialogOptions({
        defaultPath: path.join(app.getPath('downloads'), name),
        filters: [{ name: 'OpenStreetMap data', extensions: ['osm'] }],
      });
      return;
    }
    // (the elevation sources' quality report: the same, as a web page)
    if (/^mapng-elevation-quality-.*\.html$/i.test(name)) {
      item.setSaveDialogOptions({
        defaultPath: path.join(app.getPath('downloads'), name),
        filters: [{ name: 'Web page', extensions: ['html'] }],
      });
    }
  });
  // (shown once placed: maximising a visible window flashes the old size first)
  win.once('ready-to-show', () => {
    // (drawn without a graphics driver: said once per installation; reports MR-VYJ4Y7 and others ended in a stopped window)
    setTimeout(() => {
      try {
        if (process.env.MAPNG_TEST_NO_BROWSER || readSettings().toldSoftwareGraphics || !softwareGraphics(app.getGPUFeatureStatus())) return;
        writeSettings({ toldSoftwareGraphics: true });
        const s = startText(readSettings().language || app.getLocale());
        dialog.showMessageBox(win, { type: 'warning', title: 'MapNG', noLink: true, message: s.gpuTitle, detail: s.gpuDetail, buttons: [s.ok] }).catch(() => {});
      } catch { /* no notice */ }
    }, 4000);
    if (saved?.maximized) win.maximize();
    if (saved?.fullScreen) win.setFullScreen(true);
    win.show();
  });
  rememberWindowState(win);
  win.loadURL('app://mapng/');
  return win;
}

// ---- level exports ----------------------------------------------------------

const JOBS = () => path.join(app.getPath('userData'), 'jobs');
const jobDirOf = (jobId) => {
  if (!/^[\w-]{1,64}$/.test(jobId)) throw new Error('bad job id');
  return path.join(JOBS(), jobId);
};
const running = new Map();
const linkedFiles = new Map();   // jobId → names linked from a generated terrain

/** The bundled Node with a message channel to this process: spawnNode((execArgv) => args, { execArgv, env, stdio }). */
const spawnNode = (argsOf, { execArgv = [], ...options }) => spawn(NODE, argsOf(execArgv), { ...options, serialization: 'json', windowsHide: true });

/** A runner script in the bundled Node, its output logged to export.log in dir. */
function spawnRunner(script, dir) {
  // (three quarters of the machine's memory for the JS heap)
  const heapMB = Math.max(4096, Math.floor(os.totalmem() / 2 ** 20 * 0.75));
  // (started with spawn and a message channel, which is what fork does underneath: Electron refuses fork()
  // itself once the app can no longer be run as a plain Node, electron-builder.yml electronFuses, although
  // the program started here is the Node that ships beside the app, never the app's own)
  const nodeArgs = (execArgv) => [...execArgv, script, dir];
  const child = spawnNode(nodeArgs, {
    // (a bigger young generation: the export's short-lived geometry is swept
    // there cheaply instead of promoted, where each sweep walks gigabytes;
    // a dense 4 km export spent 29% of its time collecting garbage, 19% so)
    // (MAPNG_RUNNER_NODE_ARGS: extra Node options for a developer's measurements, e.g. --cpu-prof; none otherwise)
    execArgv: [`--max-old-space-size=${heapMB}`, '--max-semi-space-size=64', ...String(process.env.MAPNG_RUNNER_NODE_ARGS || '').split(' ').filter((a) => /^--[\w-]+(=[\w./:-]+)?$/.test(a))],
    // (UV_THREADPOOL_SIZE: native zlib compresses on that many threads, 4 by default)
    env: {
      ...process.env, MAPNG_ASSETS: DIST, MAPNG_API_ORIGIN: API_ORIGIN, MAPNG_VERSION: app.getVersion(),
      // (the optional building texture pack: downloaded once and kept here, services/buildingTexturePackStore.js)
      MAPNG_TEXTURE_PACK_DIR: path.join(app.getPath('userData'), 'building-textures'),
      // (the runner refuses addresses that are not on MapNG's list, as the window does: runner/browserShims.mjs)
      MAPNG_NET_GUARD: guardOn() ? '1' : '0',
      // (the download speed limit, KB/s, 0: none: runner/throttle.mjs)
      MAPNG_DOWNLOAD_KBPS: String(downloadKBps()),
      ELECTRON_RUN_AS_NODE: undefined, UV_THREADPOOL_SIZE: String(Math.min(64, os.cpus().length)),
    },
    // (JSON messages: Electron's V8 and the bundled Node's write different
    // structured-clone versions, so bytes go as base64)
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  // (every address the runner asks, for Help > Network Activity: networkActivity.js)
  child.on('message', (msg) => { if (msg?.type === 'net-host' && typeof msg.host === 'string') noteHost(msg.host.slice(0, 255)); });
  child.on('message', (msg) => { if (msg?.type === 'net-refused' && typeof msg.host === 'string') refusedAddress(msg.host.slice(0, 255)); });
  // its mapng.com /api/* requests, made here (desktop/runner/common.mjs appApiFetch)
  child.on('message', async (msg) => {
    if (msg?.type !== 'api-fetch' || typeof msg.url !== 'string' || !msg.url.startsWith('/api/')) return;
    try {
      const r = await net.fetch(`${API_ORIGIN}${msg.url}`, {
        method: msg.method, headers: msg.headers,
        body: ['GET', 'HEAD'].includes(msg.method) || msg.body == null ? undefined : (msg.bodyBase64 ? Buffer.from(msg.body, 'base64') : msg.body),
      });
      const body = Buffer.from(await r.arrayBuffer()).toString('base64');
      if (child.connected) child.send({ type: 'api-fetch-result', id: msg.id, status: r.status, statusText: r.statusText, headers: Object.fromEntries([...r.headers.entries()].filter(([k]) => !/^(content-encoding|content-length|transfer-encoding)$/i.test(k))), body });
    } catch (error) {
      if (child.connected) child.send({ type: 'api-fetch-result', id: msg.id, error: String(error?.message || error) });
    }
  });
  const logFile = fs.createWriteStream(path.join(dir, 'export.log'));
  child.stdout.pipe(logFile, { end: false });
  child.stderr.pipe(logFile, { end: false });
  child.on('exit', () => logFile.end());
  // The job's description held the user's keys (GPXZ, their own Overpass server) for the runner to
  // use. Once the runner has ended they are taken out: the folder is kept for its log, and is the
  // one Help > Logs opens, the one a user zips up to show a problem.
  child.on('exit', () => {
    const file = path.join(dir, 'job.json');
    try {
      const job = JSON.parse(fs.readFileSync(file, 'utf8'));
      fs.writeFileSync(file, JSON.stringify(withoutPersonal(job)));
    } catch { /* gone already, or never written */ }
  });
  return child;
}
const exportUsage = new Map();   // jobId → the runner's last { rss, heapLimit, cores }

// ---- taskbar progress and a notification when work ends ---------------------

function taskbarProgress(fraction) {
  for (const w of BrowserWindow.getAllWindows()) w.setProgressBar(fraction == null ? -1 : Math.max(0, Math.min(1, fraction)));
}
/** A notification, only while the app is in the background. */
function notifyDone(title, body) {
  const focused = BrowserWindow.getAllWindows().some((w) => w.isFocused());
  if (focused || !Notification.isSupported()) return;
  const n = new Notification({ title, body, silent: false });
  n.on('click', () => { const w = BrowserWindow.getAllWindows()[0]; if (w) { if (w.isMinimized()) w.restore(); w.focus(); } });
  n.show();
}

// (leftovers from before: finished jobs remove themselves; a failed one is
// kept a few days for its log, a half-saved project not at all)
function clearLeftovers() {
  const KEEP_MS = 3 * 24 * 3600 * 1000;
  try {
    for (const d of fs.readdirSync(JOBS(), { withFileTypes: true })) {
      const p = path.join(JOBS(), d.name);
      if (d.isDirectory() && Date.now() - fs.statSync(p).mtimeMs > KEEP_MS) fs.rmSync(p, { recursive: true, force: true });
    }
  } catch { /* none yet */ }
  try {
    for (const d of fs.readdirSync(PROJECTS())) if (d.endsWith('.saving')) fs.rmSync(path.join(PROJECTS(), d), { recursive: true, force: true });
  } catch { /* none yet */ }
  pruneSessions(null);
  trimCaches();
  scrubSavedProjects();
}

// The export's step cache (runner/diskStepCache.mjs): steps an export can
// reuse from the last one (the backdrop), one folder each, the least
// recently used dropped past STEP_CACHE_BYTES.
const STEP_CACHE = () => path.join(app.getPath('userData'), 'step-cache');
// (a large square map's chunks kept while it is exported, so a run that stops starts again where it stopped:
// services/chunkWork.js; cleared when the level is finished or another level is started)
const CHUNK_WORK = () => path.join(app.getPath('userData'), 'chunk-work');
const STEP_CACHE_BYTES = 4 * 1024 ** 3;
function trimStepCache(cap = STEP_CACHE_BYTES) {
  let dirs = [];
  try { dirs = fs.readdirSync(STEP_CACHE(), { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { return; }
  let total = 0;
  const entries = dirs.map((d) => {
    const at = path.join(STEP_CACHE(), d.name);
    let size = 0;
    try { for (const f of fs.readdirSync(at)) size += fs.statSync(path.join(at, f)).size; } catch { /* gone */ }
    total += size;
    // (a half-written entry from a stopped export: always dropped)
    return { at, size, used: d.name.includes('.partial-') ? 0 : fs.statSync(at).mtimeMs };
  }).sort((a, b) => a.used - b.used);
  for (const e of entries) {
    if (total <= cap * 0.8 && e.used) break;
    fs.rmSync(e.at, { recursive: true, force: true });
    total -= e.size;
  }
}

// The download cache is kept between runs (Generate, Preview and the export's
// data step read it back), within DOWNLOAD_CACHE_BYTES: the least recently
// used responses go first (runner/browserShims.mjs touches a file it serves).
// A level's own saved downloads are hard links, untouched by this.
const DOWNLOAD_CACHE_BYTES = 8 * 1024 ** 3;
// Setup > Downloads and storage (components/controls/DownloadsStorage.vue): how much the caches keep, in GB (8, 4, 2,
// 1, or 0: emptied when the app starts and closes), and the download speed limit for the runners in KB/s (0: none,
// runner/throttle.mjs). Kept in settings.json.
const CACHE_GB_CHOICES = [8, 4, 2, 1, 0];
const DOWNLOAD_KBPS_CHOICES = [0, 256, 512, 1024, 2048, 5120, 10240];
const cacheGB = () => { const v = readSettings().cacheGB; return CACHE_GB_CHOICES.includes(v) ? v : 8; };
const downloadKBps = () => { const v = readSettings().downloadKBps; return DOWNLOAD_KBPS_CHOICES.includes(v) ? v : 0; };
/** Both caches to the chosen size (the export pieces keep their own 4 GB, less when the downloads are held to less). */
function trimCaches() {
  const gb = cacheGB();
  trimDownloadCache(gb * 1024 ** 3);
  trimStepCache(Math.min(STEP_CACHE_BYTES, gb * 1024 ** 3));
}
/**
 * Bytes under a folder (0 when it is not there), counted without holding the main process: the folders are read and
 * the files sized through fs.promises, a handful at a time. The first version walked them with readdirSync and
 * statSync inside the IPC handler: with 400,000 files in the user's caches the whole window froze for many seconds
 * each time Setup > Downloads and storage was opened (2026-12-12).
 */
async function folderBytes(dir) {
  let total = 0;
  const dirs = [dir];
  const AT_ONCE = 32;
  while (dirs.length) {
    const d = dirs.pop();
    let list = [];
    try { list = await fs.promises.readdir(d, { withFileTypes: true }); } catch { continue; }
    const files = [];
    for (const e of list) { if (e.isDirectory()) dirs.push(path.join(d, e.name)); else files.push(path.join(d, e.name)); }
    for (let k = 0; k < files.length; k += AT_ONCE) {
      const sizes = await Promise.all(files.slice(k, k + AT_ONCE).map((f) => fs.promises.stat(f).then((st) => st.size, () => 0)));
      for (const b of sizes) total += b;
    }
  }
  return total;
}
// The settings of Setup > Downloads and storage, at once; the folders' sizes come apart (storageSizes): counted in the
// background, one count at a time, the last result kept until something changes the folders (a job, a trim, a clear).
const storageInfo = () => ({
  cacheGB: cacheGB(), downloadKBps: downloadKBps(), kbpsChoices: DOWNLOAD_KBPS_CHOICES, gbChoices: CACHE_GB_CHOICES,
  bytes: sizesKnown,
});
let sizesKnown = null; let sizesStale = true; let sizesCounting = null;
const storageSizesChanged = () => { sizesStale = true; };
function storageSizes() {
  if (!sizesStale && sizesKnown) return Promise.resolve(sizesKnown);
  if (!sizesCounting) {
    sizesStale = false;
    sizesCounting = (async () => {
      const [downloads, exportPieces, terrains, levels] = [await folderBytes(SOURCE_CACHE()), await folderBytes(STEP_CACHE()), await folderBytes(SESSIONS()), await folderBytes(PROJECTS())];
      sizesKnown = { downloads, exportPieces, terrains, levels };
      return sizesKnown;
    })().finally(() => { sizesCounting = null; });
  }
  return sizesCounting;
}
function trimDownloadCache(cap = DOWNLOAD_CACHE_BYTES) {
  let names = [];
  try { names = fs.readdirSync(SOURCE_CACHE()).filter((n) => n.endsWith('.json')); } catch { return; }
  let total = 0;
  const entries = [];
  for (const n of names) {
    const key = n.slice(0, -5);
    try {
      const meta = fs.statSync(path.join(SOURCE_CACHE(), n));
      let size = meta.size;
      try { size += fs.statSync(path.join(SOURCE_CACHE(), `${key}.bin`)).size; } catch { /* no body */ }
      total += size;
      entries.push({ key, size, used: meta.mtimeMs });
    } catch { /* gone */ }
  }
  if (total <= cap) return;
  entries.sort((a, b) => a.used - b.used);
  for (const e of entries) {
    if (total <= cap * 0.8) break;
    for (const ext of ['.json', '.bin']) fs.rmSync(path.join(SOURCE_CACHE(), `${e.key}${ext}`), { force: true });
    total -= e.size;
  }
}

// ---- system usage (the page's memory monitor) -------------------------------

function cpuTimes() {
  return os.cpus().reduce((sum, { times: t }) => {
    sum.idle += t.idle;
    sum.total += t.user + t.nice + t.sys + t.idle + t.irq;
    return sum;
  }, { idle: 0, total: 0 });
}
let cpuBefore = cpuTimes();

function systemUsage() {
  const now = cpuTimes();
  const span = now.total - cpuBefore.total;
  const cpu = span > 0 ? 1 - (now.idle - cpuBefore.idle) / span : 0;
  cpuBefore = now;
  const exports = [...exportUsage.values()];
  // (what the background work is, for the monitor's label)
  const keys = [...exportUsage.keys()];
  const kind = keys.some((k) => k.startsWith('rebuild')) ? 'rebuild' : keys.some((k) => k.startsWith('gen:')) && keys.length === 1 ? 'generate' : 'export';
  // (every MapNG process: the window's and the exports')
  const appBytes = app.getAppMetrics().reduce((sum, m) => sum + (m.memory?.workingSetSize || 0) * 1024, 0)
    + exports.reduce((sum, e) => sum + e.rss, 0);
  return {
    cpu,
    cores: os.cpus().length,
    memTotal: os.totalmem(),
    memFree: os.freemem(),
    app: appBytes,
    export: exports.length ? {
      rss: exports.reduce((sum, e) => sum + e.rss, 0),
      heapLimit: Math.max(...exports.map((e) => e.heapLimit)),
      cores: exports.reduce((sum, e) => sum + e.cores, 0),
      kind,
    } : null,
  };
}

setInterval(() => {
  const usage = systemUsage();
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('desktop:usage', usage);
}, 1000).unref();

// the live Network activity panel in the window: the app's own count, the export runner's requests included
ipcMain.handle('network:activity', () => activityRows());
ipcMain.handle('desktop:info', () => ({
  version: app.getVersion(),
  platform: process.platform,
  modsFolder: modsFolder(),
  modsFolderExists: !!modsFolder() && fs.existsSync(modsFolder()),
  welcomed: !!readSettings().welcomed,
  updates: readSettings().updates || null,
  memoryGB: Math.round(os.totalmem() / 2 ** 30),
}));

ipcMain.handle('desktop:chooseModsFolder', (event) => chooseModsFolder(BrowserWindow.fromWebContents(event.sender)));

ipcMain.handle('desktop:showItem', (_event, file) => {
  // (only what the app itself made: a job's log, a saved level, a download)
  if (!insideAny(file, [app.getPath('userData'), modsFolder(), app.getPath('downloads')])) return;
  if (fs.existsSync(file)) shell.showItemInFolder(file);
});

ipcMain.handle('job:begin', () => {
  const jobId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  fs.mkdirSync(jobDirOf(jobId), { recursive: true });
  return jobId;
});

// (a file in pieces: one IPC message stays well under Chromium's size limit)
ipcMain.handle('job:write', (_event, jobId, name, bytes, append) => {
  if (!isJobFileName(name)) throw new Error('bad file name');
  const file = path.join(jobDirOf(jobId), name);
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (append) fs.appendFileSync(file, data); else fs.writeFileSync(file, data);
});

/**
 * Where an export's own downloads (US lidar for bridge heights, the
 * surrounding backdrop) are kept and replayed: a terrain generated from a
 * level's saved sources ("Modify") exports against that level's
 * export-sources, recording anything new beside the job; otherwise the job
 * records them all (saveProject keeps them with the level).
 */
function exportSourcesFor(terrainId, jobDir) {
  const recordDir = path.join(jobDir, 'export-sources');
  let replayDir = null;
  try {
    const generate = JSON.parse(fs.readFileSync(path.join(sessionDirOf(terrainId), 'job.json'), 'utf8'));
    if (generate.sources?.mode === 'replay') replayDir = path.join(path.dirname(generate.sources.dir), 'export-sources');
  } catch { /* a terrain from the page, or none */ }
  return replayDir && fs.existsSync(replayDir)
    ? { mode: 'replay', dir: replayDir, fallback: true, recordDir }
    : freshExportSources(recordDir);
}
function prefetchSourcesFor(terrainId) {
  try {
    const generate = JSON.parse(fs.readFileSync(path.join(sessionDirOf(terrainId), 'job.json'), 'utf8'));
    if (generate.sources?.mode === 'replay') {
      const saved = path.join(path.dirname(generate.sources.dir), 'export-sources');
      fs.mkdirSync(saved, { recursive: true });
      return { mode: 'replay', dir: saved, fallback: true, recordDir: saved };
    }
  } catch { /* a terrain from the page */ }
  return { mode: 'cache', dir: SOURCE_CACHE() };
}
// (a new export: the shared download cache first, as Generate does, so the
// backdrop's tiles and the bridge lidar aren't downloaded again for an area
// exported before; the job's own set still goes to recordDir for the level)
function freshExportSources(recordDir) {
  return { mode: 'cache', dir: SOURCE_CACHE(), recordDir };
}

ipcMain.handle('job:run', async (event, jobId, job) => {
  const dir = jobDirOf(jobId);
  let outputDir = modsFolder();
  if (!outputDir || !fs.existsSync(outputDir)) outputDir = await chooseModsFolder(BrowserWindow.fromWebContents(event.sender));
  if (!outputDir) {
    fs.rmSync(dir, { recursive: true, force: true });
    return { cancelled: true };
  }
  const terrainId = typeof job.terrainData?.desktopTerrainId === 'string' ? job.terrainData.desktopTerrainId : null;
  const sources = terrainId ? exportSourcesFor(terrainId, dir) : freshExportSources(path.join(dir, 'export-sources'));
  // (saveProject gets this job too: its sources say which export downloads to keep)
  const fullJob = { ...job, outputDir, sources, stepCacheDir: STEP_CACHE(), chunkWorkDir: CHUNK_WORK() };
  fs.writeFileSync(path.join(dir, 'job.json'), JSON.stringify(fullJob));
  const child = spawnRunner(RUNNER, dir);
  running.set(jobId, child);
  try {
    return await new Promise((resolve, reject) => {
      let result = null; let failure = null;
      child.on('message', (msg) => {
        if (msg?.type === 'progress') {
          event.sender.send('job:progress', jobId, msg);
          if (Number.isFinite(msg.pct)) taskbarProgress(msg.pct / 100);
        } else if (msg?.type === 'memory') exportUsage.set(jobId, msg);
        else if (msg?.type === 'done') result = msg;
        else if (msg?.type === 'error') failure = msg;
      });
      // (the page shows the reason and opens the log: "<reason> [log: <file>]")
      const log = path.join(dir, 'export.log');
      child.on('error', (error) => reject(new Error(`Could not start the export (${NODE}): ${error.message} [log: ${log}]`)));
      child.on('exit', (code, signal) => {
        if (result) {
          try { result.project = saveProject(dir, fullJob, result); } catch (error) { console.error('project not saved:', error); }
          recordExport({ kind: 'export', levelName: path.basename(result.filename, '.zip'), title: fullJob.options?.levelName, options: fullJob.options, result });
          notifyDone('MapNG: level ready', `${result.filename} is in BeamNG's mods folder.`);
          resolve(result);
        } else if (signal) {
          reject(new Error(`export stopped (${signal}) [log: ${log}]`));
        } else {
          // (out of memory: V8 dies without a message)
          const tail = (() => { try { return fs.readFileSync(log, 'utf8').slice(-4000); } catch { return ''; } })();
          const oom = /heap out of memory|Allocation failed/i.test(tail);
          const reason = failure?.message || (oom ? 'The export ran out of memory.' : `The export stopped unexpectedly (code ${code}).`);
          reject(new Error(`${reason} [log: ${log}]`));
        }
      });
    });
  } finally {
    exportUsage.delete(jobId);
    running.delete(jobId);
    linkedFiles.delete(jobId);
    taskbarProgress(null);
  }
});

ipcMain.handle('job:cancel', (_event, jobId) => { running.get(jobId)?.kill(); });

// a generated terrain's file into an export job (a hard link: no copy)
ipcMain.handle('job:linkTerrainFile', (_event, jobId, name, sessionId, file) => {
  if (!isJobFileName(name)) throw new Error('bad file name');
  const from = path.join(sessionDirOf(sessionId), path.basename(String(file)));
  const to = path.join(jobDirOf(jobId), name);
  try { fs.linkSync(from, to); } catch { fs.copyFileSync(from, to); }
  if (!linkedFiles.has(jobId)) linkedFiles.set(jobId, new Set());
  linkedFiles.get(jobId).add(name);
});

// ---- projects: what each level was made from, for a rebuild -----------------

const PROJECTS = () => path.join(app.getPath('userData'), 'projects');
const projectDirOf = (levelName) => {
  if (!/^[\w.-]{1,128}$/.test(levelName) || levelName.startsWith('.')) throw new Error('bad level name');
  return path.join(PROJECTS(), levelName);
};
const linkOrCopy = (from, to) => { try { fs.linkSync(from, to); } catch { fs.copyFileSync(from, to); } };

/**
 * After an export: the level's project (projects/<level folder name>), with
 * the generate job and its recorded sources (a rebuild replays them), the
 * export settings, and files the page changed after generating (a painted
 * texture) as overrides. Written beside and swapped in; replaces the
 * level's previous project.
 */
// Personal settings (keys, the user's own Overpass server, GPXZ account
// details) never go into a saved project: the window hands its current ones
// to a rebuild or Modify instead (personalFromWindow). Same rule as the page's
// services/personalKeys.js.
const PERSONAL_NAME = /key|token|secret|password|auth|customOverpassUrl|overpassUrl|gpxzStatus/i;
function withoutPersonal(value, depth = 0) {
  if (value == null || typeof value !== 'object' || depth > 8) return value;
  if (Array.isArray(value)) return value.map((v) => withoutPersonal(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) if (!PERSONAL_NAME.test(k)) out[k] = withoutPersonal(v, depth + 1);
  return out;
}
/** The window's personal settings for a generate: { gpxzApiKey, localStorage: { its personal entries } }. */
function personalFromWindow(personal = {}) {
  const storage = {};
  for (const [k, v] of Object.entries(personal?.localStorage || {})) if (PERSONAL_NAME.test(k) && typeof v === 'string') storage[k] = v;
  return { gpxzApiKey: typeof personal?.gpxzApiKey === 'string' ? personal.gpxzApiKey : '', localStorage: storage };
}
// Projects saved before the rule: their keys taken out (once, at start)
function scrubSavedProjects() {
  let names = [];
  try { names = fs.readdirSync(PROJECTS()); } catch { return; }
  for (const name of names) {
    for (const file of ['generate.json', 'project.json']) {
      const f = path.join(PROJECTS(), name, file);
      try {
        const text = fs.readFileSync(f, 'utf8');
        const clean = JSON.stringify(withoutPersonal(JSON.parse(text)), null, 1);
        if (clean !== text) fs.writeFileSync(f, clean);
      } catch { /* none, or unreadable */ }
    }
  }
}

// ---- the export history (export-history.jsonl) -------------------------------
// One line per finished export or rebuild: when, which level, how long, the
// settings changed since that level's previous export, the slowest steps,
// the steps reused from the last export, and anything the export still had
// to download (should be none). The newest HISTORY_KEEP lines are kept; the
// levels sidebar shows a level's last few (levels:history).
const HISTORY = () => path.join(app.getPath('userData'), 'export-history.jsonl');
const HISTORY_KEEP = 1000;
// (what a setting's change means to compare: not the progress callback, the share code, the build)
const HISTORY_SKIP = new Set(['onProgress', 'sessionCode', 'appVersion', 'platform', 'zipSink', 'stepCache', 'lidarProvider']);
function historyOptions(options = {}) {
  const out = {};
  for (const [k, v] of Object.entries(withoutPersonal(options) || {})) {
    if (HISTORY_SKIP.has(k) || typeof v === 'function' || (v && typeof v === 'object' && v.$file)) continue;
    if (v == null || ['string', 'number', 'boolean'].includes(typeof v)) out[k] = v;
  }
  return out;
}
function readHistory() {
  try { return fs.readFileSync(HISTORY(), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; }
}
function recordExport({ kind, levelName, title, options, result }) {
  try {
    const all = readHistory();
    const opts = historyOptions(options);
    const prev = [...all].reverse().find((r) => r.levelName === levelName);
    const changed = prev
      ? Object.keys({ ...prev.options, ...opts }).filter((k) => JSON.stringify(prev.options?.[k]) !== JSON.stringify(opts[k])).map((k) => ({ setting: k, from: prev.options?.[k] ?? null, to: opts[k] ?? null }))
      : null;
    const steps = (result?.steps || []).slice().sort((a, b) => b.ms - a.ms).slice(0, 5);
    all.push({
      at: new Date().toISOString(), kind, levelName, title: title || levelName, appVersion: app.getVersion(),
      seconds: Math.round((result?.seconds || 0) * 10) / 10, size: result?.size || null,
      changed, slowest: steps, reused: result?.reused || [],
      downloaded: result?.sources?.downloaded ?? null, downloadedUrls: result?.sources?.downloadedUrls || [],
      options: opts,
    });
    fs.writeFileSync(HISTORY(), all.slice(-HISTORY_KEEP).map((r) => JSON.stringify(r)).join('\n') + '\n');
  } catch (error) {
    console.error('export history not written:', error);
  }
}
ipcMain.handle('levels:history', (_event, levelName, limit = 5) => readHistory()
  .filter((r) => r.levelName === String(levelName)).slice(-Math.max(1, Math.min(50, Number(limit) || 5))).reverse()
  .map(({ options, ...r }) => r));

function saveProject(jobDir, job, result) {
  const levelName = path.basename(result.filename, '.zip');
  const dir = projectDirOf(levelName);
  const tmp = `${dir}.saving`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(path.join(tmp, 'overrides'), { recursive: true });
  const terrainId = typeof job.terrainData?.desktopTerrainId === 'string' ? job.terrainData.desktopTerrainId : null;
  let sources = 0;
  if (terrainId) {
    const session = sessionDirOf(terrainId);
    const generate = JSON.parse(fs.readFileSync(path.join(session, 'job.json'), 'utf8'));
    // (mirror health and probe times are of the moment, not of the map)
    for (const k of Object.keys(generate.localStorage || {})) if (/health|probe_at/i.test(k)) delete generate.localStorage[k];
    // (a terrain made from a level's saved sources ("Modify"): those sources
    // come along, so the new level can be rebuilt offline too)
    const replayedFrom = generate.sources?.mode === 'replay' ? generate.sources.dir : null;
    delete generate.sources;
    fs.writeFileSync(path.join(tmp, 'generate.json'), JSON.stringify(withoutPersonal(generate), null, 1));
    // (the replayed level's sources, and anything the replay had to download)
    for (const src of [replayedFrom, path.join(session, 'sources')]) {
      if (!src || !fs.existsSync(src)) continue;
      fs.mkdirSync(path.join(tmp, 'sources'), { recursive: true });
      for (const f of fs.readdirSync(src)) {
        const to = path.join(tmp, 'sources', f);
        if (!fs.existsSync(to)) { linkOrCopy(path.join(src, f), to); sources++; }
      }
    }
  }
  // (the export's own downloads: lidar, backdrop; those it replayed, and new ones)
  let exportSources = 0;
  const exportDirs = [job.sources?.mode === 'replay' ? job.sources.dir : null, path.join(jobDir, 'export-sources')];
  for (const d of exportDirs) {
    if (!d || !fs.existsSync(d)) continue;
    fs.mkdirSync(path.join(tmp, 'export-sources'), { recursive: true });
    for (const f of fs.readdirSync(d)) {
      const to = path.join(tmp, 'export-sources', f);
      if (!fs.existsSync(to)) { linkOrCopy(path.join(d, f), to); exportSources++; }
    }
  }
  // images the page made or changed itself (not the generated terrain's files)
  const linked = linkedFiles.get(path.basename(jobDir)) || new Set();
  const overrides = {};
  for (const [k, v] of Object.entries(job.terrainData || {})) {
    if (!v || typeof v !== 'object' || typeof v.$file !== 'string' || linked.has(v.$file)) continue;
    if (!/(Url|Blob|Canvas)$/.test(k)) continue;
    const own = path.basename(v.$file);
    if (own !== v.$file) continue;
    linkOrCopy(path.join(jobDir, own), path.join(tmp, 'overrides', own));
    overrides[k] = v;
  }
  // (files the export options point at, e.g. a tree mix: kept beside them)
  const keepRefs = (v) => {
    if (Array.isArray(v)) v.forEach(keepRefs);
    else if (v && typeof v === 'object') {
      if (typeof v.$file === 'string') linkOrCopy(path.join(jobDir, path.basename(v.$file)), path.join(tmp, 'overrides', path.basename(v.$file)));
      else Object.values(v).forEach(keepRefs);
    }
  };
  keepRefs(job.options);
  fs.writeFileSync(path.join(tmp, 'project.json'), JSON.stringify({
    format: 1,
    levelName,
    appVersion: app.getVersion(),
    exportedAt: new Date().toISOString(),
    zip: result.path,
    rebuildable: !!terrainId && sources > 0,
    sources,
    exportSources,
    center: job.center,
    options: withoutPersonal(job.options),
    overrides,
  }, null, 1));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.renameSync(tmp, dir);
  return dir;
}

// ---- terrain generation (the page's Generate Data, in Node) -----------------

const SESSIONS = () => path.join(app.getPath('userData'), 'terrain');
// The download cache (runner/browserShims.mjs, mode 'cache'): Generate Data /
// Preview 3D and the export's data step read what was already fetched
// (elevation tiles, imagery, map data, the backdrop, bridge lidar); only
// what's new is downloaded. Kept between runs within DOWNLOAD_CACHE_BYTES.
const SOURCE_CACHE = () => path.join(app.getPath('userData'), 'download-cache');
const sessionDirOf = (id) => {
  if (!/^[\w-]{1,64}$/.test(id)) throw new Error('bad terrain id');
  return path.join(SESSIONS(), id);
};
// (the newest few kept: the one on screen, and the one before it)
const KEEP_SESSIONS = 3;
function pruneSessions(keep) {
  let dirs = [];
  try { dirs = fs.readdirSync(SESSIONS(), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return; }
  const old = dirs.filter((d) => d !== keep).sort().reverse().slice(keep ? KEEP_SESSIONS - 1 : KEEP_SESSIONS);
  for (const d of old) fs.rmSync(path.join(SESSIONS(), d), { recursive: true, force: true });
}

const generating = new Map();
let lastAssetTileSession = null;

ipcMain.handle('terrain:generate', async (event, requested) => {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const dir = sessionDirOf(id);
  // ("Modify" in My Levels: the level's own generate settings, its saved
  // sources replayed offline; nothing is downloaded)
  let params = requested;
  // (a level whose saved data is gone since Modify was clicked, deleted or exported again without its sources: the
  // area is fetched as any other. It failed with "This level has no saved data to modify it from", twice in the
  // reports of 2026-11-27/28, both at 16384)
  const replayLevel = requested?.fromLevel && readProject(String(requested.fromLevel))?.rebuildable
    && fs.existsSync(path.join(projectDirOf(String(requested.fromLevel)), 'generate.json'));
  if (requested?.fromLevel && !replayLevel) console.log(`[generate] "${String(requested.fromLevel)}" has no saved data to replay: fetching the area afresh.`);
  if (replayLevel) {
    const projectDir = projectDirOf(String(requested.fromLevel));
    const saved = JSON.parse(fs.readFileSync(path.join(projectDir, 'generate.json'), 'utf8'));
    const mine = personalFromWindow(requested);
    params = {
      ...saved,
      // (the window's own key and servers: never saved with a level)
      gpxzApiKey: mine.gpxzApiKey,
      localStorage: { ...(saved.localStorage || {}), ...mine.localStorage },
      // (Raw terrain as the window has it now: the saved downloads are untouched,
      // so the terrain can be made either way)
      // Background areas too: as drawn now (they only leave things out of the saved data)
      generationOptions: { ...(saved.generationOptions || {}), raw: !!requested.generationOptions?.raw, backgroundMask: requested.generationOptions?.backgroundMask || null, points: requested.generationOptions?.points || null },
      sources: { mode: 'replay', dir: path.join(projectDir, 'sources'), fallback: true },
    };
  } else {
    const { fromLevel: _gone, ...fresh } = requested || {};
    params = { ...fresh, sources: { mode: 'cache', dir: SOURCE_CACHE() } };
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'job.json'), JSON.stringify(params));
  const child = spawnRunner(GENERATOR, dir);
  generating.set(id, child);
  event.sender.send('terrain:started', id);
  try {
    const result = await new Promise((resolve, reject) => {
      let done = null; let failure = null;
      child.on('message', (msg) => {
        if (msg?.type === 'progress') event.sender.send('terrain:progress', id, msg.update);
        else if (msg?.type === 'memory') exportUsage.set(`gen:${id}`, msg);
        else if (msg?.type === 'done') done = msg;
        else if (msg?.type === 'error') failure = msg;
      });
      child.on('error', (error) => reject(new Error(`could not start terrain generation (${NODE}): ${error.message}`)));
      child.on('exit', (code, signal) => {
        if (done) resolve({ id, ...done });
        else if (failure?.aborted || signal) resolve({ id, cancelled: true });
        // (the reason and its log, "<reason> [log: <file>]", so a problem report carries the job's log as an export's does)
        else reject(new Error(`${failure?.message || `terrain generation ended with code ${code}`} [log: ${path.join(dir, 'export.log')}]`));
      });
    });
    if (result.cancelled) fs.rmSync(dir, { recursive: true, force: true });
    // (one tile of the map on screen, made for its asset files (services/tileAssets.js): the map's own session must
    // stay, so nothing else is pruned for it; the tile before it has been read by now and goes instead)
    else if (requested?.generationOptions?.assetTile === true) {
      if (lastAssetTileSession && lastAssetTileSession !== id) fs.rmSync(sessionDirOf(lastAssetTileSession), { recursive: true, force: true });
      lastAssetTileSession = id;
    } else pruneSessions(id);
    return result;
  } finally {
    exportUsage.delete(`gen:${id}`);
    generating.delete(id);
  }
});

// The export's data step (runner/prefetchJob.mjs): a generated terrain's
// backdrop tiles and bridge lidar downloaded into the download cache ahead of
// the export, which then downloads nothing. One at a time per terrain and
// options (the page joins a running one: services/exportData.js).
ipcMain.handle('data:prefetch', async (event, reqId, terrainId, options) => {
  if (!/^[\w-]{1,64}$/.test(String(reqId))) throw new Error('bad request id');
  const terrainDir = sessionDirOf(String(terrainId));
  if (!fs.existsSync(path.join(terrainDir, 'terrain.json'))) return { skipped: 'no saved terrain' };
  const dir = path.join(JOBS(), `prefetch-${reqId}`);
  fs.mkdirSync(dir, { recursive: true });
  // (a terrain made from a level's saved data ("Modify"): its backdrop and
  // lidar from that level's saved export downloads, anything new kept there,
  // where the export reads them back; otherwise the download cache)
  fs.writeFileSync(path.join(dir, 'job.json'), JSON.stringify({ terrainDir, options, sources: prefetchSourcesFor(String(terrainId)) }));
  const child = spawnRunner(PREFETCHER, dir);
  try {
    return await new Promise((resolve, reject) => {
      let done = null; let failure = null;
      child.on('message', (msg) => {
        if (msg?.type === 'progress') event.sender.send('data:progress', reqId, msg);
        else if (msg?.type === 'done') done = msg;
        else if (msg?.type === 'error') failure = msg;
      });
      child.on('error', (error) => reject(new Error(`could not start the download step (${NODE}): ${error.message}`)));
      child.on('exit', (code) => (done ? resolve(done) : reject(new Error(failure?.message || `the download step ended with code ${code}; log: ${path.join(dir, 'export.log')}`))));
    });
  } finally {
    // (a finished step's folder: its log only)
    if (fs.existsSync(dir)) fs.rmSync(path.join(dir, 'job.json'), { force: true });
  }
});

// (asked politely first: the runner aborts its fetches; killed if it lingers)
ipcMain.handle('terrain:cancel', (_event, id) => {
  const child = generating.get(id);
  if (!child) return;
  try { child.send({ type: 'cancel' }); } catch { /* gone */ }
  setTimeout(() => { if (generating.get(id) === child) child.kill(); }, 3000).unref();
});

// a finished job's files are no longer needed (a failed one's are kept for its log)
ipcMain.handle('job:cleanup', (_event, jobId) => {
  fs.rmSync(jobDirOf(jobId), { recursive: true, force: true });
});

// ---- the levels sidebar: MapNG levels in the mods folder, and rebuilds ------

const readProject = (levelName) => {
  try { return JSON.parse(fs.readFileSync(path.join(projectDirOf(levelName), 'project.json'), 'utf8')); } catch { return null; }
};

ipcMain.handle('levels:list', () => {
  const folder = modsFolder();
  const levels = folder ? listMapngLevels(folder) : [];
  return {
    folder,
    appVersion: app.getVersion(),
    levels: levels.map(({ previewEntry, stamp, ...lv }) => {
      const project = readProject(lv.levelName);
      return {
        ...lv,
        appVersion: stamp?.appVersion || project?.appVersion || null,
        exportedAt: stamp?.exportedAt || project?.exportedAt || null,
        build: stamp?.build || null,
        metersPerPixel: stamp?.metersPerPixel || (lv.sizeMeters && lv.resolution ? lv.sizeMeters / lv.resolution : null),
        preview: previewEntry ? `app://mapng/__levelpreview/${encodeURIComponent(lv.zipName)}/${lv.levelName}` : null,
        rebuildable: !!project?.rebuildable,
        rebuilding: rebuilds.has(lv.levelName),
      };
    }),
  };
});

/**
 * A MapNG level deleted from the list: its zip and its saved project go to
 * the system's Recycle Bin / Trash (so a mistake can be undone there), not
 * deleted outright. Only a MapNG level in the mods folder, never mid-rebuild.
 */
// The official test levels (mapng.com/api/test-levels, worker/testLevels.js): each downloaded straight into the mods
// folder, as <name>.zip.part checked against the manifest's size and SHA-256, then renamed (BeamNG reads a zip being
// copied: docs/known-issues.md); the levels list shows them after. Progress on 'levels:testProgress'.
const TEST_LEVEL_FILE = /^mapng_[a-z0-9_]{1,80}\.zip$/;
let testLevelsBusy = false;
ipcMain.handle('levels:downloadTestLevels', async (event) => {
  if (testLevelsBusy) return { ok: false, error: 'busy' };
  const folder = modsFolder();
  if (!folder || !fs.existsSync(folder)) return { ok: false, error: 'no-mods-folder' };
  testLevelsBusy = true;
  const send = (p) => { try { event.sender.send('levels:testProgress', p); } catch { /* window closed */ } };
  try {
    const res = await net.fetch(`${API_ORIGIN}/api/test-levels`, { cache: 'no-store' });
    if (!res.ok) return { ok: false, error: `manifest ${res.status}` };
    const manifest = await res.json();
    const levels = (manifest?.levels || []).filter((l) => TEST_LEVEL_FILE.test(String(l.file)) && /^[0-9a-f]{64}$/.test(String(l.sha256)));
    const total = levels.reduce((n, l) => n + (Number(l.size) || 0), 0);
    let done = 0; const installed = [];
    for (const lv of levels) {
      const dest = path.join(folder, lv.file); const part = `${dest}.part`;
      // (already there and the same: kept)
      if (fs.existsSync(dest) && fs.statSync(dest).size === lv.size) {
        const h = crypto.createHash('sha256').update(fs.readFileSync(dest)).digest('hex');
        if (h === lv.sha256) { done += lv.size; installed.push(lv.file); send({ file: lv.file, done, total, skipped: true }); continue; }
      }
      const r = await net.fetch(`${API_ORIGIN}/api/test-levels/${lv.file}`, { cache: 'no-store' });
      if (!r.ok || !r.body) return { ok: false, error: `${lv.file} ${r.status}`, installed };
      const hash = crypto.createHash('sha256');
      const out = fs.createWriteStream(part);
      // (a failed write, a full disk or a folder that cannot be written: caught here. With no listener it was an
      // uncaught error in the main process, and a loop waiting on 'drain' never woke, the downloads "busy" until restart)
      let writeError = null; let wake = null;
      out.on('error', (e) => { writeError = e; if (wake) wake(); });
      const reader = r.body.getReader();
      try {
        for (;;) {
          const { done: end, value } = await reader.read();
          if (end) break;
          if (writeError) throw writeError;
          hash.update(value);
          if (!out.write(Buffer.from(value))) await new Promise((ok) => { wake = ok; out.once('drain', ok); });
          wake = null;
          if (writeError) throw writeError;
          done += value.length;
          send({ file: lv.file, done, total });
        }
      } catch (e) {
        // (a part file left by a failed download is removed: only a wrong checksum did that)
        out.destroy(); fs.rmSync(part, { force: true });
        throw e;
      } finally {
        if (!out.destroyed) await new Promise((ok) => out.end(ok));
      }
      if (writeError) { fs.rmSync(part, { force: true }); throw writeError; }
      if (hash.digest('hex') !== lv.sha256) { fs.rmSync(part, { force: true }); return { ok: false, error: `${lv.file} checksum`, installed }; }
      fs.renameSync(part, dest);
      installed.push(lv.file);
    }
    return { ok: true, installed, version: manifest.version || null };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  } finally {
    testLevelsBusy = false;
  }
});

ipcMain.handle('levels:delete', async (_event, zipName, levelName) => {
  const folder = modsFolder();
  if (!folder) throw new Error('No mods folder set.');
  const name = path.basename(String(zipName));
  const level = listMapngLevels(folder).find((l) => l.zipName === name && l.levelName === levelName);
  if (!level) throw new Error('That level is no longer in the mods folder.');
  if (rebuilds.has(levelName)) throw new Error('That level is being rebuilt. Cancel the rebuild first.');
  try {
    await shell.trashItem(path.join(folder, name));
  } catch (error) {
    if (/EBUSY|EPERM|EACCES|being used|in use/i.test(String(error?.message || error.code))) throw new Error('BeamNG is using this level. Go back to BeamNG\'s main menu (or close it) and delete it again.');
    throw error;
  }
  const project = projectDirOf(levelName);
  if (fs.existsSync(project)) { try { await shell.trashItem(project); } catch { fs.rmSync(project, { recursive: true, force: true }); } }
  return { ok: true };
});

/**
 * What "Modify" needs to load a level back into the window: where and how
 * big it is, how its terrain was generated, and the export options it was
 * made with. Null for a level without saved data.
 */
ipcMain.handle('levels:project', (_event, levelName) => {
  const project = readProject(String(levelName));
  if (!project?.rebuildable) return null;
  let generate = {};
  try { generate = JSON.parse(fs.readFileSync(path.join(projectDirOf(String(levelName)), 'generate.json'), 'utf8')); } catch { /* none */ }
  return {
    levelName: project.levelName,
    center: generate.center || project.center,
    resolution: generate.resolution,
    includeOSM: generate.includeOSM !== false,
    useUSGS: !!generate.useUSGS, useGPXZ: !!generate.useGPXZ, useKRON86: !!generate.useKRON86,
    generationOptions: generate.generationOptions || {},
    options: project.options || {},
    appVersion: project.appVersion,
  };
});

// a level's saved data (projects/<level>: the raw downloads, settings) in the file manager
ipcMain.handle('levels:showData', async (_event, levelName) => {
  const dir = projectDirOf(String(levelName));
  if (fs.existsSync(dir)) await shell.openPath(dir);
});

// "Check level" (the export panel, nothing changed since the last export):
// the level's zip still in place, readable, holding a whole level, and the
// same size it was written at. Resolves { ok, problems, changed }.
ipcMain.handle('levels:verify', (_event, file, expectedSize) => {
  const target = path.resolve(String(file || ''));
  const folder = modsFolder();
  if (!folder || path.dirname(target) !== path.resolve(folder) || !target.toLowerCase().endsWith('.zip')) return { ok: false, problems: ['the level is not in the mods folder'] };
  if (!fs.existsSync(target)) return { ok: false, problems: ['the level\'s zip is gone from the mods folder'] };
  const size = fs.statSync(target).size;
  let entries = null;
  try {
    const fd = fs.openSync(target, 'r');
    try { entries = zipEntries(fd, size); } finally { fs.closeSync(fd); }
  } catch { entries = null; }
  if (!entries) return { ok: false, problems: ['the zip can\'t be read'] };
  const names = new Set(entries.map((e) => e.name));
  const levels = [...names].map((n) => n.match(/^levels\/([^/]+)\/info\.json$/)?.[1]).filter(Boolean);
  const problems = [];
  if (levels.length !== 1) problems.push(levels.length ? 'the zip holds more than one level' : 'no level in the zip');
  else for (const need of ['info.json', 'main/MissionGroup/items.level.json', 'art/terrains/terrain.ter', 'mapng.json']) {
    if (!names.has(`levels/${levels[0]}/${need}`)) problems.push(`levels/${levels[0]}/${need} is missing`);
  }
  const changed = Number.isFinite(Number(expectedSize)) && Number(expectedSize) > 0 && Number(expectedSize) !== size;
  if (changed) problems.push('the zip changed since it was exported');
  return { ok: problems.length === 0, problems, changed };
});

// The export report of a level in the mods folder, for the "done" window after an export: its text, or null.
ipcMain.handle('levels:exportReport', (_event, zipName) => {
  const folder = modsFolder();
  if (!folder) return null;
  const name = path.basename(String(zipName || ''));
  const level = listMapngLevels(folder).find((l) => l.zipName === name);
  return level ? (levelExportReport(name, level.levelName)?.text ?? null) : null;
});
// A level's two reports for "Save report" (the Markdown one, and the JSON one with the map data): { level, md, json }, or null.
ipcMain.handle('levels:reportFiles', (_event, zipName, levelName) => {
  const folder = modsFolder();
  if (!folder) return null;
  const name = path.basename(String(zipName || ''));
  const level = listMapngLevels(folder).find((l) => l.zipName === name && (!levelName || l.levelName === String(levelName)));
  if (!level) return null;
  try {
    const file = path.join(folder, name); const dir = `levels/${level.levelName}`;
    const md = readZipFile(file, `${dir}/export_report.md`) || readZipFile(file, `${dir}/export_report.txt`);
    const json = readZipFile(file, `${dir}/mapng_source/export_report.json`);
    return { level: level.levelName, md: md ? Buffer.from(md).toString('utf8') : null, json: json ? Buffer.from(json).toString('utf8') : null };
  } catch { return null; }
});
ipcMain.handle('levels:showInFolder', (_event, zipName) => {
  const folder = modsFolder();
  const file = folder && path.join(folder, path.basename(String(zipName)));
  if (file && fs.existsSync(file)) shell.showItemInFolder(file);
});

/** A runner to its end: resolves its 'done' message; progress and memory reported on the way. */
function runToEnd(child, { usageKey, onProgress }) {
  return new Promise((resolve, reject) => {
    let done = null; let failure = null;
    child.on('message', (msg) => {
      if (msg?.type === 'progress') onProgress?.(msg.update ?? msg);
      else if (msg?.type === 'memory') exportUsage.set(usageKey, msg);
      else if (msg?.type === 'done') done = msg;
      else if (msg?.type === 'error') failure = msg;
    });
    child.on('error', (error) => reject(new Error(`could not start (${NODE}): ${error.message}`)));
    child.on('exit', (code, signal) => {
      exportUsage.delete(usageKey);
      if (done) resolve(done);
      else if (failure?.aborted || signal) reject(Object.assign(new Error('cancelled'), { cancelled: true }));
      else reject(new Error(failure?.message || `ended with code ${code}`));
    });
  });
}

const rebuilds = new Map();   // levelName → { children: Set }

/**
 * A level made again with this version of MapNG: from its project's
 * recorded sources when it has one (the same elevation, imagery and OSM,
 * today's code), else from its area fetched again. The new zip replaces the
 * old one only when it is complete.
 */
async function rebuildLevel(sender, zipName, levelName, personal = {}) {
  const mine = personalFromWindow(personal);
  const folder = modsFolder();
  if (!folder) throw new Error('No mods folder set.');
  const zip = path.join(folder, path.basename(zipName));
  const level = listMapngLevels(folder).find((l) => l.zipName === path.basename(zipName) && l.levelName === levelName);
  if (!level) throw new Error('That level is no longer in the mods folder.');
  const project = readProject(levelName);
  const projectDir = projectDirOf(levelName);
  const replay = !!project?.rebuildable;
  if (!replay && !level.center) throw new Error('This level does not say where it is, so it cannot be fetched again.');
  const state = { children: new Set() };
  rebuilds.set(levelName, state);
  const progress = (phase, update) => { if (!sender.isDestroyed()) sender.send('levels:progress', levelName, { phase, update }); };
  try {
    // 1. the terrain: replayed, or fetched again (and recorded this time)
    let generate;
    if (replay) {
      generate = JSON.parse(fs.readFileSync(path.join(projectDir, 'generate.json'), 'utf8'));
      generate.sources = { mode: 'replay', dir: path.join(projectDir, 'sources'), fallback: true };
      // (the window's own key and servers: never saved with a level)
      generate.gpxzApiKey = mine.gpxzApiKey;
      generate.localStorage = { ...(generate.localStorage || {}), ...mine.localStorage };
    } else {
      const mpp = level.sizeMeters && level.resolution ? level.sizeMeters / level.resolution : 1;
      generate = {
        center: level.center, resolution: level.resolution || 2048, includeOSM: true,
        useUSGS: false, useGPXZ: false, useKRON86: false, gpxzApiKey: '',
        generationOptions: { processingMetersPerPixel: mpp }, localStorage: {},
      };
    }
    const terrainId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const session = sessionDirOf(terrainId);
    fs.mkdirSync(session, { recursive: true });
    fs.writeFileSync(path.join(session, 'job.json'), JSON.stringify(generate));
    const gen = spawnRunner(GENERATOR, session);
    state.children.add(gen);
    progress('terrain', replay ? 'Rebuilding the terrain from its saved data…' : 'Fetching the area again…');
    const generated = await runToEnd(gen, { usageKey: `rebuild-gen:${levelName}`, onProgress: (u) => progress('terrain', u) });
    if (replay) {
      // (what the saved sources lacked and the replay downloaded: kept for next time)
      const fresh = path.join(session, 'sources');
      if (fs.existsSync(fresh)) for (const f of fs.readdirSync(fresh)) if (!fs.existsSync(path.join(projectDir, 'sources', f))) linkOrCopy(path.join(fresh, f), path.join(projectDir, 'sources', f));
    }
    // (how much of the terrain came from the saved data, and what had to be fetched)
    const sources = generated?.sources || null;
    state.children.delete(gen);
    pruneSessions(terrainId);

    // 2. the export, with the level's own settings
    const jobId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const jobDir = jobDirOf(jobId);
    fs.mkdirSync(jobDir, { recursive: true });
    const terrain = JSON.parse(fs.readFileSync(path.join(session, 'terrain.json'), 'utf8'));
    const linked = new Set();
    // (every file the terrain points at, nested ones too: landCover.grid)
    const linkRefs = (v) => {
      if (Array.isArray(v)) v.forEach(linkRefs);
      else if (v && typeof v === 'object') {
        if (typeof v.$file === 'string') {
          if (!linked.has(v.$file)) linkOrCopy(path.join(session, path.basename(v.$file)), path.join(jobDir, path.basename(v.$file)));
          linked.add(v.$file);
        } else Object.values(v).forEach(linkRefs);
      }
    };
    linkRefs(terrain);
    linkedFiles.set(jobId, linked);
    // (a texture painted after generating, and files the options point at)
    if (project && fs.existsSync(path.join(projectDir, 'overrides'))) {
      for (const f of fs.readdirSync(path.join(projectDir, 'overrides'))) linkOrCopy(path.join(projectDir, 'overrides', f), path.join(jobDir, f));
      Object.assign(terrain, project.overrides || {});
    }
    terrain.desktopTerrainId = terrainId;
    const options = {
      ...(project?.options || level.stamp?.options || {}),
      levelName: project?.options?.levelName || level.stamp?.options?.levelName || level.title || levelName,
      ...((project?.options || level.stamp?.options || {}).backdropElevationSource === 'gpxz' ? { backdropGpxzApiKey: mine.gpxzApiKey } : {}),
      appVersion: app.getVersion(),
      platform: 'desktop',
    };
    const outDir = path.join(jobDir, 'out');
    // (the export's lidar and backdrop: from the level's export-sources)
    const savedExport = path.join(projectDir, 'export-sources');
    const exportSources = replay && fs.existsSync(savedExport)
      ? { mode: 'replay', dir: savedExport, fallback: true, recordDir: path.join(jobDir, 'export-sources') }
      : freshExportSources(path.join(jobDir, 'export-sources'));
    // (the step cache too: Update twice on one version reuses what didn't change)
    const job = { center: generate.center, terrainData: terrain, options, outputDir: outDir, sources: exportSources, stepCacheDir: STEP_CACHE() };
    fs.writeFileSync(path.join(jobDir, 'job.json'), JSON.stringify(job));
    const exp = spawnRunner(RUNNER, jobDir);
    state.children.add(exp);
    running.set(jobId, exp);
    progress('export', 'Building the level…');
    const exportProgress = (p) => { if (Number.isFinite(p?.pct)) taskbarProgress(p.pct / 100); progress('export', p); };
    let result;
    try {
      result = await runToEnd(exp, { usageKey: `rebuild-exp:${levelName}`, onProgress: exportProgress });
    } finally {
      running.delete(jobId);
      state.children.delete(exp);
    }

    // 3. swapped in: the old zip stays until the new one is complete
    progress('export', 'Replacing the level in the mods folder…');
    try {
      fs.renameSync(result.path, zip);
    } catch (error) {
      if (error.code === 'EXDEV') { fs.copyFileSync(result.path, zip); fs.rmSync(result.path, { force: true }); }
      else if (['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw new Error('BeamNG is using this level. Go back to BeamNG\'s main menu (or close it) and rebuild again.');
      else throw error;
    }
    const final = { ...result, path: zip, filename: path.basename(zip) };
    if (replay) {
      // (export downloads this rebuild had to make: kept for the next one)
      const fresh = path.join(jobDir, 'export-sources');
      if (fs.existsSync(fresh)) {
        fs.mkdirSync(savedExport, { recursive: true });
        for (const f of fs.readdirSync(fresh)) if (!fs.existsSync(path.join(savedExport, f))) linkOrCopy(path.join(fresh, f), path.join(savedExport, f));
      }
      // (the same sources: the project gets the new version and date)
      fs.writeFileSync(path.join(projectDir, 'project.json'), JSON.stringify({ ...project, appVersion: app.getVersion(), exportedAt: new Date().toISOString(), zip }, null, 1));
    } else {
      try { saveProject(jobDir, job, { ...final, filename: `${levelName}.zip` }); } catch (error) { console.error('project not saved:', error); }
    }
    recordExport({ kind: replay ? 'rebuild' : 'refetch', levelName, title: level.title, options, result });
    fs.rmSync(jobDir, { recursive: true, force: true });
    linkedFiles.delete(jobId);
    notifyDone('MapNG: level rebuilt', `${level.title} is rebuilt with MapNG ${app.getVersion()}.`);
    return { ok: true, path: zip, replayed: replay, seconds: result.seconds, fromSaved: sources?.replayed ?? 0, downloaded: replay ? (sources?.downloaded ?? 0) : null };
  } finally {
    rebuilds.delete(levelName);
    taskbarProgress(null);
  }
}

ipcMain.handle('levels:rebuild', async (event, zipName, levelName, personal) => {
  if (rebuilds.has(levelName)) throw new Error('That level is already being rebuilt.');
  try {
    return await rebuildLevel(event.sender, String(zipName), String(levelName), personal);
  } catch (error) {
    if (error.cancelled) return { cancelled: true };
    throw error;
  }
});

ipcMain.handle('levels:cancel', (_event, levelName) => {
  for (const child of rebuilds.get(levelName)?.children || []) child.kill();
});

// ---- the menu ---------------------------------------------------------------

const REPO = 'https://github.com/nikkiluzader/mapng';

// (the user's own switch, in settings.json only: "allowUnlistedAddresses": true lets the app ask any address)
const guardOn = () => readSettings().allowUnlistedAddresses !== true;
const toldRefused = new Set();
/** An address the guard refused: counted for Network Activity, and said once (the first few hosts of a session). */
function refusedAddress(host) {
  noteHost(host, false, true);
  if (!host || toldRefused.has(host) || toldRefused.size >= 3 || process.env.MAPNG_TEST_NO_BROWSER) { toldRefused.add(host); return; }
  toldRefused.add(host);
  const text = networkText(readSettings().language || app.getLocale());
  const win = BrowserWindow.getAllWindows()[0];
  const box = { type: 'warning', title: 'MapNG', noLink: true, message: text.blockedTitle, detail: text.blockedDetail.replace('{host}', host) };
  (win ? dialog.showMessageBox(win, box) : dialog.showMessageBox(box)).catch(() => {});
}

/** Help > Network Activity: a window with the list as it is now (no script, no preload; links cannot leave it). */
function showNetworkActivity() {
  const text = networkText(readSettings().language || app.getLocale());
  const win = new BrowserWindow({ width: 760, height: 640, autoHideMenuBar: true, title: text.title, webPreferences: { sandbox: true, contextIsolation: true, javascript: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(activityHtml(text, app.getVersion()))}`);
}

let menuUpdater = null;
function buildMenu(updater) {
  menuUpdater = updater;
  // (the window's language, kept in the settings; the system's until one is chosen)
  const m = menuText(readSettings().language || app.getLocale());
  const template = [
    {
      label: m.file,
      submenu: [
        { label: m.openMods, click: () => { const f = modsFolder(); if (f && fs.existsSync(f)) shell.openPath(f); } },
        { label: m.changeMods, click: () => chooseModsFolder(BrowserWindow.getFocusedWindow()) },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: m.view,
      submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }],
    },
    {
      label: m.help,
      submenu: [
        { label: m.checkUpdates, click: () => updater.checkNow() },
        { label: m.autoUpdates, type: 'checkbox', checked: updater.enabled(), click: (item) => updater.setEnabled(item.checked) },
        // (test builds: pre-releases for testers, off unless chosen)
        { label: m.testBuilds, type: 'checkbox', checked: updater.testBuilds(), click: (item) => updater.setTestBuilds(item.checked) },
        { label: m.softwareRendering, type: 'checkbox', checked: readSettings().softwareRendering === true, click: (item) => writeSettings({ softwareRendering: item.checked }) },
        { type: 'separator' },
        { label: m.logs, click: () => { fs.mkdirSync(JOBS(), { recursive: true }); shell.openPath(JOBS()); } },
        // (what the app has connected to since it started, beside MapNG's published list)
        { label: networkText(readSettings().language || app.getLocale()).menu, click: () => showNetworkActivity() },
        // (the report dialog in the window: what's included is shown, nothing sent without Send)
        { label: m.report, click: (_item, win) => (win || BrowserWindow.getAllWindows()[0])?.webContents.send('report:open', { kind: 'manual' }) },
        { label: m.issue, click: () => shell.openExternal(`${REPO}/issues`) },
        { label: m.notes, click: () => shell.openExternal(`${REPO}/releases`) },
        { type: 'separator' },
        {
          label: m.about,
          click: () => dialog.showMessageBox(BrowserWindow.getFocusedWindow(), {
            type: 'info', title: 'MapNG', noLink: true,
            message: `MapNG ${app.getVersion()}`,
            detail: `${m.tagline}\n\nElectron ${process.versions.electron} · ${process.platform} ${process.arch}\n${m.modsFolder}: ${modsFolder() || m.notSet}`,
          }),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// one window: a second launch brings the first one forward
if (!app.requestSingleInstanceLock()) app.quit();
// crash dumps kept on this computer (never uploaded by Electron itself): the
// next start offers to send one, if the user agrees (crashReports.js)
startCrashReporter();

// ---- crash and problem reports: prepared, shown, sent only on Send ---------
// (this run's window crash, if any: some crashes, like running out of memory, leave no dump)
let lastWindowCrash = null;
const windowCrashText = (c) => `The MapNG window stopped (${c.reason}, exit code ${c.exitCode}).`;
ipcMain.handle('report:pending', () => {
  const p = pendingCrash(readSettings());
  if (p) return { count: p.count, at: new Date(p.latest.mtime).toISOString(), error: lastWindowCrash ? windowCrashText(lastWindowCrash) : '' };
  return lastWindowCrash ? { count: 1, at: new Date(lastWindowCrash.at).toISOString(), error: windowCrashText(lastWindowCrash) } : null;
});
// A level's own export report, for a report sent from the levels list (kind
// 'level'): read here from the level's zip in the mods folder, so the page
// names only the level and never hands over text of its own as "the report".
const levelExportReport = (zipName, levelName) => {
  const folder = modsFolder();
  if (!folder) return null;
  const name = path.basename(String(zipName || ''));
  const level = listMapngLevels(folder).find((l) => l.zipName === name && l.levelName === String(levelName || ''));
  if (!level) return null;
  try {
    // (export_report.md since 2026-11-19; export_report.txt in older levels)
    const buf = readZipFile(path.join(folder, name), `levels/${level.levelName}/export_report.md`) || readZipFile(path.join(folder, name), `levels/${level.levelName}/export_report.txt`);
    // (and the JSON report with the map data the level was built from, in levels made since 2026-11-19)
    const json = readZipFile(path.join(folder, name), `levels/${level.levelName}/mapng_source/export_report.json`);
    return buf ? { level: level.title || level.levelName, text: Buffer.from(buf).toString('utf8'), json: json ? Buffer.from(json).toString('utf8') : null } : null;
  } catch { return null; }
};
// The graphics as the app knows them, for a problem report: the active card's ids and driver, the features
// Chromium switched off for it, and whether software rendering is on. Two seconds at most.
const hex = (n) => (Number.isFinite(n) ? `0x${n.toString(16).padStart(4, '0')}` : '?');
async function gpuSummary() {
  const parts = softwareRendering ? ['software rendering switched on'] : [];
  try {
    const info = await Promise.race([app.getGPUInfo('basic'), new Promise((resolve) => setTimeout(() => resolve(null), 2000))]);
    const devices = info?.gpuDevice || [];
    const d = devices.find((x) => x.active) || devices[0];
    if (d) parts.push(`card ${hex(d.vendorId)}:${hex(d.deviceId)}${d.driverVendor ? ` ${d.driverVendor}` : ''}${d.driverVersion ? ` driver ${d.driverVersion}` : ''}${devices.length > 1 ? ` (${devices.length} cards)` : ''}`);
  } catch { /* said by its absence */ }
  try {
    const off = Object.entries(app.getGPUFeatureStatus() || {}).filter(([k, v]) => !/^enabled|_ok$/.test(String(v)) && !/^(webnn|skia_graphite|trees_in_viz|raw_draw|video_|webgpu_on|multiple_raster)/.test(k)).map(([k, v]) => `${k}=${v}`);
    parts.push(off.length ? `not hardware: ${off.join(', ')}` : 'all graphics features on');
  } catch { /* the same */ }
  return parts.join('; ').slice(0, 600);
}
ipcMain.handle('report:prepare', async (_event, kind, ctx = {}) => {
  const { exportReport: _ignored, exportReportJson: _ignoredToo, level: _alsoIgnored, ...rest } = ctx || {};
  // (the log of a job is one of the app's own log files, never any other file the page names)
  if (rest.logPath && !(insideAny(rest.logPath, [JOBS(), SESSIONS()]) && /\.log$/i.test(rest.logPath))) rest.logPath = null;
  const gpu = await gpuSummary();
  if (String(kind) === 'level') {
    const found = levelExportReport(rest.zipName, rest.levelName);
    if (!found) throw new Error('This level has no export report to send (it may have been made by an older MapNG, or the zip was moved).');
    return prepareReport('level', { ...rest, level: found.level, exportReport: found.text, exportReportJson: found.json }, { build: String(rest.build || ''), settings: readSettings(), gpu });
  }
  return prepareReport(String(kind), rest, { build: String(rest.build || ''), settings: readSettings(), gpu });
});
ipcMain.handle('report:send', async (_event, token, choices = {}) => {
  const result = await sendReport(String(token), choices, TEST_API_ORIGIN || API_ORIGIN);
  if (choices.kind === 'crash') { writeSettings({ crashSeenAt: Date.now() }); lastWindowCrash = null; }
  return result;
});
// (the user chose not to send a crash report: not asked again for that crash)
ipcMain.handle('report:dismiss', (_event, kind) => { if (kind === 'crash') { writeSettings({ crashSeenAt: Date.now() }); lastWindowCrash = null; } });

// (the gaming GPU, not integrated graphics, on laptops that have both: the 3D
// preview is drawn with WebGL; the preview also asks for it, Preview3D.vue)
app.commandLine.appendSwitch('force_high_performance_gpu');
// Help > Software Rendering: the way out where the graphics driver draws the window wrong (bands across the 2D
// preview, no 3D preview; a BeamNG developer's Intel Arc on Linux, 2026-11-13). Read at start: it cannot change
// while the app runs. The second switch keeps the 3D preview, drawn by the processor.
const softwareRendering = readSettings().softwareRendering === true || process.argv.includes('--software-rendering');
if (softwareRendering) { app.disableHardwareAcceleration(); app.commandLine.appendSwitch('enable-unsafe-swiftshader'); }

app.on('second-instance', () => {
  const win = BrowserWindow.getAllWindows()[0];
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});

app.whenReady().then(() => {
  // (every address asked from here on is counted for Help > Network Activity)
  watchSession(electronSession.defaultSession);
  // Only the addresses on MapNG's list (and the user's own Overpass server) are asked: networkGuard.js.
  electronSession.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const verdict = guardOn() ? allowedUrl(details.url) : { ok: true };
    if (!verdict.ok) refusedAddress(verdict.host);
    callback({ cancel: !verdict.ok });
  });
  // What the page may ask the system for: its place ("my location" in the coordinates box), the clipboard (copying
  // and pasting configs and coordinates), full screen and the pointer (the 3D preview). Electron grants every
  // request unless told otherwise; here anything else (camera, microphone, notifications, devices, opening other
  // programs) is refused, and so is every request that does not come from the app's own page.
  const PAGE_MAY = new Set(['geolocation', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'pointerLock']);
  electronSession.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(PAGE_MAY.has(permission) && isAppUrl(details?.requestingUrl || contents?.getURL()));
  });
  electronSession.defaultSession.setPermissionCheckHandler((_contents, permission, requestingOrigin) => PAGE_MAY.has(permission) && isAppUrl(String(requestingOrigin || '').replace(/\/$/, '')));
  // (Windows: notifications name the app by this)
  if (process.platform === 'win32') app.setAppUserModelId('com.mapng.desktop');
  // (started from inside the zip, or with files missing: say so now, not at the first Generate)
  if (app.isPackaged) {
    const missing = missingParts([
      { path: GENERATOR, what: 'resources/runner' }, { path: NODE, what: 'resources/node' }, { path: path.join(DIST, 'index.html'), what: 'resources/dist' },
    ]);
    const startLang = readSettings().language || app.getLocale();
    if (missing.length) {
      const m = incompleteMessage(missing, process.execPath, startLang);
      dialog.showMessageBoxSync({ type: 'error', title: m.title, message: m.message, detail: m.detail, buttons: [startText(startLang).close] });
      app.exit(1);
      return;
    }
    // (whole, but in an archive program's temporary folder: WinRAR unpacks everything there, the check above
    // passes, and Generate then cannot start its helper: report MR-4JKG8M. Said now, with the choice to go on)
    if (inArchiveTemp(process.execPath) && !process.env.MAPNG_TEST_NO_BROWSER) {
      const m = incompleteMessage([], process.execPath, startLang); const s = startText(startLang);
      if (dialog.showMessageBoxSync({ type: 'warning', title: m.title, message: m.message, detail: m.detail, buttons: [s.close, s.carryOn], defaultId: 0, cancelId: 0, noLink: true }) === 0) { app.exit(1); return; }
    }
  }
  clearLeftovers();
  servePage();
  const updater = startUpdater({
    settings: { read: readSettings, write: writeSettings },
    busy: () => running.size > 0 || rebuilds.size > 0,
    // (the first-run welcome asks about updates itself: no check before it)
    ready: () => !!readSettings().welcomed,
  });
  // (the window's language: the menu follows it)
  // (the user's own Overpass server: its host name joins the addresses the app may ask; only the origin is sent here)
  ipcMain.handle('desktop:setOwnServer', (_event, origin) => { setOwnServer(typeof origin === 'string' ? origin.slice(0, 300) : ''); });
  ipcMain.handle('desktop:setLanguage', (_event, language) => {
    const lang = String(language || '').slice(0, 5);
    if (lang && readSettings().language !== lang) { writeSettings({ language: lang }); if (menuUpdater) buildMenu(menuUpdater); }
  });
  // Setup > Downloads and storage: the sizes and choices; a change of either; the caches emptied (not while a job runs:
  // Generate and the export read them). A level's saved data are hard links, untouched by both.
  ipcMain.handle('desktop:storage', () => storageInfo());
  ipcMain.handle('desktop:storageSizes', (_event, { fresh } = {}) => { if (fresh) storageSizesChanged(); return storageSizes(); });
  ipcMain.handle('desktop:setStorage', (_event, patch = {}) => {
    const next = {};
    if (CACHE_GB_CHOICES.includes(patch.cacheGB)) next.cacheGB = patch.cacheGB;
    if (DOWNLOAD_KBPS_CHOICES.includes(patch.downloadKBps)) next.downloadKBps = patch.downloadKBps;
    if (Object.keys(next).length) writeSettings(next);
    if ('cacheGB' in next && !(running.size > 0 || rebuilds.size > 0)) { trimCaches(); storageSizesChanged(); }
    return storageInfo();
  });
  ipcMain.handle('desktop:clearCache', () => {
    if (running.size > 0 || rebuilds.size > 0) return { ...storageInfo(), busy: true };
    trimDownloadCache(0); trimStepCache(0); storageSizesChanged();
    return storageInfo();
  });
  ipcMain.handle('desktop:welcomeDone', (_event, { updates } = {}) => {
    writeSettings({ welcomed: true, updates: updates ? 'on' : 'off' });
    buildMenu(updater);
    if (updates) updater.checkSoon();
  });
  buildMenu(updater);
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

// (caches set to keep nothing: emptied as the app closes, as well as when it starts)
app.on('will-quit', () => { try { if (cacheGB() === 0) trimCaches(); } catch { /* closing anyway */ } });
app.on('window-all-closed', () => {
  for (const child of [...running.values(), ...generating.values(), ...[...rebuilds.values()].flatMap((r) => [...r.children])]) child.kill();
  if (process.platform !== 'darwin') app.quit();
});
