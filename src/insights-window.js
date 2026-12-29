const { app, BrowserWindow, ipcMain, dialog, nativeTheme } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { displayPrefs } = require("./insights");
const { periodStart } = require(path.join(__dirname, "report-period"));
// The token reports, and the daily totals saved from them.
const tokens = require("./token-history");
const { modelExport } = tokens;
const { PROVIDERS, shownPct } = require(path.join(__dirname, "models"));
const providerByName = new Map(PROVIDERS.map((p) => [p.displayName, p.id]));
providerByName.set("X Subscription", "x_subscription");
// By absolute path, like burn below: some test loaders resolve bare relative paths from their own folder.
const { createOffload } = require(path.join(__dirname, "offload"));
let analyzeBurn = () => [];
let computeHealth = () => ({ score: null, label: "No current readings", grade: null, recommendations: [] });

// Token reports read weeks of transcripts; they run in a utility process that ends a minute after
// the last one, so what they allocate never stays with the main process.
const tokenReports = createOffload(path.join(__dirname, "token-history.js"), { inline: tokens, name: "token report" });

try {
  const burnModule = require(path.join(__dirname, "burn"));
  analyzeBurn = burnModule.analyzeBurn || analyzeBurn;
  computeHealth = burnModule.computeHealth || computeHealth;
} catch {
  try {
    const burnModule = require("./burn");
    analyzeBurn = burnModule.analyzeBurn || analyzeBurn;
    computeHealth = burnModule.computeHealth || computeHealth;
  } catch {}
}

let win = null;
let ctx;
let selection = 0;
function providerOn(id) {
  return ctx.providerOn ? ctx.providerOn(id) : ctx.cfg.providers_enabled?.[id] !== false;
}

// Drops every token report that was read, and the result of one still being read.
function forgetReports() {
  selection++;
  tokenScans.clear();
  comparisons.clear();
  months = null;
  recordedAt = 0;
}

function providersChanged() {
  forgetReports();
  if (tokenReports.running) tokenReports.stop();
  if (win && !win.isDestroyed()) win.webContents.send("insights:providers");
}

function diagnostic() {
  const snapshot = ctx.snapshot ? ctx.snapshot() : null;
  const network = ctx.network ? ctx.network() : null;
  return {
    version: app.getVersion(),
    platform: process.platform,
    recorded_at: new Date().toISOString(),
    storage: ctx.insights.error ? "write_failed" : "ok",
    providers: (snapshot?.providers || []).filter((p) => providerOn(p.id)).map((p) => ({
      id: p.id,
      state: p.status?.state || "unknown",
      last_success: ctx.insights.data.lastSuccess[p.id] || (["ok", "stale"].includes(p.status?.state) ? p.fetched_at || null : null),
    })),
    network: {
      state: network?.state || "unavailable",
      coverage: process.platform === "linux" ? "TCP only; short connections may be missed" : "Captured per-app TCP/UDP; recording gaps and unobserved traffic are excluded",
    },
  };
}

