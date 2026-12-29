const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { recordSettings, timings, enabledAt } = require("../src/provider-history");
const { PROVIDERS } = require("../src/models");
const { scanTokens, beforeDisable, savedReport, savedMonths, clearSaved, modelExport } = require("../src/token-history");
const { dayKey } = require("../src/report-period");

const hour = 3600_000, now = new Date(2026, 9, 13, 14).getTime(), iso = (t) => new Date(t).toISOString();
const only = (...ids) => Object.fromEntries(PROVIDERS.map(({ id }) => [id, ids.includes(id)]));
function setup(t, ...ids) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "um-model-history-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const enabled = only(...ids);
  const f = { file: path.join(dir, "token-history.json"), enabled, now, days: 7, period: 90 };
  for (const { id } of PROVIDERS) f[id + "Dir"] = ids.includes(id) ? path.join(dir, id) : () => assert.fail("disabled " + id);
  return f;
}
function write(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data));
  fs.utimesSync(file, now / 1000, now / 1000);
}
function varint(n) {
  const out = [];
  for (; n >= 128; n = Math.floor(n / 128)) out.push((n % 128) | 128);
  return Buffer.from([...out, n]);
}
const msg = (...fields) => Buffer.concat(fields.map(([n, v]) => typeof v === "number" ? Buffer.concat([varint(n * 8), varint(v)])
  : Buffer.concat([varint(n * 8 + 2), varint(Buffer.byteLength(v)), Buffer.from(v)])));
const stamp = (t) => msg([1, Math.floor(t / 1000)], [2, (t % 1000) * 1e6]);
function agy(f, id, rows) {
  const file = path.join(f.geminiDir, "antigravity-cli", "conversations", id + ".db");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    db.exec("CREATE TABLE steps(idx INTEGER, metadata BLOB, step_payload TEXT); CREATE TABLE gen_metadata(idx INTEGER, data BLOB)");
    for (const [i, [t, name, code, key, at = i]] of rows.entries()) {
      const usage = msg([1, code], [2, 10], [3, 20], [4, 30], [5, 90], [9, 7], [10, 13], [7, key]);
      db.prepare("INSERT INTO gen_metadata VALUES(?,?)").run(i, msg([1, msg([3, code], [4, usage], [19, name])]));
      db.prepare("INSERT INTO steps VALUES(?,?,?)").run(i, msg([1, stamp(t)], [9, usage], [20, msg([3, at])]), "PRIVATE PROMPT");
    }
  } finally { db.close(); }
  fs.utimesSync(file, now / 1000, now / 1000);
  return file;
}
function grok(f, id, turns, hosted = true) {
  const dir = path.join(f.grokDir, hosted ? "agent-host/sessions" : "sessions/group", id);
  const file = path.join(dir, "usage.json");
  write(file, { sessionId: id, turns, session: { inputTokens: 9999 }, updatedAt: iso(now) });
  if (hosted) write(path.join(dir, "meta.json"), { sessionId: id, title: "Build", workspacePaths: ["/work/project"] });
  else write(path.join(dir, "summary.json"), { generated_title: "Older", info: { cwd: "/work/old" }, prompt: "PRIVATE" });
  return file;
}
const turn = (t, inputTokens, turnNumber, model = "grok-4.7") =>
  ({ turnNumber, primaryModelId: model, inputTokens, endedAt: iso(t) });

