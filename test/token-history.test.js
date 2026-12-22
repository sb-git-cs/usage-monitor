const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { load } = require("./helpers");
const { savedRange } = require("../src/report-period");
const { scanTokens, savedReport, savedMonths, previousTotals, clearSaved, modelExport } = require("../src/token-history");

const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime();

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "um-history-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const f = { dir, claudeDir: path.join(dir, "claude"), codexDir: path.join(dir, "codex"), geminiDir: path.join(dir, "gemini"), file: path.join(dir, "cache", "token-history.json") };
  fs.mkdirSync(path.join(f.claudeDir, "projects"), { recursive: true });
  fs.mkdirSync(path.join(f.codexDir, "sessions"), { recursive: true });
  // 1,000 input tokens of this model cost $0.004 and 1,000 output tokens $0.02.
  const claude = (name, days, extra = {}) => {
    const file = path.join(f.claudeDir, "projects", `${name}.jsonl`);
    fs.writeFileSync(file, days.map(([t, input], i) => JSON.stringify({ type: "assistant", timestamp: new Date(t).toISOString(), cwd: `D:\\work\\${name}`, content: "PRIVATE",
      message: { id: `${name}${i}`, model: "claude-opus-5-5", content: "PRIVATE", usage: { input_tokens: input, output_tokens: 0 } }, ...extra })).join("\n"));
    fs.utimesSync(file, days.at(-1)[0] / 1000, days.at(-1)[0] / 1000);
    return file;
  };
  const codex = (name, days) => {
    const file = path.join(f.codexDir, "sessions", `${name}.jsonl`);
    fs.writeFileSync(file, [{ type: "session_meta", payload: { id: name, cwd: `D:\\work\\${name}` } },
      ...days.map(([t, input]) => ({ timestamp: new Date(t).toISOString(), payload: { type: "token_count", info: { model: "gpt-6.3-astra", last_token_usage: { input_tokens: input } } } }))].map(JSON.stringify).join("\n"));
    fs.utimesSync(file, days.at(-1)[0] / 1000, days.at(-1)[0] / 1000);
    return file;
  };
  return { ...f, claude, codex, keep: (days) => fs.writeFileSync(path.join(f.claudeDir, "settings.json"), JSON.stringify({ cleanupPeriodDays: days })) };
}
const saved = (f) => JSON.parse(fs.readFileSync(f.file, "utf8"));

test("a period from saved days is compared without the unfinished day, over the same days as before", () => {
  const now = at(2026, 12, 22, 15);
  assert.deepEqual(savedRange(90, now), { from: "2026-09-24", to: "2026-12-22", compared: { from: "2026-09-24", to: "2026-12-21" }, previous: { from: "2026-06-26", to: "2026-09-22" } });
  assert.deepEqual(savedRange("2026-12", now), { from: "2026-12-01", to: "2026-12-22", compared: { from: "2026-12-01", to: "2026-12-21" }, previous: { from: "2026-11-01", to: "2026-11-21" } });
  const november = { from: "2026-11-01", to: "2026-11-30" };
  assert.deepEqual(savedRange("2026-11", now), { ...november, compared: november, previous: { from: "2026-10-01", to: "2026-10-31" } });
  // A month with fewer days limits both sides, and the first of a month has nothing finished.
  assert.deepEqual(savedRange("2026-03", at(2026, 3, 31)), { from: "2026-03-01", to: "2026-03-31", compared: { from: "2026-03-01", to: "2026-03-28" }, previous: { from: "2026-02-01", to: "2026-02-28" } });
  assert.deepEqual(savedRange("2027-01", at(2027, 1, 1)), { from: "2027-01-01", to: "2027-01-01", compared: null, previous: null });
});

