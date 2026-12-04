// Dusk Shell: draws its own desktop, top bar, dock and overlays on top of Windows.
const { app, BrowserWindow, screen, globalShortcut, ipcMain, desktopCapturer, dialog, Menu, nativeTheme } = require('electron');
nativeTheme.themeSource = 'dark';
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');
const N = require('./native');
const helper = require('./helper');

if (!app.requestSingleInstanceLock()) app.quit();
// keep errors in a log instead of a popup over the desktop
process.on('uncaughtException', (e) => {
  try { fs.appendFileSync(path.join(app.getPath('userData'), 'dusk.log'), `${new Date().toISOString()} ${e.stack}\n`); } catch {}
});

// All Dusk windows are our own local pages, so they share one renderer process instead of one each
// (each costs ~35 MB), and Chromium's spare pre-started renderer is skipped.
app.commandLine.appendSwitch('renderer-process-limit', '1');
// Graphics card off: the GPU process cost ~160 MB and competed with Chrome and games for the card.
// Dusk's pages are small and mostly still, so the CPU draws them fine; drawing runs inside the main process.
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('in-process-gpu');
// V8 'lite' mode: no optimising compiler; Dusk's scripts are tiny, and it saves memory in every process
app.commandLine.appendSwitch('js-flags', '--lite-mode --max-old-space-size=256');   // a cap, not a reservation: too low a cap crashed the shared renderer
app.commandLine.appendSwitch('disable-site-isolation-trials');
// CalculateNativeWinOcclusion: Chromium stops drawing windows it thinks are covered, and the often-hidden
// overlay sometimes stayed blank after being shown again (menus opened invisibly)
app.commandLine.appendSwitch('disable-features', 'SpareRendererForSitePerProcess,CalculateNativeWinOcclusion'); app.commandLine.appendSwitch('enable-features', 'NetworkServiceInProcess2');
const BAR_H = 40, DOCK_H = 150, DOCK_RESERVE = 84;
const DATA = app.getPath('userData');
const CFG = path.join(DATA, 'config.json');
const ICONS = path.join(DATA, 'icons');
const APPS = path.join(DATA, 'apps.json');

const defaults = {
  wallpaper: path.join(app.getPath('pictures'), 'dusk_mountain.png'),
  widgets: true,
  // name as in the Start menu + exe used to match running windows
  pinned: [
    { name: 'File Explorer', exe: 'explorer.exe' }, { name: 'Google Chrome', exe: 'chrome.exe' },
    { name: 'Firefox', exe: 'firefox.exe' }, { name: 'Discord', exe: 'discord.exe' },
    { name: 'Spotify', exe: 'spotify.exe' }, { name: 'Visual Studio Code', exe: 'code.exe' },
    { name: 'Steam', exe: 'steamwebhelper.exe' }, { name: 'OBS Studio', exe: 'obs64.exe' },
    { name: 'DaVinci Resolve', exe: 'resolve.exe' },
  ],
};
let cfg = { ...defaults, ...(fs.existsSync(CFG) ? JSON.parse(fs.readFileSync(CFG, 'utf8')) : {}) };
const saveCfg = () => { fs.writeFileSync(CFG, JSON.stringify(cfg, null, 2)); broadcast('config', cfg); };

let apps = fs.existsSync(APPS) ? JSON.parse(fs.readFileSync(APPS, 'utf8')) : [];
const W = {};          // our windows: desktop, bar, dock, overlay
let lastFg = 0;        // last foreground window that isn't ours
let dockItems = [];
let overlayMode = null, overlayKey = null;
let overlayBounds = null;   // the display the overlay is currently on
// DIP rect -> physical pixels (handles monitors with different scaling)
const phys = (x, y, width, height) => screen.dipToScreenRect(null, { x, y, width, height });

const hwndOf = (w) => Number(w.getNativeWindowHandle().readBigUInt64LE());
const broadcast = (ch, ...a) => Object.values(W).forEach((w) => !w.isDestroyed() && w.webContents.send(ch, ...a));
const ourPids = () => new Set([process.pid, ...app.getAppMetrics().map((m) => m.pid)]);

// The first window is a normal BrowserWindow; every other one is opened *by its page* with
// window.open, which keeps them all in that one renderer process (~20 MB saved per window).
let host, opening = null;
async function makeWin(name, opts, page = name, query) {
  const options = {
    // resizable must stay true: 'false' makes Electron lock the size Windows first clamped us to
    frame: false, thickFrame: false, skipTaskbar: true, resizable: true, minimizable: false, maximizable: false,
    fullscreenable: false, show: false, hasShadow: false, backgroundColor: '#00000000', transparent: true,
    ...opts, webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false, ...opts.webPreferences },
  };
  let w;
  if (!host) {
    w = host = new BrowserWindow(options);
    host.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: opening }));
    await w.loadFile(path.join(__dirname, 'ui', `${page}.html`), { query });
  } else {
    const url = require('url').pathToFileURL(path.join(__dirname, 'ui', `${page}.html`)).href + (query ? '?' + new URLSearchParams(query) : '');
    opening = options;
    const made = new Promise((r) => host.webContents.once('did-create-window', r));
    await host.webContents.executeJavaScript(`window.open(${JSON.stringify(url)}, ${JSON.stringify(name)}); 0`, true);
    w = await made;
  }
  // shell surfaces are part of the desktop, not apps: they can't be dragged, resized, snapped or minimised
  w.on('will-move', (e) => e.preventDefault());
  w.on('will-resize', (e) => e.preventDefault());
  w.on('minimize', () => w.restore());
  w.on('maximize', () => w.unmaximize());
  w.setMovable?.(false);
  W[name] = w;
  return w;
}
// run fn once the window's page has loaded (now, if it already has)
const onLoaded = (w, fn) => (w.webContents.isLoading() ? w.webContents.once('did-finish-load', fn) : fn());

// ---------- running windows -> dock ----------
const iconCache = new Map();
function exeIcon(exe) {
  if (!exe) return null;
  if (iconCache.has(exe)) return iconCache.get(exe);
  const out = path.join(ICONS, 'exe-' + crypto.createHash('md5').update(exe).digest('hex').slice(0, 12) + '.png');
  iconCache.set(exe, fs.existsSync(out) ? out : null);
  if (!fs.existsSync(out)) helper.call('icon', { path: exe, out }).then(() => iconCache.set(exe, out)).catch(() => {});
  return iconCache.get(exe);
}
const appByName = (n) => apps.find((a) => a.name.toLowerCase() === n.toLowerCase());
const base = (p) => path.basename(p || '').toLowerCase();