test("Antigravity imports generation names across model switches and counts step usage once, including internal usage", async (t) => {
  const f = setup(t, "gemini");
  const rows = [[now - 5, "gemini-4-neon", 30, "PRIVATE-id-a"], [now - 4, "gemini-4-hydrogen", 40, "PRIVATE-id-b"],
    [now - 3, "", 30, "PRIVATE-id-c", 1], [now + 1, "gemini-4-neon", 30, "future"]];
  agy(f, "main", rows);
  agy(f, "sub", [rows[1], [now - 1, "gemini-4-helium", 50, "PRIVATE-id-d"]]);
  write(path.join(f.geminiDir, "antigravity-cli/cache/conversation_metadata.json"), { conversations: {
    main: { summary: { Title: "Project", WorkspaceURIs: ["file:///work/repo"], Preview: "PRIVATE" } },
    sub: { is_internal: true, summary: { Title: "PRIVATE" } },
  } });
  write(path.join(f.geminiDir, "tmp/a/chats/cli.jsonl"), { type: "gemini", id: "cli", timestamp: iso(now), tokens: { input: 1 }, model: "gemini-4-neon" });
  const r = await scanTokens(f);
  const { total, input, output, cache_read, cache_write, reasoning, turns } = r.summary;
  assert.deepEqual({ total, input, output, cache_read, cache_write, reasoning, turns },
    { total: 601, input: 41, output: 80, cache_read: 360, cache_write: 120, reasoning: 28, turns: 5 });
  assert.deepEqual(r.by_model.map((m) => [m.model, m.total]).sort(), [["gemini-4-helium", 150], ["gemini-4-hydrogen", 150], ["gemini-4-neon", 301]]);
  assert.equal(r.by_company[0].company, "Google");
  assert.equal(r.by_session.find((s) => s.title === "Project").folder, "repo");
  assert.doesNotMatch(JSON.stringify(r), /PRIVATE/);
  assert.equal(r.coverage.skipped_files, 0);
});

test("Grok counts models per turn, ignores cumulative counters and prefers the imported host session", async (t) => {
  const f = setup(t, "grok");
  const u = { inputTokens: 100, outputTokens: 50, cachedReadTokens: 70, cacheCreationTokens: 5, reasoningTokens: 25, modelCalls: 4 };
  const a = { ...turn(now - 1, 2000, 1), turnId: "PRIVATE", modelUsage: { "grok-4.7": u, "grok-4.7-build": { inputTokens: 15 } } };
  grok(f, "new", [a, a, turn(now + 1, 5000, 2)]);
  grok(f, "new", [turn(now - 1, 8000, 1)], false);
  grok(f, "old", [turn(now - hour, 2, 1)], false);
  const r = await scanTokens(f);
  assert.deepEqual([r.summary.total, r.summary.input, r.summary.cache_read, r.summary.cache_write, r.summary.output, r.summary.reasoning, r.summary.turns],
    [167, 42, 70, 5, 50, 25, 6]);
  assert.equal(r.by_company[0].company, "xAI");
  assert.equal(r.by_company[0].total, 167);
  assert.equal(r.hourly.reduce((n, h) => n + h.turns, 0), 6);
  assert.equal(r.by_model.length, 2);
  assert.deepEqual(r.by_session.map((s) => s.title), ["Build", "Older"]);
  assert.match(modelExport(r, "costs-csv"), /"xAI","grok-4.7-build","grok","15"/);
  assert.equal((await savedReport(f)).summary.turns, r.summary.turns);
  assert.doesNotMatch(fs.readFileSync(f.file, "utf8"), /PRIVATE/);
});

test("a just-updated legacy Gemini history backfills older Antigravity rows without losing existing history", async (t) => {
  const f = setup(t, "gemini");
  write(path.join(f.geminiDir, "tmp/a/chats/a.jsonl"), { type: "gemini", timestamp: iso(now - 3), tokens: { input: 20 }, model: "gemini-4-neon" });
  await savedMonths(f);
  const raw = JSON.parse(fs.readFileSync(f.file, "utf8"));
  delete raw.tools.gemini.revision;
  write(f.file, raw);
  const old = now - 20 * 24 * hour;
  const file = agy(f, "old", [[old, "gemini-4-hydrogen", 40, "x"]]);
  fs.utimesSync(file, old / 1000, old / 1000);
  assert.equal((await savedReport(f)).summary.total, 170);
  assert.equal((await savedReport({ ...f, now: now + hour })).summary.total, 170);
});