const NAMES = { claude: "Claude Code", codex: "Codex", gemini: "Gemini", grok: "Grok Build", cursor: "Cursor", copilot: "Copilot", windsurf: "Windsurf", kiro: "Kiro", amp: "Amp", opencode: "OpenCode", qwen: "Qwen Code", kimi: "Kimi Code", x_subscription: "X Subscription" };
const number = (n) => (Number(n) || 0).toLocaleString();
const plural = (n, label) => `${number(n)} ${label}${n === 1 ? "" : "s"}`;
// Cost at API list prices; "—" when nothing in the row has a published price, * when part of it has none.
function usd(x) {
  if (!x || !Number.isFinite(x.cost) || !(x.priced || x.cost > 0)) return "—";
  const text = x.cost < 0.01 && x.cost > 0 ? "<$0.01" : `$${x.cost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return x.priced === false ? `${text}*` : text;
}

function changeText(now, before) {
  if (!(before > 0) || !Number.isFinite(now)) return null;
  const pct = Math.round((now - before) / before * 100);
  if (pct > 999) return "up more than 10 times";
  return pct === 0 ? "unchanged" : pct > 0 ? `up ${pct}%` : `down ${-pct}%`;
}
// The picker's periods: a number of days, or a month as "2026-11". Months and anything longer than the
// tools keep their logs come from the saved daily totals.
const LOG_DAYS = 30;
const isMonth = (period) => typeof period === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(period);
const validPeriod = (period) => ([1, 7, 14, LOG_DAYS, 90].includes(period) || isMonth(period) ? period : 7);
const isSaved = (period) => isMonth(period) || period > LOG_DAYS;
const monthName = (month) => new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });

// The period against the one before it, in words for the page and the report. previous: what
// previousTotals or a saved report gave. One with a kind is from saved days: "month", or "finished"
// when today is left out of both sides. The page's language can differ from the system's.
function compare(tokens, previous, locale) {
  if (!tokens?.summary || !previous) return null;
  const finished = previous.kind === "finished", month = isMonth(previous.days);
  if (previous.reason === "started") return { available: false, span: "previous month", text: "Not compared yet: the month has no finished day." };
  const span = !month ? (previous.days === 1 ? "previous 24 hours" : `previous ${previous.days} days`)
    : finished ? new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).formatRange(previous.since, previous.until)
    : new Date(previous.since).toLocaleDateString(locale, { month: "long", year: "numeric" });
  const against = month ? span : `the ${span}`;
  const during = month && finished ? `for ${span}` : `in ${against}`;
  if (!previous.available) {
    const why = { history: "tools delete old logs, so that period may be incomplete.", unsaved: "some of its days were not saved." }[previous.reason] || "some of its logs could not be read.";
    return { available: false, span, text: `Not compared with ${against}: ${why}` };
  }
  const now = previous.compared || tokens.summary, before = previous.summary;
  const cost = changeText(now.cost, before.cost), total = changeText(now.total, before.total);
  const end = finished ? ", not counting today." : ".";
  const text = !before.total ? `No usage recorded ${during}.`
    : cost ? `${cost[0].toUpperCase()}${cost.slice(1)} from ${usd(before)} ${during}${end}`
    : `Tokens ${total} from ${against}${end}`;
  return { available: true, span, against, during, same_time: !previous.kind, finished, since: previous.since, until: previous.until, text, cost, total,
    summary: before, by_provider: previous.by_provider, by_project: previous.by_project };
}

function generateReport(v) {
  const md = (value) => String(value ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]))
    .replace(/[\\`*_{}\[\]()|]/g, "\\$&").replace(/[\r\n]/g, " ");
  const STATUS = { exhausted: "Used up", critical: "Runs out", elevated: "Watch", sustainable: "On pace", cooling: "Falling", idle: "Idle" };
  const gb = (n) => `${((Number(n) || 0) / 1e9).toFixed(2)} GB`;
  const when = (t) => (Number.isFinite(t) ? new Date(t).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—");
  const day = (t) => new Date(t).toLocaleDateString(undefined, { dateStyle: "medium" });
  const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
  const until = (first, last) => (sameDay(first, last) ? new Date(last).toLocaleTimeString(undefined, { timeStyle: "short" }) : when(last));
  const tool = (id) => md(NAMES[id] || id);
  const health = Number.isFinite(v.health?.score) ? `${v.health.label} (${v.health.score}/100)` : "No current readings";
  const sm = v.tokens?.summary?.total ? v.tokens.summary : null;
  const compared = v.comparison?.available ? v.comparison : null;
  const share = (x) => (sm.cost > 0 && x.cost > 0 ? `${(x.cost / sm.cost * 100).toFixed(1)}%` : "—");
  const before = (rows, id) => (compared ? ` ${usd(rows?.[id] || { cost: 0, priced: true })} |` : "");
  const extra = compared ? [` ${compared.span[0].toUpperCase()}${compared.span.slice(1)} |`, "---:|"] : ["", ""];
  const projects = sm ? v.tokens.by_project || [] : [];
  const projectName = (p) => md(p.name || "No folder recorded");
  const add = (rows) => rows.reduce((x, r) => ({ cost: x.cost + (r.cost || 0), total: x.total + r.total, sessions: x.sessions + (r.sessions || 0), priced: x.priced && r.priced !== false }),
    { cost: 0, total: 0, sessions: 0, priced: true });
  const period = v.period ?? v.days ?? 7;
  const lines = [
    "# Usage Monitor report",
    `Generated: ${new Date().toLocaleString()}`,
    `Period: ${isMonth(period) ? monthName(period) : plural(period, "day")}${sm && v.tokens.since ? `, ${day(v.tokens.since)} – ${day(v.tokens.until)}` : ""} | Quota health: ${health}`,
    "",
    "## Summary",
    ...(sm ? [`- **API-equivalent cost**: ${usd(sm)} over ${plural(sm.sessions || 0, "session")}, at list prices`] : []),
    ...(sm && v.comparison ? [`- **Change**: ${v.comparison.text}`] : []),
    ...(projects.length ? [`- **Largest project**: ${projectName(projects[0])}, ${usd(projects[0])}${projects[0].cost > 0 ? ` (${share(projects[0])} of the cost)` : ""}`] : []),
    `- **Tokens**: ${number(v.tokens?.summary?.total)} (${v.tokens?.summary?.cache_efficiency_pct || 0}% of prompt tokens read from cache)`,
    `- **Quota health**: ${health}`,
    `- **Windows recorded**: ${v.series?.length || 0}${v.readings_days ? ` in the last ${v.readings_days} days` : ""}`,
    `- **Network this cycle**: ${v.budget?.used ? gb(v.budget.used) : "0 GB"} / ${v.budget?.limit ? gb(v.budget.limit) : "No limit set"}`,
  ];
  if (v.tokens?.coverage?.truncated || v.tokens?.coverage?.skipped_files) {
    lines.push("", "**Partial cost estimate.** Some local usage records could not be included.");
  }
  if (sm && v.tokens.saved?.complete === false) {
    const from = v.tokens.saved.complete_from;
    lines.push("", `**Some days may be missing.**${from ? ` Saved history is complete from ${day(`${from}T12:00:00`)}.` : ""}`);
  }
  lines.push("", "## Recommendations");
  for (const rec of v.health?.recommendations || []) lines.push(`- **${md(rec.title)}**: ${md(rec.body)}`);

  const timing = Object.entries(v.tokens?.coverage?.timing || {});
  if (timing.length) {
    lines.push("", "## Time enabled", "Time follows the tool switches in Settings. Token totals can include earlier imported logs.", "",
      "| Tool | Tracking from | Time enabled | Tokens |", "|---|---|---:|---:|");
    for (const [id, { since, ms }] of timing) {
      const mins = Math.floor(ms / 60000), total = v.tokens.by_provider?.[id]?.total;
      const duration = ms && !mins ? "<1 min" : `${Math.floor(mins / 60)}h ${mins % 60}m`;
      lines.push(`| ${tool(id)} | ${md(new Date(since).toLocaleString())} | ${duration} | ${total ? number(total) : "—"} |`);
    }
  }

  if (projects.length) {
    const SHOWN = 15, rest = projects.slice(SHOWN);
    lines.push("", "## Cost by project", "A project is the folder a session ran in.", "",
      `| Project | Tools | Sessions | Tokens | API cost | Share |${extra[0]}`, `|---|---|---:|---:|---:|---:|${extra[1]}`);
    for (const p of projects.slice(0, SHOWN)) {
      lines.push(`| ${projectName(p)} | ${p.tools.map(tool).join(", ")} | ${number(p.sessions)} | ${number(p.total)} | ${usd(p)} | ${share(p)} |${before(compared?.by_project, p.id)}`);
    }
    if (rest.length) {
      const r = add(rest);
      const earlier = compared && add(rest.map((p) => ({ total: 0, ...(compared.by_project[p.id] || { cost: 0, priced: true }) })));
      lines.push(`| *${plural(rest.length, "other project")}* | | ${number(r.sessions)} | ${number(r.total)} | ${usd(r)} | ${share(r)} |${compared ? ` ${usd(earlier)} |` : ""}`);
    }
  }
  const tools = sm ? Object.entries(v.tokens.by_provider || {}).filter(([, t]) => t.total).sort(([, a], [, b]) => b.cost - a.cost || b.total - a.total) : [];
  if (tools.length) {
    lines.push("", "## Cost by tool", `| Tool | Sessions | Tokens | API cost | Share |${extra[0]}`, `|---|---:|---:|---:|---:|${extra[1]}`);
    for (const [id, t] of tools) lines.push(`| ${tool(id)} | ${number(t.sessions)} | ${number(t.total)} | ${usd(t)} | ${share(t)} |${before(compared?.by_provider, id)}`);
  }
  const sessions = sm ? [...(v.tokens.by_session || [])].sort((a, b) => b.cost - a.cost || b.total - a.total) : [];
  if (sessions.length) {
    const SHOWN = 20, rest = sessions.slice(SHOWN);
    lines.push("", "## Most expensive sessions", "Sessions are named by the title the tool gave them." + (rest.length ? " The session CSV export has them all." : ""), "",
      "| Session | Folder | Active | Models | Tokens | API cost |", "|---|---|---|---|---:|---:|");
    for (const s of sessions.slice(0, SHOWN)) {
      const name = `${tool(s.provider)} · ${md(s.title || `session ${String(s.id).slice(0, 8)}`)}${s.agents ? ` (+${plural(s.agents, "sub-agent")})` : ""}`;
      const models = [...(s.models || [])].sort((a, b) => b.cost - a.cost || b.total - a.total);
      const used = models.length === 1 ? md(models[0].model)
        : models.slice(0, 3).map((m) => `${md(m.model)} ${usd(m)}`).join(", ") + (models.length > 3 ? `, ${models.length - 3} more` : "");
      lines.push(`| ${name} | ${md(s.folder || "—")} | ${md(when(s.first))} – ${md(until(s.first, s.last))} | ${used} | ${number(s.total)} | ${usd(s)} |`);
    }
    if (rest.length) { const r = add(rest); lines.push(`| *${plural(rest.length, "other session")}* | | | | ${number(r.total)} | ${usd(r)} |`); }
  }
  if (sm) {
    const models = v.tokens.by_model || [];
    const row = (label, by, used, x, b = "") => `| ${b}${label}${b} | ${by} | ${used} | ${[x.turns, x.input, x.cache_read, x.cache_write, x.output, x.total].map((n) => b + number(n) + b).join(" | ")} | ${b}${usd(x)}${b} |`;
    lines.push("", "## Models", "Each company's total, then its models by tool. Input excludes cached tokens; output includes reasoning.", "",
      "| Model | Tool | Sessions | Responses | Input | Cache read | Cache write | Output | Total | API cost |", "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|");
    const companyOf = (m) => m.company || tokens.companyBreakdown([m])[0].company;
    for (const g of v.tokens.by_company || tokens.companyBreakdown(models)) {
      lines.push(row(md(g.company), "", "", g, "**"));
      for (const m of models.filter((x) => companyOf(x) === g.company).sort((a, b) => b.cost - a.cost || b.total - a.total)) {
        lines.push(row(md(m.model), tool(m.provider), m.sessions == null ? "—" : number(m.sessions), m));
      }
    }
    lines.push(row("All models", "", `**${number(sm.sessions)}**`, sm, "**"));
    if (v.tokens.daily?.length) {
      // A long period is listed by month; the Daily CSV has its days.
      const byMonth = v.tokens.daily.length > 31, rows = new Map();
      for (const d of v.tokens.daily) {
        const date = byMonth ? d.date.slice(0, 7) : d.date, r = rows.get(date);
        rows.set(date, r ? { date, turns: r.turns + d.turns, total: r.total + d.total, cost: r.cost + d.cost, priced: r.priced && d.priced } : { ...d, date });
      }
      lines.push("", byMonth ? "## Monthly usage" : "## Daily usage", `| ${byMonth ? "Month" : "Date"} | Responses | Tokens | API cost |`, "|---|---:|---:|---:|");
      for (const d of rows.values()) lines.push(`| ${md(d.date)} | ${number(d.turns)} | ${number(d.total)} | ${d.total ? usd(d) : "—"} |`);
    }
    lines.push("", "## Tokens",
      `- **Total**: ${number(sm.total)}`,
      `- **Uncached input**: ${number(sm.input)}`,
      `- **Read from cache**: ${number(sm.cache_read)} (${sm.cache_efficiency_pct}% of prompt tokens)`,
      `- **Written to cache**: ${number(sm.cache_write)}`,
      `- **Output**: ${number(sm.output)} (reasoning ${number(sm.reasoning)})`,
      `- **Model responses**: ${number(sm.turns)} (${number(sm.avg_turn_tokens)} tokens each on average)`,
      ...(sm.unpriced ? [`- **Unpriced tokens**: ${number(sm.unpriced)} excluded from cost`] : []));
  }
  if (v.tokens?.pricing) {
    lines.push("", `Costs are what the tokens would cost at the providers' pay-as-you-go API list prices (checked ${md(v.tokens.pricing.checked)}), ` +
      "including cache reads and writes, long-prompt rates and fast mode where the transcripts record them; Codex cache writes are priced at the shortest retention. " +
      "Subscription plans are not billed per token. * marks a partial cost where a rate or per-request breakdown was unavailable." +
      (compared?.same_time ? ` The ${compared.span} are counted up to the same time of day.` : compared?.finished ? " The change leaves out today, which is not over." : ""));
  }
  lines.push("", "## Pace and runway", "| Plan and window | Used | Current pace | Safe pace | Resets in | Status |", "|---|---|---|---|---|---|");
  for (const w of v.burn || []) {
    lines.push(`| ${tool(w.provider)} (${md(w.label)}) | ${shownPct(w.used)}% | ${w.burn_rate}%/h | ${w.safe_rate != null ? `${w.safe_rate}%/h` : "—"} | ${w.hours_to_reset != null ? `${w.hours_to_reset}h` : "—"} | ${md(STATUS[w.status] || w.status)} |`);
  }
  lines.push("", "## Network budget",
    `- **Recorded this cycle**: ${v.budget?.used ? gb(v.budget.used) : "0 GB"}`,
    `- **Cycle**: ${v.budget?.start ? new Date(v.budget.start).toLocaleDateString() : "—"} to ${v.budget?.end ? new Date(v.budget.end).toLocaleDateString() : "—"}`);
  if (v.battery) {
    const r = v.battery.latest;
    lines.push("", "## Battery", `- Current: ${r?.percent ?? "Unknown"}% · ${require("./battery-model").label(r)}`,
      `- Observed sessions: ${v.battery.sessions.length} (interrupted sessions are partial)`);
  }
  return lines.join("\n");
}
// The window refreshes every 10 seconds; transcripts are rescanned at most every 30 seconds per
// period, and a scan already running is shared instead of started again.
const TOKENS_TTL_MS = 30_000;
const tokenScans = new Map();
// The same resolved scan is shared for 30 seconds. Identify it without retaining old results.
const revisions = new WeakMap();
let revision = 0;
const tokenTools = () => Object.fromEntries(PROVIDERS.map(({ id }) => [id, providerOn(id)]));
const tokenOptions = (enabled = tokenTools()) => ({ file: ctx.historyFile, enabled, history: ctx.cfg.provider_history });

