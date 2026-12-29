// Local usage records other than the Claude, Codex and Gemini CLI transcripts.
// Resolve a root only after checking the tool's setting. Keep message bodies,
// request IDs and original filenames out of the saved totals.
const path = require("node:path");
const fs = require("node:fs/promises");
const { openDb, pbFields, pbBytes, pbNum, pbStr, pbTime, asBuffer } = require("./session-binary");
const { parseHostMeta } = require("./grok-host");
const { fromFileUri } = require("./session-records");
const { count, text, modelName, timestamp, splitUsage } = require("./token-usage");
const { eventRows, ampRows, kiroRow } = require("./token-records");
const databases = require("./token-databases");
const paths = require("./paths");

const MAX_JSON = 32 * 1024 * 1024;
const MAX_BLOB = 1024 * 1024;
async function json(file, max = 512 * 1024) {
  try {
    if ((await fs.stat(file)).size <= max) return JSON.parse(await fs.readFile(file, "utf8"));
  } catch { /* optional metadata */ }
  return null;
}

// Follow only known session layouts, never directory symlinks or arbitrary
// project trees. Include a SQLite WAL in both the date check and cache stamp.
async function filesAt(root, layout, since, coverage, kind, files, depth = 0) {
  let entries;
  try { entries = await fs.readdir(root, { withFileTypes: true }); } catch (err) {
    if (err.code !== "ENOENT") coverage.skipped_files++;
    return;
  }
  const leaf = depth === layout.length - 1, match = layout[depth];
  for (const e of entries) {
    if (files.length >= 5000) { coverage.truncated = true; return; }
    if (match && (typeof match === "string" ? e.name !== match : !match.test(e.name))) continue;
    const file = path.join(root, e.name);
    if (!leaf) {
      if (e.isDirectory()) await filesAt(file, layout, since, coverage, kind, files, depth + 1);
      continue;
    }
    if (!e.isFile()) continue;
    try {
      const stat = await fs.stat(file);
      const wal = (kind === "agy" || Object.hasOwn(databases, kind)) ? await fs.stat(file + "-wal").catch((err) => {
        if (err.code !== "ENOENT") throw err;
      }) : null;
      if (Math.max(stat.mtimeMs, wal?.mtimeMs || 0) >= since) files.push({ file, stat, kind, wal });
    } catch { coverage.skipped_files++; }
  }
}

async function sourceFiles(provider, dir, since, coverage, customRoot) {
  const files = [];
  const find = (layout, kind = provider) => filesAt(dir, layout, since, coverage, kind, files);
  const database = (file, kind = provider) => filesAt(path.dirname(file), [path.basename(file)], since, coverage, kind, files);
  if (provider === "gemini") {
    await find(["antigravity-cli", "conversations", /\.db$/], "agy");
    await find(["antigravity", "conversations", /\.db$/], "agy");
    if (files.length) {
      const cache = await json(path.join(dir, "antigravity-cli", "cache", "conversation_metadata.json"), MAX_JSON);
      for (const f of files) {
        if (path.basename(path.dirname(path.dirname(f.file))) !== "antigravity-cli") continue;
        const id = path.basename(f.file, ".db");
        const c = cache?.conversations?.[id], s = c?.summary;
        // Include real usage from local internal sessions (e.g. subagents) but
        // never use their preview, prompts or workspace for a session name.
        if (!s || c.is_internal || s.Internal || s.Cloud) continue;
        f.meta = { cwd: text(fromFileUri(s.WorkspaceURIs?.[0], process.platform), 1024), title: text(s.Title) };
      }
    }
  } else if (provider === "grok") {
    await find(["agent-host", "sessions", null, "usage.json"], "grok-host");
    const hosted = new Set(files.map((f) => path.basename(path.dirname(f.file))));
    const old = [];
    await filesAt(dir, ["sessions", null, null, "usage.json"], since, coverage, "grok", old);
    // Opening a legacy session in the host imports it under the same id.
    for (const f of old) if (!hosted.has(path.basename(path.dirname(f.file)))) files.push(f);
  } else if (provider === "amp") {
    await find(["threads", /^T-.*\.json$/i]);
    await find(["threads", null, /^T-.*\.json$/i]);
  } else if (provider === "qwen") {
    await find(["projects", null, "chats", /\.jsonl$/]);
  } else if (provider === "kimi") {
    await find(["sessions", null, null, "agents", null, "wire.jsonl"]);
    await find(["sessions", null, null, "wire.jsonl"]);
  } else if (provider === "copilot") {
    await find(["session-state", null, "events.jsonl"]);
  } else if (provider === "kiro") {
    await find(["sessions", null, /^sess_/, "messages.jsonl"]);
    await find(["sessions", "cli", /\.jsonl$/]);
    await find(["sessions", "cli", /\.json$/], "kiro-json");
    for (const root of customRoot ? [dir] : paths.kiroDataDirs()) await database(path.join(root, "data.sqlite3"), "kiro-db");
  } else if (provider === "opencode") {
    await database((!customRoot && process.env.OPENCODE_DB) || path.join(dir, "opencode.db"));
  } else if (provider === "windsurf") {
    await database(path.join((!customRoot && process.env.DEVIN_SESSIONS_DIR) || path.join(dir, "cli"), "sessions.db"));
  } else if (provider === "cursor") {
    await database(customRoot ? path.join(dir, "User", "globalStorage", "state.vscdb") : paths.cursorStateDb());
  }
  return files;
}

function agyUsage(u, t, model) {
  const input = count(pbNum(u, 2)), output = count(pbNum(u, 3));
  const cache_write = count(pbNum(u, 4)), cache_read = count(pbNum(u, 5));
  if (!input && !output && !cache_read && !cache_write) return null;
  const id = pbStr(u, 11) || pbStr(u, 7) || pbStr(u, 12);
  return { key: id ? "agy:" + id : null, t, model: model || "gemini-unknown", input, output, cache_read, cache_write,
    reasoning: Math.min(output, count(pbNum(u, 9))) };
}