test("off freezes responses with hourly timestamps and re-enabling excludes the whole gap even within the same session and day", async (t) => {
  const f = setup(t, "grok"), off = only();
  const t0 = now - 4 * hour, t1 = now - 3 * hour, t2 = now - hour;
  const start = recordSettings(null, f.enabled, t0), stopped = recordSettings(start, off, t1);
  const history = recordSettings(JSON.parse(JSON.stringify(stopped)), f.enabled, t2);
  const file = grok(f, "a", [turn(t0 - 1, 1, 1), turn(t0, 2, 2), turn(t1 - 1, 4, 3), turn(t1, 8, 4), turn(t2 - 1, 16, 5), turn(t2, 32, 6)]);
  await beforeDisable({ ...f, history: start, now: t1 - 1 });
  const disabled = { ...f, enabled: off, history: stopped, now: t2 - 1, grokDir: () => assert.fail("off reads no logs") };
  const r = await scanTokens(disabled);
  assert.equal(r.summary.total, 7);
  assert.equal(r.hourly.reduce((n, h) => n + h.tokens, 0), 7);
  assert.equal(r.coverage.timing.grok.ms, hour);
  assert.equal((await savedReport(disabled)).summary.total, 7);
  assert.equal((await savedMonths(disabled)).months[0].total, 7);
  const resumed = await scanTokens({ ...f, history });
  assert.equal(resumed.summary.total, 39);
  assert.equal(resumed.coverage.timing.grok.ms, 2 * hour);
  assert.equal((await savedReport({ ...f, history })).summary.total, 39);
  assert.deepEqual((await savedReport({ ...f, history })).hourly, resumed.hourly);
  assert.equal((await savedReport({ ...f, history, now: now + hour })).summary.total, 39);
  assert.equal((await savedMonths({ ...f, history })).months[0].total, 39);
  assert.equal(JSON.parse(fs.readFileSync(f.file, "utf8")).days[dayKey(new Date(now))].grok.length, 1);
  fs.rmSync(file);
  await clearSaved(f);
  assert.equal((await scanTokens(disabled)).summary.total, 0);
});

test("every registered tool respects its own switch times including first enable, repeated settings and shared subscription", () => {
  const init = recordSettings(null, only(), now - 5000);
  const history = recordSettings(init, only(...PROVIDERS.map((p) => p.id)), now - 2000);
  const off = recordSettings(history, only(), now - 500);
  assert.deepEqual(recordSettings(off, only(), now), off);
  const times = timings(off, now - 1000, now);
  for (const { id } of PROVIDERS) {
    assert.equal(enabledAt(off, id, now - 8000), false);
    assert.equal(enabledAt(off, id, now - 2000), true);
    assert.equal(enabledAt(off, id, now - 500), false);
    assert.deepEqual(times[id], { enabled: false, ms: 500, since: now - 1000 });
  }
  assert.equal(enabledAt(off, "x_subscription", now - 510), true);
  assert.equal(enabledAt(off, "x_subscription", now - 500), false);
});

test("JSON source counters include unpriced models, reasoning and cache once, never ledger or shutdown duplicates", async (t) => {
  const f = setup(t, "qwen", "kimi", "amp", "copilot");
  const timestamp = iso(now - 1);
  const lines = (...objects) => objects.map((v) => JSON.stringify({ timestamp, ...v })).join("\n");
  write(path.join(f.qwenDir, "projects/demo/chats/a.jsonl"), lines(
    { type: "user", cwd: "/work/demo", sessionId: "PRIVATE", message: "PRIVATE" },
    { type: "assistant", model: "qwen3.5-plus", usageMetadata: { promptTokenCount: 100, cachedContentTokenCount: 80, candidatesTokenCount: 40, thoughtsTokenCount: 30, totalTokenCount: 140 } },
    { type: "assistant", model: "gemini-4-neon", usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 9, totalTokenCount: 24 } }));
  write(path.join(f.kimiDir, "sessions/demo/first/agents/main/wire.jsonl"), lines(
    { type: "llm.request", model: "kimi-k2" },
    { type: "usage.record", usageScope: "session", usage: { inputOther: 500 }, time: now },
    { type: "usage.record", usageScope: "turn", usage: { inputOther: 11, output: 12, inputCacheCreation: 3, inputCacheRead: 30 }, time: now }));
  write(path.join(f.copilotDir, "session-state/first/events.jsonl"), lines(
    { type: "session.start", data: { sessionId: "PRIVATE", context: { cwd: "/work/demo" } } },
    { type: "session.usage_record", data: { usage: { model: "gpt-5", inputTokens: 100, outputTokens: 23, cacheReadTokens: 77, cacheWriteTokens: 8, reasoningTokens: 11 } } },
    { type: "session.shutdown", data: { modelMetrics: { "gpt-5": { usage: { inputTokens: 100, outputTokens: 23 } } } } }));
  write(path.join(f.ampDir, "threads/T-1.json"), { id: "PRIVATE", usageLedger: { events: [
    { timestamp, model: "claude-opus-5-5", toMessageId: 4, tokens: { input: 2, output: 3, cacheReadInputTokens: 7 } }] },
    messages: [{ role: "assistant", messageId: 4, usage: { inputTokens: 2, outputTokens: 3, cacheReadInputTokens: 7, timestamp } },
      { role: "assistant", messageId: 5, usage: { model: "custom-unknown", inputTokens: 7, outputTokens: 8, timestamp } }] });
  const r = await scanTokens(f);
  const totals = Object.fromEntries(Object.entries(r.by_provider).map(([k, v]) => [k, v.total]));
  assert.deepEqual(totals, { qwen: 164, kimi: 56, copilot: 123, amp: 27 });
  assert.equal(r.by_provider.copilot.input, 15);
  assert.equal(r.by_provider.qwen.reasoning, 39);
  assert.equal(r.by_provider.amp.unpriced, 15);
  assert.equal((await savedReport(f)).summary.total, 370);
  assert.doesNotMatch(modelExport(r, "models-json"), /PRIVATE/);
});

