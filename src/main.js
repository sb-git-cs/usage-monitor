// First: a smoke run (--smoke-report=<file>) points every path into a throwaway profile.
const smoke = require("./smoke");
const SMOKE_REPORT = smoke.begin();
const { app, BrowserWindow, Menu, Tray, Notification, nativeImage, nativeTheme, ipcMain, shell, screen, dialog, powerMonitor, safeStorage } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const config = require("./config");
const { recordSettings } = require("./provider-history");
const poller = require("./poller");
const { consolidate } = require("./subscription");
const alerts = require("./alerts");
const { applyLocalResets, PROVIDERS } = require("./models");
const taskbarLayout = require("./taskbarLayout");
const autostart = require("./autostart");
const updater = require("./updater");
const log = require("./log");
const netUsage = require("./net");
const systemUsage = require("./system");
const winhelper = require("./winhelper");
const batteryUsage = require("./battery");
let batteryHistory;
let batteryPoll;
function batteryView() { return batteryHistory ? batteryHistory.view(1 / 24) : { latest: null, points: [] }; }
const sessions = require("./sessions");
const { History } = require("./history");
const { createSessionLog, resumeCommand } = require("./session-log");
const { Insights, displayPrefs } = require("./insights");
const insightsWindow = require("./insights-window");
const filesWindow = require("./files-window");
const { createSessionFiles } = require("./session-files");
const { createOffload } = require("./offload");
const { PhoneLink } = require("./phone");
const accounts = require("./accounts");
const accountVault = require("./account-vault");
const { cliOnPath, cacheDir } = require("./paths");
const godmodeLaunch = require("./godmode-launch");
const folderMenu = require("./folder-menu");
const claude = require("./adapters/claude");
const codex = require("./adapters/codex");
const gemini = require("./adapters/gemini");
const planRenewal = require("./plan-renewal");
const grok = require("./adapters/grok");
const cursor = require("./adapters/cursor");
const { formatRateShort } = require("./net/format");

const IS_WINDOWS = process.platform === "win32";
const LOGIN_LABEL = IS_WINDOWS ? "Start with Windows" : process.platform === "darwin" ? "Open at login" : "Start at login";

let cfg;
let flyout;
let flyoutReleaseTimer;
let chips;
let clickAway;
let tray;
let chipsPopped = false;
let ignoreFlyoutBlur = false;
let poll;
let latest;
let systemPoll;
let latestSystem;
let sessionWatch;
let latestSessions = null;
let sessionLog;
let sessionFiles;
let history;
let insights;
let phone;
let settingsWin = null;
let saveTimer = null;

function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => config.save(cfg), 200);
}

// Keeps a window inside the work area, so the taskbar never covers part of it.
function clampToWorkArea(x, y, w, h) {
  const wa = screen.getDisplayNearestPoint({ x: Math.round(x || 0), y: Math.round(y || 0) }).workArea;
  return {
    x: Math.round(Math.min(Math.max(x, wa.x), wa.x + wa.width - w)),
    y: Math.round(Math.min(Math.max(y, wa.y), wa.y + wa.height - h)),
  };
}

function clampToDisplay(x, y, w, h) {
  const display = screen.getDisplayNearestPoint({ x: x || 0, y: y || 0 });
  const b = display.bounds;
  return {
    x: Math.round(Math.min(Math.max(x, b.x), b.x + b.width - w)),
    y: Math.round(Math.min(Math.max(y, b.y), b.y + b.height - h)),
  };
}

function setSizeKeepPos(win, w, h) {
  if (!win || win.isDestroyed()) return;
  const [x, y] = win.getPosition();
  const [cw, ch] = win.getSize();
  if (cw === w && ch === h) return;
  placingFlyout = true;
  placingChips = true;
  win.setBounds({ x, y, width: Math.round(w), height: Math.round(h) });
  placingFlyout = false;
  placingChips = false;
}

let dragState = null;

const USAGE_URLS = {
  claude: "https://claude.ai/settings/usage",
  codex: "https://chatgpt.com/codex/settings/usage",
  gemini: "https://antigravity.google",
  grok: "https://grok.com",
  x_subscription: "https://grok.com/?_s=usage",
  cursor: "https://cursor.com/dashboard",
  copilot: "https://github.com/settings/copilot",
  windsurf: "https://app.devin.ai/settings/usage",
  kiro: "https://kiro.dev/pricing/",
  amp: "https://ampcode.com/settings",
  opencode: "https://opencode.ai/console",
  qwen: "https://chat.qwen.ai/?memberPlan=qwen_code&entry=qwen_code",
  kimi: "https://www.kimi.com/code/console",
};

function ui(file) {
  return path.join(__dirname, "ui", file);
}

function createWindow(opts) {
  return new BrowserWindow({
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    skipTaskbar: true,
    title: "Usage Monitor",
    alwaysOnTop: true,
    fullscreenable: false,
    backgroundColor: "#00000000",
    roundedCorners: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      // Chromium's spellchecker loads (and first downloads) dictionaries no window here needs.
      spellcheck: false,
    },
    ...opts,
  });
}

let placingChips = false;

function taskbarInfo(display) {
  const { bounds, workArea } = display;
  const topGap = workArea.y - bounds.y;
  const leftGap = workArea.x - bounds.x;
  const rightGap = bounds.x + bounds.width - (workArea.x + workArea.width);
  const bottomGap = bounds.y + bounds.height - (workArea.y + workArea.height);
  const gaps = [
    { edge: "top", thickness: topGap },
    { edge: "left", thickness: leftGap },
    { edge: "right", thickness: rightGap },
    { edge: "bottom", thickness: bottomGap },
  ];
  gaps.sort((a, b) => b.thickness - a.thickness);
  const best = gaps[0];
  return {
    edge: best.thickness > 8 ? best.edge : "bottom",
    thickness: Math.max(best.thickness, 48),
    bounds,
    workArea,
  };
}

function otherDockedRects(except) {
  const out = [];
  if (except !== "flyout" && flyout && cfg.flyout_docked && flyout.isVisible() && !flyout.isDestroyed()) {
    const b = flyout.getBounds();
    out.push({ x: b.x, y: b.y, w: b.width, h: b.height, name: "flyout" });
  }
  if (except !== "chips" && chips && cfg.chips_docked && chips.isVisible() && !chips.isDestroyed()) {
    const b = chips.getBounds();
    out.push({ x: b.x, y: b.y, w: b.width, h: b.height, name: "chips" });
  }
  return out;
}

function applyDockedPos(win, pos) {
  if (!win || !pos || !pos.ok) return;
  const [x, y] = win.getPosition();
  // Snapped positions are whole pixels, so an exact match cannot jitter; a 1px miss shows on the taskbar.
  if (x === pos.x && y === pos.y) return;
  placingChips = true;
  placingFlyout = true;
  win.setPosition(pos.x, pos.y);
  placingChips = false;
  placingFlyout = false;
}

// Docked on a horizontal taskbar, the strip fills the taskbar with 2px spare above and below (0 = natural size).
let chipsFill = 0;
// Docked chips follow the taskbar. While it is slid off screen they stay hidden, so a
// screen share that does not show the taskbar does not show the strip on its own.
let taskbarConcealed = false;

function taskbarFillHeight() {
  const layout = taskbarLayout.loadLayout();
  const tray = layout && layout.tray;
  if (!tray || tray.w < tray.h) return 0;
  return Math.max(24, Math.min(120, Math.floor(tray.h) - 4));
}

// Native window handle of the chips as a decimal string, for the taskbar helper script.
function chipsHandle() {
  try {
    if (!chips || chips.isDestroyed()) return null;
    const buf = chips.getNativeWindowHandle();
    return (buf.length >= 8 ? buf.readBigUInt64LE(0) : BigInt(buf.readUInt32LE(0))).toString();
  } catch {
    return null;
  }
}

function setChipsFill(height) {
  const next = Number.isFinite(height) && height > 0 ? Math.round(height) : 0;
  // While docked in the taskbar the strip is owned by it, so it stays visible when Windows
  // raises the taskbar above other windows (Start menu, Quick Settings). Floating or popped-out
  // chips must not be owned, or they would cover the Start menu.
  // Owned only while the strip fills the taskbar. Capture exclusion covers the popped-out
  // strip too, so a share still does not show it as a bar of its own.
  if (taskbarLayout.setChipsOwner) taskbarLayout.setChipsOwner(chipsHandle(), next > 0, !!(cfg && cfg.chips_docked));
  if (next === chipsFill) return;
  chipsFill = next;
  if (chips && !chips.isDestroyed()) chips.webContents.send("usage://chips-fill", chipsFill);
}

function setChipsPopped(popped) {
  const next = !!popped;
  if (chipsPopped === next) return;
  chipsPopped = next;
  if (chips && !chips.isDestroyed()) chips.webContents.send("usage://chips-popped", chipsPopped);
}

function popChipsAboveTaskbar(w, h, extras) {
  const along = cfg.chips_dock_x != null ? cfg.chips_dock_x : chips.getPosition()[0];
  const pos = taskbarLayout.anchorAboveTaskbar(w, h, extras, along);
  if (!pos || !pos.ok) return false;
  setChipsFill(0);
  cfg.chips_dock_x = pos.x;
  cfg.chips_dock_y = pos.y;
  applyDockedPos(chips, pos);
  setChipsPopped(true);
  keepWidgetOnTop(chips, true);
  if (!chips.isVisible() && !cfg.chips_hidden && !taskbarConcealed) chips.showInactive();
  return true;
}

function placeChipsDocked() {
  if (!chips || chips.isDestroyed()) return;
  if (taskbarConcealed) {
    if (chips.isVisible()) chips.hide();
    return;
  }
  const [w, currentHeight] = chips.getSize();
  // Test the docked height, not the taller floating window (which includes its outer margin).
  const fillHeight = taskbarFillHeight();
  const h = fillHeight || currentHeight;
  const extras = otherDockedRects("chips");
  const room = taskbarLayout.dockRoom(w, h, extras);
  if (!room.fits) {
    popChipsAboveTaskbar(w, currentHeight, extras);
    return;
  }
  setChipsFill(fillHeight);
  setSizeKeepPos(chips, w, h);
  // Always snap the cross axis too: being inside the taskbar does not mean it is centered.
  let pos;
  if (cfg.chips_dock_x != null) {
    pos = taskbarLayout.snapDocked(cfg.chips_dock_x, cfg.chips_dock_y || 0, w, h, extras);
  }
  if (!pos || !pos.ok) pos = taskbarLayout.defaultDocked(w, h, extras);
  if (pos && pos.ok) {
    cfg.chips_dock_x = pos.x;
    cfg.chips_dock_y = pos.y;
    applyDockedPos(chips, pos);
    setChipsPopped(false);
    setChipsFill(taskbarFillHeight());
    keepWidgetOnTop(chips, true);
    return;
  }
  popChipsAboveTaskbar(w, h, extras);
}