// Antigravity stores the same counts on a step and on its generation. Take
// timestamps from steps and model names from generations. Older databases
// with no usage-bearing steps can have timestamped generation records alone.
function agyRows(db, state) {
  const items = [], generations = new Map(), names = new Map(), fallback = [];
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='gen_metadata'").get()) {
    for (const row of db.prepare("SELECT idx, data FROM gen_metadata WHERE length(data) <= ?").iterate(MAX_BLOB)) {
      const gen = pbFields(pbBytes(pbFields(asBuffer(row.data)), 1));
      const usage = pbFields(pbBytes(gen, 4));
      const code = pbNum(gen, 3) || pbNum(usage, 1), name = modelName(pbStr(gen, 19), null);
      const t = pbTime(pbBytes(pbFields(pbBytes(gen, 9)), 4));
      if (t && usage) {
        const item = agyUsage(usage, t, name);
        if (item) fallback.push(item);
      }
      if (!name || !code) continue;
      generations.set(row.idx, { code, name });
      names.set(code, names.has(code) && names.get(code) !== name ? null : name);
    }
  }
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='steps'").get()) return fallback;
  const rows = db.prepare("SELECT CASE WHEN length(metadata) <= ? THEN metadata END AS meta FROM steps WHERE metadata IS NOT NULL");
  for (const row of rows.iterate(MAX_BLOB)) {
    const m = pbFields(asBuffer(row.meta));
    if (!m) { state.truncated = true; continue; }
    const bytes = pbBytes(m, 9);
    if (!bytes) continue;
    const u = pbFields(bytes), t = pbTime(pbBytes(m, 1));
    if (!u || !t) { state.truncated = true; continue; }
    // Summarisation steps can point at the preceding generation. Only use
    // that name if its numeric model matches, otherwise look it up by code.
    const code = pbNum(u, 1), gen = generations.get(pbNum(pbFields(pbBytes(m, 20)), 3) || 0);
    const item = agyUsage(u, t, gen && gen.code === code ? gen.name : names.get(code));
    if (item) items.push(item);
  }
  return items.length ? items : fallback;
}

// In Grok Build cache counters are subsets of input, and reasoning is a
// subset of output. A turn may use several models and make several calls.
async function grokRows(file, data, meta, hosted, state) {
  const dir = path.dirname(file), id = path.basename(dir);
  meta.id = text(data.sessionId) || id;
  const summary = await json(path.join(dir, hosted ? "meta.json" : "summary.json"));
  const host = hosted && summary && parseHostMeta(JSON.stringify(summary), id);
  meta.cwd = text(hosted ? host?.cwd : summary?.info?.cwd, 1024);
  meta.title = text(hosted ? host?.title : summary?.generated_title);
  const items = [];
  // The session summary and per-turn totals repeat the per-model counters.
  // A cumulative summary cannot be assigned to an individual response time.
  const turns = Array.isArray(data.turns) ? data.turns : [];
  if (!turns.length && data.session?.turnCount === 1) turns.push({ ...data.session, endedAt: data.updatedAt });
  if (!turns.length && data.session?.totalTokens) state.truncated = true;
  for (const turn of turns) {
    const t = timestamp(turn?.endedAt);
    if (!Number.isFinite(t)) { state.truncated = true; continue; }
    const models = Object.entries(turn.modelUsage || {});
    if (!models.length) models.push([turn.primaryModelId, turn]);
    for (const [name, u] of models) {
      const input = count(u?.inputTokens), output = count(u?.outputTokens);
      if (!input && !output) continue;
      const model = modelName(name, "grok-unknown");
      const key = JSON.stringify(["grok", meta.id, turn.turnId || turn.turnNumber || t, model]);
      items.push({ key, t, model, turns: count(u.modelCalls) || 1,
        ...splitUsage(input, output, u.cachedReadTokens, u.cacheCreationTokens, u.reasoningTokens) });
    }
  }
  return items;
}

async function readSource({ file, stat, kind, wal }, meta, state, transcriptLines) {
  if (kind === "agy" || Object.hasOwn(databases, kind)) {
    const db = openDb(file, wal?.size > 32);
    try { return kind === "agy" ? agyRows(db, state) : databases[kind](db); } finally { db.close(); }
  }
  if (file.endsWith(".jsonl")) {
    if (kind === "kiro") {
      const session = await json(path.join(path.dirname(file), "session.json"));
      meta.id = text(session?.id);
      meta.cwd = text(session?.workspacePaths?.[0], 1024);
      meta.title = text(session?.title);
      meta.model = text(session?.modelId);
    }
    if (kind === "kimi" && path.basename(path.dirname(path.dirname(file))) === "agents") {
      const dir = path.dirname(path.dirname(path.dirname(file)));
      meta.id = path.basename(dir);
      const session = await json(path.join(dir, "state.json"));
      meta.cwd = text(session?.workDir || session?.cwd, 1024);
      meta.title = text(session?.title);
    }
    return eventRows(kind, transcriptLines(file, state, kind, meta), meta);
  }
  if (stat.size > MAX_JSON) { state.truncated = true; return []; }
  const data = JSON.parse(await fs.readFile(file, "utf8"));
  if (kind === "amp") return ampRows(data, meta);
  if (kind === "kiro-json") {
    const items = [];
    for (const event of data.history || data.messages || []) kiroRow(items, event, data.modelId || data.model_info?.model_id);
    return items;
  }
  return grokRows(file, data, meta, kind === "grok-host", state);
}

module.exports = { sourceFiles, readSource };