function sqlite(file, run) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try { run(db); } finally { db.close(); }
  fs.utimesSync(file, now / 1000, now / 1000);
}

test("SQLite source counters use actual model names, resolve sessions and ignore quota-only, user and duplicate rows", async (t) => {
  const f = setup(t, "cursor", "opencode", "kiro", "windsurf");
  sqlite(path.join(f.opencodeDir, "opencode.db"), (db) => {
    db.exec("CREATE TABLE message(id,session_id,data); CREATE TABLE session_message(id,session_id,type,data); CREATE TABLE session_v2(id,directory,title)");
    const d = { time: { created: now - 1 }, tokens: { input: 22, output: 30, reasoning: 11, cache: { read: 20, write: 14 } } };
    db.prepare("INSERT INTO session_v2 VALUES(?,?,?)").run("a", "/work/project", "Project");
    db.prepare("INSERT INTO session_message VALUES(?,?,?,?)").run("1", "a", "assistant", JSON.stringify({ ...d, model: { id: "grok-4.7" } }));
    db.prepare("INSERT INTO message VALUES(?,?,?)").run("1", "a", JSON.stringify({ ...d, role: "assistant", modelID: "grok-4.7" }));
    db.prepare("INSERT INTO message VALUES(?,?,?)").run("2", "b", JSON.stringify({ ...d, role: "assistant", modelID: "gemini-4-neon" }));
    db.prepare("INSERT INTO message VALUES(?,?,?)").run("3", "b", JSON.stringify({ ...d, role: "user", modelID: "PRIVATE" }));
  });
  sqlite(path.join(f.kiroDir, "data.sqlite3"), (db) => {
    db.exec("CREATE TABLE conversations_v2(conversation_id,value)");
    db.prepare("INSERT INTO conversations_v2 VALUES(?,?)").run("c", JSON.stringify({ model_info: { model_id: "claude-sonnet-4-6" },
      history: [{ request_metadata: { context_usage_percentage: 34, response_size: 9000, stream_end_timestamp_ms: now } },
        { request_metadata: { stream_end_timestamp_ms: now, input_tokens: 10, output_tokens: 21, cache_read_input_tokens: 7 } }] }));
  });
  sqlite(path.join(f.windsurfDir, "cli/sessions.db"), (db) => {
    db.exec("CREATE TABLE sessions(id,model,title,working_directory); CREATE TABLE message_nodes(session_id,created_at,chat_message)");
    db.prepare("INSERT INTO sessions VALUES(?,?,?,?)").run("x", "adaptive", "Editor", "/work/project");
    const m = JSON.stringify({ role: "assistant", content: "PRIVATE", metadata: { generation_model: "gpt-5", request_id: "PRIVATE",
      metrics: { input_tokens: 3, output_tokens: 4, cache_read_tokens: 12, cache_creation_tokens: 1 } } });
    for (let i = 0; i < 2; i++) db.prepare("INSERT INTO message_nodes VALUES(?,?,?)").run("x", now / 1000, m);
  });
  sqlite(path.join(f.cursorDir, "User/globalStorage/state.vscdb"), (db) => {
    db.exec("CREATE TABLE cursorDiskKV(key,value)");
    for (const type of [1, 2]) db.prepare("INSERT INTO cursorDiskKV VALUES(?,?)").run("bubbleId:t:" + type, JSON.stringify({
      type, createdAt: iso(now), modelInfo: { modelName: "gpt-5" }, tokenCount: { inputTokens: 20, outputTokens: 4 }, text: "PRIVATE" }));
  });
  const r = await scanTokens(f);
  assert.equal(r.coverage.skipped_files, 0);
  assert.deepEqual(Object.fromEntries(Object.entries(r.by_provider).map(([id, v]) => [id, v.total])), { cursor: 24, opencode: 194, windsurf: 20, kiro: 38 });
  assert.equal(r.summary.sessions, 5);
  assert.equal(r.by_session.find((s) => s.title === "Project").folder, "project");
  assert.equal(r.by_company.find((g) => g.company === "OpenAI").total, 44);
  assert.equal((await savedReport(f)).summary.total, 276);
  assert.doesNotMatch(JSON.stringify(r) + fs.readFileSync(f.file, "utf8"), /PRIVATE/);
});