function placeChipsFloating() {
  if (!chips) return;
  setChipsPopped(false);
  setChipsFill(0);
  const [w, h] = chips.getSize();
  let x = cfg.chips_x;
  let y = cfg.chips_y;
  const display =
    x != null && y != null
      ? screen.getDisplayNearestPoint({ x, y })
      : screen.getPrimaryDisplay();
  const b = display.bounds;
  if (x == null || y == null) {
    const wa = display.workArea;
    x = wa.x + wa.width - w - 12;
    y = wa.y + wa.height - h - 8;
  }
  x = Math.min(Math.max(x, b.x), b.x + b.width - w);
  y = Math.min(Math.max(y, b.y), b.y + b.height - h);
  placingChips = true;
  chips.setPosition(Math.round(x), Math.round(y));
  placingChips = false;
}

function placeChips() {
  if (!chips) return;
  if (cfg.chips_docked) placeChipsDocked();
  else placeChipsFloating();
}

function sendChipsLoading() {
  if (chips && !chips.isDestroyed()) chips.webContents.send("usage://loading");
}

// The z-order level each widget was last given. Re-asserting "always on top" re-stacks the
// window (SetWindowPos on Windows), which repaints the strip and the taskbar behind it; done
// from the 800 ms recovery timer that showed as a flicker beside the chips. So the level is
// only set again when it changed or the window lost it.
const onTopLevel = new WeakMap();
const unthrottled = new WeakSet();

function keepWidgetOnTop(win, docked) {
  if (!win || win.isDestroyed()) return;
  if (win === chips && (cfg?.chips_hidden || taskbarConcealed)) return;
  const level = docked ? "screen-saver" : "pop-up-menu";
  let onTop = false;
  try {
    onTop = typeof win.isAlwaysOnTop === "function" ? win.isAlwaysOnTop() : false;
  } catch {
    onTop = false;
  }
  if (!onTop || onTopLevel.get(win) !== level) {
    win.setAlwaysOnTop(true, level, 1);
    onTopLevel.set(win, level);
  }
  if (!unthrottled.has(win)) {
    try {
      win.webContents.setBackgroundThrottling(false);
      unthrottled.add(win);
    } catch {
      /* ignore */
    }
  }
  if (!win.isVisible()) win.showInactive();
}

function restoreVisibility() {
  taskbarConcealed = false;
  if (cfg) {
    cfg.chips_hidden = false;
    config.save(cfg);
    applyActivity();
  }
  if (!chips || chips.isDestroyed()) return;
  if (!chips.isVisible() || !latest) sendChipsLoading();
  placeChips();
  chips.setOpacity(1);
  chips.showInactive();
  keepWidgetOnTop(chips, cfg && cfg.chips_docked);
  try {
    chips.setOpacity(0.99);
    chips.setOpacity(1);
  } catch {
    /* ignore */
  }
  if (latest) {
    setTimeout(() => {
      if (chips && !chips.isDestroyed() && latest) chips.webContents.send("usage://snapshot", latest);
    }, 120);
  }
}

function noteTaskbarShown(shown) {
  const conceal = shown === false && !!(cfg && cfg.chips_docked && !cfg.chips_hidden);
  if (conceal === taskbarConcealed) return;
  taskbarConcealed = conceal;
  if (!chips || chips.isDestroyed()) return;
  if (conceal) {
    chips.hide();
    return;
  }
  if (!cfg.chips_hidden) {
    placeChips();
    chips.showInactive();
    keepWidgetOnTop(chips, cfg.chips_docked);
  }
}

function recoverChipsIfNeeded() {
  if (!chips || chips.isDestroyed() || !cfg || cfg.chips_hidden || taskbarConcealed || dragState) return;
  let crashed = false;
  let hidden = false;
  try {
    crashed = chips.webContents.isCrashed();
    hidden = !chips.isVisible() || chips.getOpacity() < 0.2;
  } catch {
    crashed = true;
  }
  if (crashed) {
    restoreVisibility();
    return;
  }
  if (hidden) {
    chips.setOpacity(1);
    chips.showInactive();
  }
  // A strip that is visible and still on top needs nothing; touching it every 800 ms flickered.
  let onTop = false;
  try {
    onTop = typeof chips.isAlwaysOnTop === "function" ? chips.isAlwaysOnTop() : false;
  } catch {
    onTop = false;
  }
  if (hidden || !onTop) keepWidgetOnTop(chips, cfg.chips_docked);
}

function createTray() {
  if (tray && !tray.isDestroyed()) return;
  let icon = nativeImage.createFromPath(ui("tray-32.png"));
  if (icon.isEmpty()) icon = nativeImage.createFromPath(ui("tray-16.png"));
  if (icon.isEmpty()) return;
  // The macOS menu bar expects a 16pt icon; a 32px image would render twice as large.
  if (process.platform === "darwin") icon = icon.resize({ width: 16, height: 16, quality: "best" });
  tray = new Tray(icon);
  tray.setToolTip("Usage Monitor — click to show chips");
  tray.on("click", () => restoreVisibility());
  tray.on("double-click", () => {
    restoreVisibility();
    showFlyout();
  });
  tray.on("right-click", () => popupAppMenu());
  refreshTrayMenu();
}

// Linux AppIndicator trays do not report clicks; they only show an attached menu.
// It is replaced only when its labels change, because replacing it closes an open menu.
let trayMenuKey = "";
function refreshTrayMenu() {
  if (process.platform !== "linux" || !tray || tray.isDestroyed() || !cfg) return;
  const flyoutOpen = !!(flyout && !flyout.isDestroyed() && flyout.isVisible() && !flyout.isMinimized());
  const update = updater.getState();
  const last = lastRecent();
  const key = [cfg.chips_hidden, cfg.chips_show_network, cfg.poll_interval_secs, cfg.autostart, cfg.auto_update, flyoutOpen, update && update.status, last?.key].join("|");
  if (key === trayMenuKey) return;
  trayMenuKey = key;
  tray.setContextMenu(buildMenu());
}

// Nobody is at the computer while the screen is locked or the system sleeps, or after five idle
// minutes. Then providers are asked once a minute and sessions every 30 seconds (limits still get
// resumed). The chips' system readings pause while the screen is locked or the strip is hidden.
const IDLE_SECS = 300;
let screenLocked = false;
let suspended = false;
function applyActivity() {
  if (!cfg) return;
  let idle = false;
  try {
    idle = powerMonitor.getSystemIdleTime() >= IDLE_SECS;
  } catch {
    /* idle time unavailable */
  }
  const away = screenLocked || suspended || idle;
  if (poll) poll.setAway(away);
  if (sessionWatch) sessionWatch.setAway(away);
  // A paired phone shows this computer's load, so sampling continues for it while locked.
  const phoneReads = !!(cfg.phone && cfg.phone.enabled && (cfg.phone.devices || []).length);
  if (systemPoll) systemPoll.setPaused(suspended || (!phoneReads && (screenLocked || !!cfg.chips_hidden)));
}

function watchActivity() {
  const lock = (locked) => () => {
    screenLocked = locked;
    applyActivity();
  };
  const sleep = (asleep) => () => {
    suspended = asleep;
    applyActivity();
  };
  powerMonitor.on("lock-screen", lock(true));
  powerMonitor.on("suspend", sleep(true));
  powerMonitor.on("unlock-screen", lock(false));
  powerMonitor.on("resume", sleep(false));
  setInterval(applyActivity, 30_000);
  applyActivity();
}

function setChipsHidden(hidden) {
  cfg.chips_hidden = !!hidden;
  config.save(cfg);
  applyActivity();
  sendSettings();
  if (!chips || chips.isDestroyed()) return;
  if (cfg.chips_hidden || taskbarConcealed) chips.hide();
  else {
    placeChips();
    keepWidgetOnTop(chips, cfg.chips_docked);
  }
}

function setChipsDocked(docked, opts = {}) {
  cfg.chips_docked = !!docked;
  sendSettings();
  if (!cfg.chips_docked) taskbarConcealed = false;
  if (!cfg.chips_docked && chips) {
    const pos = chips.getPosition();
    cfg.chips_x = opts.keepPos && opts.x != null ? opts.x : pos[0];
    cfg.chips_y = opts.keepPos && opts.y != null ? opts.y : pos[1];
  }
  config.save(cfg);
  if (chips && !chips.isDestroyed()) {
    keepWidgetOnTop(chips, cfg.chips_docked);
    chips.webContents.send("usage://chips-docked", cfg.chips_docked);
  }
  if (cfg.chips_docked) placeChipsDocked();
  else if (!opts.keepPos) placeChipsFloating();
  else if (chips) {
    setChipsFill(0);
    const [w, h] = chips.getSize();
    const p = clampToDisplay(cfg.chips_x, cfg.chips_y, w, h);
    placingChips = true;
    chips.setPosition(p.x, p.y);
    placingChips = false;
  }
}

function persistChipsPosition() {
  if (!chips || cfg.chips_docked || placingChips) return;
  const pos = chips.getPosition();
  cfg.chips_x = pos[0];
  cfg.chips_y = pos[1];
  saveSoon();
}

let placingFlyout = false;

function flyoutStaysOpen() {
  return !!(cfg && cfg.flyout_docked);
}

function unionRects(rects) {
  let x = Infinity;
  let y = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const b of rects) {
    x = Math.min(x, b.x);
    y = Math.min(y, b.y);
    right = Math.max(right, b.x + b.width);
    bottom = Math.max(bottom, b.y + b.height);
  }
  return { x, y, width: right - x, height: bottom - y };
}

function virtualScreen() {
  return unionRects(screen.getAllDisplays().map((d) => d.bounds));
}

function virtualWorkArea() {
  return unionRects(screen.getAllDisplays().map((d) => d.workArea));
}

function hideClickAway() {
  if (clickAway && !clickAway.isDestroyed() && clickAway.isVisible()) clickAway.hide();
}

