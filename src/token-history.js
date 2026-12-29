// Daily token totals, kept after the tools delete their own logs, so reports can go back further than
// those do. One file holds a row per day, session and model: counts, cost, the session's folder and the
// title its tool gave it. Never message content. It runs in the token report process with tokens.js,
// whose functions it passes on, so one process does all the reading and writing.
const fs = require("node:fs");
const path = require("node:path");
const tokens = require("./tokens");
const { PRICES_CHECKED } = require("./pricing");
const { savedRange, dayKey } = require("./report-period");
const { claudeConfigDir, codexHome } = require("./paths");
const { PROVIDERS } = require("./models");
const { indexPath } = require("./token-index");
const { selected: on, timings } = require("./provider-history");

const VERSION = 1;
const DAY = 86400000;
// The first reading takes in whatever logs are left from this far back.
const LOOK_BACK_DAYS = 90;
const KEEP_DAYS = 3 * 366;
// A report asked for again soon does not read the logs again.
const FRESH_MS = 60_000;
const TOOLS = PROVIDERS.map(({ id }) => id);
// Earlier versions scanned only Gemini CLI. Import the Antigravity conversations
// once even when those versions just saved an up-to-date Gemini reading.
const revision = (id) => id === "gemini" ? 2 : 1;
const COUNTS = ["input", "output", "cache_read", "cache_write", "reasoning"];
const FIELDS = ["turns", ...COUNTS, "cost", "unpriced"];
const DATE = /^\d{4}-\d\d-\d\d$/;

const localDay = (key) => { const [y, m, d] = key.split("-").map(Number); return new Date(y, m - 1, d); };
const startOfDay = (t, back = 0) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime(); };
const totalOf = (r) => r.input + r.output + r.cache_read + r.cache_write;
// tools: tool -> when its logs were last read, and the ranges of days known to be complete.
const fresh = () => ({ prices: null, tools: {}, closed: {}, sessions: new Map(), days: new Map() });

// Optional hourly counts follow FIELDS. Older versions can still read the
// daily row, and we can tell when a past day has no hourly resolution.
const pack = (r) => [r.session, r.model, r.t, r.last, ...FIELDS.map((f) => r[f]), ...(r.hours ? [r.hours] : [])];
function unpack(row) {
  if (!Array.isArray(row) || typeof row[0] !== "string" || typeof row[1] !== "string") return null;
  const numbers = row.slice(2, 4 + FIELDS.length);
  if (numbers.length !== 2 + FIELDS.length || !numbers.every((n) => Number.isFinite(n) && n >= 0)) return null;
  const r = { session: row[0], model: row[1], t: row[2], last: row[3], ...Object.fromEntries(FIELDS.map((f, i) => [f, row[i + 4]])) };
  const hours = row[4 + FIELDS.length];
  if (Array.isArray(hours) && hours.length <= 24 && hours.every((h) => Array.isArray(h) && h.length === 3 && h[0] < 24 &&
      h.every((n) => Number.isSafeInteger(n) && n >= 0))) r.hours = hours;
  return r;
}