test("persistent index reuses unchanged large logs, invalidates rewrites and clears without private contents or original IDs", async (t) => {
  const { load } = require("./helpers"), { indexPath } = require("../src/token-index");
  const f = setup(t, "claude", "codex");
  f.history = recordSettings(null, f.enabled, now - hour);
  const file = path.join(f.claudeDir, "projects/demo.jsonl"), pad = "PRIVATE-PROMPT".repeat(90_000);
  const line = (input_tokens) => JSON.stringify({ type: "assistant", timestamp: iso(now), message: { id: "PRIVATE-ID", model: "claude-opus-5-5", content: pad, usage: { input_tokens } } });
  write(file, line(123));
  const session = { type: "session_meta", payload: { id: "PRIVATE-SESSION", cwd: "/test/work" } };
  const info = { type: "event_msg", timestamp: iso(now), payload: { type: "token_count", info: { model: "gpt-5", last_token_usage: { input_tokens: 3 } } } };
  write(path.join(f.codexDir, "sessions/demo.jsonl"), [JSON.stringify(session), JSON.stringify({ content: pad }), JSON.stringify(info)].join("\n"));
  write(path.join(f.codexDir, "session_index.jsonl"), { id: "PRIVATE-SESSION", thread_name: "Work" });
  let streams = 0;
  const run = () => load("src/tokens.js", { "node:fs": { ...fs, createReadStream(...args) { streams++; return fs.createReadStream(...args); } } }).scanTokens(f);
  const a = await run(), b = await run();
  assert.equal(streams, 2);
  assert.deepEqual(b, a);
  assert.equal(b.summary.total, 126);
  assert.equal(b.by_session.find((s) => s.provider === "codex").title, "Work");
  assert.doesNotMatch(fs.readFileSync(indexPath(f.file)).toString("latin1"), /PRIVATE|demo\.jsonl/);
  if (process.platform !== "win32") assert.equal(fs.statSync(indexPath(f.file)).mode & 0o777, 0o600);
  write(file, line(1234));
  assert.equal((await run()).summary.total, 1237);
  assert.equal(streams, 3);
  await clearSaved(f);
  assert.equal(fs.existsSync(indexPath(f.file)), false);
  write(indexPath(f.file), "invalid sqlite data");
  assert.equal((await run()).summary.total, 1237, "a broken index never hides valid logs");
  await clearSaved(f);
});

test("SQLite sees uncheckpointed Antigravity changes and a broken conversation does not discard good providers", async (t) => {
  const f = setup(t, "gemini", "grok");
  const file = agy(f, "main", [[now - hour, "gemini-4-hydrogen", 10, "one"]]);
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0");
    assert.equal((await scanTokens(f)).summary.total, 150);
    const u = msg([1, 10], [2, 50], [3, 10], [7, "two"]);
    db.prepare("INSERT INTO steps VALUES(?,?,?)").run(2, msg([1, stamp(now - 10)], [9, u]), "PRIVATE");
    assert.equal((await scanTokens(f)).summary.total, 210);
    write(path.join(path.dirname(file), "corrupt.db"), "BROKEN");
    grok(f, "new", [turn(now - 10, 40, 1)]);
    const r = await scanTokens(f);
    assert.equal(r.summary.total, 250);
    assert.deepEqual(r.coverage.partial, ["gemini"]);
    assert.equal((await savedReport(f)).saved.complete, false);
    const saved = JSON.parse(fs.readFileSync(f.file, "utf8"));
    assert.equal(saved.tools.gemini.covered.length, 0);
    assert.equal(saved.tools.grok.covered.length, 1);
  } finally { db.close(); }
});

