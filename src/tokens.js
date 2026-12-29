const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const paths = require("./paths");
const { claudeConfigDir, codexHome } = paths;
const { count, text, modelName } = require("./token-usage");
const { sourceFiles, readSource } = require("./token-sources");
const { fields: recordFields } = require("./token-records");
const { selected, enabledAt, timings } = require("./provider-history");
const { createIndex } = require("./token-index");
const { costOf, modelIdentity, PRICES_CHECKED } = require("./pricing");
const { periodStart, previousPeriod, dayKey } = require("./report-period");
const fileCache = new Map();
const MAX_CACHED_ROWS = 20_000;
let cachedRows = 0;
const MAX_FILES = 1000, MAX_LINE = 8 * 1024 * 1024;
const digest = (s) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 16);
const empty = () => ({ total: 0, input: 0, output: 0, cache_read: 0, cache_write: 0, reasoning: 0, turns: 0, cost: 0, unpriced: 0 });
function parse(text) { try { return JSON.parse(text); } catch { return null; } }
// Token fields of one response. cache_write_1h is the part of cache_write kept for an hour (Claude).
// Codex counts cached and newly cached tokens within input_tokens; they are split out here.
function usage(u, codex = false) {
  const input = count(u.input_tokens), output = count(u.output_tokens);
  const cached = codex ? Math.min(input, count(u.cached_input_tokens)) : count(u.cache_read_input_tokens);
  const written = codex ? Math.min(input - cached, count(u.cache_write_input_tokens))
    : count(u.cache_creation_input_tokens ?? (count(u.cache_creation?.ephemeral_1h_input_tokens) + count(u.cache_creation?.ephemeral_5m_input_tokens)));
  return { input: codex ? input - cached - written : input, output, cache_read: cached, cache_write: written,
    cache_write_1h: codex ? 0 : Math.min(written, count(u.cache_creation?.ephemeral_1h_input_tokens)),
    reasoning: Math.min(output, count(codex ? u.reasoning_output_tokens : u.output_tokens_details?.thinking_tokens)) };
}
// meta collects what names the session: its folder and the title the tool gave it. Never message content.
async function claudeRows(lines, meta = {}) {
  const messages = new Map();
  let index = 0;
  for await (const line of lines) {
    index++;
    const j = parse(line);
    if (!j) continue;
    if (!meta.cwd && text(j.cwd, 1024)) meta.cwd = text(j.cwd, 1024);
    if (j.type === "ai-title" && text(j.aiTitle)) meta.title = text(j.aiTitle);
    if (j.type && j.type !== "assistant") continue;
    const u = j.message?.usage || j.usage;
    if (!u) continue;
    const value = usage(u), key = j.message?.id || j.uuid || `row:${index}`;
    const prior = messages.get(key);
    if (prior) for (const field of Object.keys(value)) value[field] = Math.max(value[field], prior[field]);
    // The same response is repeated in a resumed session's file; the id and request identify it across files.
    messages.set(key, { t: prior?.t || Date.parse(j.timestamp || j.created_at), ...value,
      key: j.message?.id ? `${j.message.id}:${j.requestId || ""}` : null,
      model: modelName(j.message?.model || j.model, prior?.model || "claude-unknown").replace(/^claude-/, ""),
      // Priced differently: fast mode and US-only inference.
      ...(u.speed === "fast" || prior?.speed ? { speed: "fast" } : {}), ...(u.inference_geo === "us" || prior?.geo ? { geo: "us" } : {}) });
  }
  return [...messages.values()].filter((m) => m.input || m.output || m.cache_read || m.cache_write);
}
async function codexRows(lines, meta = {}) {
  const items = [];
  let model = "Unknown Codex model", previous = null;
  const seen = new Set();
  for await (const line of lines) {
    const j = parse(line); if (!j) continue;
    if (["turn_context", "session_meta"].includes(j.type) && j.payload?.model) model = modelName(j.payload.model, model);
    if (j.type === "session_meta" && j.payload) {
      if (text(j.payload.id)) meta.id = text(j.payload.id);
      if (text(j.payload.cwd, 1024)) meta.cwd = text(j.payload.cwd, 1024);
    } else if (j.type === "turn_context" && !meta.cwd && text(j.payload?.cwd, 1024)) meta.cwd = text(j.payload.cwd, 1024);
    if (j.payload?.type !== "token_count" || !j.payload.info) continue;
    const info = j.payload.info, cumulative = info.total_token_usage;
    let u = info.last_token_usage;
    if (cumulative) {
      const current = Object.fromEntries(["input_tokens", "output_tokens", "cached_input_tokens", "cache_write_input_tokens", "reasoning_output_tokens"].map((k) => [k, count(cumulative[k])]));
      if (previous && Object.keys(current).every((k) => current[k] === previous[k])) continue;
      if (previous && current.input_tokens >= previous.input_tokens && current.output_tokens >= previous.output_tokens)
        u = Object.fromEntries(Object.keys(current).map((k) => [k, Math.max(0, current[k] - previous[k])]));
      // Prefer the last turn on resume. Some clients only provide cumulative counters.
      else if (!u) u = current;
      previous = current;
    } else {
      const key = `${j.timestamp}|${JSON.stringify(u)}`;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    if (!u) continue;
    const value = usage(u, true);
    if (!value.input && !value.output && !value.cache_read && !value.cache_write) continue;
    // A rollout may still be in sessions when its archived copy is scanned.
    const key = meta.id ? "codex:" + digest(JSON.stringify([meta.id, j.timestamp, cumulative ? previous : value])) : null;
    items.push({ key, t: Date.parse(j.timestamp), model: modelName(info.model || j.payload.model, model), ...value });
  }
  return items;
}
// Gemini CLI appends the full message again when usage arrives. Older JSON sessions
// may coexist with their migrated JSONL copy. Keep one reading per response.
async function geminiRows(lines, meta) {
  const messages = new Map();
  for await (const line of lines) {
    const record = parse(line);
    if (!record) continue;
    if (record.sessionId && Array.isArray(record.directories)) meta.cwd = text(record.directories[0], 1024);
    if (text(record.summary)) meta.title = text(record.summary);
    for (const msg of Array.isArray(record.messages) ? record.messages : [record]) {
      const u = msg?.tokens;
      if (msg?.type !== "gemini" || !u) continue;
      const input = count(u.input) + count(u.tool), cached = Math.min(input, count(u.cached));
      const reasoning = count(u.thoughts), output = count(u.output) + reasoning;
      if (!input && !output) continue;
      const key = msg.id ? "gemini:" + msg.id : null;
      messages.set(key || messages.size, { key, t: Date.parse(msg.timestamp), model: modelName(msg.model, "gemini-unknown"),
        input: input - cached, output, reasoning, cache_read: cached, cache_write: 0 });
    }
  }
  return [...messages.values()];
}

// Filter raw bytes before decoding JSON. A multi-GB log can consist almost entirely
// of tool output. Bound individual records, never discard the rest of a session.
const yieldTurn = () => new Promise((resolve) => setImmediate(resolve));
async function* transcriptLines(file, state, provider, meta) {
  const fields = {
    ...recordFields,
    claude: ['"usage"', '"aiTitle"'],
    codex: ['"token_count"', '"turn_context"', '"session_meta"'],
    gemini: ['"tokens"', '"sessionId"', '"summary"'],
  }[provider].map((field) => Buffer.from(field));
  const input = fs.createReadStream(file, { highWaterMark: 512 * 1024 });
  let parts = [], size = 0, relevant = false, suffix = "";
  function take(part, complete) {
    size += part.length;
    if (size <= MAX_LINE) parts.push(part);
    if (!relevant) {
      relevant = fields.some((f) => part.includes(f));
      if (!relevant && suffix) {
        const boundary = suffix + part.toString("latin1", 0, 16);
        relevant = fields.some((f) => boundary.includes(f.toString()));
      }
      if (!complete) suffix = part.toString("latin1", Math.max(0, part.length - 16));
    }
    if (!complete) return;
    let line;
    if (size > MAX_LINE) {
      // Oversize tool output without a usage field cannot contribute tokens.
      if (relevant || parts[0]?.[0] !== 0x7b) state.truncated = true;
    } else if (relevant || (provider === "claude" && !meta.cwd && size <= 65536 && parts.some((p) => p.includes('"cwd"')))) {
      line = (parts.length === 1 ? parts[0] : Buffer.concat(parts, size)).toString("utf8");
    }
    parts.length = 0;
    size = 0;
    relevant = false;
    suffix = "";
    return line;
  }
  for await (const chunk of input) {
    let start = 0, end;
    while ((end = chunk.indexOf(10, start)) !== -1) {
      const line = take(chunk.subarray(start, end), true);
      if (line) yield line;
      start = end + 1;
    }
    if (start < chunk.length) take(chunk.subarray(start), false);
  }
  if (size) {
    const line = take(Buffer.alloc(0), true);
    if (line) yield line;
  }
}

function cacheFile(file, value) {
  if (fileCache.has(file)) {
    cachedRows -= fileCache.get(file).items.length;
    fileCache.delete(file);
  }
  // Large reports still include every row, but do not retain them between scans.
  if (value.items.length > MAX_CACHED_ROWS) return;
  while (fileCache.size && (cachedRows + value.items.length > MAX_CACHED_ROWS || fileCache.size >= MAX_FILES * 2)) {
    const oldest = fileCache.keys().next().value;
    cachedRows -= fileCache.get(oldest).items.length;
    fileCache.delete(oldest);
  }
  fileCache.set(file, value);
  cachedRows += value.items.length;
}
// Claude keeps a workflow's agents deeper: <session>/subagents/workflows/<run>/agent-*.jsonl.
const withinAgents = (dir) => dir.split(path.sep).includes("subagents");
async function filesIn(root, since, coverage, provider, depth = 0, files = []) {
  let entries; try { entries = await fs.promises.readdir(root, { withFileTypes: true }); } catch (err) {
    if (err.code !== "ENOENT") coverage.skipped_files++;
    return files;
  }
  // Limit outstanding stat calls. Preserve directory order for equal modification times.
  for (let start = 0; start < entries.length; start += 24) {
    if (files.length >= MAX_FILES * 5) { coverage.truncated = true; break; }
    const batch = await Promise.all(entries.slice(start, start + 24).map(async (entry) => {
      const file = path.join(root, entry.name);
      if (entry.isDirectory() && (depth < 3 || (provider === "claude" && depth < 5 && withinAgents(file)))) {
        if (provider === "gemini" && depth === 1 && entry.name !== "chats") return;
        return { dir: file };
      }
      if (!entry.isFile()) return;
      if (provider === "gemini" ? depth < 2 || !/\.jsonl?$/.test(entry.name) : !entry.name.endsWith(".jsonl")) return;
      // A workflow's folder also holds its journal, which repeats what its agents returned.
      if (depth > 3 && provider === "claude" && !entry.name.startsWith("agent-")) return;
      try {
        const stat = await fs.promises.stat(file);
        if (stat.mtimeMs >= since) return { file, stat };
      } catch { coverage.skipped_files++; }
    }));
    for (const entry of batch) {
      if (!entry) continue;
      if (files.length >= MAX_FILES * 5) { coverage.truncated = true; break; }
      if (entry.dir) await filesIn(entry.dir, since, coverage, provider, depth + 1, files);
      else files.push(entry);
    }
  }
  return files;
}
// A Claude sub-agent's transcript (<project>/<session>/subagents/agent-*.jsonl, or deeper for a
// workflow's agents) belongs to the session that started it, whose own transcript is
// <project>/<session>.jsonl.
function sessionFile(provider, file) {
  if (provider !== "claude") return { file, agent: false };
  for (let dir = path.dirname(file), up = 0; up < 3; up++, dir = path.dirname(dir)) {
    if (path.basename(dir) === "subagents") return { file: `${path.dirname(dir)}.jsonl`, agent: true };
  }
  return { file, agent: false };
}
async function readTranscript(provider, entry, coverage) {
  const { file, stat, kind, wal } = entry;
  const stamp = wal ? `${wal.mtimeMs}:${wal.size}` : null;
  const cached = fileCache.get(file);
  if (cached && cached.mtime === stat.mtimeMs && cached.size === stat.size && cached.stamp === stamp)
    return entry.meta ? { ...cached, meta: entry.meta } : cached;
  const index = stat.size >= 1024 * 1024 && ["claude", "codex"].includes(provider) && coverage.index;
  const indexId = index && digest(`${provider}|${file}`);
  const hit = index && index.read(indexId, provider, stat);
  if (hit) {
    cacheFile(file, hit);
    return hit;
  }
  try {
    const state = { truncated: false }, meta = entry.meta || {};
    const owner = sessionFile(provider, file);
    let items;
    if (kind) items = await readSource(entry, meta, state, transcriptLines);
    else {
      const legacy = provider === "gemini" && file.endsWith(".json");
      if (legacy && stat.size > 32 * 1024 * 1024) { coverage.skipped_files++; return null; }
      const lines = legacy ? [await fs.promises.readFile(file, "utf8")] : transcriptLines(file, state, provider, meta);
      items = await ({ claude: claudeRows, codex: codexRows, gemini: geminiRows })[provider](lines, meta);
    }
    const session = digest(`${provider}|${meta.id || owner.file}`);
    if (meta.id) meta.id = digest(meta.id);
    const sessions = new Map();
    const data = { mtime: stat.mtimeMs, size: stat.size, stamp, truncated: state.truncated, session, sessions, agent: owner.agent, meta,
      items: items.map(({ source, ...item }) => {
        const id = source ? digest(`${provider}|${source.id}`) : session;
        if (source) {
          const meta = sessions.get(id) || {};
          sessions.set(id, { cwd: meta.cwd || source.cwd, title: meta.title || source.title });
        }
        return { ...item, key: item.key ? digest(item.key) : null, provider, session: id, cost: costOf(provider, item.model, item) };
      }) };
    if (index) index.save(indexId, provider, stat, data);
    cacheFile(file, data);
    await yieldTurn();
    return data;
  } catch { coverage.skipped_files++; return null; }
}

// Overlap small file reads but stream a large log on its own. Yield results in
// newest-first order even when an older, shorter copy finishes reading first.
async function* transcripts(provider, files, coverage) {
  const small = 128 * 1024;
  for (let i = 0; i < files.length;) {
    let end = i + 1;
    if (files[i].stat.size <= small) {
      while (end < files.length && end - i < 6 && files[end].stat.size <= small) end++;
    }
    const batch = await Promise.all(files.slice(i, end).map((file) => readTranscript(provider, file, coverage)));
    for (const data of batch) if (data) yield data;
    i = end;
  }
}

// metas: session id -> { cwd, title, codexId, agents }, from the transcripts read.
async function scan(provider, files, since, now, coverage, metas, include) {
  const modified = (f) => Math.max(f.stat.mtimeMs, f.wal?.mtimeMs || 0);
  files.sort((a, b) => modified(b) - modified(a));
  if (files.length > MAX_FILES) coverage.truncated = true;
  const result = [];
  for await (const cached of transcripts(provider, files.slice(0, MAX_FILES), coverage)) {
    if (cached.truncated) coverage.truncated = true;
    let used = false;
    for (const item of cached.items) if (Number.isFinite(item.t) && item.t >= since && item.t <= now && include(item.t)) {
      result.push(item);
      used = true;
    }
    if (!used || !cached.session) continue;
    if (cached.sessions.size) {
      for (const [id, meta] of cached.sessions) metas.set(id, meta);
      continue;
    }
    // The session's own transcript names it; a sub-agent's only fills in a missing folder.
    const m = metas.get(cached.session) || { cwd: null, title: null, codexId: null, agents: 0 };
    if (cached.agent) { m.agents++; m.cwd ||= cached.meta.cwd || null; } else {
      m.cwd = cached.meta.cwd || m.cwd; m.title = cached.meta.title || m.title;
      if (provider === "codex") m.codexId = cached.meta.id || m.codexId;
    }
    metas.set(cached.session, m);
  }
  return result;
}
// cost: USD at list prices of the responses that have one; unpriced: tokens of those that do not.
// An item is one response, or a saved day's total of a session and model, which has turns and unpriced.
function add(target, item) {
  target.input += item.input;
  target.output += item.output;
  target.cache_read += item.cache_read;
  target.cache_write += item.cache_write;
  target.reasoning += item.reasoning;
  const tokens = item.input + item.output + item.cache_read + item.cache_write;
  target.total += tokens; target.turns += item.turns ?? 1;
  if (item.unpriced != null) { target.unpriced += item.unpriced; target.cost += item.cost; }
  else if (item.cost == null) target.unpriced += tokens; else target.cost += item.cost;
}
// Codex's thread names, the titles its own session list shows.
async function codexTitles(codexDir) {
  const titles = new Map();
  let raw = "";
  try { raw = await fs.promises.readFile(path.join(codexDir, "session_index.jsonl"), "utf8"); } catch { return titles; }
  for (const line of raw.split("\n")) {
    const e = parse(line);
    if (e && typeof e.id === "string" && text(e.thread_name)) titles.set(digest(e.id), text(e.thread_name));
  }
  return titles;
}
// Keep sub-cent amounts through aggregation, including single cached tokens.
const round = (usd) => Math.round(usd * 1e9) / 1e9;
// The last part of the folder; a drive or file-system root keeps its own name (D:, /).
function folderName(cwd) {
  if (!cwd) return null;
  const trimmed = cwd.replace(/[\\/]+$/, "");
  return path.win32.basename(path.posix.basename(trimmed)) || trimmed || cwd;
}
const finish = (x) => ({ ...x, cost: round(x.cost), priced: x.unpriced === 0 });
const byCost = (a, b) => b.cost - a.cost || b.total - a.total;
// The project a session belongs to: its folder. A worktree Claude Code made for a task is part of
// its repository, and a Windows folder is the same whatever its slashes and letter case.
function projectOf(cwd) {
  if (!cwd) return { id: digest("project|"), cwd: null };
  const root = cwd.replace(/[\\/]\.claude[\\/]worktrees[\\/].*$/, "").replace(/(.)[\\/]+$/, "$1");
  const windows = /^[a-z]:|^\\\\/i.test(root);
  return { id: digest(`project|${windows ? root.replace(/\//g, "\\").toLowerCase() : root}`), cwd: root };
}
// Totals per project, from the finished sessions, highest cost first.
function projectBreakdown(sessions) {
  const projects = new Map();
  for (const s of sessions) {
    const { id, cwd } = projectOf(s.cwd);
    const p = projects.get(id) || { ...empty(), id, name: folderName(cwd), cwd, tools: [], sessions: 0, last: 0 };
    for (const field of Object.keys(empty())) p[field] += s[field];
    if (!p.tools.includes(s.provider)) p.tools.push(s.provider);
    p.sessions++; p.last = Math.max(p.last, s.last);
    projects.set(id, p);
  }
  // Two folders with the same name are told apart by the folder they are in.
  const named = new Map();
  for (const p of projects.values()) if (p.name) named.set(p.name.toLowerCase(), (named.get(p.name.toLowerCase()) || 0) + 1);
  return [...projects.values()].map((p) => {
    const parent = p.name && named.get(p.name.toLowerCase()) > 1 ? folderName(p.cwd.replace(/[\\/][^\\/]+$/, "")) : null;
    return finish({ ...p, name: parent ? `${parent}/${p.name}` : p.name });
  }).sort(byCost);
}
// The model determines the price and company. Keep client-specific rows for drill-down
// and merge the same model across clients here. Never sum percentages or rounded cents.
function companyBreakdown(models) {
  const groups = new Map();
  for (const m of models) {
    const { company, key } = modelIdentity(m.provider, m.model);
    if (!groups.has(company)) groups.set(company, { ...empty(), company, models: new Map() });
    const group = groups.get(company);
    if (!group.models.has(key)) group.models.set(key, { ...empty(), model: key, sources: [] });
    const row = group.models.get(key);
    if (!row.sources.includes(m.provider)) row.sources.push(m.provider);
    for (const field of Object.keys(empty())) {
      const amount = m[field] ?? (field === "unpriced" && m.priced === false ? m.total : 0);
      group[field] += amount;
      row[field] += amount;
    }
  }
  return [...groups.values()].map(({ models, ...group }) => ({
    ...finish(group), models: [...models.values()].map(finish).sort(byCost),
  })).sort(byCost);
}

const PERIODS = [1, 7, 14, 30];
const folderOf = (value) => typeof value === "function" ? value() : value;
// Every response between since and until in the enabled tools' logs, each once, with what names its session.
async function collect(since, until, options) {
  const index = createIndex(options);
  try { return await collectFromTools(since, until, options, index); }
  finally { index?.close(); }
}

async function collectFromTools(since, until, options, index) {
  const { enabled, history } = options;
  const coverage = { providers: selected(enabled), skipped_files: 0, truncated: false };
  if (history) coverage.timing = timings(history, since, until);
  // Files are newest first, so the copy in the resumed session is the one kept.
  const seenKeys = new Set(), metas = new Map(), items = [];
  // A tool switched off in the last month can still have usage in the
  // selected period. Use its saved responses without touching its directory.
  const active = [...coverage.providers];
  for (const [provider, snapshot] of Object.entries(options.closed || {})) {
    const from = Math.max(since, options.startByTool?.[provider] || 0);
    if (snapshot.partial && active.includes(provider)) continue;
    if (snapshot.partial && snapshot.until >= from && !active.includes(provider)) {
      coverage.truncated = true;
      (coverage.partial ||= []).push(provider);
    }
    for (const row of snapshot.rows) {
      if (row.t < from || row.t > until || row.t > snapshot.until || !enabledAt(history, provider, row.t, false)) continue;
      if (!coverage.providers.includes(provider)) coverage.providers.push(provider);
      items.push({ ...row, provider });
      if (options.sessions?.has(row.session)) metas.set(row.session, options.sessions.get(row.session));
    }
  }
  const locations = { claude: claudeConfigDir, codex: codexHome, gemini: paths.geminiHome, grok: paths.grokHome,
    cursor: paths.cursorCliDir, copilot: () => process.env.COPILOT_HOME || path.join(paths.home(), ".copilot"),
    amp: paths.ampDataDir, qwen: paths.qwenHome, kimi: paths.kimiCodeHome, kiro: paths.kiroHome,
    opencode: paths.opencodeDataDir, windsurf: paths.devinDataDir };
  const folders = { claude: ["projects"], codex: ["sessions", "archived_sessions"], gemini: ["tmp"] };
  for (const provider of active) {
    const changes = history?.[provider], closed = options.closed?.[provider];
    let from = Math.max(since, options.startByTool?.[provider] || 0);
    if (changes?.[0]?.[1] === false) from = Math.max(from, changes[1]?.[0] ?? Infinity);
    // A completed snapshot covers the previous interval in full. Only read
    // logs new enough to contain a more recent response.
    if (closed && !closed.partial && from >= closed.from) from = Math.max(from, closed.until + 1);
    if (from > until) continue;
    const dir = folderOf(options[provider + "Dir"] || locations[provider]);
    const state = { skipped_files: 0, truncated: false, index };
    const include = (t) => enabledAt(history, provider, t, true) && (!closed || closed.partial || t < closed.from || t > closed.until);
    const accept = async (files) => {
      for (const item of await scan(provider, files, from, until, state, metas, include)) {
        if (item.key && seenKeys.has(item.key)) continue;
        if (item.key) seenKeys.add(item.key);
        items.push(item);
      }
    };
    for (const folder of folders[provider] || []) await accept(await filesIn(path.join(dir, folder), from, state, provider));
    if (provider !== "claude" && provider !== "codex")
      await accept(await sourceFiles(provider, dir, from, state, !!options[provider + "Dir"]));
    if (state.skipped_files || state.truncated) {
      (coverage.partial ||= []).push(provider);
      coverage.skipped_files += state.skipped_files;
      coverage.truncated ||= state.truncated;
    }
  }
  return { items, metas, coverage };
}

// Claude Code deletes transcripts after 30 days unless its settings say otherwise.
async function claudeKeepsDays(dir) {
  const settings = parse(await fs.promises.readFile(path.join(dir, "settings.json"), "utf8").catch(() => ""));
  return Number.isFinite(settings?.cleanupPeriodDays) ? settings.cleanupPeriodDays : 30;
}
// Totals of the period before the one scanTokens reports, per tool and per project. A period whose
// logs may be gone or could not all be read has no totals: it would make the current one look like a rise.
async function scanPrevious(options = {}) {
  const { days = 7, enabled = {}, claudeDir = claudeConfigDir, now = Date.now } = options;
  const numDays = PERIODS.includes(Number(days)) ? Number(days) : 7;
  const { since, until } = previousPeriod(typeof now === "function" ? now() : now, numDays);
  const none = (reason) => ({ days: numDays, since, until, available: false, reason });
  if (numDays > 14 || (enabled.claude !== false && await claudeKeepsDays(folderOf(claudeDir)) < numDays * 2)) return none("history");
  const { items, metas, coverage } = await collect(since, until, options);
  if (coverage.skipped_files || coverage.truncated) return none("partial");
  const summary = empty(), tools = {}, projects = {}, sessions = new Set();
  for (const item of items) {
    add(summary, item); add(tools[item.provider] ||= empty(), item);
    add(projects[projectOf(metas.get(item.session)?.cwd).id] ||= empty(), item);
    sessions.add(item.session);
  }
  const each = (rows) => Object.fromEntries(Object.entries(rows).map(([id, row]) => [id, finish(row)]));
  return { days: numDays, since, until, available: true, reason: null,
    summary: { ...finish(summary), sessions: sessions.size }, by_provider: each(tools), by_project: each(projects) };
}

async function scanTokens(options = {}) {
  const { days = 7, enabled = {}, codexDir = codexHome, now = Date.now } = options;
  const nowMs = typeof now === "function" ? now() : now;
  const numDays = PERIODS.includes(Number(days)) ? Number(days) : 7;
  const today = new Date(nowMs), since = periodStart(nowMs, numDays);
  const firstDay = new Date(since);
  firstDay.setHours(0, 0, 0, 0);
  const { items, metas, coverage } = await collect(since, nowMs, options);
  const titles = enabled.codex === false ? new Map() : await codexTitles(folderOf(codexDir));
  return summarise(items, { metas, titles, coverage, days: numDays, since, until: nowMs, firstDay, today });
}

// The report of a period from its responses, or from saved daily totals (items with a date).
function summarise(items, { metas, titles, coverage, days: numDays, since, until, firstDay, today }) {
  const summary = empty(), byProvider = Object.fromEntries(coverage.providers.map((p) => [p, empty()])), models = new Map(), sessions = new Map(), daily = new Map();
  const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, label: `${hour}:00`, tokens: 0, turns: 0 }));
  for (const item of items) {
    add(summary, item); add(byProvider[item.provider], item);
    const instant = new Date(item.t);
    const key = `${item.provider}:${item.model}`, date = item.date || dayKey(instant);
    const m = models.get(key) || { ...empty(), id: digest(key), provider: item.provider, model: item.model, days: new Map(), sessions: new Set() };
    add(m, item); m.sessions.add(item.session);
    const md = m.days.get(date) || { ...empty(), date }; add(md, item); m.days.set(date, md); models.set(key, m);
    const d = daily.get(date) || { ...empty(), date, label: instant.toLocaleDateString(undefined, { month: "short", day: "numeric" }) };
    add(d, item); daily.set(date, d);
    const session = sessions.get(item.session) || { ...empty(), id: item.session, provider: item.provider, first: item.t, last: item.t, models: new Map() };
    add(session, item); session.first = Math.min(session.first, item.t); session.last = Math.max(session.last, item.last ?? item.t);
    const sm = session.models.get(key) || { ...empty(), id: m.id, model: item.model };
    add(sm, item); session.models.set(key, sm); sessions.set(item.session, session);
    if (item.date) {
      for (const [hour, tokens, turns] of item.hours || []) {
        hourly[hour].tokens += tokens;
        hourly[hour].turns += turns;
      }
      continue;
    }
    const hour = hourly[instant.getHours()];
    hour.tokens += item.input + item.output + item.cache_read + item.cache_write;
    hour.turns += item.turns ?? 1;
  }
  const prompt = summary.input + summary.cache_read + summary.cache_write;
  summary.cache_efficiency_pct = prompt > 0 ? Math.round(summary.cache_read / prompt * 1000) / 10 : 0;
  for (let day = new Date(firstDay); day <= today; day.setDate(day.getDate() + 1)) {
    const date = dayKey(day);
    if (!daily.has(date)) daily.set(date, { ...empty(), date, label: day.toLocaleDateString(undefined, { month: "short", day: "numeric" }) });
  }
  summary.avg_turn_tokens = summary.turns ? Math.round(summary.total / summary.turns) : 0;
  summary.sessions = sessions.size;
  const pricing = { basis: "API list prices", checked: PRICES_CHECKED, unpriced_tokens: summary.unpriced,
    priced_pct: summary.total ? Math.round((summary.total - summary.unpriced) / summary.total * 1000) / 10 : 100 };
  // Each session with its folder and title (as the tool named it) and what each model used in it.
  const bySession = [...sessions.values()].map((s) => {
    const meta = metas.get(s.id) || {};
    return { ...finish(s), folder: folderName(meta.cwd), cwd: meta.cwd || null,
      title: meta.title || (meta.codexId && titles.get(meta.codexId)) || null, agents: meta.agents || 0,
      models: [...s.models.values()].map(finish).sort((a, b) => b.total - a.total) };
  }).sort((a, b) => b.last - a.last);
  const used = (id) => bySession.filter((s) => s.provider === id).length;
  return { days: numDays, since, until, summary: finish(summary), coverage, pricing,
    by_company: companyBreakdown(models.values()),
    by_provider: Object.fromEntries(coverage.providers.map((id) => [id, { ...finish(byProvider[id]), sessions: used(id) }])),
    by_project: projectBreakdown(bySession),
    // Cumulative per model: every session that used it, and what an average session spent on it.
    by_model: [...models.values()].map(({ days, sessions: used, ...m }) => ({ ...finish(m), company: modelIdentity(m.provider, m.model).company, cached: m.cache_read,
      pct: summary.total ? Math.round(m.total / summary.total * 100) : 0, sessions: used.size,
      avg_session_tokens: Math.round(m.total / used.size), avg_session_cost: round(m.cost / used.size),
      daily: [...days.values()].map(finish).sort((a, b) => a.date.localeCompare(b.date)) })).sort((a, b) => b.total - a.total),
    by_session: bySession,
    daily: [...daily.values()].map((d) => ({ ...finish(d), cached: d.cache_read })).sort((a, b) => a.date.localeCompare(b.date)), hourly };
}
const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""').replace(/^[=+@-]/, "'$&")}"`;
// Blank when nothing in the row has a list price.
const usd = (x) => (Number.isFinite(x.cost) && (x.priced || x.cost > 0)
  ? x.cost.toFixed(9).replace(/(\.\d{4}\d*?)0+$/, "$1") : "");
const iso = (t) => (Number.isFinite(t) ? new Date(t).toISOString() : "");
// Exports. A selected model limits every format to that model, and sessions to their use of it.
// Projects cover every model, with what each cost in the previous period when that is known.
function modelExport(tokens, format, selected = "all", previous = null) {
  const all = !selected || selected === "all";
  const models = (tokens?.by_model || []).filter((m) => all || m.id === selected);
  const sessions = (tokens?.by_session || []).flatMap((s) => {
    const included = (s.models || []).filter((m) => all || m.id === selected);
    if (!included.length) return [];
    if (all) return [s];
    const total = included.reduce((sum, m) => sum + m.total, 0);
    const cost = round(included.reduce((sum, m) => sum + (m.cost || 0), 0));
    return [{ ...s, models: included, total, cost, priced: included.every((m) => m.priced) }];
  });
  const name = (s) => ({ provider: s.provider, session: s.id, folder: s.folder, title: s.title, first: iso(s.first), last: iso(s.last) });
  if (format === "models-json") {
    let pricing = tokens?.pricing;
    if (!all && pricing) {
      const total = models.reduce((sum, m) => sum + m.total, 0);
      const unpriced = models.reduce((sum, m) => sum + (m.unpriced || 0), 0);
      pricing = { ...pricing, unpriced_tokens: unpriced, priced_pct: total ? Math.round((total - unpriced) / total * 1000) / 10 : 100 };
    }
    return JSON.stringify({ unit: "observed_tokens", cost_unit: "USD at API list prices; subscription plans are not billed per token", days: tokens?.days,
      since: tokens?.since, until: tokens?.until, coverage: tokens?.coverage, pricing, by_company: companyBreakdown(models), by_model: models,
      ...(all ? { by_tool: tokens?.by_provider, by_project: (tokens?.by_project || []).map(({ cwd, id, last, ...p }) => ({ ...p, last: iso(last) })) } : {}),
      by_session: sessions.map((s) => ({ ...name(s), agents: s.agents, total: s.total, cost: s.cost, priced: s.priced, models: s.models })) }, null, 2);
  }
  const fields = (m) => [m.turns, m.total, m.input, m.cache_read, m.cache_write, m.output, m.reasoning, usd(m)];
  const head = ["observations", "total_tokens", "input_uncached", "cache_read", "cache_write", "output", "reasoning_subset", "api_cost_usd"];
  let header, rows;
  if (format === "tools-csv") {
    const timing = tokens?.coverage?.timing || {}, tools = tokens?.by_provider || {};
    header = ["provider", "tracking_from", "enabled_seconds", "models", ...head];
    const ids = new Set([...Object.keys(timing), ...Object.keys(tools).filter((id) => tools[id].total)]);
    rows = [...ids].map((id) => {
      const time = timing[id], totals = tools[id];
      return [id, iso(time?.since), time ? time.ms / 1000 : "", models.filter((m) => m.provider === id).map((m) => m.model).join(" + "),
        ...(totals?.total ? fields(totals) : head.map(() => ""))];
    });
  } else if (format === "costs-csv") {
    header = ["company", "model", "sources", "total_tokens", "unpriced_tokens", "api_cost_usd"];
    rows = companyBreakdown(models).flatMap((g) => g.models.map((m) => [g.company, m.model, m.sources.join(" + "), m.total, m.unpriced,
      m.total > m.unpriced ? m.cost.toFixed(9) : ""]));
  } else if (format === "projects-csv") {
    const before = (p) => previous?.by_project?.[p.id] || { cost: 0, priced: true };
    header = ["project", "tools", "sessions", "last_seen", ...head, "previous_api_cost_usd"];
    rows = (tokens?.by_project || []).map((p) => [p.name, p.tools.join(" + "), p.sessions, iso(p.last), ...fields(p), previous?.available ? usd(before(p)) : ""]);
  } else if (format === "sessions-csv") {
    header = ["provider", "session", "folder", "title", "first_seen", "last_seen", "model", ...head];
    rows = sessions.flatMap((s) => s.models.map((m) => { const n = name(s); return [n.provider, n.session, n.folder, n.title, n.first, n.last, m.model, ...fields(m)]; }));
  } else if (format === "models-daily-csv") {
    header = ["provider", "model", "date", ...head];
    rows = models.flatMap((m) => m.daily.map((d) => [m.provider, m.model, d.date, ...fields(d)]));
  } else {
    header = ["provider", "model", "sessions", ...head];
    rows = models.map((m) => [m.provider, m.model, m.sessions, ...fields(m)]);
  }
  return [header.join(","), ...rows.map((row) => row.map(csvCell).join(","))].join("\n");
}
module.exports = { scanTokens, scanPrevious, modelExport, companyBreakdown,
  // For token-history.js.
  collect, summarise, codexTitles, claudeKeepsDays, folderOf, projectOf };