async function read(file) {
  let raw;
  try { raw = await fs.promises.readFile(file, "utf8"); } catch (err) {
    if (err.code === "ENOENT") return fresh();
    // Not readable now is not the same as empty: never write over it.
    throw err;
  }
  let saved = null;
  try { saved = JSON.parse(raw); } catch {}
  if (saved?.version > VERSION) throw new Error("The saved history is from a newer version of the app.");
  if (saved?.version !== VERSION || !saved.days || typeof saved.days !== "object") {
    // Damaged: set it aside instead of losing it.
    await fs.promises.rename(file, `${file}.damaged`);
    return fresh();
  }
  const data = fresh();
  data.prices = saved.prices;
  for (const id of TOOLS) {
    const tool = saved.tools?.[id];
    if (!Number.isFinite(tool?.recorded)) continue;
    data.tools[id] = { recorded: tool.recorded, revision: tool.revision || 1,
      covered: (Array.isArray(tool.covered) ? tool.covered : []).filter((r) => Array.isArray(r) && DATE.test(r[0]) && DATE.test(r[1]) && r[0] <= r[1]) };
    const closed = saved.closed?.[id];
    if (Number.isFinite(closed?.from) && Number.isFinite(closed.until) && closed.from <= closed.until && Array.isArray(closed.rows)) {
      data.closed[id] = { from: closed.from, until: closed.until, partial: closed.partial === true, rows: closed.rows.map(unpack).filter(Boolean) };
    }
  }
  for (const [id, s] of Object.entries(saved.sessions || {})) {
    if (Array.isArray(s)) data.sessions.set(id, { cwd: typeof s[0] === "string" ? s[0] : null, title: typeof s[1] === "string" ? s[1] : null });
  }
  for (const [date, tools] of Object.entries(saved.days)) {
    if (!DATE.test(date) || !tools) continue;
    const day = {};
    for (const id of TOOLS) if (Array.isArray(tools[id])) day[id] = tools[id].map(unpack).filter(Boolean);
    data.days.set(date, day);
  }
  return data;
}

async function write(file, data) {
  const used = new Set(), days = {};
  for (const date of [...data.days.keys()].sort()) {
    days[date] = {};
    for (const [id, rows] of Object.entries(data.days.get(date))) {
      days[date][id] = rows.map(pack);
      for (const r of rows) used.add(r.session);
    }
  }
  const closed = {};
  for (const [id, snapshot] of Object.entries(data.closed)) {
    for (const r of snapshot.rows) used.add(r.session);
    closed[id] = { from: snapshot.from, until: snapshot.until, partial: snapshot.partial, rows: snapshot.rows.map(pack) };
  }
  const sessions = Object.fromEntries([...data.sessions].filter(([id]) => used.has(id)).map(([id, s]) => [id, [s.cwd, s.title]]));
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await fs.promises.writeFile(`${file}.tmp`, JSON.stringify({ version: VERSION, prices: data.prices, tools: data.tools, sessions, days, closed }), { encoding: "utf8", mode: 0o600 });
  await fs.promises.rename(`${file}.tmp`, file);
}

// Adds the days from..to to the ranges known to be complete, joining ranges that touch.
function cover(ranges, from, to) {
  const next = (key) => { const d = localDay(key); return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)); };
  const joined = [];
  for (const [a, b] of [...ranges, [from, to]].sort((x, y) => (x[0] < y[0] ? -1 : 1))) {
    const last = joined.at(-1);
    if (last && a <= next(last[1])) last[1] = b > last[1] ? b : last[1];
    else joined.push([a, b]);
  }
  return joined;
}
const covers = (data, tools, range) => tools.length > 0 && tools.every((id) => data.tools[id]?.covered.some(([a, b]) => a <= range.from && b >= range.to));
// The first day from which nothing is missing for any of the tools.
const completeFrom = (data, tools) => (tools.length && tools.every((id) => data.tools[id]?.covered.length)
  ? tools.map((id) => data.tools[id].covered.at(-1)[0]).sort().at(-1) : null);
const recordedAt = (data, tools) => (tools.length ? Math.min(...tools.map((id) => data.tools[id]?.recorded ?? 0)) : 0);

