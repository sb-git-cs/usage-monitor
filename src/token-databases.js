// A shared database can hold many unrelated sessions. Project only the token
// counters and session metadata from SQLite, never the conversation bodies.
const { count, text, timestamp, modelName, usage, splitUsage, hasUsage } = require("./token-usage");
const { kiroRow } = require("./token-records");

const exists = (db, name) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
function json(value) {
  try { return JSON.parse(value); } catch { return null; }
}
function add(items, session, key, t, model, counts, cwd, title) {
  if (!session || !Number.isFinite(t) || !hasUsage(counts)) return;
  items.push({ key, t, model: modelName(model, "Unknown model"), ...counts,
    source: { id: String(session), cwd: text(cwd, 1024), title: text(title) } });
}

function opencodeRows(db) {
  const items = [];
  // Both tables may coexist after migration. A message id identifies the
  // same completion in both generations of the database.
  for (const [table, parent] of [["session_message", "session_v2"], ["message", "session"]]) {
    if (!exists(db, table)) continue;
    const join = exists(db, parent), newer = table === "session_message";
    const columns = new Set(db.prepare("SELECT name FROM pragma_table_info(?)").all(parent).map((r) => r.name));
    const rows = db.prepare(`SELECT m.id, m.session_id,
      ${columns.has("directory") ? "s.directory" : "NULL"} AS cwd, ${columns.has("title") ? "s.title" : "NULL"} AS title,
      json_extract(m.data,'$.tokens') AS tokens, json_extract(m.data,'$.modelID') AS model,
      json_extract(m.data,'$.model.id') AS nested, json_extract(m.data,'$.time.completed') AS finished,
      json_extract(m.data,'$.time.created') AS started, json_extract(m.data,'$.path.cwd') AS folder
      FROM ${table} m ${join ? `LEFT JOIN ${parent} s ON m.session_id = s.id` : ""}
      WHERE json_valid(m.data) AND ${newer ? "m.type" : "json_extract(m.data,'$.role')"} = 'assistant'`);
    for (const row of rows.iterate()) {
      const u = json(row.tokens);
      if (!u) continue;
      // OpenCode records reasoning separately from text output.
      const value = usage(u.input, count(u.output) + count(u.reasoning), u.cache?.read, u.cache?.write, u.reasoning);
      add(items, row.session_id, "opencode:" + row.id, timestamp(row.finished || row.started),
        row.model || row.nested, value, row.cwd || row.folder, row.title);
    }
  }
  return items;
}

function devinRows(db) {
  const items = [];
  if (!exists(db, "message_nodes")) return items;
  const rows = db.prepare(`SELECT m.session_id, m.created_at, s.model, s.working_directory, s.title,
    json_extract(m.chat_message,'$.metadata.metrics') AS metrics, json_extract(m.chat_message,'$.metadata.generation_model') AS actual,
    json_extract(m.chat_message,'$.metadata.request_id') AS request, json_extract(m.chat_message,'$.metadata.created_at') AS finished
    FROM message_nodes m LEFT JOIN sessions s ON m.session_id = s.id
    WHERE json_valid(m.chat_message) AND json_extract(m.chat_message,'$.role') = 'assistant'`);
  for (const row of rows.iterate()) {
    const u = json(row.metrics);
    if (!u) continue;
    add(items, row.session_id, row.request && "devin:" + row.request, timestamp(row.finished || row.created_at), row.actual || row.model,
      usage(u.input_tokens, u.output_tokens, u.cache_read_tokens, u.cache_creation_tokens), row.working_directory, row.title);
  }
  return items;
}

function cursorRows(db) {
  const items = [];
  if (!exists(db, "cursorDiskKV")) return items;
  const rows = db.prepare(`SELECT key, json_extract(value,'$.conversationId') AS session,
    json_extract(value,'$.createdAt') AS created, json_extract(value,'$.modelInfo.modelName') AS model,
    json_extract(value,'$.tokenCount') AS tokens FROM cursorDiskKV
    WHERE key GLOB 'bubbleId:*' AND json_valid(value) AND json_extract(value,'$.type') = 2`);
  for (const row of rows.iterate()) {
    const u = json(row.tokens);
    if (!u) continue;
    // Recent clients often leave both fields at zero. Never infer tokens from
    // text length, plan percentage, or how long a conversation was open.
    add(items, row.session || row.key.split(":")[1], "cursor:" + row.key, timestamp(row.created), row.model,
      splitUsage(u.inputTokens, u.outputTokens, u.cacheReadTokens, u.cacheWriteTokens, u.reasoningTokens));
  }
  return items;
}

function kiroRows(db) {
  const items = [];
  if (!exists(db, "conversations_v2")) return items;
  const rows = db.prepare(`SELECT c.conversation_id, json_extract(c.value,'$.model_info.model_id') AS model,
    json_extract(turn.value,'$.request_metadata') AS request
    FROM conversations_v2 c, json_each(CASE WHEN json_valid(c.value) THEN c.value END,'$.history') turn
    WHERE turn.type='object'`);
  for (const row of rows.iterate()) {
    if (!row.request) continue;
    const length = items.length;
    kiroRow(items, { request_metadata: json(row.request) }, row.model);
    if (items.length > length) items.at(-1).source = { id: row.conversation_id };
  }
  return items;
}

module.exports = { opencode: opencodeRows, cursor: cursorRows, windsurf: devinRows, "kiro-db": kiroRows };