test("days stay after their logs are deleted, and match what the logs said", async (t) => {
  const f = fixture(t), now = at(2026, 12, 10);
  const old = f.claude("shop", [[at(2026, 11, 28), 1000], [at(2026, 11, 28, 14), 500], [at(2026, 12, 2), 2000]]);
  f.codex("api", [[at(2026, 12, 2), 4000]]);
  const live = await scanTokens({ ...f, now, days: 14 });
  const whole = await savedReport({ ...f, now, period: 90 });
  for (const key of ["total", "input", "turns", "cost", "unpriced", "priced", "sessions", "cache_efficiency_pct", "avg_turn_tokens"]) assert.equal(whole.summary[key], live.summary[key], key);
  for (const key of ["by_company", "by_provider", "by_project"]) assert.deepEqual(whole[key], live[key], key);
  assert.deepEqual(whole.by_session.map(({ title, folder, cwd, first, last, cost, models }) => ({ title, folder, cwd, first, last, cost, models })),
    live.by_session.map(({ title, folder, cwd, first, last, cost, models }) => ({ title, folder, cwd, first, last, cost, models })));
  assert.deepEqual(whole.daily.filter((d) => d.total), live.daily.filter((d) => d.total));
  assert.equal(whole.daily[0].date, "2026-11-28", "days before the first saved one are not shown as days without usage");
  assert.doesNotMatch(fs.readFileSync(f.file, "utf8"), /PRIVATE/);

  fs.rmSync(old);
  const later = at(2027, 1, 20);
  assert.equal((await scanTokens({ ...f, now: later, days: 30 })).summary.total, 0);
  const november = await savedReport({ ...f, now: later, period: "2026-11" });
  assert.deepEqual([november.summary.total, november.summary.turns, november.by_project[0].name], [1500, 2, "shop"]);
  assert.equal((await savedReport({ ...f, now: later, period: 90 })).summary.total, 7500);
  assert.deepEqual((await savedMonths({ ...f, now: later })).months.map((m) => [m.month, m.total, m.sessions]), [["2026-12", 6000, 2], ["2026-11", 1500, 1]]);
  assert.match(modelExport(november, "sessions-csv"), /"shop"/);
});

test("reading again replaces a day instead of adding to it, and keeps the fuller one", async (t) => {
  const f = fixture(t), now = at(2026, 12, 10);
  const other = f.claude("other", [[at(2026, 12, 9), 700]]);
  f.claude("shop", [[at(2026, 12, 9), 1000], [at(2026, 12, 10, 9), 100]]);
  const total = async (time) => (await savedReport({ ...f, now: time, period: 90 })).summary.total;
  assert.equal(await total(now), 1800);
  f.claude("shop", [[at(2026, 12, 9), 1000], [at(2026, 12, 10, 9), 100], [at(2026, 12, 10, 13), 50]]);
  assert.equal(await total(now + 30_000), 1800, "read just now: not again");
  assert.equal(await total(at(2026, 12, 10, 14)), 1850);
  fs.rmSync(other);
  assert.equal(await total(at(2026, 12, 10, 16)), 1850, "a log deleted since does not lower a saved day");
});

test("a tool switched off for a while is read from where it stopped, and its gap is known", async (t) => {
  const f = fixture(t), only = { enabled: { codex: false } };
  f.keep(90);
  f.claude("shop", [[at(2026, 12, 2), 1000]]);
  f.codex("api", [[at(2026, 12, 2), 10], [at(2026, 12, 6), 20], [at(2026, 12, 9), 30]]);
  assert.equal((await savedReport({ ...f, now: at(2026, 12, 3), period: 90 })).summary.total, 1010);
  const off = await savedReport({ ...f, ...only, now: at(2026, 12, 8), period: 90 });
  assert.deepEqual([off.summary.total, Object.keys(off.by_provider)], [1000, ["claude"]], "what was saved of it is not shown while it is off");
  assert.equal(saved(f).tools.codex.recorded, at(2026, 12, 3));
  assert.equal((await savedReport({ ...f, now: at(2026, 12, 9, 13), period: 90 })).summary.total, 1060);
  // Off for longer than its logs are read back: the days in between stay unknown.
  await savedReport({ ...f, ...only, now: at(2027, 6, 1), period: 90 });
  await savedReport({ ...f, now: at(2027, 6, 2), period: 90 });
  assert.equal(saved(f).tools.codex.covered.length, 2);
});

test("periods are only compared when every day of both was saved", async (t) => {
  const f = fixture(t);
  f.claude("shop", [[at(2026, 11, 20), 9000], [at(2026, 12, 5), 1000], [at(2026, 12, 14), 2000]]);
  const first = await savedReport({ ...f, now: at(2026, 12, 15), period: "2026-12" });
  // Claude Code keeps 30 days, so on this day nothing is certain before 16 November.
  assert.deepEqual([first.previous.available, first.previous.reason, first.saved.complete_from], [false, "unsaved", "2026-11-16"]);
  assert.deepEqual([first.saved.complete, first.previous.kind], [true, "finished"]);
  assert.deepEqual((await savedMonths({ ...f, now: at(2026, 12, 15) })).months.map((m) => [m.month, m.complete, m.current]), [["2026-12", true, true], ["2026-11", false, false]]);

  f.claude("late", [[at(2027, 1, 5), 3000], [at(2027, 1, 12, 9), 500]]);
  const january = await savedReport({ ...f, now: at(2027, 1, 12), period: "2027-01" });
  assert.equal(january.summary.total, 3500);
  assert.deepEqual([january.previous.available, january.previous.summary.total, january.previous.compared.total], [true, 1000, 3000], "1–11 January against 1–11 December, without today");
  const december = await savedReport({ ...f, now: at(2027, 1, 12), period: "2026-12" });
  assert.deepEqual([december.previous.kind, december.previous.available, december.until], ["month", false, at(2027, 1, 1, 0) - 1]);
  assert.equal((await savedReport({ ...f, now: at(2027, 1, 1), period: "2027-01" })).previous.reason, "started");
});