async function beforeDisable(ids, at) {
  if (!ctx?.historyFile) return;
  const enabled = Object.fromEntries(PROVIDERS.map(({ id }) => [id, ids.includes(id) && providerOn(id)]));
  await tokenReports.call("beforeDisable", { ...tokenOptions(enabled), now: at - 1 }).catch(() => false);
}
async function tokensFor(period) {
  // A switch during a slow scan invalidates the result for views and exports alike.
  for (;;) {
    const version = selection;
    const enabled = tokenTools();
    const key = JSON.stringify([period, enabled]);
    let cached = tokenScans.get(key);
    if (!cached || Date.now() - cached.at >= TOKENS_TTL_MS) {
      cached = { at: Infinity };
      cached.result = (isSaved(period) ? tokenReports.call("savedReport", { ...tokenOptions(enabled), period })
        : tokenReports.call("scanTokens", { ...tokenOptions(enabled), days: period })).catch(() => null)
        .finally(() => { cached.at = Date.now(); });
      tokenScans.set(key, cached);
    }
    const result = await cached.result;
    if (version === selection) return result;
  }
}

// The period before reads as many days again, which can take several times as long. It is started
// once the current period has been read, the page shows it when it is ready, and it is kept longer.
const COMPARISON_TTL_MS = 600_000;
const comparisons = new Map();
function previousFor(days) {
  const enabled = tokenTools(), key = JSON.stringify([days, enabled]);
  let entry = comparisons.get(key);
  if (!entry) comparisons.set(key, entry = { at: -Infinity, data: null, running: null });
  if (!entry.running && Date.now() - entry.at >= COMPARISON_TTL_MS) {
    entry.running = tokenReports.call("previousTotals", { ...tokenOptions(enabled), days }).catch(() => null).then((data) => {
      Object.assign(entry, { at: Date.now(), data: data || entry.data, running: null });
    });
  }
  return entry;
}