// Reads the logs since the last reading and saves each day's totals.
async function update(options, maxAge) {
  const { file, enabled = {}, claudeDir = claudeConfigDir, codexDir = codexHome, freeze, history } = options;
  const now = options.now ?? Date.now();
  const data = await read(file), tools = on(enabled);
  // New prices, or a clock that was ahead, need everything the logs still have read again.
  const again = (id) => data.prices !== PRICES_CHECKED || data.tools[id]?.revision !== revision(id) || data.tools[id]?.recorded > now;
  const stale = (id) => again(id) || data.tools[id].recorded < (history?.[id]?.at(-1)?.[0] || 0);
  if (!tools.length || (!freeze && !tools.some(stale) && now - recordedAt(data, tools) < maxAge)) return data;
  // A new source must not force every other tool to reread three months of logs.
  const oldestLog = startOfDay(now, LOOK_BACK_DAYS), recent = startOfDay(now, 30);
  const start = (id) => Math.max(oldestLog, again(id) ? 0 : Math.min(freeze ? recent : now, startOfDay(data.tools[id].recorded, 1)));
  const startByTool = Object.fromEntries(tools.map((id) => [id, start(id)]));
  const since = Math.min(...Object.values(startByTool));
  const { items, metas, coverage } = await tokens.collect(since, now, { ...options, startByTool,
    closed: history && Object.fromEntries(tools.filter((id) => data.closed[id]).map((id) => [id, data.closed[id]])), sessions: data.sessions });
  const titles = tools.includes("codex") ? await tokens.codexTitles(tokens.folderOf(codexDir)) : new Map();

  const found = new Map();
  for (const item of items) {
    const instant = new Date(item.t), date = dayKey(instant);
    if (!found.has(date)) found.set(date, {});
    const rows = found.get(date)[item.provider] ||= new Map(), key = `${item.session}|${item.model}`;
    if (!rows.has(key)) rows.set(key, { session: item.session, model: item.model, t: item.t, last: item.t, ...Object.fromEntries(FIELDS.map((f) => [f, 0])) });
    const r = rows.get(key);
    const h = (r.hours ||= new Map()), hour = instant.getHours();
    if (!h.has(hour)) h.set(hour, [hour, 0, 0]);
    const bucket = h.get(hour);
    bucket[1] += totalOf(item);
    bucket[2] += item.turns ?? 1;
    r.t = Math.min(r.t, item.t); r.last = Math.max(r.last, item.t); r.turns += item.turns ?? 1;
    for (const f of COUNTS) r[f] += item[f];
    r.unpriced += item.unpriced ?? (item.cost == null ? totalOf(item) : 0);
    r.cost += item.cost ?? 0;
  }
  for (const [date, byTool] of found) {
    const day = data.days.get(date) || {};
    for (const [id, map] of Object.entries(byTool)) {
      const rows = [...map.values()].map((r) => ({ ...r, hours: [...r.hours.values()], cost: Math.round(r.cost * 1e9) / 1e9 }));
      // A deleted session must not mask new activity elsewhere on the same day.
      const merged = new Map((day[id] || []).map((r) => [`${r.session}|${r.model}`, r]));
      for (const r of rows) {
        const key = `${r.session}|${r.model}`, old = merged.get(key);
        if (!old || totalOf(r) >= totalOf(old)) merged.set(key, r);
      }
      day[id] = [...merged.values()];
    }
    data.days.set(date, day);
  }
  for (const [id, m] of metas) {
    const s = data.sessions.get(id) || { cwd: null, title: null };
    data.sessions.set(id, { cwd: m.cwd ? tokens.projectOf(m.cwd).cwd : s.cwd, title: m.title || (m.codexId && titles.get(m.codexId)) || s.title });
  }
  // Days are complete only as far back as the tool keeps its logs, and when all of them were read.
  for (const [id, snapshot] of Object.entries(data.closed)) {
    if (snapshot.until < recent) delete data.closed[id];
    else {
      snapshot.from = Math.max(snapshot.from, recent);
      snapshot.rows = snapshot.rows.filter((r) => r.t >= recent);
    }
  }
  for (const id of tools) {
    const complete = coverage.partial ? !coverage.partial.includes(id) : !coverage.skipped_files && !coverage.truncated;
    // Daily aggregates alone cannot answer rolling 24-hour and hourly queries
    // once logs are off limits. Retain the last month's timestamps only on exit.
    if (freeze) data.closed[id] = { from: recent, until: now, partial: !complete,
      rows: items.filter((i) => i.provider === id && i.t >= recent).map((i) => ({
        session: i.session, model: i.model, t: i.t, last: i.t, turns: i.turns ?? 1, ...Object.fromEntries(COUNTS.map((f) => [f, i[f]])),
        cost: i.cost ?? 0, unpriced: i.unpriced ?? (i.cost == null ? totalOf(i) : 0),
      })) };
    const kept = id === "claude" ? await tokens.claudeKeepsDays(tokens.folderOf(claudeDir)) : id === "gemini" ? 30 : LOOK_BACK_DAYS;
    const from = Math.max(startByTool[id], startOfDay(now, Math.max(0, Math.min(kept, LOOK_BACK_DAYS) - 1)));
    const covered = data.tools[id]?.covered || [];
    data.tools[id] = { recorded: now, revision: revision(id), covered: complete ? cover(covered, dayKey(new Date(from)), dayKey(new Date(now))) : covered };
  }
  const oldest = dayKey(new Date(startOfDay(now, KEEP_DAYS)));
  for (const date of data.days.keys()) if (date < oldest) data.days.delete(date);
  if (!freeze) data.prices = PRICES_CHECKED;
  await write(file, data);
  return data;
}