test("the usual periods are compared from saved days once the logs no longer reach", async (t) => {
  const f = fixture(t);
  f.claude("shop", [[at(2026, 11, 25), 1000], [at(2026, 12, 20), 2000]]);
  const early = await previousTotals({ ...f, now: at(2026, 12, 20, 13), days: 30 });
  assert.deepEqual([early.available, early.reason], [false, "history"]);
  f.claude("late", [[at(2027, 1, 18), 4000], [at(2027, 1, 20, 9), 500]]);
  await savedMonths({ ...f, now: at(2027, 1, 5) });
  const now = at(2027, 1, 20);
  const later = await previousTotals({ ...f, now, days: 30 });
  assert.deepEqual([later.available, later.kind, later.days, later.compared.total, later.summary.total], [true, "finished", 30, 4000, 3000]);
  assert.equal((await previousTotals({ ...f, now, days: 7 })).kind, undefined, "seven days are still read from the logs");
  assert.equal((await previousTotals({ ...f, file: undefined, now, days: 30 })).reason, "history");
});

test("a log that could not be read leaves its days unconfirmed", async (t) => {
  const f = fixture(t), now = at(2026, 12, 10);
  f.claude("shop", [[at(2026, 12, 9), 1000]]);
  const history = load("src/token-history.js", { "./tokens": { ...require("../src/tokens"), collect: async (...args) => {
    const result = await require("../src/tokens").collect(...args);
    return { ...result, coverage: { ...result.coverage, skipped_files: 1 } };
  } } });
  const r = await history.savedReport({ ...f, now, period: 90 });
  assert.deepEqual([r.summary.total, r.saved.complete, r.saved.complete_from], [1000, false, null]);
});

test("a damaged file is set aside, a newer one is left alone, and clearing removes it", async (t) => {
  const f = fixture(t), now = at(2026, 12, 10), report = () => savedReport({ ...f, now, period: 90 });
  f.claude("shop", [[at(2026, 12, 9), 1000]]);
  fs.mkdirSync(path.dirname(f.file));
  fs.writeFileSync(f.file, "{ not json");
  assert.equal((await report()).summary.total, 1000);
  assert.equal(fs.readFileSync(`${f.file}.damaged`, "utf8"), "{ not json");
  // Rows that make no sense are left out.
  const data = saved(f);
  data.days["2026-12-08"] = { claude: [["x", "m", 1, 1, -5], ["y"], null], codex: "no" };
  data.days.nonsense = {};
  fs.writeFileSync(f.file, JSON.stringify(data));
  assert.equal((await report()).summary.total, 1000);
  assert.equal(await clearSaved(f), true);
  assert.deepEqual(fs.readdirSync(path.dirname(f.file)), []);

  fs.writeFileSync(f.file, JSON.stringify({ version: 99, days: {} }));
  await assert.rejects(report(), /newer version/);
  assert.equal(saved(f).version, 99);
  fs.rmSync(f.file);
  assert.equal((await report()).summary.total, 1000, "a failure does not hold up later reports");
});

test("reports asked for together do not get in each other's way, and nothing switched on reads nothing", async (t) => {
  const f = fixture(t), now = at(2026, 12, 10);
  f.claude("shop", [[at(2026, 12, 9), 1000]]);
  const [a, b, c] = await Promise.all([savedReport({ ...f, now, period: 90 }), savedMonths({ ...f, now }), savedReport({ ...f, now, period: "2026-12" })]);
  assert.deepEqual([a.summary.total, b.months[0].total, c.summary.total], [1000, 1000, 1000]);
  const none = await savedReport({ ...f, now, period: 90, enabled: { claude: false, codex: false } });
  assert.deepEqual([none.summary.total, none.until, none.previous.available], [0, now, false]);
});
