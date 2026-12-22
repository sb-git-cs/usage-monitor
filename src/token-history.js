// Daily token totals, kept after the tools delete their own logs, so reports can go back further than
// those do. One file holds a row per day, session and model: counts, cost, the session's folder and the
// title its tool gave it. Never message content. It runs in the token report process with tokens.js,
// whose functions it passes on, so one process does all the reading and writing.
const fs = require("node:fs");
const path = require("node:path");
const tokens = require("./tokens");
const { PRICES_CHECKED } = require("./pricing");
const { savedRange, dayKey } = require("./report-period");
const { claudeConfigDir, codexHome, geminiHome } = require("./paths");

const VERSION = 1;
const DAY = 86400000;
// The first reading takes in whatever logs are left from this far back.
const LOOK_BACK_DAYS = 90;
const KEEP_DAYS = 3 * 366;
// A report asked for again soon does not read the logs again.
const FRESH_MS = 60_000;
const TOOLS = ["claude", "codex", "gemini"];
const COUNTS = ["input", "output", "cache_read", "cache_write", "reasoning"];
const FIELDS = ["turns", ...COUNTS, "cost", "unpriced"];
const DATE = /^\d{4}-\d\d-\d\d$/;

const localDay = (key) => { const [y, m, d] = key.split("-").map(Number); return new Date(y, m - 1, d); };
const startOfDay = (t, back = 0) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime(); };
const on = (enabled = {}) => TOOLS.filter((id) => (id === "gemini" ? enabled[id] === true : enabled[id] !== false));
const totalOf = (rows) => rows.reduce((n, r) => n + r.input + r.output + r.cache_read + r.cache_write, 0);
// tools: tool -> when its logs were last read, and the ranges of days known to be complete.
const fresh = () => ({ prices: null, tools: {}, sessions: new Map(), days: new Map() });