test("first enabled timestamp limits backfill, previous periods and CSV without mistaking unknown usage for zero", async (t) => {
  const f = setup(t, "grok", "amp"), { previousTotals } = require("../src/token-history");
  const start = now - 8 * 24 * hour;
  const history = recordSettings(recordSettings(null, only(), start - hour), f.enabled, start);
  grok(f, "test", [turn(start - 1, 128, 1), turn(start, 11, 2), turn(now - 5, 30, 3)]);
  const r = await scanTokens({ ...f, history });
  assert.equal(r.summary.total, 30);
  assert.equal((await previousTotals({ ...f, history })).summary.total, 11);
  const saved = await savedReport({ ...f, history });
  assert.equal(saved.summary.total, 41);
  assert.match(modelExport(saved, "tools-csv"), /"grok",".*","691200","grok-4.7","2","41"/);
  assert.match(modelExport(saved, "tools-csv"), /"amp",".*","691200","","","",""/);
  assert.equal(JSON.parse(modelExport(r, "models-json")).coverage.timing.grok.enabled, true);
});

test("settings persist first known states and handle a changed configuration at restart", (t) => {
  const { load } = require("./helpers"), f = setup(t, "gemini", "grok");
  const file = path.join(path.dirname(f.file), "config.json");
  write(file, { config_version: 8, providers_enabled: f.enabled });
  const config = load("src/config.js", { "./paths": { configDir: () => path.dirname(file), configPath: () => file } });
  const start = config.ensure().provider_history;
  assert.deepEqual(config.ensure().provider_history, start);
  assert.equal(start.gemini[0][1], true);
  assert.equal(start.codex[0][1], false);
  const copy = JSON.parse(fs.readFileSync(file, "utf8"));
  copy.provider_history.grok[0][0] -= 1000;
  copy.providers_enabled.grok = false;
  write(file, copy);
  const off = config.ensure().provider_history;
  assert.deepEqual(off.grok.map((entry) => entry[1]), [true, false]);
  assert.deepEqual(config.load().provider_history, off);
});

test("a partial final scan can be retried after a disabled period without counting saved responses twice", async (t) => {
  const f = setup(t, "grok");
  grok(f, "one", [turn(now - 4 * hour, 30, 1), turn(now - 2 * hour, 20, 2), turn(now, 10, 3)]);
  const bad = grok(f, "two", []);
  write(bad, "corrupt");
  const first = recordSettings(null, f.enabled, now - 5 * hour);
  const off = recordSettings(first, only(), now - 3 * hour);
  const history = recordSettings(off, f.enabled, now - hour);
  await beforeDisable({ ...f, history: first, now: now - 3 * hour - 1 });
  const partial = await scanTokens({ ...f, enabled: only(), history: off });
  assert.equal(partial.summary.total, 30);
  assert.equal(partial.coverage.truncated, true);
  grok(f, "two", [turn(now - 4 * hour, 5, 1)]);
  const complete = await scanTokens({ ...f, history });
  assert.equal(complete.coverage.truncated, false);
  assert.equal(complete.summary.total, 45);
  assert.equal((await savedReport({ ...f, history })).summary.total, 45);
});

test("older Antigravity files may contain only generation metadata with response timestamps", async (t) => {
  const f = setup(t, "gemini");
  sqlite(path.join(f.geminiDir, "antigravity/conversations/old.db"), (db) => {
    db.exec("CREATE TABLE gen_metadata(idx INTEGER, data BLOB)");
    const gen = msg([19, "gemini-4-helium"], [9, msg([4, stamp(now - 1)])], [4, msg([2, 10], [3, 3], [5, 100], [9, 2])]);
    db.prepare("INSERT INTO gen_metadata VALUES(?,?)").run(0, msg([1, gen]));
  });
  const r = await scanTokens(f);
  assert.equal(r.summary.total, 113);
  assert.equal(r.summary.reasoning, 2);
  assert.equal(r.by_model[0].model, "gemini-4-helium");
});
