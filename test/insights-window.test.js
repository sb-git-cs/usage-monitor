const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { displayPrefs } = require("../src/insights");
const os = require("node:os");
const { load } = require("./helpers");

test("battery exports and clearing use separate history and reject unrelated renderers", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "um-battery-export-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const handles = {};
  let win;
  let output = path.join(dir, "export.json");
  class Window {
    constructor() { win = this; this.webContents = { setWindowOpenHandler() {}, on() {}, send() {} }; }
    isDestroyed() { return false; }
    setMenuBarVisibility() {} loadFile() {} on() {}
  }
  const { Insights } = require("../src/insights");
  const { BatteryHistory } = require("../src/battery");
  const battery = new BatteryHistory({ file: path.join(dir, "battery.json") });
  battery.record({ hasBattery: true, percent: 60, isCharging: false, acConnected: false });
  const quota = new Insights({ file: path.join(dir, "quota.json") });
  quota.record({ providers: [{ id: "codex", status: { state: "ok" }, windows: [{ kind: "five_hour", used_pct: 30 }] }] });
  quota.save(true);
  const before = fs.readFileSync(quota.file, "utf8");
  const module = load("src/insights-window.js", {
    electron: { app: { getVersion: () => "test", getPath: () => dir }, BrowserWindow: Window,
      ipcMain: { handle: (name, fn) => { handles[name] = fn; } }, nativeTheme: { shouldUseDarkColors: true },
      dialog: { showSaveDialog: async () => ({ filePath: output }) } },
    "./tokens": { scanTokens: () => null }, "./burn": { analyzeBurn: () => [], computeHealth: () => ({}) },
  });
  module.init({ cfg: { display: displayPrefs() }, insights: quota, battery }); module.open("battery");
  const own = { sender: win.webContents }, other = { sender: {} };
  assert.equal(await handles["insights:action"](other, "clear-battery"), null);
  assert.equal(battery.points.length, 1);
  await handles["insights:export"](own, "json", 7);
  const exported = JSON.parse(fs.readFileSync(output, "utf8"));
  assert.equal(exported.unit, "quota_percent_used"); assert.equal(exported.battery.points.length, 1);
  output = path.join(dir, "battery.csv");
  await handles["insights:export"](own, "battery-csv", 7);
  assert.match(fs.readFileSync(output, "utf8"), /timestamp,percent,state/);
  output = path.join(dir, "report.md");
  await handles["insights:export"](own, "report", 7);
  assert.match(fs.readFileSync(output, "utf8"), /## Battery/);
  assert.deepEqual(await handles["insights:action"](own, "clear-battery"), { ok: true });
  assert.equal(battery.points.length, 0);
  assert.equal(fs.readFileSync(quota.file, "utf8"), before);
});
test("Insights IPC only accepts its own renderer and support reports omit sensitive fields", async () => {
  const handles = {};
  let win;
  let retries = 0;
  class Window {
    constructor() { win = this; this.webContents = { setWindowOpenHandler() {}, on() {} }; }
    isDestroyed() { return false; }
    setMenuBarVisibility() {} loadFile() {} on() {} show() {} focus() {}
  }
  const module = { exports: {} };
  const electron = { BrowserWindow: Window, app: { getVersion: () => "1.5.0", getPath: () => "." }, ipcMain: { handle: (name, fn) => { handles[name] = fn; } }, nativeTheme: { shouldUseDarkColors: true }, dialog: { showSaveDialog: async () => ({ canceled: true }) } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../src/insights-window.js"), "utf8"), {
    module, __dirname: path.join(__dirname, "../src"), process,
    require: (id) => id === "electron" ? electron : id === "./insights" ? { displayPrefs } : id === "./tokens" ? require("../src/tokens") : require(id),
  });
  module.exports.init({ cfg: { display: displayPrefs() }, insights: { data: { events: [], snoozeUntil: 0, lastSuccess: {} }, report: () => [], budgetView: () => ({}), error: false },
    snapshot: () => ({ providers: [{ id: "claude", account: "private@example.com", access_token: "secret", status: { state: "fetch_failed", message: "sensitive error" } }] }),
    network: () => ({ state: "error", message: "private path" }), refresh: () => { retries++; } });
  module.exports.open();
  const other = { sender: {} };
  assert.equal(handles["insights:get"](other), null);
  assert.equal(await handles["insights:action"](other, "retry"), null);
  assert.equal(await handles["insights:export"](other, "diagnostics"), null);
  assert.equal(retries, 0);
  const own = { sender: win.webContents };
  const report = (await handles["insights:get"](own, 7, "diagnostics")).diagnostics;
  assert.equal(report.providers[0].state, "fetch_failed");
  assert.doesNotMatch(JSON.stringify(report), /private|secret|sensitive|account|token/);
  await handles["insights:action"](own, "retry"); assert.equal(retries, 1);
});