const firstSeen = new Map();   // dock key -> order it first appeared
let seenN = 0;
function refreshWindows() {
  let wins;
  try { wins = N.listWindows(ourPids()); } catch { return; }
  const fg = N.foreground();
  if (wins.some((w) => w.hwnd === fg)) lastFg = fg;

  const items = cfg.pinned.map((p) => {
    const a = appByName(p.name);
    return { key: 'pin:' + p.name, name: p.name, icon: a?.icon || null, appId: a?.id, pinned: true, exe: p.exe, windows: [] };
  });
  for (const w of wins) {
    // UWP apps all run inside ApplicationFrameHost; group those by title instead
    const uwp = base(w.exe) === 'applicationframehost.exe';
    let it = items.find((i) => i.pinned && (uwp ? appByName(i.name)?.name === w.title : base(w.exe) === i.exe));
    if (!it) {
      const key = uwp ? 'uwp:' + w.title : 'exe:' + w.exe;
      it = items.find((i) => i.key === key);
      if (!it) {
        const a = uwp ? appByName(w.title) : null;
        it = { key, name: a?.name || prettyName(w), icon: a?.icon || exeIcon(w.exe), appId: a?.id, pinned: false, exe: base(w.exe), windows: [] };
        items.push(it);
      }
    }
    it.windows.push({ hwnd: w.hwnd, title: w.title, minimized: w.minimized });
  }
  // Windows lists windows front-to-back, which changes on every focus switch: keep running apps
  // in the order they were first opened instead
  for (const it of items) if (!firstSeen.has(it.key)) firstSeen.set(it.key, seenN++);
  items.sort((a, b) => (a.pinned === b.pinned ? (a.pinned ? 0 : firstSeen.get(a.key) - firstSeen.get(b.key)) : a.pinned ? -1 : 1));
  for (const k of firstSeen.keys()) if (!items.some((i) => i.key === k)) firstSeen.delete(k);   // closed apps go to the end next time
  dockItems = items;
  const active = wins.find((w) => w.hwnd === lastFg);
  const activeItem = items.find((i) => i.windows.some((w) => w.hwnd === lastFg));
  const msg = { items, active: active ? { app: activeItem?.name || '', title: active.title, key: activeItem?.key } : null };
  // only re-render the bar and dock when something actually changed
  const sig = JSON.stringify(msg);
  if (sig !== refreshWindows.last) { refreshWindows.last = sig; broadcast('windows', msg); }
}
function prettyName(w) {
  const t = w.title.split(/ [-–—|] /).pop().trim();
  return t.length && t.length < 30 ? t : path.basename(w.exe, '.exe');
}

function launch(item) {
  if (item.appId) spawn('explorer.exe', ['shell:AppsFolder\\' + item.appId], { detached: true, stdio: 'ignore' }).unref();
}
function dockClick(key) {
  const it = dockItems.find((i) => i.key === key);
  if (!it) return;
  if (!it.windows.length) return launch(it);
  // click the app in front -> minimise it; otherwise bring its latest window forward
  const front = it.windows.find((w) => w.hwnd === lastFg && !w.minimized);
  if (front && it.windows.length === 1) return N.minimize(front.hwnd);
  const idx = it.windows.findIndex((w) => w.hwnd === lastFg);
  N.activate(it.windows[(idx + 1) % it.windows.length].hwnd);
}