function showClickAway() {
  if (!flyout || cfg.flyout_docked) {
    hideClickAway();
    return;
  }
  const area = virtualWorkArea();
  if (!clickAway || clickAway.isDestroyed()) {
    clickAway = new BrowserWindow({
      ...area,
      frame: false,
      transparent: true,
      skipTaskbar: true,
      resizable: false,
      focusable: true,
      hasShadow: false,
      show: false,
      fullscreenable: false,
      backgroundColor: "#00000000",
      webPreferences: {
        preload: path.join(__dirname, "clickaway-preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
      },
    });
    clickAway.setIgnoreMouseEvents(false);
    clickAway.loadFile(ui("clickaway.html"));
    clickAway.on("closed", () => {
      clickAway = null;
    });
  } else {
    clickAway.setBounds(area);
  }
  clickAway.setAlwaysOnTop(true, "floating");
  clickAway.showInactive();
  flyout.setAlwaysOnTop(true, "pop-up-menu", 1);
  keepWidgetOnTop(chips, cfg.chips_docked);
}

function sendFlyoutState() {
  if (!flyout || flyout.isDestroyed()) return;
  flyout.webContents.send("usage://flyout-state", {
    docked: !!cfg.flyout_docked,
    pinned: !!cfg.flyout_pinned,
    canDock: IS_WINDOWS,
  });
}

// The width the panel last asked for, so showing it again keeps the zoom it settled on.
let flyoutWidth = 0;
function placeFlyoutRight(bounds, requestedWidth) {
  if (!flyout) return;
  const area = screen.getDisplayMatching(bounds || flyout.getBounds()).workArea;
  // "auto" has no fixed zoom: the renderer asks for the width it settled on.
  const scale = typeof cfg.display?.scale === "number" ? cfg.display.scale / 100 : 1;
  const width = Math.min(area.width, Math.max(320, Math.min(860, Math.round(requestedWidth || flyoutWidth || 620 * scale))));
  const next = { x: area.x + area.width - width, y: area.y, width, height: area.height };
  const current = flyout.getBounds();
  if (Object.keys(next).every((key) => current[key] === next[key])) return;
  placingFlyout = true;
  flyout.setBounds(next);
  placingFlyout = false;
}

function placeFlyoutDocked() { placeFlyoutRight(); }
function placeFlyoutNearTray(bounds) { placeFlyoutRight(bounds || (chips && !chips.isDestroyed() ? chips.getBounds() : undefined)); }

function persistFlyoutPosition() {
  if (!flyout || cfg.flyout_docked || placingFlyout) return;
  const pos = flyout.getPosition();
  cfg.flyout_x = pos[0];
  cfg.flyout_y = pos[1];
  saveSoon();
}

function setFlyoutDocked(docked, opts = {}) {
  cfg.flyout_docked = !!docked;
  if (cfg.flyout_docked) cfg.flyout_pinned = true;
  if (!cfg.flyout_docked && flyout) {
    const pos = flyout.getPosition();
    cfg.flyout_x = opts.keepPos && opts.x != null ? opts.x : pos[0];
    cfg.flyout_y = opts.keepPos && opts.y != null ? opts.y : pos[1];
  }
  config.save(cfg);
  if (cfg.flyout_docked && !flyout) showFlyout();
  sendFlyoutState();
  if (!flyout) return;
  flyout.setAlwaysOnTop(true, cfg.flyout_docked ? "pop-up-menu" : "floating");
  if (cfg.flyout_docked) {
    placeFlyoutDocked();
    flyout.setAlwaysOnTop(true, "pop-up-menu");
    if (!flyout.isVisible()) flyout.showInactive();
  } else placeFlyoutRight();
  // Kept open: desktop clicks must reach other apps. Not kept: the overlay hides the panel on the next click.
  if (flyout.isVisible()) sendPairing();
}

function setFlyoutPinned(pinned) {
  cfg.flyout_pinned = !!pinned;
  if (!cfg.flyout_pinned) cfg.flyout_docked = false;
  config.save(cfg);
  sendFlyoutState();
  if (cfg.flyout_pinned && flyout && !flyout.isVisible()) flyout.showInactive();
}

function showFlyout(bounds) {
  clearTimeout(flyoutReleaseTimer);
  if (!flyout) createFlyout();
  if (flyout.isMinimized()) flyout.restore();
  placeFlyoutNearTray(bounds);
  flyout.show();
  flyout.focus();
  broadcastNet();
  sendPairing();
  refreshFileCounts();
  if (chips && !cfg.chips_hidden) keepWidgetOnTop(chips, cfg.chips_docked);
}

function hideFlyout(force) {
  if (!flyout) return;
  if (!force && flyoutStaysOpen()) return;
  hideClickAway();
  flyout.hide();
  clearTimeout(flyoutReleaseTimer);
  flyoutReleaseTimer = setTimeout(() => {
    if (!flyout || flyout.isVisible()) return;
    flyout.destroy();
    if (clickAway && !clickAway.isDestroyed()) clickAway.destroy();
  }, 60_000);
  flyoutReleaseTimer.unref();
  if (chips && !cfg.chips_hidden) keepWidgetOnTop(chips, cfg.chips_docked);
}

function broadcast(snap) {
  latest = snap;
  for (const win of [flyout, chips]) {
    if (win && !win.isDestroyed()) win.webContents.send("usage://snapshot", snap);
  }
}

function broadcastSessions(view) {
  // The log keeps recording while the list is off, so switching it on shows the history again.
  // A tool that is switched off drops out at once; the next scan leaves it out too.
  const shown = (rows) => counted((rows || []).filter((row) => providerOn(row.tool)));
  latestSessions = { ...view, sessions: shown(view.sessions), recent: cfg.recent_sessions === false ? [] : shown(view.recent) };
  sendSessions();
  refreshFileCounts();
}

// A row with files carries their number; the panel reads a missing one as none.
function counted(rows) {
  return rows.map(({ files, ...row }) => (fileCounts.get(row.key) ? { ...row, files: fileCounts.get(row.key) } : row));
}

function sendSessions() {
  for (const win of [flyout, chips]) {
    if (win && !win.isDestroyed()) win.webContents.send("usage://sessions", latestSessions);
  }
}

// How many output files (documents, pages, data exports, images of its own) each listed session produced, for the buttons on the panel rows. Read from the
// session records at most once a minute, only while the panel is open, one scan at a time. A count
// that changed re-sends the rows with sendSessions, which does not scan, so this cannot loop.
const fileCounts = new Map();
let fileCountKeys = "";
let fileCountsAt = 0;
let fileCountsBusy = false;
function refreshFileCounts() {
  if (!sessionFiles || fileCountsBusy || !latestSessions) return;
  if (!(flyout && !flyout.isDestroyed() && flyout.isVisible())) return;
  const keys = [...new Set([...latestSessions.sessions, ...latestSessions.recent].map((row) => row.key))].sort();
  const id = keys.join("\n");
  if (!keys.length || (id === fileCountKeys && Date.now() - fileCountsAt < 60000)) return;
  fileCountsBusy = true;
  fileCountKeys = id;
  fileCountsAt = Date.now();
  Promise.resolve().then(() => sessionFiles.scan({ days: 30, only: new Set(keys) })).then((result) => {
    const found = new Map(((result && result.sessions) || []).map((s) => [s.key, (s.files || []).filter((f) => f.exists && f.output).length]));
    let changed = false;
    for (const key of [...fileCounts.keys()]) if (!keys.includes(key)) fileCounts.delete(key);
    for (const key of keys) {
      const n = found.get(key) || 0;
      if ((fileCounts.get(key) || 0) !== n) changed = true;
      if (n) fileCounts.set(key, n);
      else fileCounts.delete(key);
    }
    if (changed && latestSessions) {
      latestSessions = { ...latestSessions, sessions: counted(latestSessions.sessions), recent: counted(latestSessions.recent) };
      sendSessions();
    }
  }).catch((err) => log.error("session file counts", err && err.message)).finally(() => { fileCountsBusy = false; });
}

// An event in Insights, plus a notification unless quiet hours or a snooze mute it.
function notify(title, body, provider) {
  if (provider && !providerOn(provider)) return;
  const muted = config.inQuietHours(cfg) || insights.isSnoozed();
  const delivery = muted ? "suppressed" : Notification.isSupported() ? "requested" : "unsupported";
  if (provider) insights.event(title, body, delivery, provider);
  else insights.event(title, body, delivery);
  if (!muted && Notification.isSupported()) new Notification({ title, body, silent: true }).show();
}

// Reports a resume once it was typed, or once every attempt failed.
function sessionResumed(session, attempt) {
  if (!attempt.sent && attempt.count < sessions.MAX_ATTEMPTS) return;
  const where = `${session.label || session.tool} · ${session.name}`;
  const title = attempt.sent ? "Session resumed" : "Couldn't resume a session";
  const body = attempt.sent
    ? `${where}: typed "${sessions.RESUME_TEXT}" after the usage limit reset.`
    : `${where}: ${attempt.error || "the terminal did not accept input"}.`;
  notify(title, body, session.tool);
}

function setAutoResume(enabled) {
  if (typeof enabled !== "boolean" || enabled === cfg.auto_resume) return;
  cfg.auto_resume = enabled;
  config.save(cfg);
  if (latestSessions) broadcastSessions({ ...latestSessions, auto_resume: enabled });
  if (sessionWatch) sessionWatch.refresh();
  sendSettings();
}

// Reopens a closed session from the recent list in a terminal in its folder. The command comes
// from the log's fixed table; the id was checked when it was recorded and again by resumeCommand.
function resumeSession(key) {
  const entry = typeof key === "string" && sessionLog ? sessionLog.get(key) : null;
  if (!entry || !providerOn(entry.tool)) return { ok: false, error: "That session is no longer listed." };
  const where = `${entry.label} · ${entry.name}`;
  // A session with no id of its own runs under a different key than its log entry, so the log's
  // own open state is checked too.
  const running = entry.closed_at == null || (latestSessions?.sessions || []).some((s) => s.key === entry.key);
  if (running) return { ok: false, error: `${where} is still open in a terminal.` };
  const command = resumeCommand(entry);
  if (!command) return { ok: false, error: `Can't resume ${entry.label} sessions.` };
  if (!cliOnPath(command.file, { fresh: true })) return { ok: false, error: `${entry.label} isn't installed on this computer.` };
  // Some tools only find a session from its own folder, so an unknown folder is not guessed.
  if (!entry.cwd) return { ok: false, error: "Its folder isn't known, so it can't be reopened." };
  if (!fs.existsSync(entry.cwd)) return { ok: false, error: `Its folder no longer exists: ${entry.cwd}` };
  // The folder goes on the terminal's command line: a quote or a semicolon in it would end the argument.
  if (/["\n\r;]/.test(entry.cwd)) return { ok: false, error: `Its folder's name can't be passed to a terminal: ${entry.cwd}` };
  // cmd.exe looks in the current folder before PATH, so a program of that name there would run instead.
  if (IS_WINDOWS && ["", ".exe", ".cmd", ".bat", ".com"].some((ext) => fs.existsSync(path.join(entry.cwd, command.file + ext)))) {
    return { ok: false, error: `Its folder holds a file named ${command.file}, which would run instead of ${entry.label}.` };
  }
  let opened;
  try {
    opened = godmodeLaunch.open(entry.tool, {
      cwd: entry.cwd,
      command,
      onError: (err) => notify("Couldn't resume a session", `${where}: ${err && err.message ? err.message : "the terminal did not start"}.`, entry.tool),
    });
  } catch (err) {
    opened = { ok: false, error: err && err.message };
  }
  if (!opened || !opened.ok) return { ok: false, error: (opened && opened.error) || "Couldn't open a terminal." };
  insights.event("Session resumed from the panel", where, "Not notified", entry.tool);
  // The reopened session shows in the running list once its process has started.
  setTimeout(() => sessionWatch && sessionWatch.refresh(), 4000).unref?.();
  return { ok: true, message: `Opening ${where} in a terminal…` };
}

function clearRecent() {
  if (sessionLog) sessionLog.clear();
  // The watcher's last view still lists them until its next scan.
  if (sessionWatch) broadcastSessions({ ...sessionWatch.view(), recent: [] });
  return { ok: true, message: "Recent sessions cleared.", view: settingsView() };
}

function setPollInterval(secs) {
  const next = config.ALLOWED_INTERVALS.includes(Number(secs)) ? Number(secs) : 5;
  cfg.poll_interval_secs = next;
  config.save(cfg);
  if (poll) poll.setIntervalSecs(next);
  sendSettings();
}

// Live network speed for the chips (always) and the flyout (only while it is open).
const TRAY_TIP = "Usage Monitor — click to show chips";
let lastTrayTip = TRAY_TIP;
function broadcastNet() {
  if (!cfg || screenLocked) return;
  const flyoutOpen = !!(flyout && !flyout.isDestroyed() && flyout.isVisible());
  const chipsOn = !!(chips && !chips.isDestroyed() && !cfg.chips_hidden);
  let summary = null;
  try {
    summary = netUsage.summary({ hour: flyoutOpen });
  } catch (err) {
    console.error("network summary failed", err.message);
  }
  if (chipsOn) chips.webContents.send("usage://net", cfg.chips_show_network !== false ? summary : null);
  if (flyoutOpen) flyout.webContents.send("usage://net", summary);
  if (tray && !tray.isDestroyed()) {
    const tip =
      summary && summary.state === "running"
        ? `Usage Monitor — ↓ ${formatRateShort(summary.rx_rate)}  ↑ ${formatRateShort(summary.tx_rate)}`
        : TRAY_TIP;
    if (tip !== lastTrayTip) {
      lastTrayTip = tip;
      tray.setToolTip(tip);
    }
  }
}

// The newest closed session that can be reopened, for the tray's "Resume last session".
function lastRecent() {
  return (latestSessions?.recent || []).find((s) => s.can_resume) || null;
}

function resumeLastSession() {
  const last = lastRecent();
  const result = last ? resumeSession(last.key) : null;
  if (result && !result.ok) notify("Couldn't resume a session", result.error, last.tool);
}

function buildMenu() {
  const last = lastRecent();
  return Menu.buildFromTemplate([
    { label: "Insights and reports…", click: () => insightsWindow.open() },
    { label: "Network usage…", click: () => netUsage.openWindow() },
    { label: "Session files…", click: () => filesWindow.open() },
    { label: "Settings…", click: () => openSettings() },
    { type: "separator" },
    { label: "Show chips", click: () => restoreVisibility() },
    {
      label: cfg.chips_hidden ? "Show chips on taskbar" : "Hide chips",
      click: () => setChipsHidden(!cfg.chips_hidden),
    },
    {
      label: "Show network speed on chips",
      type: "checkbox",
      checked: cfg.chips_show_network !== false,
      click: (item) => {
        cfg.chips_show_network = item.checked;
        config.save(cfg);
        broadcastNet();
        refreshTrayMenu();
        sendSettings();
      },
    },
    { label: "Refresh now", click: refreshNow },
    // "&" starts a shortcut in a Windows menu label; a doubled one shows the character.
    { label: last ? `Resume last session: ${last.label} · ${last.name}`.replaceAll("&", "&&") : "Resume last session", enabled: !!last, click: resumeLastSession },
    {
      label: "Refresh every",
      submenu: config.ALLOWED_INTERVALS.map((secs) => ({
        label: `${secs} seconds`,
        type: "radio",
        checked: Number(cfg.poll_interval_secs) === secs,
        click: () => setPollInterval(secs),
      })),
    },
    { type: "separator" },
    {
      label: flyout && flyout.isVisible() && !flyout.isMinimized() ? "Hide flyout" : "Open flyout",
      click: () => {
        if (flyout && flyout.isVisible() && !flyout.isMinimized()) hideFlyout(true);
        else showFlyout();
      },
    },
    {
      label: LOGIN_LABEL,
      type: "checkbox",
      checked: !!cfg.autostart,
      click: (item) => {
        cfg.autostart = autostart.apply(item.checked);
        config.save(cfg);
        refreshTrayMenu();
        sendSettings();
      },
    },
    {
      label: "Install updates automatically",
      type: "checkbox",
      checked: cfg.auto_update !== false,
      click: (item) => {
        cfg.auto_update = item.checked;
        config.save(cfg);
        updater.settingChanged();
        refreshTrayMenu();
        sendSettings();
      },
    },
    { label: "Check for updates now", click: () => runUpdateCheck() },
    { label: updateMenuLabel(), enabled: false },
    ...(IS_WINDOWS ? taskbarMenuItems() : []),
    { type: "separator" },
    { label: "Quit", click: () => app.quit() },
  ]);
}

// Taskbar snapping is specific to the Windows taskbar.
function taskbarMenuItems() {
  return [
    {
      label: cfg.flyout_docked ? "Hide flyout when focus leaves" : "Keep flyout open",
      click: () => {
        if (cfg.flyout_docked) {
          setFlyoutDocked(false);
        } else {
          setFlyoutPinned(true);
          setFlyoutDocked(true);
          showFlyout();
        }
      },
    },
    {
      label: cfg.chips_docked ? "Unsnap chips from taskbar" : "Snap chips to taskbar",
      click: () => setChipsDocked(!cfg.chips_docked),
    },
  ];
}

function finishDrag() {
  if (!dragState || dragState.win.isDestroyed()) {
    dragState = null;
    return;
  }
  const win = dragState.win;
  dragState = null;
  const [x, y] = win.getPosition();
  const [w, h] = win.getSize();

  if (win === chips) {
    if (cfg.chips_docked) {
      const snapped = taskbarLayout.snapDocked(x, y, w, h, otherDockedRects("chips"));
      if (snapped.ok) {
        cfg.chips_dock_x = snapped.x;
        cfg.chips_dock_y = snapped.y;
        applyDockedPos(chips, snapped);
        config.save(cfg);
      }
    } else {
      const p = clampToDisplay(x, y, w, h);
      placingChips = true;
      chips.setPosition(p.x, p.y);
      placingChips = false;
      persistChipsPosition();
    }
    return;
  }

  if (win === flyout) {
    if (cfg.flyout_docked) {
      const snapped = taskbarLayout.anchorAboveTaskbar(w, h, otherDockedRects("flyout"), x);
      if (snapped && snapped.ok) {
        cfg.flyout_dock_x = snapped.x;
        cfg.flyout_dock_y = snapped.y;
        applyDockedPos(flyout, snapped);
        config.save(cfg);
      }
    } else {
      const p = clampToWorkArea(x, y, w, h);
      placingFlyout = true;
      flyout.setPosition(p.x, p.y);
      placingFlyout = false;
      persistFlyoutPosition();
    }
    return;
  }
}

const UPDATE_LABELS = {
  checking: "checking for updates…",
  "up-to-date": "up to date",
  downloading: "downloading an update…",
  ready: "update ready",
  installing: "installing an update…",
  available: "update available",
  off: "automatic updates off",
};

function updateMenuLabel() {
  const u = updater.getState();
  const version = `Version ${app.getVersion()}`;
  const note = u && (u.status === "available" && u.latest ? `${u.latest} available` : UPDATE_LABELS[u.status]);
  return note ? `${version} — ${note}` : version;
}

function sendUpdateState(state) {
  if (flyout && !flyout.isDestroyed()) flyout.webContents.send("usage://update", state);
  refreshTrayMenu();
  sendSettings();
}

// ---- settings window -----------------------------------------------------------------

function prefs() {
  return { alert_threshold: cfg.alert_threshold, chips_show: cfg.chips_show, providers_enabled: cfg.providers_enabled, display: cfg.display, show_session_model: cfg.show_session_model, dark: nativeTheme.shouldUseDarkColors };
}

// The display theme drives every window: "system" follows the OS, light and dark override it.
function applyTheme() {
  const source = ["light", "dark"].includes(cfg && cfg.display && cfg.display.theme) ? cfg.display.theme : "system";
  if (nativeTheme.themeSource !== source) nativeTheme.themeSource = source;
}

function broadcastPrefs() {
  for (const win of [flyout, chips]) {
    if (win && !win.isDestroyed()) win.webContents.send("usage://prefs", prefs());
  }
}

function settingsView() {
  const keys = ["autostart", "poll_interval_secs", "chips_hidden", "chips_docked", "chips_show_network", "chips_show", "alert_threshold",
    "notify_on_limit_reached", "forecast_alerts", "quiet_hours", "auto_update", "update_channel", "subscription_regime", "auto_resume", "recent_sessions", "providers_enabled",
    "show_session_model"];
  return {
    platform: process.platform,
    version: app.getVersion(),
    login_label: LOGIN_LABEL,
    intervals: config.ALLOWED_INTERVALS,
    thresholds: config.ALERT_THRESHOLDS,
    settings: Object.fromEntries(keys.map((k) => [k, cfg[k]])),
    display: cfg.display,
    update: updater.getState(),
    phone: phone ? withQr(phone.status()) : null,
    accounts: accounts.list().filter((row) => cfg.providers_enabled[row.id] !== false),
  };
}

// The shared X Subscription pool stays while Grok or Cursor is on.
function providerOn(id) {
  const on = cfg?.providers_enabled || {};
  return id === "x_subscription" ? on.grok !== false || on.cursor !== false : on[id] !== false;
}

function refreshNow() {
  planRenewal.requestRefresh();
  if (providerOn("gemini")) gemini.requestRefresh();
  return poll && poll.refresh();
}

function present(snapshot) {
  if (!snapshot) return snapshot;
  const providers = consolidate((snapshot.providers || []).map((provider) => accounts.decorate(provider)), snapshot.subscription_regime);
  return { ...snapshot, providers: providers.filter((provider) => providerOn(provider.id)) };
}

const ACCOUNT_TOOLS = Object.keys(accounts.TOOLS);

// After "Add account" the tool's files are read every 10 s for three minutes, so the new
// sign-in shows up in the list soon after it is done instead of at the next minute.
let signInWatch = null;
function watchForSignIn(provider) {
  if (signInWatch) clearInterval(signInWatch);
  const account = () => accounts.list().find((row) => row.id === provider)?.account_id;
  const original = account();
  const until = Date.now() + 3 * 60_000;
  signInWatch = setInterval(() => {
    const current = account();
    if (Date.now() > until || !providerOn(provider) || (current && current !== original)) {
      clearInterval(signInWatch);
      signInWatch = null;
      return;
    }
    if (provider === "gemini") gemini.requestRefresh();
    refreshAccounts();
  }, 10_000);
}

async function beginAccountSwitch(provider, accountId) {
  if (!providerOn(provider)) return { ok: false, error: "Enable this tool in Settings first." };
  if (!ACCOUNT_TOOLS.includes(provider)) return { ok: false, error: "Unknown tool" };
  const row = accounts.list().find((item) => item.id === provider);
  const name = row ? row.label : "The meters";
  if (accountId) {
    const choice = row && row.choices.find((item) => item.id === accountId);
    const result = await accounts.select(provider, accountId);
    if (!result.ok) return { ok: false, error: result.error || "That account is not saved on this computer.", view: settingsView() };
    // The Gemini reader caches its Credential Manager read; the switched sign-in is read now.
    if (provider === "gemini") gemini.forgetCredentials();
    cfg.accounts[provider] = accountId;
    config.save(cfg);
    if (latest) {
      latest = present(latest);
      broadcast(latest);
    }
    if (poll) poll.refresh();
    sendSettings();
    return { ok: true, view: settingsView(), message: `${name} now uses ${choice ? choice.label : accountId}.` };
  }
  // Adding an account: the current sign-in is kept, then the tool's own sign-in runs in a
  // terminal (or its web sign-in opens when the CLI is not on this computer's PATH).
  await accounts.stash(provider);
  const spec = accounts.TOOLS[provider];
  const command = { label: spec.label, title: `${spec.label} sign-in`, file: spec.file, args: spec.args };
  let launched = { ok: false };
  if (cliOnPath(spec.file, { fresh: true })) {
    try {
      launched = godmodeLaunch.open(provider, { command });
    } catch (err) {
      launched = { ok: false, error: err && err.message };
    }
  }
  watchForSignIn(provider);
  if (launched.ok) {
    if (row?.cli_managed) return { ok: true, view: settingsView(), message: `A terminal opened with "${row.login_command}". Usage Monitor will follow the account you choose in Antigravity.` };
    return { ok: true, view: settingsView(), message: `A terminal opened with "${row ? row.login_command : spec.file}". Your current ${spec.label} account stays saved; the new one is added here once you have signed in.` };
  }
  const opened = await accounts.openLogin(provider);
  if (!opened.ok) return opened;
  return { ok: true, view: settingsView(), message: `Sign-in opened in your browser. To add the account here, also sign in with ${row ? row.login_command : "the tool"}; your current sign-in stays saved.` };
}

function forgetAccount(provider, accountId) {
  if (!ACCOUNT_TOOLS.includes(provider) || typeof accountId !== "string") return { ok: false, error: "Unknown tool", view: settingsView() };
  const row = accounts.list().find((item) => item.id === provider);
  const choice = row && row.choices.find((item) => item.id === accountId);
  if (!accounts.forget(provider, accountId)) {
    return { ok: false, error: choice && choice.active ? "The account in use cannot be removed. Switch to another one first." : "That saved sign-in is not here.", view: settingsView() };
  }
  if (latest) {
    latest = present(latest);
    broadcast(latest);
  }
  sendSettings();
  return { ok: true, view: settingsView(), message: `Removed ${choice ? choice.label : accountId} from the saved ${row ? row.label : provider} sign-ins. The tool's own login is unchanged.` };
}

function askAccountSwitch(provider, accountId) {
  if (!ACCOUNT_TOOLS.includes(provider) || !providerOn(provider)) return;
  if (accountId && !accounts.hasChoice(provider, accountId)) return;
  const row = accounts.list().find((item) => item.id === provider);
  const name = row ? row.label : provider;
  const choice = accountId && row && row.choices.find((item) => item.id === accountId);
  const parent = settingsWin && !settingsWin.isDestroyed()
    ? settingsWin
    : flyout && !flyout.isDestroyed() ? flyout : null;
  const options = {
    type: "question",
    buttons: ["Switch", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    title: "Usage Monitor",
    message: choice
      ? `Your phone asked to use ${choice.label} for ${name}.`
      : `Your phone asked to switch the ${name} account. Sign-in opens on this computer.`,
    detail: choice
      ? "The meters on this computer will follow that saved sign-in."
      : "The provider's sign-in page opens in your browser. To change the meters, also sign in through the tool on this computer.",
  };
  const box = parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options);
  box.then((result) => {
    if (result.response === 0) return beginAccountSwitch(provider, accountId);
  }).catch(() => {});
}

function askDirectReading(device) {
  const parent = settingsWin && !settingsWin.isDestroyed()
    ? settingsWin
    : flyout && !flyout.isDestroyed() ? flyout : null;
  const options = {
    type: "question",
    buttons: ["Allow", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    title: "Usage Monitor",
    message: `Let ${device.name} read your plan usage directly?`,
    detail: "The phone receives this computer's current Claude Code, Codex, Gemini, Grok and Cursor access tokens, "
      + "so its meters keep updating away from this computer until each token expires. It uses them only to read usage. "
      + "Sign-in refresh tokens stay here. Stop it any time in Settings → Phone.",
  };
  const box = parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options);
  box.then((result) => {
    if (result.response === 0 && phone) phone.setDirect(device.id, true);
  }).catch(() => {});
}

// Access tokens for a phone allowed to read usage directly. Copilot is not metered on phones.
async function phoneTokens() {
  const tools = { claude, codex, gemini, grok, cursor };
  const tokens = {};
  await Promise.all(Object.entries(tools).map(async ([id, adapter]) => {
    try {
      if (!providerOn(id)) return;
      const token = await adapter.linkToken(cfg);
      if (token && token.access_token) tokens[id] = { ...token, subscription_regime: cfg.subscription_regime };
    } catch {
      /* that tool is not signed in */
    }
  }));
  // A switch can change while another adapter is still reading.
  return Object.fromEntries(Object.entries(tokens).filter(([id]) => providerOn(id)));
}

function refreshAccounts() {
  const preferred = cfg && cfg.accounts;
  accounts.refresh(preferred, (id) => cfg.providers_enabled[id] !== false).then(() => {
    if (latest) {
      latest = present(latest);
      broadcast(latest);
    }
    sendSettings();
  }).catch(() => {});
}

let qrCache = { link: null, url: null };
function pairingActive() {
  return !!(phone && phone.status().pairing);
}
function withQr(status) {
  if (status.pairing) {
    if (qrCache.link !== status.pairing.link) {
      // Without a QR code the typed code still pairs, so a failure here must not break Settings.
      try {
        const qr = require("qrcode-generator")(0, "M");
        qr.addData(status.pairing.link);
        qr.make();
        const svg = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
        qrCache = { link: status.pairing.link, url: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}` };
      } catch (err) {
        log.error("pairing QR code failed", err.message);
        qrCache = { link: status.pairing.link, url: null };
      }
    }
    status.pairing.qr = qrCache.url;
  }
  return status;
}

let pairingExpiry = null;
function sendPairing() {
  const status = phone ? withQr(phone.status()) : null;
  clearTimeout(pairingExpiry);
  if (status && status.pairing) {
    pairingExpiry = setTimeout(() => {
      sendPairing();
      sendSettings();
    }, Math.max(0, status.pairing.expires_at - Date.now()) + 500);
  }
  if (flyout && !flyout.isDestroyed()) flyout.webContents.send("usage://pairing", status);
  if (!flyout || flyout.isDestroyed() || !flyout.isVisible()) return;
  // A code on screen has to stay visible while the phone is scanned, so clicks on the
  // desktop must not dismiss the flyout. The flyout still hides from its own controls.
  if ((status && status.pairing) || (cfg && cfg.flyout_docked)) hideClickAway();
  else showClickAway();
}

function beginPairing() {
  if (!phone) return null;
  const wasOff = !cfg.phone.enabled;
  const status = withQr(phone.beginPairing());
  if (wasOff) config.save(cfg);
  return status;
}

function sendSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send("settings:state", settingsView());
}

function openSettings() {
  refreshAccounts();
  if (settingsWin && !settingsWin.isDestroyed()) {
    if (settingsWin.isMinimized()) settingsWin.restore();
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 900,
    height: 760,
    minWidth: 520,
    minHeight: 480,
    show: false,
    title: "Settings - Usage Monitor",
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#1a1a19" : "#fcfcfb",
    autoHideMenuBar: true,
    icon: ui("icon-256.png"),
    webPreferences: {
      preload: path.join(__dirname, "settings-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  settingsWin.setMenuBarVisibility(false);
  settingsWin.loadFile(ui("settings.html"));
  settingsWin.once("ready-to-show", () => settingsWin && settingsWin.show());
  settingsWin.on("closed", () => {
    settingsWin = null;
    // The code keeps working for its 10 minutes. Put it on the flyout so it stays on screen.
    if (pairingActive()) showFlyout();
  });
}

function bool(value) {
  return typeof value === "boolean" ? value : null;
}

// Applies a patch from the settings window. Every field is checked; unknown ones are ignored.
// Capture the final enabled interval in the report process before an off
// switch prevents any further access to that tool. Keep rapid toggles ordered.
let pendingSettings = Promise.resolve();
function changeSettings(patch) {
  const at = Date.now();
  const change = pendingSettings.then(async () => {
    const off = config.PROVIDER_IDS.filter((id) => patch?.providers_enabled?.[id] === false && providerOn(id));
    if (off.length) await insightsWindow.beforeDisable(off, at);
    return applySettings(patch, at);
  });
  pendingSettings = change.catch(() => {});
  return change;
}

function applySettings(patch, at = Date.now()) {
  if (!patch || typeof patch !== "object") return settingsView();
  if (["legacy", "combined"].includes(patch.subscription_regime) && patch.subscription_regime !== cfg.subscription_regime) {
    cfg.subscription_regime = patch.subscription_regime;
    const other = (latest?.providers || []).filter((p) => !["grok", "cursor", "x_subscription"].includes(p.id));
    const pending = cfg.subscription_regime === "combined" ? consolidate([], "combined") : ["grok", "cursor"].map((id) => ({
      id, display_name: id === "grok" ? "Grok Build" : "Cursor", status: { state: "unknown", hint: "Refreshing the selected subscription" }, windows: [], source: "none",
    }));
    latest = { subscription_regime: cfg.subscription_regime, providers: [...other, ...pending].filter((p) => providerOn(p.id)) };
    if (poll) poll.refresh();
  }
  if (bool(patch.autostart) !== null) cfg.autostart = autostart.apply(patch.autostart);
  if ("poll_interval_secs" in patch && config.ALLOWED_INTERVALS.includes(Number(patch.poll_interval_secs))) setPollInterval(Number(patch.poll_interval_secs));
  if (bool(patch.chips_hidden) !== null && patch.chips_hidden !== cfg.chips_hidden) setChipsHidden(patch.chips_hidden);
  if (IS_WINDOWS && bool(patch.chips_docked) !== null && patch.chips_docked !== cfg.chips_docked) setChipsDocked(patch.chips_docked);
  if (bool(patch.chips_show_network) !== null) {
    cfg.chips_show_network = patch.chips_show_network;
    broadcastNet();
  }
  if (patch.chips_show && typeof patch.chips_show === "object") {
    for (const key of config.CHIP_KEYS) if (bool(patch.chips_show[key]) !== null) cfg.chips_show[key] = patch.chips_show[key];
  }
  if (patch.display && typeof patch.display === "object") {
    cfg.display = displayPrefs({ ...cfg.display, ...patch.display });
    applyTheme();
  }
  if (config.ALERT_THRESHOLDS.includes(Number(patch.alert_threshold))) cfg.alert_threshold = Number(patch.alert_threshold);
  if (bool(patch.notify_on_limit_reached) !== null) cfg.notify_on_limit_reached = patch.notify_on_limit_reached;
  if (bool(patch.forecast_alerts) !== null) cfg.forecast_alerts = patch.forecast_alerts;
  if (bool(patch.show_session_model) !== null) cfg.show_session_model = patch.show_session_model;
  if (bool(patch.auto_resume) !== null) setAutoResume(patch.auto_resume);
  if (bool(patch.recent_sessions) !== null && patch.recent_sessions !== cfg.recent_sessions) {
    cfg.recent_sessions = patch.recent_sessions;
    if (sessionWatch) broadcastSessions(sessionWatch.view());
  }
  if (patch.providers_enabled && typeof patch.providers_enabled === "object") {
    const turnedOn = [];
    let changed = false;
    for (const id of config.PROVIDER_IDS) {
      const next = bool(patch.providers_enabled[id]);
      if (next === null || next === cfg.providers_enabled[id]) continue;
      cfg.providers_enabled[id] = next;
      changed = true;
      if (next) turnedOn.push(id);
    }
    if (changed) {
      cfg.provider_history = recordSettings(cfg.provider_history, cfg.providers_enabled, at);
      // Off: the reading and the sessions go from every window at once. On: a placeholder until the poll answers.
      const kept = (latest?.providers || []).filter((p) => providerOn(p.id) && (!p.pool_reader || providerOn(p.pool_reader)));
      const replacePool = cfg.subscription_regime === "combined" && providerOn("x_subscription") &&
        !kept.some((p) => p.id === "x_subscription");
      if (replacePool) kept.push(...consolidate([], "combined"));
      const missing = turnedOn.flatMap((id) => {
        if (kept.some((p) => p.id === id)) return [];
        if (cfg.subscription_regime === "combined" && ["grok", "cursor"].includes(id)) return kept.some((p) => p.id === "x_subscription") ? [] : consolidate([], "combined");
        return [{ id, display_name: PROVIDERS.find((p) => p.id === id).displayName, status: { state: "unknown", hint: "Reading…" }, windows: [], source: "none" }];
      });
      latest = present({ subscription_regime: cfg.subscription_regime, ...latest, providers: [...kept, ...missing] });
      broadcast(latest);
      insightsWindow.providersChanged?.();
      filesWindow.providersChanged?.();
      if (turnedOn.length) refreshAccounts();
      if ((turnedOn.length || replacePool) && poll) poll.refresh();
      if (sessionWatch) {
        broadcastSessions(sessionWatch.view());
        if (turnedOn.length) sessionWatch.refresh();
      }
    }
  }
  if (patch.quiet_hours && typeof patch.quiet_hours === "object") {
    cfg.quiet_hours = config.normalize({ quiet_hours: { ...cfg.quiet_hours, ...patch.quiet_hours } }).quiet_hours;
  }
  let updatesChanged = false;
  if (bool(patch.auto_update) !== null && patch.auto_update !== cfg.auto_update) {
    cfg.auto_update = patch.auto_update;
    updatesChanged = true;
  }
  if (config.UPDATE_CHANNELS.includes(patch.update_channel) && patch.update_channel !== cfg.update_channel) {
    cfg.update_channel = patch.update_channel;
    updatesChanged = true;
  }
  let phoneChanged = false;
  if (bool(patch.phone_enabled) !== null && patch.phone_enabled !== cfg.phone.enabled) {
    cfg.phone.enabled = patch.phone_enabled;
    phoneChanged = true;
  }
  const port = Number(patch.phone_port);
  if (Number.isInteger(port) && port >= 1024 && port <= 65535 && port !== cfg.phone.port) {
    cfg.phone.port = port;
    phoneChanged = true;
  }
  const saved = config.save(cfg);
  if (updatesChanged) updater.settingChanged();
  if (phoneChanged && phone) phone.apply();
  broadcastPrefs();
  if (latest) broadcast(latest);
  refreshTrayMenu();
  const view = settingsView();
  sendSettings();
  return saved === false ? { ...view, error: "Could not save settings. Check available space and folder permissions." } : view;
}

// What a paired phone receives: the plan meters (with forecasts) and a few live readings.
function phonePayload() {
  let net = null;
  try {
    const s = netUsage.summary({ hour: true });
    if (s) net = { state: s.state, rx_rate: s.rx_rate, tx_rate: s.tx_rate, hour: s.hour || null, top: (s.top || []).slice(0, 3) };
  } catch {
    net = null;
  }
  return {
    v: 1,
    app_version: app.getVersion(),
    name: os.hostname(),
    generated_at: new Date().toISOString(),
    alert_threshold: cfg.alert_threshold,
    subscription_regime: cfg.subscription_regime,
    providers: ((latest && latest.providers) || []).map((p) => ({
      id: p.id,
      display_name: p.display_name,
      plan: p.plan || null,
      status: { state: (p.status && p.status.state) || "unknown", hint: (p.status && (p.status.hint || p.status.message)) || null },
      fetched_at: p.fetched_at || null,
      account: typeof p.account === "string" ? p.account : null,
      account_id: p.account_id || null,
      cache_scope: p.cache_scope || null,
      subscription_regime: p.subscription_regime || cfg.subscription_regime,
      shared_weekly: p.shared_weekly || null,
      pool_reader: p.pool_reader || null,
      accounts: Array.isArray(p.accounts)
        ? p.accounts.filter((item) => item && typeof item.id === "string" && typeof item.label === "string").map((item) => ({ id: item.id, label: item.label, active: !!item.active }))
        : [],
      windows: (p.windows || []).map((w) => ({
        kind: w.kind,
        label: w.label,
        used_pct: Number.isFinite(w.used_pct) ? w.used_pct : null,
        resets_at: w.resets_at || null,
        forecast_at: w.forecast_at || null,
        burn_per_hour: Number.isFinite(w.burn_per_hour) ? w.burn_per_hour : null,
      })),
    })),
    system: latestSystem
      ? { cpu: latestSystem.cpu, mem: latestSystem.mem, gpu: latestSystem.gpuPresent ? latestSystem.gpu : null, disk: latestSystem.disk, disk_rate: latestSystem.diskRate, space: latestSystem.space }
      : null,
    network: net,
  };
}

async function runUpdateCheck() {
  ignoreFlyoutBlur = true;
  try {
    return await updater.checkNow();
  } finally {
    setTimeout(() => {
      ignoreFlyoutBlur = false;
    }, 300);
  }
}

function startUpdater() {
  updater.start({
    getConfig: () => cfg,
    saveConfig: () => config.save(cfg),
    onState: sendUpdateState,
    // Restart for an update only while nobody is dragging a widget or working in Network usage.
    canRestart: () => !dragState && !netUsage.isWindowFocused() && !(settingsWin && !settingsWin.isDestroyed() && settingsWin.isFocused()),
    isQuiet: () => config.inQuietHours(cfg),
    beforeRestart: () => {
      app.isQuitting = true;
    },
    dialogParent: () => (flyout && !flyout.isDestroyed() && flyout.isVisible() ? flyout : null),
  });
}

// Floating widgets keep their saved coordinates; after a monitor is unplugged those can lie
// off every screen, so pull them back onto the nearest display.
function reclampWidgets() {
  if (!cfg) return;
  if (chips && !chips.isDestroyed()) {
    if (cfg.chips_docked) placeChipsDocked();
    else if (!cfg.chips_hidden) placeChipsFloating();
  }
  if (flyout && !flyout.isDestroyed() && (flyout.isVisible() || cfg.flyout_docked)) placeFlyoutRight();
}

function popupAppMenu() {
  ignoreFlyoutBlur = true;
  const menu = buildMenu();
  const done = () => {
    setTimeout(() => {
      ignoreFlyoutBlur = false;
    }, 200);
  };
  if (tray && !tray.isDestroyed()) {
    tray.popUpContextMenu(menu);
    done();
    return;
  }
  menu.popup({ callback: done });
}

function createWindows() {
  createChips();
  if (flyoutStaysOpen()) showFlyout();
}

function createFlyout() {
  flyout = createWindow({
    width: 580,
    height: 280,
    focusable: true,
    hasShadow: false,
  });
  placeFlyoutRight(chips && !chips.isDestroyed() ? chips.getBounds() : screen.getPrimaryDisplay().workArea);
  flyout.loadFile(ui("flyout.html"));
  flyout.setAlwaysOnTop(true, cfg.flyout_docked || cfg.flyout_pinned ? "pop-up-menu" : "floating");
  flyout.on("blur", () => {
    if (ignoreFlyoutBlur || (cfg && cfg.flyout_docked) || pairingActive()) return;
    setTimeout(() => {
      if (ignoreFlyoutBlur || (cfg && cfg.flyout_docked) || pairingActive()) return;
      if (flyout && flyout.isFocused()) return;
      hideFlyout(true);
    }, 180);
  });
  flyout.on("moved", () => {
    if (placingFlyout || dragState) return;
    if (!cfg.flyout_docked) persistFlyoutPosition();
  });
  flyout.on("close", (e) => {
    if (app.isQuitting) return;
    e.preventDefault();
    hideFlyout(true);
  });
  flyout.on("closed", () => {
    flyout = null;
  });
  flyout.on("session-end", persistOnce);
  const win = flyout;
  win.webContents.on("did-finish-load", () => {
    sendFlyoutState();
    win.webContents.send("usage://update", updater.getState());
    win.webContents.send("usage://prefs", prefs());
    if (latest) win.webContents.send("usage://snapshot", latest);
    if (latestSessions) win.webContents.send("usage://sessions", latestSessions);
    broadcastNet();
    sendPairing();
    refreshFileCounts();
  });
  win.webContents.on("render-process-gone", () => {
    if (!win.isDestroyed()) win.webContents.reload();
  });
}

function createChips() {
  const win = createWindow({
    width: 340,
    height: 48,
    focusable: false,
    hasShadow: false,
  });
  chips = win;
  win.loadFile(ui("chips.html"));
  win.setAlwaysOnTop(true, cfg.chips_docked ? "screen-saver" : "pop-up-menu", 1);
  win.once("ready-to-show", () => {
    if (cfg.chips_hidden || chips !== win) return;
    placeChips();
    keepWidgetOnTop(win, cfg.chips_docked);
  });
  win.on("moved", () => {
    if (placingChips || dragState) return;
    if (!cfg.chips_docked) persistChipsPosition();
  });
  win.webContents.on("did-finish-load", () => {
    win.webContents.send("usage://chips-docked", !!cfg.chips_docked);
    win.webContents.send("usage://chips-popped", chipsPopped);
    win.webContents.send("usage://chips-fill", chipsFill);
    win.webContents.send("usage://prefs", prefs());
    if (latest) win.webContents.send("usage://snapshot", latest);
    if (latestSystem) win.webContents.send("usage://system", latestSystem);
    if (latestSessions) win.webContents.send("usage://sessions", latestSessions);
  });
  win.webContents.on("render-process-gone", () => {
    try {
      sendChipsLoading();
      win.webContents.reload();
    } catch {
      /* ignore */
    }
  });
  win.on("closed", () => {
    if (chips === win) chips = null;
    // Windows destroys the strip together with the taskbar that owns it (for example when
    // Explorer restarts), so bring it back unless the app is quitting.
    if (!app.isQuitting) {
      setTimeout(() => {
        if (!chips && !app.isQuitting) createChips();
      }, 1500);
    }
  });
  if (process.platform === "win32") {
    const pin = () => {
      setTimeout(() => {
        if (dragState || !cfg || cfg.chips_hidden) return;
        keepWidgetOnTop(chips, cfg.chips_docked);
      }, 30);
    };
    try {
      win.hookWindowMessage(0x0006, pin);
      win.hookWindowMessage(0x001c, pin);
    } catch {
      /* ignore */
    }
  }
}

function wireIpc() {
  // Changes with effects beyond the widgets (network port, updates, typing into terminals) come only from the flyout.
  const fromFlyout = (e) => !!(flyout && !flyout.isDestroyed() && e.sender === flyout.webContents);
  ipcMain.on("usage://refresh", refreshNow);
  ipcMain.on("usage://drag-begin", (e, sx, sy) => {
    if (!Number.isFinite(sx) || !Number.isFinite(sy)) return;
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || (win !== chips && win !== flyout)) return;
    const [x, y] = win.getPosition();
    dragState = { win, originX: x, originY: y, sx, sy };
  });
  ipcMain.on("usage://drag-to", (e, sx, sy) => {
    if (!dragState || dragState.win.isDestroyed()) return;
    if (!Number.isFinite(sx) || !Number.isFinite(sy) || e.sender !== dragState.win.webContents) return;
    const x = dragState.originX + (sx - dragState.sx);
    const y = dragState.originY + (sy - dragState.sy);
    placingFlyout = placingChips = true;
    dragState.win.setPosition(Math.round(x), Math.round(y));
    placingFlyout = placingChips = false;
  });
  ipcMain.on("usage://drag-end", () => finishDrag());
  ipcMain.on("usage://flyout-hide", () => hideFlyout(true));
  ipcMain.on("usage://flyout-toggle", (event, target) => {
    if (flyout && flyout.isVisible() && !flyoutStaysOpen()) return hideFlyout(true);
    showFlyout();
    if (!chips || event?.sender !== chips.webContents || !flyout) return;
    if (target !== "sessions" && target !== "x_subscription" && !PROVIDERS.some((p) => p.id === target)) return;
    const win = flyout;
    const focus = () => {
      if (!win.isDestroyed() && win.isVisible()) win.webContents.send("usage://focus-card", target);
    };
    if (win.webContents.isLoading()) win.webContents.once("did-finish-load", focus);
    else focus();
  });
  ipcMain.on("usage://flyout-toggle-pin", () => setFlyoutPinned(!cfg.flyout_pinned));
  ipcMain.on("usage://flyout-toggle-dock", () => setFlyoutDocked(!cfg.flyout_docked));
  ipcMain.handle("usage://get-flyout-state", () => ({
    docked: !!(cfg && cfg.flyout_docked),
    pinned: !!(cfg && cfg.flyout_pinned),
    canDock: IS_WINDOWS,
  }));
  ipcMain.on("usage://flyout-resize", (_e, h, w) => {
    if (!flyout || !Number.isFinite(h) || !Number.isFinite(w)) return;
    flyoutWidth = w;
    placeFlyoutRight(undefined, w);
  });
  ipcMain.on("usage://tray-menu", () => popupAppMenu());
  ipcMain.on("usage://open-network", () => netUsage.openWindow());
  ipcMain.on("usage://open-usage", (_e, id) => {
    if (Object.hasOwn(USAGE_URLS, id)) {
      const url = id === "x_subscription" && latest?.providers.find((p) => p.id === id)?.pool_reader === "cursor" ? USAGE_URLS.cursor : USAGE_URLS[id];
      shell.openExternal(url).catch((err) => console.error("open usage failed", err.message));
    }
  });
  ipcMain.on("usage://chips-resize", (_e, w, h) => {
    if (!chips || chips.isDestroyed() || !Number.isFinite(w) || !Number.isFinite(h)) return;
    const width = Math.max(96, Math.min(720, Math.round(w)));
    const height = Math.max(24, Math.min(120, Math.round(h)));
    const [cw, ch] = chips.getSize();
    if (Math.abs(cw - width) < 2 && Math.abs(ch - height) < 2) return;
    const [cx, cy] = chips.getPosition();
    setSizeKeepPos(chips, width, height);
    if (cfg.chips_docked && !cfg.chips_hidden && !dragState) {
      const layout = taskbarLayout.loadLayout();
      const tray = layout && layout.tray;
      const horizontal = !tray || tray.w >= tray.h;
      placingChips = true;
      if (horizontal) chips.setPosition(cx + cw - width, cy);
      else chips.setPosition(cx, cy + ch - height);
      placingChips = false;
      placeChipsDocked();
    } else if (!cfg.chips_docked && !cfg.chips_hidden && !dragState) {
      placeChipsFloating();
    }
  });
  ipcMain.handle("usage://get-chips-docked", () => !!cfg.chips_docked);
  ipcMain.handle("usage://get-sessions", () => latestSessions || {
    auto_resume: cfg.auto_resume === true, can_resume: process.platform === "win32", sessions: [], recent: [],
  });
  ipcMain.on("usage://set-auto-resume", (e, enabled) => {
    if (fromFlyout(e)) setAutoResume(enabled);
  });
  // Starts a program in a terminal, so only the panel's own page may ask for it.
  ipcMain.handle("usage://resume-session", (e, key) => (fromFlyout(e) ? resumeSession(key) : { ok: false, error: "Not allowed" }));
  ipcMain.handle("usage://get-update", () => updater.getState());
  ipcMain.handle("usage://get-prefs", () => prefs());
  ipcMain.on("usage://open-settings", () => openSettings());
  ipcMain.on("usage://open-insights", (_e, tab) => insightsWindow.open(tab === "battery" ? tab : undefined));
  ipcMain.on("usage://open-files", (e, key) => {
    if (!fromFlyout(e) || (key != null && (typeof key !== "string" || key.length > 200))) return;
    filesWindow.open(key || undefined);
  });
  ipcMain.handle("usage://get-battery", (event) => event.sender === chips?.webContents ? { latest: batteryHistory?.latest } : batteryView());
  ipcMain.on("usage://open-battery", () => {
    showFlyout();
    const win = flyout;
    const focus = () => { if (!win.isDestroyed()) win.webContents.send("usage://focus-battery"); };
    if (win.webContents.isLoading()) win.webContents.once("did-finish-load", focus);
    else focus();
  });
  // Pairing opens a port on the network, so only the flyout's own button can start it.
  ipcMain.handle("usage://pair-phone", (e) => (fromFlyout(e) ? beginPairing() : null));
  ipcMain.handle("usage://pair-cancel", (e) => {
    if (!fromFlyout(e)) return null;
    if (phone) phone.cancelPairing();
    return phone ? withQr(phone.status()) : null;
  });
  ipcMain.handle("usage://get-pairing", (e) => (fromFlyout(e) && phone ? withQr(phone.status()) : null));
  const fromSettings = (e) => !!(settingsWin && !settingsWin.isDestroyed() && e.sender === settingsWin.webContents);
  ipcMain.handle("settings:get", (e) => (fromSettings(e) ? settingsView() : null));
  ipcMain.handle("settings:set", (e, patch) => (fromSettings(e) ? changeSettings(patch) : null));
  ipcMain.handle("settings:recent-clear", (e) => (fromSettings(e) ? clearRecent() : null));
  ipcMain.handle("settings:phone", (e, op, arg) => {
    if (!fromSettings(e) || !phone) return null;
    if (op === "pair") beginPairing();
    else if (op === "cancel") phone.cancelPairing();
    else if (op === "remove" && typeof arg === "string") phone.removeDevice(arg);
    else if (op === "unlink" && typeof arg === "string") phone.setDirect(arg, false);
    return settingsView();
  });
  ipcMain.handle("settings:account-keep", async (e, provider) => {
    if (!fromSettings(e)) return null;
    if (!providerOn(provider)) return { ok: false, message: "Enable this tool in Settings first." };
    const result = await accounts.keep(typeof provider === "string" ? provider : "");
    if (result.ok && latest) {
      latest = present(latest);
      broadcast(latest);
    }
    sendSettings();
    return { ...result, view: settingsView() };
  });
  ipcMain.handle("settings:account-forget", (e, provider, accountId) => {
    if (!fromSettings(e)) return null;
    return forgetAccount(provider, typeof accountId === "string" ? accountId : "");
  });
  // The panel's account menu: the same switch Settings offers, from the flyout's own page only.
  ipcMain.handle("usage://account", (e, provider, accountId) => {
    if (!fromFlyout(e)) return null;
    return beginAccountSwitch(provider, typeof accountId === "string" && accountId ? accountId : null);
  });
  ipcMain.handle("settings:account", (e, provider, accountId) => {
    if (!fromSettings(e)) return null;
    return beginAccountSwitch(provider, typeof accountId === "string" && accountId ? accountId : null);
  });
  ipcMain.on("settings:check-updates", (e) => {
    if (fromSettings(e)) runUpdateCheck();
  });
  ipcMain.on("settings:open-network", (e) => {
    if (fromSettings(e)) netUsage.openWindow();
  });
  ipcMain.on("settings:open-logs", (e) => {
    if (fromSettings(e)) shell.openPath(path.dirname(log.logFile())).catch(() => {});
  });
  ipcMain.on("usage://update-action", (e) => {
    if (!fromFlyout(e)) return;
    ignoreFlyoutBlur = true;
    // The check's result dialog belongs to the flyout; keep it open until the dialog closes.
    Promise.resolve(updater.action()).catch(() => {}).finally(() => setTimeout(() => {
      ignoreFlyoutBlur = false;
    }, 300));
  });
}

app.setName("Usage Monitor");
app.on("web-contents-created", (_event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event) => event.preventDefault());
  contents.on("will-attach-webview", (event) => event.preventDefault());
});
process.on("SIGHUP", () => {});
process.on("SIGINT", () => {});
// The windows are small and mostly text. Software rendering keeps the GPU process about 50 MB
// smaller and used less CPU in a 30-second comparison with a transparent chips-like window.
app.disableHardwareAcceleration();
if (process.platform === "win32") {
  app.setAppUserModelId("Shivam.UsageMonitor");
  app.commandLine.appendSwitch("wm-window-animations-disabled");
  app.commandLine.appendSwitch("disable-renderer-backgrounding");
  app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
  app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
}
require("./chromium").applySwitches(app.commandLine);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  log.install();
  // `--network` (e.g. from a shortcut) opens the Network usage window instead of the flyout.
  app.on("second-instance", (_event, argv) => {
    if (argv.includes("--network")) netUsage.openWindow();
    else showFlyout();
  });
  app.whenReady().then(() => {
    // macOS needs an Edit menu for copy/paste shortcuts; elsewhere the widgets have no menu bar.
    Menu.setApplicationMenu(
      process.platform === "darwin" ? Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }]) : null
    );
    if (process.platform === "darwin" && app.dock) app.dock.hide();
    cfg = config.ensure();
    // A smoke run changes nothing outside its throwaway profile: no folder menu, autostart or updates.
    if (IS_WINDOWS && !SMOKE_REPORT) {
      // In the background once startup has settled; registering can take minutes.
      setTimeout(() => {
        folderMenu.install({ icon: app.isPackaged ? `${process.execPath},0` : path.join(__dirname, "ui", "icon.ico") })
          .then((menu) => {
            if (menu.needsAdmin) {
              log.info("folder menu waiting for administrator approval:", menu.error || "");
              if (menu.notify && Notification.isSupported()) {
                new Notification({
                  title: "Open in terminal (godmode)",
                  body: "Allow the administrator prompt to add it to the main right-click menu.",
                  silent: true,
                }).show();
              }
            } else if (menu.classic) {
              log.info("folder menu is under Show more options:", menu.error || "the main Windows 11 menu was not installed");
              if (menu.notify && Notification.isSupported()) {
                new Notification({
                  title: "Open in terminal (godmode)",
                  body: "The main right-click menu could not be installed. The item is under Show more options for now.",
                  silent: true,
                }).show();
              }
            } else if (menu.skipped) log.info("folder menu not installed:", menu.error);
            else if (!menu.ok) log.error("folder menu", menu.error || "failed");
          })
          .catch((err) => log.error("folder menu", err));
      }, 20000);
    }
    if (!SMOKE_REPORT) cfg.autostart = autostart.apply(cfg.autostart !== false);
    config.save(cfg);
    applyTheme();
    insights = new Insights();
    batteryHistory = new batteryUsage.BatteryHistory();
    insightsWindow.init({ cfg, insights, providerOn, historyFile: path.join(cacheDir(), "token-history.json"), battery: batteryHistory, snapshot: () => latest, network: () => netUsage.summary(),
      sessions: () => latestSessions, resume: resumeSession,
      save: () => { const saved = config.save(cfg); applyTheme(); broadcastPrefs(); sendSettings(); if (latest) broadcast(latest); return saved; },
      refresh: refreshNow, openNetwork: () => netUsage.openWindow(), openSettings,
      // The combined X Subscription signs in through whichever tool reads its shared pool.
      login: (id) => beginAccountSwitch(id === "x_subscription" ? (latest?.providers.find((p) => p.id === id)?.pool_reader || "grok") : id) });
    nativeTheme.on("updated", () => broadcastPrefs());
    try {
      netUsage.init({
        cfg,
        onTraffic: (sample) => {
          insights.traffic(sample);
          const crossing = insights.budgetCrossing(cfg.alert_threshold);
          if (crossing) {
            const muted = config.inQuietHours(cfg) || insights.isSnoozed();
            insights.event("Network budget warning", "Captured traffic reached the configured billing-cycle warning level.", muted ? "suppressed" : require("electron").Notification.isSupported() ? "requested" : "unsupported");
            if (!muted && require("electron").Notification.isSupported()) new (require("electron").Notification)({ title: "Network budget warning", body: "Captured traffic reached your warning level. Open Insights to review.", silent: true }).show();
          }
        },
        onEvent: (title, body) => {
          const muted = config.inQuietHours(cfg) || insights.isSnoozed();
          insights.event(title, body, muted ? "suppressed" : require("electron").Notification.isSupported() ? "requested" : "unsupported"); return !muted;
        },
        save: () => saveSoon(),
        setAutostart: (enabled) => {
          cfg.autostart = autostart.apply(enabled);
          config.save(cfg);
          refreshTrayMenu();
          sendSettings();
        },
      });
      if (process.argv.includes("--network")) netUsage.openWindow();
    } catch (err) {
      console.error("network monitor unavailable", err.message);
    }

    history = new History();
    sessionLog = createSessionLog({ file: path.join(cacheDir(), "recent-sessions.json") });
    // Session files read transcripts too, in a utility process that ends 90 s after the last scan.
    // Each scan saves its parse state, so a quit while that process runs loses nothing.
    const filesScans = createOffload(path.join(__dirname, "session-files.js"), {
      inline: { createSessionFiles }, factory: "createSessionFiles",
      options: { cacheFile: path.join(cacheDir(), "session-files.json") }, idleMs: 90_000, name: "session files",
    });
    sessionFiles = {
      scan: (opts) => filesScans.call("scan", { ...opts, enabled: { ...cfg.providers_enabled } }).then((result) => {
        filesScans.call("flush").catch(() => {});
        return result;
      }),
      flush: () => filesScans.stop(),
    };
    filesWindow.init({ scanner: sessionFiles, providerOn, running: () => (latestSessions?.sessions || []).map((s) => s.key), prefs });
    phone = new PhoneLink({
      getConfig: () => cfg,
      saveConfig: () => config.save(cfg),
      payload: phonePayload,
      tokens: phoneTokens,
      onChange: () => {
        sendSettings();
        sendPairing();
      },
      onAccount: askAccountSwitch,
      onLink: askDirectReading,
    });
    phone.apply();

    // Handlers first: a renderer that loads (or reloads after a crash) quickly must not invoke one that is not there yet.
    wireIpc();
    createWindows();
    createTray();
    if (SMOKE_REPORT) smoke.run();
    else startUpdater();
    batteryPoll = batteryUsage.start(batteryHistory, (latest) => {
      if (chips && !chips.isDestroyed()) chips.webContents.send("usage://battery", { latest });
      if (flyout && !flyout.isDestroyed()) flyout.webContents.send("usage://battery", batteryView());
    });
    powerMonitor.on("suspend", () => batteryPoll.setPaused(true));
    powerMonitor.on("resume", () => batteryPoll.setPaused(false));
    for (const event of ["on-ac", "on-battery"]) powerMonitor.on(event, () => batteryPoll.refresh());
    systemPoll = systemUsage.start((snapshot) => {
      latestSystem = snapshot;
      if (chips && !chips.isDestroyed()) chips.webContents.send("usage://system", snapshot);
    });

    let metricsTimer = null;
    const displaysChanged = () => {
      clearTimeout(metricsTimer);
      metricsTimer = setTimeout(() => {
        taskbarLayout.invalidate();
        reclampWidgets();
      }, 300);
    };
    screen.on("display-metrics-changed", displaysChanged);
    screen.on("display-removed", displaysChanged);
    screen.on("display-added", displaysChanged);

    if (!latest) sendChipsLoading();
    // Saved sign-ins are encrypted with the OS keychain when Electron can reach it. A smoke run
    // leaves the keychain of macOS and Linux alone: it is outside the throwaway profile, and the
    // dialog it can raise there would stop a run that nobody is watching.
    try {
      const keychain = !(SMOKE_REPORT && process.platform !== "win32");
      const canEncrypt = keychain && !!(safeStorage && typeof safeStorage.isEncryptionAvailable === "function" && safeStorage.isEncryptionAvailable());
      const { readGenericCredential, writeGenericCredential } = require("./wincred");
      accountVault.init({
        ...(canEncrypt ? { available: true, encrypt: (text) => safeStorage.encryptString(text), decrypt: (buf) => safeStorage.decryptString(buf) } : { available: false }),
        readCredential: readGenericCredential,
        writeCredential: writeGenericCredential,
      });
    } catch (err) {
      log.error("account vault", err && err.message ? err.message : err);
      accountVault.init({ available: false });
    }
    refreshAccounts();
    poll = poller.start(cfg, (snap) => {
      const identified = present(snap);
      history.record(identified);
      insights.record(identified);
      const snapshot = history.annotate(identified);
      latest = snapshot;
      broadcast(snapshot);
      alerts.evaluate(snapshot, {
        notifyOnLimit: cfg.notify_on_limit_reached,
        threshold: cfg.alert_threshold,
        forecastAlerts: cfg.forecast_alerts,
        quiet: config.inQuietHours(cfg) || insights.isSnoozed(),
        onEvent: (title, body, delivery, provider) => insights.event(title, body, delivery, provider),
        onClick: () => showFlyout(),
      });
    }, (partial) => broadcast(present(partial)));
    sessionWatch = sessions.start({ getConfig: () => cfg, snapshot: () => latest, onChange: broadcastSessions, onResume: sessionResumed, sessionLog });

    setInterval(() => {
      if (!latest) return;
      const { snapshot, changed } = applyLocalResets(latest);
      if (!changed) return;
      latest = snapshot;
      broadcast(snapshot);
      if (poll) poll.refresh();
    }, 1000);

    setInterval(() => {
      if (dragState || screenLocked) return;
      recoverChipsIfNeeded();
    }, 800);
    setInterval(refreshAccounts, 60_000);
    // Daily token totals are saved before the tools delete their logs. The start-up work goes first.
    if (!SMOKE_REPORT) {
      setTimeout(() => insightsWindow.recordHistory(), 3 * 60_000);
      setInterval(() => insightsWindow.recordHistory(), 3600_000);
    }
    if (process.platform === "linux") setInterval(refreshTrayMenu, 3000);
    setInterval(broadcastNet, 1000);
    watchActivity();
    setInterval(() => {
      if (dragState || screenLocked) return;
      if (chips && !cfg.chips_hidden && !chips.isDestroyed() && cfg.chips_docked) {
        placeChipsDocked();
      }
    }, 8000);
    if (taskbarLayout.watchTaskbar) {
      let taskbarHideTimer = null;
      taskbarLayout.watchTaskbar((shown) => {
        if (shown) {
          if (taskbarHideTimer) clearTimeout(taskbarHideTimer);
          taskbarHideTimer = null;
          noteTaskbarShown(true);
          return;
        }
        if (taskbarHideTimer) return;
        // A short delay ignores the taskbar's slide. It has to stay away before the strip hides.
        taskbarHideTimer = setTimeout(() => {
          taskbarHideTimer = null;
          noteTaskbarShown(false);
        }, 300);
      });
    }
  });
}

app.on("window-all-closed", (e) => {
  e.preventDefault();
});

function persistAll() {
  clearTimeout(saveTimer);
  if (cfg) {
    try { config.save(cfg); } catch (err) { console.error("config write failed", err.message); }
  }
  if (poll) poll.stop();
  if (history) history.flush();
  if (sessionWatch) sessionWatch.stop();
  if (sessionLog) sessionLog.flush();
  if (sessionFiles) sessionFiles.flush();
  if (insights) insights.save(true);
  if (phone) phone.stop();
  updater.stop();
  if (batteryPoll) batteryPoll.stop();
  if (batteryHistory) batteryHistory.flush();
  if (systemPoll) systemPoll.stop();
  netUsage.shutdown();
  if (taskbarLayout.stopTaskbarWatch) taskbarLayout.stopTaskbarWatch();
  // Last: the sampler, the sessions and the taskbar above all use the Windows helper.
  winhelper.stop();
  if (tray && !tray.isDestroyed()) tray.destroy();
}

let persisted = false;
function persistOnce() {
  app.isQuitting = true;
  if (persisted) return;
  persisted = true;
  persistAll();
}

app.on("before-quit", persistOnce);