test("Insights lists closed sessions and forwards Resume only from its own renderer", async () => {
  const handles = {};
  let win;
  const resumed = [];
  class Window {
    constructor() { win = this; this.webContents = { setWindowOpenHandler() {}, on() {} }; }
    isDestroyed() { return false; }
    setMenuBarVisibility() {} loadFile() {} on() {} show() {} focus() {}
  }
  const electron = { BrowserWindow: Window, app: { getVersion: () => "1.5.0", getPath: () => "." }, ipcMain: { handle: (name, fn) => { handles[name] = fn; } }, nativeTheme: { shouldUseDarkColors: true }, dialog: {} };
  const closed = { key: "claude:abc", tool: "claude", cli: "claude", label: "Claude Code", name: "<img src=x onerror=1>", cwd: "D:\\work", id: "abc",
    started: "2026-10-30T08:00:00.000Z", last_active: "2026-10-30T09:00:00.000Z", closed_at: "2026-10-30T09:05:00.000Z", godmode: true, can_resume: true, reason: null, pid: 42, secret: "x" };
  const start = (sessions) => {
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../src/insights-window.js"), "utf8"), {
      module, __dirname: path.join(__dirname, "../src"), process,
      require: (id) => id === "electron" ? electron : id === "./insights" ? { displayPrefs } : id === "./tokens" ? { scanTokens: () => null } : require(id),
    });
    module.exports.init({ cfg: { display: displayPrefs() }, insights: { data: { events: [], snoozeUntil: 0, lastSuccess: {} }, report: () => [], budgetView: () => ({}), error: false },
      sessions, resume: (key) => { resumed.push(key); return { ok: true, message: "Opening" }; }, save: () => true });
    module.exports.open();
    return { own: { sender: win.webContents }, other: { sender: {} } };
  };
  const { own, other } = start(() => ({ sessions: [], recent: [closed] }));
  const view = await handles["insights:get"](own, 7);
  // The page runs in its own realm, so compare plain data.
  assert.deepEqual(JSON.parse(JSON.stringify(view.recent_sessions)), [{ key: "claude:abc", tool: "claude", cli: "claude", label: "Claude Code", name: "<img src=x onerror=1>", cwd: "D:\\work", id: "abc",
    started: closed.started, last_active: closed.last_active, closed_at: closed.closed_at, godmode: true, can_resume: true, reason: null }], "only the displayed fields are sent");
  assert.deepEqual(await handles["insights:action"](own, "resume", "claude:abc"), { ok: true, message: "Opening" });
  assert.equal(await handles["insights:action"](other, "resume", "claude:abc"), null);
  for (const value of [undefined, null, 5, { key: "claude:abc" }]) await handles["insights:action"](own, "resume", value);
  assert.deepEqual(resumed, ["claude:abc"], "a value that is not a string never reaches the launcher");
  const idle = start(() => null);
  assert.equal((await handles["insights:get"](idle.own, 7)).recent_sessions.length, 0, "no watcher view means no rows");
  const broken = start(() => { throw new Error("gone"); });
  assert.equal((await handles["insights:get"](broken.own, 7)).recent_sessions.length, 0, "a failing watcher does not break the page");
});