// ---------- overlay (launcher, switcher, control centre, menus) ----------
async function openOverlay(mode, data = {}) {
  global.lastOverlayAt = Date.now();
  // Clicking the button of a panel that's open: the press already closed it (it lost focus), so the
  // release that completes the click must not open it again.
  const key = mode + ':' + (data.x != null ? Math.round(data.x) : '');
  // only the press that just closed this panel (a few ms ago) is blocked; a real new click is never that fast
  if (lastClosed.key === key && Date.now() - lastClosed.at < 120) return;
  // pressing the button of the panel that's open closes it
  if (overlayMode && overlayKey === key && mode !== 'switcher') return closeOverlay();
  const o = W.overlay;
  // open on the monitor it was called from (the clicked point, or the mouse for hotkeys)
  const od = screen.getDisplayNearestPoint(data.x != null ? { x: Math.round(data.x), y: Math.round(data.y) } : screen.getCursorScreenPoint());
  overlayBounds = od.bounds;
  if (data.x != null) { data.x -= od.bounds.x; data.y -= od.bounds.y; }
  if (data.right != null) data.right -= od.bounds.x;
  if (mode === 'switcher') {
    data.windows = dockItems.flatMap((it) => it.windows.map((w) => ({ ...w, app: it.name, icon: it.icon })));
    // most recent first: the window in front, then the rest
    data.windows.sort((a, b) => (b.hwnd === lastFg) - (a.hwnd === lastFg));
    if (!data.windows.length) return;
  }
  if (mode === 'launcher') data.apps = apps;
  overlayMode = mode; overlayKey = key; panelRect = null; pressWasDown = true;   // the press that opened it doesn't count
  o.webContents.send('overlay', mode, data);
  o.setIgnoreMouseEvents(false); o.setBounds(od.bounds); o.show(); global.pinShell?.(); o.focus();
  return;   // no screenshot backdrop: capturing the screen froze the PC for a moment on every open
  // frosted backdrop for the launcher only, taken after the launcher is up. Screenshots stall the PC
  // briefly, so spamming the key reuses the last one: at most one capture at a time, and one per 10s.
  const prev = backdrops.get(od.id);
  if (prev) o.webContents.send('overlay:img', prev.url);
  if (capturing || (prev && Date.now() - prev.at < 10000)) return;
  capturing = true;
  const scr = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: Math.round(od.size.width / 40), height: Math.round(od.size.height / 40) } }).catch(() => []);
  capturing = false;
  const src = scr.find((s) => s.display_id === String(od.id)) || scr[0];
  if (!src) return;
  backdrops.set(od.id, { url: src.thumbnail.toDataURL(), at: Date.now() });
  if (overlayMode === mode) o.webContents.send('overlay:img', backdrops.get(od.id).url);
}
const backdrops = new Map();   // display id -> last launcher backdrop
let capturing = false;
// Capturing window previews stalls the machine for a moment, so it never happens while the switcher
// is open: previews are taken just after it closes and shown the next time (slightly old is fine).
let thumbsT, thumbsAt = 0;
// called after each switcher close: waits until Alt+Tab has been quiet for 1.5s and runs at most every 8s
function scheduleThumbs() {
  clearTimeout(thumbsT);
  thumbsT = setTimeout(() => {
    if (overlayMode || capturing) return scheduleThumbs();
    if (Date.now() - thumbsAt < 8000) return;
    thumbsAt = Date.now(); refreshThumbs();
  }, 1500);
}
async function refreshThumbs() {
  capturing = true;
  const wins = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 420, height: 260 } }).catch(() => []);
  capturing = false;
  // JPEG and sent once, ahead of time: the switcher then opens with nothing heavy to transfer or decode
  const thumbs = Object.fromEntries(wins.map((s) => [Number(s.id.split(':')[1]), 'data:image/jpeg;base64,' + s.thumbnail.toJPEG(70).toString('base64')]));
  if (!W.overlay?.isDestroyed()) W.overlay.webContents.send('thumbs', thumbs);
}
setTimeout(refreshThumbs, 5000);
// Light panels (menus, control centre, calendar) don't block the screen: a press anywhere outside them goes to
// whatever is there and closes the panel. Watched here from the real mouse state, so it works whether or not the
// panel got keyboard focus.
const lightModes = ['menu', 'control', 'calendar', 'tray'];
let panelRect = null, pressWasDown = false;
ipcMain.on('overlay:rect', (_e, r) => { panelRect = r; });
setInterval(() => {
  if (!lightModes.includes(overlayMode)) return;
  const down = N.mouseDown(), fresh = down && !pressWasDown; pressWasDown = down;
  if (!fresh || !panelRect) return;
  const c = screen.getCursorScreenPoint(), x = c.x - overlayBounds.x, y = c.y - overlayBounds.y;
  if (x < panelRect.x || y < panelRect.y || x >= panelRect.x + panelRect.w || y >= panelRect.y + panelRect.h) closeOverlay();
}, 16);
// Every 45s while no panel is open, Dusk hands memory it isn't using back to Windows, so it stays small next
// to Chrome and games. What it needs again pages back in on the next use.
// Dusk answers keys before background work (games, launchers): above-normal priority for its processes and the
// key helper. They're idle almost all the time, so this costs other apps nothing.
const boost = () => { for (const p of app.getAppMetrics()) try { os.setPriority(p.pid, os.constants.priority.PRIORITY_ABOVE_NORMAL); } catch {} try { global.keys && os.setPriority(global.keys.pid, os.constants.priority.PRIORITY_ABOVE_NORMAL); } catch {} };
setTimeout(boost, 5000); setInterval(boost, 60000);
// The renderer (which draws the launcher and Alt+Tab) is left alone: paging it back in made them slow to appear.
// hand unused memory back to Windows; the page process only after 3 idle minutes, so menus you use often stay instant
setInterval(() => {
  if (overlayMode) return;
  const idle = Date.now() - (global.lastOverlayAt || 0) > 180000;
  for (const p of app.getAppMetrics()) if (p.type !== 'Tab' || idle) N.trim(p.pid);
}, 45000);
const lastClosed = { key: null, at: 0 };   // which panel (and the button position it opened from)
function closeOverlay() {
  lastClosed.key = overlayKey; lastClosed.at = Date.now();
  if (overlayMode === 'switcher') scheduleThumbs();
  overlayMode = null; overlayKey = null;
  // let the page draw itself empty before hiding, so the window's frozen last frame (shown for a
  // moment next time it opens) is blank instead of the old menu
  const o = W.overlay;
  o.setIgnoreMouseEvents(true);
  o.webContents.send('overlay', null);
  const hide = () => { clearTimeout(t); ipcMain.removeListener('overlay:cleared', hide); if (!overlayMode) o.hide(); };
  const t = setTimeout(hide, 100);
  ipcMain.once('overlay:cleared', hide);
}

// ---------- actions ----------
function run(cmd, args = []) { const p = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }); p.on('error', (e) => process.emit('uncaughtException', e)); p.unref(); }
const actions = {
  explorer: () => run('explorer.exe'),
  terminal: () => run('cmd.exe', ['/c', 'start', 'wt.exe || start powershell.exe']),
  settings: () => run('explorer.exe', ['ms-settings:']),
  taskmgr: () => run('cmd.exe', ['/c', 'start', '', 'taskmgr.exe']),   // via 'start' so Windows can show the admin prompt
  lock: () => run('rundll32.exe', ['user32.dll,LockWorkStation']),
  sleep: () => run('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0']),
  restart: () => run('shutdown.exe', ['/r', '/t', '0']),
  shutdown: () => run('shutdown.exe', ['/s', '/t', '0']),
  signout: () => run('shutdown.exe', ['/l']),
  reload: () => { app.relaunch(); app.quit(); },
  quit: () => app.quit(),
  widgets: () => { cfg.widgets = !cfg.widgets; saveCfg(); },
  wallpaper: async () => {
    const r = await dialog.showOpenDialog({ title: 'Choose a wallpaper', filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] });
    if (!r.canceled && r.filePaths[0]) { cfg.wallpaper = r.filePaths[0]; saveCfg(); }
  },
  pin: (key) => {
    const it = dockItems.find((i) => i.key === key); if (!it) return;
    if (it.pinned) cfg.pinned = cfg.pinned.filter((p) => p.name !== it.name);
    else cfg.pinned.push({ name: it.name, exe: it.exe });
    saveCfg(); refreshWindows();
  },
  // pin/unpin an app from the launcher (right-click an app there)
  pinapp: (id) => {
    const a = apps.find((x) => x.id === id); if (!a) return;
    if (cfg.pinned.some((p) => p.name === a.name)) cfg.pinned = cfg.pinned.filter((p) => p.name !== a.name);
    else cfg.pinned.push({ name: a.name, exe: a.exe ? path.basename(a.exe).toLowerCase() : null });
    saveCfg(); refreshWindows();
  },
  close: (key) => dockItems.find((i) => i.key === key)?.windows.forEach((w) => N.closeWindow(w.hwnd)),
  newwin: (key) => { const it = dockItems.find((i) => i.key === key); if (it) launch(it); },
  activate: (hwnd) => N.activate(hwnd),
  launch: (appId) => {
    cfg.uses = cfg.uses || {}; cfg.uses[appId] = (cfg.uses[appId] || 0) + 1; saveCfg();   // ranks search results
    launch({ appId });
  },
  rescan: () => scanApps(true),
  copy: (s) => require('electron').clipboard.writeText(String(s)),
  web: (q) => require('electron').shell.openExternal('https://www.google.com/search?q=' + encodeURIComponent(q)),
  trayopen: (p) => run(p),          // clicking a tray app brings it up, like clicking its icon in Windows
  trayquit: (exe) => quitApp(exe),
  netsettings: () => run('explorer.exe', ['ms-settings:network-status']),
  apps: () => openOverlay('launcher'),
};