// The months with saved totals, for the picker and the Models tab. Read after the report on the page:
// the first time, everything the logs still have is read and saved.
let months = null;
function savedMonths() {
  const entry = months ||= { at: -Infinity, data: null, running: null };
  if (ctx.historyFile && !entry.running && Date.now() - entry.at >= COMPARISON_TTL_MS) {
    entry.running = tokenReports.call("savedMonths", tokenOptions()).catch(() => null).then((data) => {
      if (data) {
        data.months.forEach((m, i, all) => {
          const before = all[i + 1];
          m.change = m.complete && !m.current && before?.complete ? changeText(m.cost, before.cost) : null;
        });
      }
      Object.assign(entry, { at: Date.now(), data: data || entry.data, running: null });
    });
  }
  return entry;
}

// Saves the daily totals while the window is closed. Twice a day is plenty: tools keep their logs for weeks.
const RECORD_MS = 12 * 3600_000;
let recordedAt = 0;
async function recordHistory() {
  if (!ctx?.historyFile || Date.now() - recordedAt < RECORD_MS) return;
  const version = selection;
  const saved = await tokenReports.call("savedMonths", { ...tokenOptions(), maxAge: RECORD_MS }).catch(() => null);
  if (saved && version === selection) recordedAt = saved.recorded;
}