test("Insights skips transcript scans for device tabs and discards a scan from before a provider change", async () => {
  const scans = [];
  let resolveFirst;
  const slow = new Promise((resolve) => { resolveFirst = resolve; });
  const module = load("src/insights-window.js", {
    electron: { app: { getVersion: () => "test" }, ipcMain: { handle() {} }, nativeTheme: {} },
    "./tokens": { scanTokens({ enabled }) {
      scans.push(enabled);
      return scans.length === 1 ? slow : { summary: { total: 8 }, by_model: [{ provider: "claude" }] };
    } },
  }, ["view"]);
  const cfg = { providers_enabled: {} };
  const events = [{ title: "Usage Monitor — Codex", at: Date.now() }, { title: "Other", at: Date.now(), provider: "codex" },
    { title: "Last week", at: Date.now() - 8 * 86400000 }];
  module.init({ cfg, insights: { report: () => [], budgetView: () => ({}), data: { events, lastSuccess: {} } } });
  for (const tab of ["battery", "network", "alerts", "diagnostics", "burn"]) await module.view(7, tab);
  assert.equal(scans.length, 0);
  assert.equal((await module.view(7, "alerts")).events.length, 2);
  assert.equal((await module.view(14, "alerts")).events.length, 3);
  const view = module.view(7, "tokens");
  await Promise.resolve();
  assert.equal(scans.length, 1);
  cfg.providers_enabled.codex = false;
  module.providersChanged();
  resolveFirst({ by_model: [{ provider: "codex" }] });
  const fresh = await view;
  assert.deepEqual(fresh.tokens.by_model, [{ provider: "claude" }]);
  const refreshed = await module.view(7, "tokens", fresh.tokenRevision);
  assert.equal(refreshed.tokensUnchanged, true);
  assert.equal(refreshed.tokens, null, "a cached refresh doesn't transfer the table a second time");
  const switched = await module.view(7, "sessions", fresh.tokenRevision);
  assert.equal(switched.tokensUnchanged, false, "a different tab needs its own fields");
  assert.equal(switched.tokens.summary.total, 8);
  assert.deepEqual(scans[1], { codex: false, claude: true, gemini: true });
  assert.deepEqual((await module.view(7, "alerts")).events, []);
  assert.equal((await module.view(7, "overview")).tokens.summary.total, 8);
  assert.equal(scans.length, 2, "the new selection reuses its own scan");
  module.providersChanged();
  assert.equal((await module.view(7, "tokens", fresh.tokenRevision)).tokensUnchanged, false);
  assert.equal(scans.length, 3);
});

test("Insights accepts the automatic text size", async () => {
  const handles = {};
  let win;
  class Window {
    constructor() { win = this; this.webContents = { setWindowOpenHandler() {}, on() {} }; }
    isDestroyed() { return false; }
    setMenuBarVisibility() {} loadFile() {} on() {} show() {} focus() {}
  }
  const module = load("src/insights-window.js", {
    electron: { app: { getVersion: () => "test", getPath: () => "." }, BrowserWindow: Window, ipcMain: { handle: (name, fn) => { handles[name] = fn; } }, nativeTheme: { shouldUseDarkColors: false }, dialog: {} },
    "./tokens": { scanTokens: () => null }, "./burn": { analyzeBurn: () => [], computeHealth: () => ({}) },
  });
  const cfg = { display: displayPrefs({ scale: 130 }) };
  module.init({ cfg, insights: { data: { events: [], snoozeUntil: 0, lastSuccess: {} }, error: false }, save: () => true });
  module.open();
  const own = { sender: win.webContents };
  assert.equal(cfg.display.scale, 130);
  assert.deepEqual(await handles["insights:action"](own, "display", { ...cfg.display, scale: "auto" }), { ok: true });
  assert.equal(cfg.display.scale, "auto");
  await handles["insights:action"](own, "display", { ...cfg.display, scale: 1000 });
  assert.equal(cfg.display.scale, "auto", "an unknown size is the automatic one");
});

test("the report names the requested period and omits the unit when no budget limit is set", () => {
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../src/insights-window.js"), "utf8"), {
    module, __dirname: path.join(__dirname, "../src"), process,
    require: (id) => id === "electron" ? { app: {}, BrowserWindow: class {}, ipcMain: {}, dialog: {}, nativeTheme: {} } : id === "./insights" ? { displayPrefs } : id === "./tokens" ? require("../src/tokens") : require(id),
  });
  const { generateReport } = module.exports;
  const day = generateReport({ days: 1, tokens: null, budget: { used: 4.2e8, limit: 0 } });
  assert.match(day, /Period: 1 day \|/);
  assert.match(day, /0\.42 GB \/ No limit set\n/);
  assert.match(generateReport({ days: 14, tokens: null, budget: { used: 0, limit: 5e9 } }), /Period: 14 days \|[^\n]*\n[\s\S]*0 GB \/ 5\.00 GB/);
  const named = generateReport({ days: 7, burn: [{ provider: "claude", label: "5h", used: 50, burn_rate: 2, safe_rate: 10, hours_to_reset: 3, status: "sustainable" }] });
  assert.match(generateReport({ days: 7, burn: [{ provider: "claude", label: "5h", used: 99.7, burn_rate: 2, status: "critical" }] }), /\(5h\) \| 99% \|/, "not full until it is");
  assert.match(named, /\| Claude Code \(5h\) \| 50% \| 2%\/h \| 10%\/h \| 3h \| On pace \|/);
});