async function scanApps(force) {
  if (!force && apps.length) return;
  try {
    apps = await helper.call('apps', ICONS);
    fs.writeFileSync(APPS, JSON.stringify(apps));
    broadcast('apps', apps); refreshWindows();
  } catch (e) { console.error('app scan failed', e); }
}

// ---------- notifications ----------
// Windows keeps every notification in a small database. Dusk watches it, shows new ones as its own themed
// cards, and turns off Windows' own pop-up banner for those apps (they still go to the Action Centre).
// Dusk puts the banners back when it quits.
const WPN = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Windows', 'Notifications', 'wpndatabase.db');
const MUTED = path.join(app.getPath('userData'), 'muted-banners.json');
const bannerKey = (id) => `HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings\\${id}`;
function regImport(lines) {
  const f = path.join(app.getPath('temp'), 'dusk-banners.reg');
  fs.writeFileSync(f, '\ufeffWindows Registry Editor Version 5.00\r\n\r\n' + lines.join('\r\n') + '\r\n', 'utf16le');
  run('reg.exe', ['import', f]);
}
function setBanners(off) {
  let ids = [];
  try { ids = JSON.parse(fs.readFileSync(MUTED, 'utf8')); } catch {}
  if (off) {
    try {
      const db = new (require('node:sqlite').DatabaseSync)(WPN, { readOnly: true });
      ids = [...new Set([...ids, ...db.prepare("select PrimaryId from NotificationHandler where HandlerType like 'app%'").all().map((r) => r.PrimaryId)])];
      db.close();
    } catch (e) { console.error('notification db', e); }
    fs.writeFileSync(MUTED, JSON.stringify(ids));
  } else { try { fs.unlinkSync(MUTED); } catch {} }
  if (ids.length) regImport(ids.map((id) => `[${bannerKey(id)}]\r\n"ShowBanner"=${off ? 'dword:00000000' : '-'}\r\n`));
}
const decode = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();
function parseToast(r) {
  const xml = Buffer.from(r.payload).toString('utf8');
  const texts = [...xml.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/g)].map((m) => decode(m[1])).filter(Boolean);
  const imgs = [...xml.matchAll(/<image([^>]*)>/g)].map((m) => ({ src: decode(m[1].match(/src="([^"]*)"/)?.[1] || ''), logo: /appLogoOverride/.test(m[1]) }));
  const a = apps.find((x) => x.id === r.app) || apps.find((x) => x.id?.split('!')[0] === r.app.split('!')[0]);
  const name = a?.name || r.app.split('!').pop().split('.').pop().replace(/_.*/, '');
  return {
    id: r.id, app: name, appId: a?.id || r.app, appIcon: a?.icon || null, title: texts[0] || name, text: texts.slice(1).join('\n'),
    icon: imgs.find((i) => i.logo)?.src || a?.icon || null, image: imgs.find((i) => !i.logo)?.src || null,
  };
}
// the bell on the top bar: recent notifications (the ones Windows still keeps), newest first
function notifMenu(win) {
  let rows = [];
  try {
    const db = new (require('node:sqlite').DatabaseSync)(WPN, { readOnly: true });
    rows = db.prepare("select n.Id as id, h.PrimaryId as app, n.Payload as payload from Notification n join NotificationHandler h on h.RecordId = n.HandlerId where n.Type = 'toast' and n.Id > ? order by n.Id desc limit 15").all(cfg.notifClearedAt || 0);
    db.close();
  } catch (e) { console.error('notification history', e); }
  const { nativeImage } = require('electron');
  const icon = (p) => { try { const i = p && nativeImage.createFromPath(p); return i && !i.isEmpty() ? i.resize({ width: 16, height: 16 }) : undefined; } catch { return undefined; } };
  const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  const list = rows.map(parseToast);
  const items = list.length ? [
    ...list.map((n) => ({
      label: cut(n.app + ':  ' + n.title, 60).replace(/&/g, '&&'), icon: icon(n.appIcon),
      sublabel: cut(n.text.replace(/\s+/g, ' '), 70),
      submenu: [
        ...(n.text ? [{ label: cut(n.text.replace(/\s+/g, ' '), 80).replace(/&/g, '&&'), enabled: false }, { type: 'separator' }] : []),
        { label: 'Open ' + n.app.replace(/&/g, '&&'), click: () => ipcMain.emit('notify:open', null, n) },
      ],
    })),
    { type: 'separator' },
    { label: 'Clear all', click: () => { cfg.notifClearedAt = list[0].id; saveCfg(); } },
  ] : [{ label: 'No notifications', enabled: false }];
  Menu.buildFromTemplate(items).popup({ window: win });
}
function startNotifications() {
  let db;
  try { db = new (require('node:sqlite').DatabaseSync)(WPN, { readOnly: true }); } catch (e) { return console.error('notifications off', e); }
  const q = db.prepare("select n.Id as id, h.PrimaryId as app, n.Payload as payload from Notification n join NotificationHandler h on h.RecordId = n.HandlerId where n.Type = 'toast' and n.Id > ? order by n.Id");
  let last = db.prepare("select max(Id) as m from Notification").get().m || 0;
  setBanners(true);
  const seen = new Set();
  setInterval(() => {
    let rows; try { rows = q.all(last); } catch { return; }
    for (const r of rows) {
      last = Math.max(last, r.id);
      const xml = Buffer.from(r.payload).toString('utf8');
      if (!seen.has(r.app)) { seen.add(r.app); setBanners(true); }   // an app we hadn't muted yet
      if (!cfg.dnd) W.notify.webContents.send('notify', parseToast(r));   // Do Not Disturb: kept in the bell's history, no pop-up
    }
  }, 700);
}
// Windows won't shrink a window below ~40px, so with no cards the (empty) window moves off the top of the screen
ipcMain.on('notify:size', (_e, h) => { const d = screen.getPrimaryDisplay().bounds; W.notify.setBounds({ x: d.x + d.width - 400, y: h ? d.y + BAR_H + 6 : d.y - 200, width: 400, height: Math.max(1, Math.round(h)) }); });
// clicking a card brings that app forward (or opens it)
ipcMain.on('notify:open', (_e, n) => {
  const it = dockItems.find((i) => i.appId === n.appId || i.name === n.app);
  if (it?.windows.length) N.activate(it.windows[0].hwnd); else if (n.appId) launch({ appId: n.appId });
});

// ---------- startup ----------
app.whenReady().then(async () => {
  fs.mkdirSync(ICONS, { recursive: true });
  helper.start();
  const d = screen.getPrimaryDisplay();
  const { x, y, width, height } = d.bounds;
  const sf = d.scaleFactor;

  // the overlay is created first, as the real window the others are opened from: it's the only one
  // that hides and shows, and windows opened with window.open don't repaint after being hidden
  // (never throttled while hidden, so it paints instantly when shown)
  await makeWin('overlay', { x, y, width, height, alwaysOnTop: true, webPreferences: { backgroundThrottling: false } });
  await makeWin('desktop', { x, y, width, height, transparent: false, backgroundColor: '#100e1c', focusable: true });
  await makeWin('bar', { x, y, width, height: BAR_H, alwaysOnTop: true, transparent: false, backgroundColor: '#141022' });
  await makeWin('dock', { x: x + width / 2 - 300, y: y + height - DOCK_H, width: 600, height: DOCK_H, alwaysOnTop: true });

  // every other monitor gets its own desktop and top bar (the dock stays on the main one)
  const extras = screen.getAllDisplays().filter((s) => s.id !== d.id);
  for (const s of extras) {
    const b = s.bounds;
    const dw = await makeWin('desktop:' + s.id, { ...b, transparent: false, backgroundColor: '#100e1c' }, 'desktop', { secondary: '1' });
    const bw = await makeWin('bar:' + s.id, { x: b.x, y: b.y, width: b.width, height: BAR_H, alwaysOnTop: true, transparent: false, backgroundColor: '#141022' }, 'bar');
    bw.setAlwaysOnTop(true, 'pop-up-menu');
    onLoaded(dw, () => { dw.showInactive(); global.pinShell?.(); N.toBottom(hwndOf(dw)); });
    dw.on('focus', () => N.toBottom(hwndOf(dw)));
    onLoaded(bw, () => {
      bw.showInactive();
      global.pinShell?.();
    });
  }

  await makeWin('notify', { x: x + width - 400, y: y - 200, width: 400, height: 1, alwaysOnTop: true, focusable: false });
  W.notify.setAlwaysOnTop(true, 'pop-up-menu');
  onLoaded(W.notify, () => { W.notify.showInactive(); startNotifications(); });
  W.bar.setAlwaysOnTop(true, 'pop-up-menu');
  W.dock.setAlwaysOnTop(true, 'pop-up-menu');
  W.overlay.setAlwaysOnTop(true, 'screen-saver');
  // page errors go to dusk.log too, not just the hidden devtools console
  for (const w of Object.values(W)) w.webContents.on('console-message', (e) => { if (e.level === 'error') process.emit('uncaughtException', new Error(`[${e.sourceId?.split('/').pop()}:${e.lineNumber}] ${e.message}`)); });
  if (!overlayMode) W.overlay.hide();   // opening the other windows from it makes it show itself
  W.dock.setIgnoreMouseEvents(true, { forward: true });   // transparent edges pass clicks through

  onLoaded(W.desktop, () => { W.desktop.showInactive(); global.pinShell?.(); N.toBottom(hwndOf(W.desktop)); });
  W.desktop.on('focus', () => N.toBottom(hwndOf(W.desktop)));   // the desktop always stays behind apps
  onLoaded(W.bar, () => {
    W.bar.showInactive();
    global.pinShell?.();
  });
  onLoaded(W.dock, () => {
    W.dock.showInactive();
  });
  // auto-hide dock: windows get the full height; the dock slides away when an app window reaches
  // the bottom, and comes back when the mouse touches the bottom edge
  let dockShown = true;
  // slide the dock in/out over ~180ms instead of jumping (dockOut = how many px of it are on screen)
  let dockOut = DOCK_H, slideT = null;
  const slideDock = () => {
    clearInterval(slideT);
    const from = dockOut, to = dockShown ? DOCK_H : 0, t0 = Date.now();
    slideT = setInterval(() => {
      const k = Math.min(1, (Date.now() - t0) / 180), e = 1 - Math.pow(1 - k, 3);   // ease-out
      dockOut = Math.round(from + (to - from) * e);
      pin();
      if (k === 1) clearInterval(slideT);
    }, 15);
  };
  const barShown = {}, edgeSince = {};
  let lastApp = 0, overlayOddSince = 0, menuUnfocusedSince = 0;
  // maximised windows hang 8px past their screen's edges, onto the next monitor: ignore that border
  const appRect = (h) => { const r = N.rectOf(h); return r && { left: r.left + 8, top: r.top + 8, right: r.right - 8, bottom: r.bottom - 8 }; };
  const ours = (h) => Object.values(W).some((w) => !w.isDestroyed() && hwndOf(w) === h);
  setInterval(() => {
    if (W.dock.isDestroyed()) return;
    const fg = N.foreground();
    N.setTaskbarVisible(false);   // cheap; catches Windows re-showing its taskbars within 150ms
    if (fg !== global.seenFg) { global.seenFg = fg; refreshWindows(); }
    // the app that decides whether bar/dock hide: the focused app, or the last one if a bar or the dock
    // has focus; none when a Dusk desktop has focus (then everything shows)
    // only real app windows (the ones the dock lists) count; Windows' own hidden desktop/shell windows don't
    if (!ours(fg)) lastApp = dockItems.some((it) => it.windows.some((w) => w.hwnd === fg)) ? fg : 0;
    const onDesktop = Object.entries(W).some(([n, w]) => n.startsWith('desktop') && !w.isDestroyed() && hwndOf(w) === fg);
    const app = onDesktop ? 0 : lastApp;
    // while a menu/panel is open, or its window still has focus just after closing, bar and dock stay as they are:
    // the overlay taking focus must not make them slide away and back (it feels like the menu opening twice)
    const menuUp = !!overlayMode || fg === hwndOf(W.overlay);
    // self-repair: if the overlay window and overlayMode ever disagree for over half a second (window up with no
    // menu, or a menu 'open' whose window is gone), put them back in step so clicks and hotkeys keep working
    const vis = W.overlay.isVisible();
    if (vis === !!overlayMode) overlayOddSince = 0;
    else if (!overlayOddSince) overlayOddSince = Date.now();
    else if (Date.now() - overlayOddSince > 500) {
      overlayOddSince = 0;
      if (vis) { W.overlay.setIgnoreMouseEvents(true); W.overlay.hide(); } else { overlayMode = null; overlayKey = null; }
    }
    const c = screen.getCursorScreenPoint();
    // hot corner: resting the mouse in the main screen's top-left corner opens the apps (not while a button is held,
    // and only after a pause, so reaching for an app's File menu doesn't trigger it)
    if (cfg.hotCorner !== false && c.x <= x && c.y <= y && !N.mouseDown()) {
      if (!global.cornerSince) global.cornerSince = Date.now();
      else if (global.cornerSince > 0 && Date.now() - global.cornerSince > 300) { global.cornerSince = -1; if (!overlayMode) openOverlay('launcher'); }
    } else global.cornerSince = 0;
    const inX = c.x >= x && c.x < x + width;
    const db = W.dock.getBounds();
    const overDock = dockShown && inX && c.y >= y + height - DOCK_RESERVE && c.x >= db.x && c.x < db.x + db.width;
    let show;
    if (inX && c.y >= y + height - 2 && !N.mouseDown()) show = true;   // not while dragging a window
    else if (overDock || menuUp) show = dockShown;
    else {
      // like the top bar: hidden whenever any open app window reaches the dock's strip, focused or not
      const zone = phys(x, y + height - DOCK_RESERVE, width, DOCK_RESERVE);
      show = !dockItems.some((it) => it.windows.some((w) => {
        const r = appRect(w.hwnd);
        return r && r.bottom > zone.y && r.right > zone.x && r.left < zone.x + zone.width && r.top < zone.y + zone.height;
      }));
    }
    if (show !== dockShown) { dockShown = show; slideDock(); }

    // top bars auto-hide the same way: an app touching the top edge gets the whole screen
    let moved = false;
    for (const s of screen.getAllDisplays()) {
      const bar = W[s.id === d.id ? 'bar' : 'bar:' + s.id], b = s.bounds;
      if (!bar || bar.isDestroyed()) continue;
      const here = c.x >= b.x && c.x < b.x + b.width && c.y >= b.y && c.y < b.y + b.height;
      const was = barShown[s.id] !== false;
      let on;
      // top edge reveals the bar only after a short pause, and never in the top-right corner where
      // apps keep their close button: flicking up to click X must not drop the bar over it
      // ...nor while a mouse button is held: grabbing a title bar to drag puts the mouse at the top edge
      const edge = here && c.y <= b.y + 1 && c.x < b.x + b.width - 200 && !N.mouseDown();
      if (!edge) edgeSince[s.id] = 0; else if (!edgeSince[s.id]) edgeSince[s.id] = Date.now();
      if (edge && Date.now() - edgeSince[s.id] > 350) on = true;
      else if ((here && was && c.y < b.y + BAR_H) || menuUp) on = was;
      else {
        // hidden whenever any open app window covers the bar's strip, whichever window has focus
        // (minimised windows sit far off-screen, so they never overlap)
        const z = phys(b.x, b.y, b.width, BAR_H);
        on = !dockItems.some((it) => it.windows.some((w) => {
          const r = appRect(w.hwnd);
          return r && r.top < z.y + z.height && r.bottom > z.y && r.right > z.x && r.left < z.x + z.width;
        }));
      }
      if (on !== was) { barShown[s.id] = on; moved = true; }
    }
    if (moved) pin();
  }, 150);
  W.overlay.on('blur', () => overlayMode && overlayMode !== 'switcher' && closeOverlay());
  for (const w of Object.values(W)) {
    const init = () => { refreshWindows.last = null; w.webContents.send('config', cfg); w.webContents.send('apps', apps); };
    w.webContents.on('did-finish-load', init);   // after a reload
    if (!w.webContents.isLoading()) init();      // already loaded during startup
  }

  // Windows nudges windows into the work area (which our own bars shrink), so keep pinning ours to the edges
  const pin = () => {
    const P = (w, bx, by, bw, bh) => {
      if (!w || w.isDestroyed() || !w.isVisible()) return;
      const r = phys(bx, by, bw, bh), h = hwndOf(w), cur = N.rectOf(h);
      // moving a window to where it already is still makes Windows redraw it, so skip that
      if (cur && cur.left === r.x && cur.top === r.y && cur.right === r.x + r.width && cur.bottom === r.y + r.height) return;
      N.place(h, r.x, r.y, r.width, r.height);
    };
    P(W.desktop, x, y, width, height);
    P(W.bar, x, y - (barShown[d.id] === false ? BAR_H : 0), width, BAR_H);
    const ob = overlayBounds || d.bounds;
    P(W.overlay, ob.x, ob.y, ob.width, ob.height);
    for (const s of extras) {
      const b = s.bounds;
      P(W['desktop:' + s.id], b.x, b.y, b.width, b.height);
      P(W['bar:' + s.id], b.x, b.y - (barShown[s.id] === false ? BAR_H : 0), b.width, BAR_H);
    }
    const db = W.dock.getBounds();
    P(W.dock, x + (width - db.width) / 2, y + height - dockOut, db.width, DOCK_H);
  };
  global.pinShell = pin;
  N.setTaskbarAutoHide(true); N.setTaskbarVisible(false);
  // Win key / Alt+Tab routing lives only as long as Dusk does, so Windows' own keys work after quitting
  // AutoHotkey v2 routes Win / Alt+Tab to Dusk (keys/dusk-keys.ahk); found in its usual install places
  const ahk = [path.join(process.env.LOCALAPPDATA || '', 'Programs/AutoHotkey/v2/AutoHotkey64.exe'), path.join(process.env.ProgramFiles || '', 'AutoHotkey/v2/AutoHotkey64.exe')].find((p) => fs.existsSync(p));
  // if the key script ever dies, the Win key would open Windows' own Start menu: bring it straight back
  const startKeys = () => {
    global.keys = spawn(ahk, [path.join(__dirname, 'keys', 'dusk-keys.ahk')], { stdio: 'ignore' });
    global.keys.on('error', () => {});
    global.keys.on('exit', () => { if (!quitting) setTimeout(startKeys, 500); });
  };
  if (ahk) startKeys(); else console.error('AutoHotkey v2 not found: Win key and Alt+Tab stay as Windows has them');
  setInterval(() => { N.setTaskbarVisible(false); pin(); }, 1000);
  setInterval(refreshWindows, 1000);   // the dock loop below also refreshes the moment focus changes
  const poll = async () => {
    helper.call('vol').then((v) => { curVol = v; broadcast('vol', v); }).catch(() => {});
    helper.call('media').then((m) => broadcast('media', m)).catch(() => {});
  };
  setInterval(poll, 1500); poll();
  const net = () => helper.call('net').then((n) => broadcast('net', n)).catch(() => {});
  setInterval(net, 10000); net();
  scanApps(false);

  // monitor plugged in or removed: simplest correct response is a fresh start.
  // (not 'display-metrics-changed': our own bars change the work area and would loop)
  let relaunchT;
  const layoutSig = () => screen.getAllDisplays().map((s) => s.id + ':' + JSON.stringify(s.bounds)).sort().join('|');
  const startSig = layoutSig();
  const relayout = () => { clearTimeout(relaunchT); relaunchT = setTimeout(() => { if (layoutSig() === startSig) { N.setTaskbarVisible(false); pin(); return; } restartDusk('displays changed'); }, 2500); };
  screen.on('display-added', relayout); screen.on('display-removed', relayout);

  // keys arrive from dusk-keys.ahk as Ctrl+Alt+Shift+F13..F18 (Windows won't let apps take Win/Alt+Tab directly)
  const keys = {
    F13: () => (overlayMode === 'launcher' ? closeOverlay() : openOverlay('launcher')),
    F14: () => (overlayMode === 'switcher' ? W.overlay.webContents.send('switcher', 1) : openOverlay('switcher')),
    F15: () => (overlayMode === 'switcher' ? W.overlay.webContents.send('switcher', -1) : openOverlay('switcher')),
    F16: () => overlayMode === 'switcher' && W.overlay.webContents.send('switcher', 'commit'),
    F17: () => overlayMode && closeOverlay(),
    F20: () => volKey(0.02),
    F21: () => volKey(-0.02),
    F22: () => volKey(0),
    // show desktop: minimise everything, press again to bring the same windows back
    F19: () => {
      const open = dockItems.flatMap((it) => it.windows).filter((w) => !w.minimized);
      if (open.length) { global.shownDesk = open.map((w) => w.hwnd); open.forEach((w) => N.minimize(w.hwnd)); }
      else { (global.shownDesk || []).reverse().forEach((h) => N.activate(h)); global.shownDesk = null; }
    },
  };
  for (const [k, fn] of Object.entries(keys)) {
    if (!globalShortcut.register('Control+Alt+Shift+' + k, fn)) console.error('hotkey taken: ' + k);
  }
});

// ---------- IPC ----------
ipcMain.handle('sysinfo', () => {
  const d = screen.getPrimaryDisplay();
  const up = os.uptime(), h = Math.floor(up / 3600), m = Math.floor((up % 3600) / 60);
  return { host: os.hostname(), cpu: os.cpus()[0].model.trim(), ram: Math.round(os.totalmem() / 2 ** 30) + ' GB',
    display: `${d.size.width * d.scaleFactor} × ${d.size.height * d.scaleFactor}`, uptime: `${h} h ${m} min` };
});
ipcMain.on('dock:click', (_e, key) => dockClick(key));
ipcMain.on('dock:size', (_e, w) => {
  const d = screen.getPrimaryDisplay().bounds;
  W.dock.setBounds({ x: Math.round(d.x + (d.width - w) / 2), y: d.y + d.height - DOCK_H, width: Math.round(w), height: DOCK_H });
  global.pinShell?.();
});
ipcMain.on('dock:hover', (_e, on) => W.dock.setIgnoreMouseEvents(!on, { forward: true }));
// Right-click and other menus are real Windows menus: Windows itself handles opening, closing and clicks
function nativeMenu(win, data) {
  const run = async (it) => {
    if (it.action === 'about') return openOverlay('about');
    if (it.action === 'apps') return openOverlay('launcher');
    if (it.confirm) {
      const r = await dialog.showMessageBox({ type: 'question', buttons: ['Cancel', 'Continue'], defaultId: 1, cancelId: 0, message: it.confirm });
      if (r.response !== 1) return;
    }
    actions[it.action]?.(it.arg);
  };
  const menu = Menu.buildFromTemplate(data.items.map((it) => it === '-' ? { type: 'separator' } : { label: it.label.replace(/&/g, '&&'), click: () => run(it) }));
  menu.popup({ window: win });   // at the mouse pointer
}
// ---------- background apps (Windows' hidden-icons arrow) ----------
// Exactly the apps Windows shows as tray icons (Discord, Steam, G HUB...), read from its hidden taskbar.
// Ones running as administrator (no path readable) can't be closed from here, so they're left out.
const { execFile } = require('child_process');
// asks the app to close first; if it's still running 2s later (tray apps often ignore that), ends it
function quitApp(exe) {
  execFile('taskkill', ['/IM', exe, '/T'], { windowsHide: true }, () => {});
  setTimeout(() => execFile('taskkill', ['/IM', exe, '/T', '/F'], { windowsHide: true }, () => {}), 2000);
}
const trayIcons = new Map();   // exe path -> 16px icon, so reopening is instant
async function trayMenu(win) {
  // Dusk's own key helper also has a tray icon; it isn't a background app you'd want to quit
  const tray = (await helper.call('tray').catch(() => [])).filter((x) => x.path && x.exe && !/^autohotkey/i.test(x.exe));
  for (const x of tray) if (!trayIcons.has(x.path)) trayIcons.set(x.path, await app.getFileIcon(x.path, { size: 'small' }).catch(() => undefined));
  const name = (x) => (x.tip || x.exe.replace(/\.exe$/i, '')).replace(/&/g, '&&');
  const items = tray.length
    ? tray.map((x) => ({ label: name(x), icon: trayIcons.get(x.path), submenu: [
        { label: 'Open', click: () => run(x.path) },
        { label: 'Quit', click: () => quitApp(x.exe) },
      ] }))
    : [{ label: 'No background apps', enabled: false }];
  if (!win.isDestroyed()) Menu.buildFromTemplate(items).popup({ window: win });
}

// Keep awake: stops the screen and PC sleeping until switched off (not saved: it ends when Dusk restarts)
let keepAwake = null;
function toggleAwake() {
  const { powerSaveBlocker } = require('electron');
  if (keepAwake !== null) { powerSaveBlocker.stop(keepAwake); keepAwake = null; }
  else keepAwake = powerSaveBlocker.start('prevent-display-sleep');
}
// volume keys: change it here and show Dusk's own pop-up (step 2%, like Windows)
let curVol = null;
async function volKey(step) {
  try {
    if (!curVol) curVol = await helper.call('vol');
    const r = step ? await helper.call('setvol', Math.min(1, Math.max(0, curVol.v + step))) : await helper.call('mute');
    curVol = r; broadcast('vol', r);
    W.notify?.webContents.send('osd', r);
  } catch (e) { console.error('volume key', e); }
}
// the top bar's buttons open real Windows menus too
function barMenu(mode) {
  const act = (a) => () => actions[a]?.();
  const ask = (q, a) => async () => { if ((await dialog.showMessageBox({ type: 'question', buttons: ['Cancel', 'Continue'], defaultId: 1, cancelId: 0, message: q })).response === 1) actions[a]?.(); };
  if (mode === 'calendar') {
    const now = new Date();
    return [
      { label: now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), enabled: false },
      { label: now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }), enabled: false },
      { type: 'separator' },
      { label: 'Date && time settings', click: () => run('explorer.exe', ['ms-settings:dateandtime']) },
    ];
  }
  const setVol = (v) => () => helper.call('setvol', v).then((r) => broadcast('vol', r)).catch(() => {});
  return [
    { label: 'Mute / unmute', click: () => helper.call('mute').then((r) => broadcast('vol', r)).catch(() => {}) },
    { label: 'Volume', submenu: [0, 25, 50, 75, 100].map((p) => ({ label: p + '%', click: setVol(p / 100) })) },
    { type: 'separator' },
    { label: 'Play / pause', click: () => N.mediaKey('playpause') },
    { label: 'Next track', click: () => N.mediaKey('next') },
    { label: 'Previous track', click: () => N.mediaKey('prev') },
    { type: 'separator' },
    { label: 'Do not disturb', type: 'checkbox', checked: !!cfg.dnd, click: () => { cfg.dnd = !cfg.dnd; saveCfg(); } },
    { label: 'Keep awake', type: 'checkbox', checked: keepAwake !== null, click: toggleAwake },
    { label: 'Hot corner (top-left opens apps)', type: 'checkbox', checked: cfg.hotCorner !== false, click: () => { cfg.hotCorner = cfg.hotCorner === false; saveCfg(); } },
    { type: 'separator' },
    { label: 'Network settings', click: act('netsettings') },
    { label: 'Change wallpaper…', click: act('wallpaper') },
    { label: 'Show / hide widgets', click: act('widgets') },
    { label: 'System settings', click: act('settings') },
    { type: 'separator' },
    { label: 'Lock', click: act('lock') },
    { label: 'Sleep', click: act('sleep') },
    { label: 'Restart…', click: ask('Restart now?', 'restart') },
    { label: 'Shut down…', click: ask('Shut down now?', 'shutdown') },
  ];
}
ipcMain.on('overlay:open', (e, mode, data) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (mode === 'menu' && win && data?.items) return nativeMenu(win, data);
  if (win && (mode === 'control' || mode === 'calendar')) return Menu.buildFromTemplate(barMenu(mode)).popup({ window: win });
  if (win && mode === 'bgapps') return trayMenu(win).catch((err) => console.error('tray menu', err));
  if (win && mode === 'notifs') return notifMenu(win);
  openOverlay(mode, data);
});
ipcMain.on('overlay:close', () => closeOverlay());
// forward: the overlay still gets mouse moves, so it can catch clicks again once the mouse is over a panel
ipcMain.on('action', (_e, name, arg) => { closeOverlay(); actions[name]?.(arg); });
ipcMain.on('vol:set', (_e, v) => helper.call('setvol', v).then((r) => broadcast('vol', r)).catch(() => {}));
ipcMain.on('vol:mute', () => helper.call('mute').then((r) => broadcast('vol', r)).catch(() => {}));
ipcMain.on('media', (_e, k) => N.mediaKey(k));