// Closed sessions the panel offered to reopen, reduced to the fields the page shows.
function recentSessions() {
  try {
    return (ctx.sessions ? ctx.sessions()?.recent || [] : []).filter((s) => providerOn(s.tool)).map((s) => ({
      key: s.key,
      tool: s.tool,
      cli: s.cli,
      label: s.label,
      name: s.name,
      cwd: s.cwd,
      id: s.id,
      started: s.started,
      last_active: s.last_active,
      closed_at: s.closed_at,
      godmode: s.godmode,
      can_resume: s.can_resume,
      reason: s.reason,
    }));
  } catch {
    return [];
  }
}

// The report needs all sections. A window asks for just its active tab plus
// the shared health badge, keeping transcript scans out of device-only views.
async function view(period, tab = null, previous = null) {
  period = validPeriod(period);
  // Plan readings, alerts and the battery are kept for a month.
  const days = isSaved(period) ? LOG_DAYS : period;
  const needs = (...tabs) => !tab || tabs.includes(tab);
  const tokens = needs("tokens", "sessions", "overview", "usage") ? await tokensFor(period) : null;
  // Skip shipping a large unchanged table on the ten-second automatic refresh.
  const table = tab === "tokens" || tab === "sessions";
  if (table && tokens && !revisions.has(tokens)) revisions.set(tokens, ++revision);
  const earlier = needs("tokens", "overview") && tokens?.summary ? (isSaved(period) ? { data: tokens.previous } : previousFor(period)) : null;
  // The report waits for the comparison; a page asks again until it is there.
  if (!tab && earlier?.running) {
    const version = selection;
    await earlier.running;
    if (version !== selection) return view(period);
  }
  const history = tab === "tokens" ? savedMonths() : months;
  const tokenRevision = table && tokens ? `${tab}:${period}:${revisions.get(tokens)}` : null;
  const tokensUnchanged = !!tokenRevision && tokenRevision === previous;
  // Six hours at five-minute intervals plus a boundary reading and the live update.
  // Avoid copying weeks of points for tabs that only need the health badge or pace.
  const pacePoints = 75;
  const series = ctx.insights.report(days, providerOn, ctx.snapshot?.() ?? null, needs("usage") ? Infinity : pacePoints, ctx.cfg.provider_history);
  const current = series.filter((s) => providerOn(s.provider));
  const pace = tab === "usage" ? current.map((s) => ({ ...s, points: s.points.slice(-pacePoints) })) : current;
  const now = Date.now();
  const burn = analyzeBurn(pace, now, { paceOnly: !!tab });
  const since = periodStart(now, days);
  const events = ctx.insights.data.events.filter((e) => {
    if (e.at < since || e.at > now) return false;
    if (e.provider) return providerOn(e.provider);
    // Older saved plan notifications only carry the display name.
    if (!e.title.startsWith("Usage Monitor — ")) return true;
    const name = e.title.slice("Usage Monitor — ".length);
    const id = providerByName.get(name);
    return !id || providerOn(id);
  }).reverse();
  const health = computeHealth(burn, events, now);

  // Sanitize sessions if available
  let activeSessions = [];
  try {
    const rawSessions = needs("sessions") && ctx.sessions ? ctx.sessions() : null;
    activeSessions = (rawSessions?.sessions || []).filter((s) => providerOn(s.tool)).map((s) => ({
      key: s.key,
      tool: s.tool,
      label: s.label,
      name: s.name,
      state: s.state,
      resets_at: s.resets_at,
      started: s.started,
    }));
  } catch {
    activeSessions = [];
  }

  return {
    days, period,
    readings_days: isSaved(period) ? days : null,
    history: history?.data || null,
    history_pending: !!history?.running && !history.data,
    missing_days: tokens?.saved?.complete === false ? { from: tokens.saved.complete_from } : null,
    series: needs("usage") ? series : tab === "overview" ? series.map((s) => ({ ...s, points: s.points.slice(-1) })) : [],
    battery: needs("battery") ? ctx.battery?.view(days, tab ? { previous } : undefined) || null : null,
    events: needs("alerts", "overview") ? events : [],
    snooze_until: ctx.insights.data.snoozeUntil,
    budget: needs("network", "overview") ? ctx.insights.budgetView() : null,
    diagnostics: needs("diagnostics") ? diagnostic() : null,
    display: ctx.cfg.display,
    alert_threshold: ctx.cfg.alert_threshold,
    dark: nativeTheme.shouldUseDarkColors,
    burn: needs("overview", "burn") ? burn : [],
    health,
    tokenRevision, tokensUnchanged,
    comparison: compare(tokens, earlier?.data, tab ? app.getLocale?.() || undefined : undefined),
    comparison_pending: !!earlier?.running && !earlier.data,
    tokens: tokensUnchanged ? null : !tab || !tokens ? tokens : tab === "usage" ? { hourly: tokens.hourly, by_provider: tokens.by_provider,
      coverage: tokens.coverage, models: tokens.by_model?.map(({ provider, model, total }) => ({ provider, model, total })) }
      : tab === "overview" ? { summary: tokens.summary }
      : tab === "sessions" ? { by_session: tokens.by_session, summary: tokens.summary, pricing: tokens.pricing }
      : { by_model: tokens.by_model, by_company: tokens.by_company, by_provider: tokens.by_provider, by_project: tokens.by_project, pricing: tokens.pricing, since: tokens.since, until: tokens.until,
        summary: tokens.summary, daily: tokens.daily, coverage: tokens.coverage },
    active_sessions: activeSessions,
    recent_sessions: needs("sessions") ? recentSessions() : [],
  };
}