test("the report shows each session's tokens and cost per model, and the totals per model across sessions", () => {
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../src/insights-window.js"), "utf8"), {
    module, __dirname: path.join(__dirname, "../src"), process,
    require: (id) => id === "electron" ? { app: {}, BrowserWindow: class {}, ipcMain: {}, dialog: {}, nativeTheme: {} } : id === "./insights" ? { displayPrefs } : id === "./tokens" ? require("../src/tokens") : require(id),
  });
  const { generateReport } = module.exports;
  const counts = (total, cost, priced = true) => ({ total, input: total, output: 0, cache_read: 0, cache_write: 0, reasoning: 0, turns: 2, cost, priced, unpriced: priced ? 0 : total });
  const report = generateReport({ days: 7, tokens: {
    summary: { ...counts(3000, 1.5, false), cache_efficiency_pct: 0, avg_turn_tokens: 750, sessions: 2, turns: 4 },
    pricing: { checked: "2026-11-17" },
    by_model: [{ ...counts(2000, 1.5), id: "a", provider: "claude", model: "opus-5-5", pct: 67, sessions: 2, avg_session_tokens: 1000, avg_session_cost: 0.75, daily: [] },
      { ...counts(1000, 0, false), id: "b", provider: "claude", model: "mystery", pct: 33, sessions: 1, avg_session_tokens: 1000, avg_session_cost: 0, daily: [] }],
    by_session: [
      { ...counts(2500, 1.25, false), id: "s1", provider: "claude", title: "Fix *checkout* | pay", folder: "shop", agents: 1, first: 0, last: 1000,
        models: [{ ...counts(1500, 1.25), model: "opus-5-5" }, { ...counts(1000, 0, false), model: "mystery" }] },
      { ...counts(500, 0.25), id: "abcdef12", provider: "claude", title: null, folder: "api", agents: 0, first: 0, last: 1000, models: [{ ...counts(500, 0.25), model: "opus-5-5" }] },
    ] } });
  assert.match(report, /API-equivalent cost\*\*: \$1\.50\* over 2 sessions/);
  assert.match(report, /Estimated API cost by company[\s\S]*Anthropic[\s\S]*claude-opus-5-5[\s\S]*\$1\.50/);
  assert.match(report, /## Models across sessions[\s\S]*\| Claude Code \/ opus-5-5 \| 2 \| 2 \| 2,000 \| 67% \| \$1\.50 \| 1,000 \| \$0\.75 \|/);
  assert.match(report, /\| Claude Code \/ mystery \| 1 \|[^\n]*\| — \|/, "a model without a price has no cost, not $0");
  assert.match(report, /\| \*\*All models\*\* \| \*\*2\*\* \|/);
  // A title cannot break the table or add formatting.
  assert.match(report, /## Sessions by model[\s\S]*\| Claude Code · Fix \\\*checkout\\\* \\\| pay \(\+1 sub-agent\) \| shop \|[^\n]*\| opus-5-5 \| 2 \| 1,500 \| \$1\.25 \|/);
  assert.match(report, /\| \| \| \| mystery \| 2 \| 1,000 \| — \|\n\| \| \| \| \*Session total\* \| 2 \| 2,500 \| \$1\.25\* \|/);
  assert.match(report, /\| Claude Code · session abcdef12 \| api \|/);
  assert.match(report, /checked 2026-11-17/);
  const cents = generateReport({ days: 7, tokens: { summary: { ...counts(10, 0.004), cache_efficiency_pct: 0, avg_turn_tokens: 5, sessions: 1 }, by_model: [], by_session: [] } });
  assert.match(cents, /API-equivalent cost\*\*: <\$0\.01 over 1 session, at/);
});