// Calls run one after another, so two of them never write the file at once.
let queue = Promise.resolve();
function inTurn(work) {
  const result = queue.then(work);
  queue = result.catch(() => {});
  return result;
}

// Only a switch to off needs an exact snapshot. Ordinary refreshes can avoid
// opening the history file altogether until there has been such a switch.
function beforeDisable(options) {
  return inTurn(async () => { await update({ ...options, freeze: true }, 0); return true; });
}
async function withClosed(options) {
  if (!options?.file || !options.history || !Object.values(options.history).some((list) => list.length > 1)) return options;
  const data = await inTurn(() => read(options.file)).catch(() => null);
  if (!data) return options;
  return { ...options, closed: data.closed, sessions: data.sessions };
}
async function scanTokens(options) {
  return tokens.scanTokens(await withClosed(options));
}

// Saved rows already passed the timestamp filter. Once switching is tracked,
// keep a tool's earlier rows visible when the current setting is off.
function reportTools(data, options) {
  const enabled = on(options.enabled);
  if (!options.history) return enabled;
  const now = options.now ?? Date.now();
  const tools = TOOLS.filter((id) => enabled.includes(id) || data.tools[id] && options.history[id]?.some(([, active]) => active));
  // Whole days intentionally switched off are known, not holes in a period.
  // The partial days on either side still require a successful reading.
  for (const id of tools) {
    const entries = options.history[id] || [], tool = data.tools[id];
    if (!tool) continue;
    for (let i = 0; i < entries.length; i++) {
      const [at, active] = entries[i];
      if (active) continue;
      const from = at === startOfDay(at) ? at : startOfDay(at, -1);
      const to = entries[i + 1] ? startOfDay(entries[i + 1][0]) - 1 : now;
      if (from <= to) tool.covered = cover(tool.covered, dayKey(new Date(from)), dayKey(new Date(to)));
    }
  }
  return tools;
}

function itemsIn(data, tools, range) {
  const items = [];
  for (const [date, day] of data.days) {
    if (date < range.from || date > range.to) continue;
    for (const provider of tools) for (const r of day[provider] || []) items.push({ ...r, provider, date });
  }
  return items;
}
const firstSaved = (data, tools) => [...data.days].filter(([, day]) => tools.some((id) => day[id]?.length)).map(([date]) => date).sort()[0] || null;

function summarise(data, tools, range, now, history) {
  const saved = firstSaved(data, tools);
  // Days before anything was saved are left out instead of shown as days without usage.
  const from = saved && saved > range.from ? (saved > range.to ? range.to : saved) : range.from;
  const firstDay = localDay(from), lastDay = localDay(range.to);
  const until = range.to === dayKey(new Date(now)) ? now : startOfDay(lastDay, -1) - 1;
  const coverage = { providers: tools, skipped_files: 0, truncated: false };
  if (history) coverage.timing = timings(history, localDay(range.from).getTime(), until);
  return tokens.summarise(itemsIn(data, tools, range), { metas: data.sessions, titles: new Map(), coverage,
    days: Math.round((lastDay - firstDay) / DAY) + 1, since: firstDay.getTime(),
    until, firstDay, today: lastDay });
}