// Rows are saved as arrays: session, model, first and last response, then FIELDS.
const pack = (r) => [r.session, r.model, r.t, r.last, ...FIELDS.map((f) => r[f])];
function unpack(row) {
  if (!Array.isArray(row) || typeof row[0] !== "string" || typeof row[1] !== "string") return null;
  const numbers = row.slice(2, 4 + FIELDS.length);
  if (numbers.length !== 2 + FIELDS.length || !numbers.every((n) => Number.isFinite(n) && n >= 0)) return null;
  return { session: row[0], model: row[1], t: row[2], last: row[3], ...Object.fromEntries(FIELDS.map((f, i) => [f, row[i + 4]])) };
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
    data.tools[id] = { recorded: tool.recorded,
      covered: (Array.isArray(tool.covered) ? tool.covered : []).filter((r) => Array.isArray(r) && DATE.test(r[0]) && DATE.test(r[1]) && r[0] <= r[1]) };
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
  const sessions = Object.fromEntries([...data.sessions].filter(([id]) => used.has(id)).map(([id, s]) => [id, [s.cwd, s.title]]));
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await fs.promises.writeFile(`${file}.tmp`, JSON.stringify({ version: VERSION, prices: data.prices, tools: data.tools, sessions, days }), { encoding: "utf8", mode: 0o600 });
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
  const { file, enabled = {}, claudeDir = claudeConfigDir, codexDir = codexHome, geminiDir = geminiHome } = options;
  const now = options.now ?? Date.now();
  const data = await read(file), tools = on(enabled);
  // New prices, or a clock that was ahead, need everything the logs still have read again.
  const again = data.prices !== PRICES_CHECKED || recordedAt(data, tools) > now;
  if (!tools.length || (!again && now - recordedAt(data, tools) < maxAge)) return data;
  // A tool switched on after a while is read from where its own readings stopped.
  const start = (id) => (again || !data.tools[id] ? 0 : startOfDay(data.tools[id].recorded, 1));
  const since = Math.max(startOfDay(now, LOOK_BACK_DAYS), Math.min(...tools.map(start)));
  const { items, metas, coverage } = await tokens.collect(since, now, { enabled, claudeDir, codexDir, geminiDir });
  const titles = tools.includes("codex") ? await tokens.codexTitles(tokens.folderOf(codexDir)) : new Map();

  const found = new Map();
  for (const item of items) {
    const date = dayKey(new Date(item.t));
    if (!found.has(date)) found.set(date, {});
    const rows = found.get(date)[item.provider] ||= new Map(), key = `${item.session}|${item.model}`;
    if (!rows.has(key)) rows.set(key, { session: item.session, model: item.model, t: item.t, last: item.t, ...Object.fromEntries(FIELDS.map((f) => [f, 0])) });
    const r = rows.get(key);
    r.t = Math.min(r.t, item.t); r.last = Math.max(r.last, item.t); r.turns++;
    for (const f of COUNTS) r[f] += item[f];
    if (item.cost == null) r.unpriced += item.input + item.output + item.cache_read + item.cache_write; else r.cost += item.cost;
  }
  for (const [date, byTool] of found) {
    const day = data.days.get(date) || {};
    for (const [id, map] of Object.entries(byTool)) {
      const rows = [...map.values()].map((r) => ({ ...r, cost: Math.round(r.cost * 1e9) / 1e9 }));
      // Fewer tokens than were saved means logs were deleted since: keep the fuller day.
      if (!day[id] || totalOf(rows) >= totalOf(day[id])) day[id] = rows;
    }
    data.days.set(date, day);
  }
  for (const [id, m] of metas) {
    const s = data.sessions.get(id) || { cwd: null, title: null };
    data.sessions.set(id, { cwd: m.cwd ? tokens.projectOf(m.cwd).cwd : s.cwd, title: m.title || (m.codexId && titles.get(m.codexId)) || s.title });
  }
  // Days are complete only as far back as the tool keeps its logs, and when all of them were read.
  const complete = !coverage.skipped_files && !coverage.truncated;
  for (const id of tools) {
    const kept = id === "claude" ? await tokens.claudeKeepsDays(tokens.folderOf(claudeDir)) : id === "gemini" ? 30 : LOOK_BACK_DAYS;
    const from = Math.max(since, startOfDay(now, Math.max(0, Math.min(kept, LOOK_BACK_DAYS) - 1)));
    const covered = data.tools[id]?.covered || [];
    data.tools[id] = { recorded: now, covered: complete ? cover(covered, dayKey(new Date(from)), dayKey(new Date(now))) : covered };
  }
  const oldest = dayKey(new Date(startOfDay(now, KEEP_DAYS)));
  for (const date of data.days.keys()) if (date < oldest) data.days.delete(date);
  data.prices = PRICES_CHECKED;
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

function itemsIn(data, tools, range) {
  const items = [];
  for (const [date, day] of data.days) {
    if (date < range.from || date > range.to) continue;
    for (const provider of tools) for (const r of day[provider] || []) items.push({ ...r, provider, date });
  }
  return items;
}
const firstSaved = (data, tools) => [...data.days].filter(([, day]) => tools.some((id) => day[id]?.length)).map(([date]) => date).sort()[0] || null;

function summarise(data, tools, range, now) {
  const saved = firstSaved(data, tools);
  // Days before anything was saved are left out instead of shown as days without usage.
  const from = saved && saved > range.from ? (saved > range.to ? range.to : saved) : range.from;
  const firstDay = localDay(from), lastDay = localDay(range.to);
  return tokens.summarise(itemsIn(data, tools, range), { metas: data.sessions, titles: new Map(), coverage: { providers: tools, skipped_files: 0, truncated: false },
    days: Math.round((lastDay - firstDay) / DAY) + 1, since: firstDay.getTime(),
    until: range.to === dayKey(new Date(now)) ? recordedAt(data, tools) || now : startOfDay(lastDay, -1) - 1, firstDay, today: lastDay });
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
    const now = options.now ?? Date.now(), tools = on(options.enabled), range = savedRange(options.period, now);
    // A month that is over needs no newer reading than one made after it ended.
    const data = await update(options, Math.max(FRESH_MS, now - startOfDay(localDay(range.to), -1)));
    return { ...summarise(data, tools, range, now), hourly: [], period: options.period, previous: comparison(data, tools, options.period, now),
      saved: { complete: covers(data, tools, range), complete_from: completeFrom(data, tools) } };
  });
}

// scanPrevious, from the saved days when the logs no longer go back far enough.
async function previousTotals(options) {
  const result = await tokens.scanPrevious(options);
  if (result.reason !== "history" || !options.file) return result;
  return inTurn(async () => {
    const now = options.now ?? Date.now();
    // Only finished days are compared, so any reading made today will do.
    const saved = comparison(await update(options, now - startOfDay(now)), on(options.enabled), result.days, now);
    return saved.available ? saved : result;
  });
}

// What is saved, by month, newest first. maxAge: how old the last reading may be.
function savedMonths(options) {
  return inTurn(async () => {
    const now = options.now ?? Date.now(), tools = on(options.enabled), current = dayKey(new Date(now)).slice(0, 7);
    const data = await update(options, options.maxAge ?? FRESH_MS);
    const months = [...new Set([...data.days.keys()].map((date) => date.slice(0, 7)))].sort().reverse().map((month) => {
      const range = savedRange(month, now), { summary } = summarise(data, tools, range, now);
      return { month, total: summary.total, cost: summary.cost, priced: summary.priced, sessions: summary.sessions,
        complete: covers(data, tools, range), current: month === current };
    }).filter((m) => m.total);
    return { months, first: firstSaved(data, tools), complete_from: completeFrom(data, tools), recorded: recordedAt(data, tools) || now };
  });
}

function clearSaved({ file }) {
  return inTurn(async () => {
    for (const name of [file, `${file}.tmp`, `${file}.damaged`]) await fs.promises.rm(name, { force: true });
    return true;
  });
}

module.exports = { ...tokens, savedReport, savedMonths, previousTotals, clearSaved };