function init(context) {
  ctx = context;
  forgetReports();
  const own = (e) => win && !win.isDestroyed() && e.sender === win.webContents;
  ipcMain.handle("insights:get", (e, days, tab, previous) => own(e) ? view(days, tab, previous) : null);
  ipcMain.handle("insights:action", async (e, action, value) => {
    if (!own(e)) return null;
    if (action === "clear-battery") {
      return ctx.battery?.clear() ? { ok: true } : { error: "Could not clear battery history." };
    } else if (action === "clear-history") {
      if (!ctx.historyFile || !await tokenReports.call("clearSaved", { file: ctx.historyFile }).catch(() => false)) return { error: "Could not clear the saved history." };
      forgetReports();
      return { ok: true };
    } else if (action === "snooze") {
      if (!ctx.insights.snooze(Number(value))) return { error: "Choose a valid snooze duration." };
    } else if (action === "budget") {
      if (!ctx.insights.setBudget(value)) return { error: "Enter a valid budget and billing day." };
      ctx.insights.save(true);
    } else if (action === "display") {
      ctx.cfg.display = displayPrefs(value);
      if (ctx.save() === false) return { error: "Could not save display settings. Check available space and folder permissions." };
    } else if (action === "retry") {
      for (const [key, scan] of tokenScans) if (Number.isFinite(scan.at)) tokenScans.delete(key);
      for (const [key, scan] of comparisons) if (!scan.running) comparisons.delete(key);
      if (!months?.running) months = null;
      if (ctx.refresh) ctx.refresh();
    } else if (action === "network") {
      if (ctx.openNetwork) ctx.openNetwork();
    } else if (action === "settings") {
      if (ctx.openSettings) ctx.openSettings();
    } else if (action === "resume" && typeof value === "string") {
      if (ctx.resume) return ctx.resume(value);
    } else if (action === "login" && diagnostic().providers.some((p) => p.id === value)) {
      if (ctx.login) return ctx.login(value);
    }
    return ctx.insights.error ? { error: "Could not persist insights. Check available space and folder permissions." } : { ok: true };
  });

  ipcMain.handle("insights:export", async (e, format, value, model) => {
    if (!own(e) || !["csv", "json", "diagnostics", "report", "battery-csv", "models-csv", "models-daily-csv", "models-json", "sessions-csv", "costs-csv", "projects-csv", "tools-csv"].includes(format)) return null;
    if (model != null && model !== "all" && !/^[a-f0-9]{16}$/.test(model)) return { error: "Select a valid model." };
    const period = validPeriod(value), days = isSaved(period) ? LOG_DAYS : period;
    const ext = format === "csv" || format.endsWith("-csv") ? "csv" : format === "report" ? "md" : "json";
    const result = await dialog.showSaveDialog(win, {
      defaultPath: path.join(app.getPath("downloads"), `usage-${format}${isMonth(period) ? `-${period}` : ""}.${ext}`),
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    try {
      let content;
      if (format === "diagnostics") content = JSON.stringify(diagnostic(), null, 2);
      else if (format.startsWith("models-") || ["sessions-csv", "costs-csv", "projects-csv", "tools-csv"].includes(format)) {
        const data = await tokensFor(period);
        if (!data) return { error: "Could not read token usage. Refresh and try again." };
        const earlier = format !== "projects-csv" ? null : isSaved(period) ? { data: data.previous } : previousFor(period);
        await earlier?.running;
        content = modelExport(data, format, model, earlier?.data);
      }
      else if (format === "report") content = generateReport(await view(period));
      else if (format === "battery-csv") content = ctx.battery.csv(days);
      else if (format === "json") content = JSON.stringify({ ...JSON.parse(ctx.insights.export(days, format, providerOn, ctx.cfg.provider_history)), battery: ctx.battery?.view(days) }, null, 2);
      else content = ctx.insights.export(days, format, providerOn, ctx.cfg.provider_history);
      fs.writeFileSync(result.filePath, content, "utf8");
      return { ok: true };
    } catch {
      return { error: "Could not save the file. Check available space and folder permissions." };
    }
  });
}

function open(tab) {
  if (win && !win.isDestroyed()) {
    if (tab === "battery") win.webContents.send("insights:tab", tab);
    win.show();
    win.focus();
    return;
  }
  win = new BrowserWindow({
    width: 1100,
    height: 820,
    minWidth: 680,
    minHeight: 520,
    title: "Usage Monitor · Insights",
    backgroundColor: "#0b0f19",
    webPreferences: {
      preload: path.join(__dirname, "insights-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, "ui/insights.html"), { query: tab === "battery" ? { tab } : {} });
  win.on("closed", () => {
    win = null;
  });
}

module.exports = { init, open, generateReport, providersChanged, recordHistory, beforeDisable };