// restart without ever handing the screen back to Windows' taskbar in between
let quitting = false, relaunching = false;
function restartDusk(why) {
  try { fs.appendFileSync(path.join(DATA, 'dusk.log'), new Date().toISOString() + ' restarting: ' + why + '\n'); } catch {}
  relaunching = true; app.relaunch(); app.quit();
}
// all Dusk pages share one renderer: if it dies, everything Dusk draws vanishes and plain Windows shows through
app.on('render-process-gone', (_e, _wc, d) => { if (!quitting) restartDusk('renderer ' + d.reason); });
app.on('child-process-gone', (_e, d) => { if (!quitting && d.type !== 'Utility' && d.reason !== 'clean-exit') restartDusk(d.type + ' ' + d.reason); });
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => {
  quitting = true;
  globalShortcut.unregisterAll();
  for (const [n, w] of Object.entries(W)) if ((n.startsWith('bar') || n === 'dock') && !w.isDestroyed()) N.appbarRemove(hwndOf(w));
  if (!relaunching) { N.setTaskbarAutoHide(false); N.setTaskbarVisible(true); }   // give Windows its taskbar back when Dusk exits (not on a quick restart)
  if (!relaunching) try { setBanners(false); } catch {}                         // and its own notification pop-ups
  try { global.keys?.kill(); } catch {}
  helper.stop();
});
app.on('window-all-closed', () => app.quit());