// The totals the period is set against, in the form scanPrevious returns. kind: "month", or "finished"
// when today is left out. compared: the part of the period that is set against them.
function comparison(data, tools, period, now) {
  const range = savedRange(period, now), { compared, previous } = range;
  const result = { kind: compared && compared.to === range.to ? "month" : "finished", days: period, available: false, reason: previous ? "unsaved" : "started",
    ...(previous ? { since: localDay(previous.from).getTime(), until: startOfDay(localDay(previous.to), -1) - 1 } : {}) };
  if (!previous || !covers(data, tools, previous) || !covers(data, tools, compared)) return result;
  const before = summarise(data, tools, previous, now), part = summarise(data, tools, compared, now).summary;
  return { ...result, available: true, reason: null, summary: before.summary, by_provider: before.by_provider,
    by_project: Object.fromEntries(before.by_project.map((p) => [p.id, p])), compared: { cost: part.cost, total: part.total } };
}

// A period from the saved days, in the form scanTokens returns, with the period before it.
// period: a number of days ending today, or a month as "2026-11".
function savedReport(options) {
  return inTurn(async () => {
    const now = options.now ?? Date.now(), range = savedRange(options.period, now);
    // A month that is over needs no newer reading than one made after it ended.
    const data = await update(options, Math.max(FRESH_MS, now - startOfDay(localDay(range.to), -1)));
    const tools = reportTools(data, options);
    const report = summarise(data, tools, range, now, options.history);
    // Do not show a misleading distribution if any legacy rows lacked hours.
    if (report.hourly.reduce((n, h) => n + h.tokens, 0) !== report.summary.total) report.hourly = [];
    return { ...report, period: options.period, previous: comparison(data, tools, options.period, now),
      saved: { complete: covers(data, tools, range), complete_from: completeFrom(data, tools) } };
  });
}

// scanPrevious, from the saved days when the logs no longer go back far enough.
async function previousTotals(options) {
  const result = await tokens.scanPrevious(await withClosed(options));
  if (result.reason !== "history" || !options.file) return result;
  return inTurn(async () => {
    const now = options.now ?? Date.now();
    // Only finished days are compared, so any reading made today will do.
    const data = await update(options, now - startOfDay(now));
    const saved = comparison(data, reportTools(data, options), result.days, now);
    return saved.available ? saved : result;
  });
}

// What is saved, by month, newest first. maxAge: how old the last reading may be.
function savedMonths(options) {
  return inTurn(async () => {
    const now = options.now ?? Date.now(), current = dayKey(new Date(now)).slice(0, 7);
    const data = await update(options, options.maxAge ?? FRESH_MS);
    const tools = reportTools(data, options);
    const months = [...new Set([...data.days.keys()].map((date) => date.slice(0, 7)))].sort().reverse().map((month) => {
      const range = savedRange(month, now), { summary } = summarise(data, tools, range, now);
      return { month, total: summary.total, cost: summary.cost, priced: summary.priced, sessions: summary.sessions,
        complete: covers(data, tools, range), current: month === current };
    }).filter((m) => m.total);
    return { months, first: firstSaved(data, tools), complete_from: completeFrom(data, tools), recorded: recordedAt(data, on(options.enabled)) || now };
  });
}

function clearSaved({ file }) {
  return inTurn(async () => {
    const index = indexPath(file);
    for (const name of [file, `${file}.tmp`, `${file}.damaged`, index, index + "-journal", index + "-wal", index + "-shm"])
      await fs.promises.rm(name, { force: true });
    return true;
  });
}

module.exports = { ...tokens, scanTokens, beforeDisable, savedReport, savedMonths, previousTotals, clearSaved };
