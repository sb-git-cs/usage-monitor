const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("./helpers");

const electron = { app: { getVersion: () => "test" }, ipcMain: { handle() {} }, nativeTheme: {} };

test("the page gets the totals first and the comparison when it is ready; the report waits for it", async () => {
  const calls = [];
  let finish;
  const module = load("src/insights-window.js", {
    electron,
    "./token-history": {
      scanTokens() {
        calls.push("current");
        return { summary: { total: 150, cost: 3, priced: true, sessions: 1 }, by_model: [], by_project: [{ id: "p" }], by_provider: { claude: {} } };
      },
      previousTotals({ days }) {
        calls.push("previous");
        return new Promise((resolve) => {
          finish = () => resolve({ days, available: true, since: 1, until: 2, summary: { total: 100, cost: 2, priced: true }, by_provider: {}, by_project: { p: { cost: 2 } } });
        });
      },
    },
  }, ["view"]);
  module.init({ cfg: {}, insights: { report: () => [], budgetView: () => ({}), data: { events: [], lastSuccess: {} } } });
  const first = await module.view(7, "tokens");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ["current", "previous"]);
  assert.deepEqual([first.tokens.summary.cost, first.comparison, first.comparison_pending], [3, null, true]);
  assert.deepEqual([first.tokens.by_project, first.tokens.by_provider], [[{ id: "p" }], { claude: {} }]);
  let reported = false;
  const report = module.view(7).then((v) => { reported = true; return v; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reported, false);
  finish();
  assert.equal((await report).comparison.text, "Up 50% from $2.00 in the previous 7 days.");
  const next = await module.view(7, "overview");
  assert.deepEqual([next.comparison.cost, next.comparison_pending], ["up 50%", false]);
  assert.equal((await module.view(7, "sessions")).comparison, null);
  assert.deepEqual(calls, ["current", "previous"], "both are kept");
});

test("the comparison says what changed, or why there is none", () => {
  const { compare } = load("src/insights-window.js", { electron }, ["compare"]);
  const text = (now, before, days = 7) => compare({ summary: { total: 10, cost: now } }, { days, available: true, summary: { total: 10, cost: before, priced: true } }).text;
  assert.equal(text(1, 4), "Down 75% from $4.00 in the previous 7 days.");
  assert.equal(text(4.001, 4, 1), "Unchanged from $4.00 in the previous 24 hours.");
  assert.equal(text(500, 1), "Up more than 10 times from $1.00 in the previous 7 days.");
  const none = (previous) => compare({ summary: { total: 10, cost: 1 } }, { days: 30, ...previous }).text;
  assert.equal(none({ available: true, summary: { total: 0, cost: 0, priced: true } }), "No usage recorded in the previous 30 days.");
  assert.equal(none({ available: true, summary: { total: 5, cost: 0, priced: false } }), "Tokens up 100% from the previous 30 days.", "without prices, tokens are compared");
  assert.match(none({ available: false, reason: "history" }), /^Not compared .* delete old logs/);
  assert.match(none({ available: false, reason: "partial" }), /^Not compared .* could not be read/);
  assert.equal(compare(null, { days: 7 }), null);
  assert.equal(compare({ summary: {} }, null), null);
});

const counts = (total, cost, priced = true) => ({ total, input: total, output: 0, cache_read: 0, cache_write: 0, reasoning: 0, turns: 2, cost, priced, unpriced: priced ? 0 : total });
const session = (id, provider, title, folder, models, extra) => ({ ...models.reduce((x, m) => counts(x.total + m.total, x.cost + m.cost, x.priced && m.priced), counts(0, 0)),
  id, provider, title, folder, models, agents: 0, first: 0, last: 1000, ...extra });
const used = (model, ...n) => ({ ...counts(...n), model });
const tokens = {
  summary: { ...counts(3000, 1.5, false), cache_efficiency_pct: 0, avg_turn_tokens: 750, sessions: 22, turns: 4 },
  since: Date.UTC(2026, 9, 14, 12), until: Date.UTC(2026, 9, 20, 12), pricing: { checked: "2026-11-17" }, coverage: { skipped_files: 1 },
  by_model: [{ ...counts(2000, 1.5), id: "a", provider: "claude", model: "opus-5-5", company: "Anthropic", sessions: 2, daily: [{ date: "2026-10-20", ...counts(2000, 1.5) }] },
    { ...counts(1000, 0, false), id: "b", provider: "claude", model: "mystery", company: "Anthropic", sessions: 1, daily: [] }],
  by_provider: { claude: { ...counts(2500, 1.25, false), sessions: 2 }, codex: { ...counts(500, 0.25), sessions: 20 }, gemini: { ...counts(0, 0), sessions: 0 } },
  by_project: [{ ...counts(2500, 1.25, false), id: "p1", name: "shop | *new*", tools: ["claude", "codex"], sessions: 2 },
    ...Array.from({ length: 16 }, (_, i) => ({ ...counts(10, 0.01), id: `q${i}`, name: i ? `q${i}` : null, tools: ["codex"], sessions: 1 }))],
  daily: [{ date: "2026-10-19", ...counts(0, 0), turns: 0 }, { date: "2026-10-20", ...counts(3000, 1.5, false) }],
  by_session: [...Array.from({ length: 20 }, (_, i) => session(`small${i}`, "codex", `Small ${i}`, "api", [used("gpt-5.5", 1, 0.001)])),
    session("s1", "claude", "Fix *checkout* | pay", "shop", [used("mystery", 1000, 0, false), used("opus-5-5", 1500, 1.25)], { agents: 1 }),
    session("abcdef12", "claude", null, "api", [used("opus-5-5", 500, 0.25)])],
};
const comparison = { available: true, same_time: true, span: "previous 7 days", text: "Up 50% from $1.00 in the previous 7 days.", by_provider: { claude: { cost: 1, priced: true } },
  by_project: { p1: { cost: 0.9, priced: true }, q14: { cost: 0.05, priced: true }, q15: { cost: 0.05, priced: true } } };

test("the report leads with cost by project, tool and session, and lists each model once", () => {
  const { generateReport } = load("src/insights-window.js", { electron });
  const report = generateReport({ days: 7, tokens, comparison });
  const section = (name) => report.split(`\n## ${name}\n`)[1]?.split("\n## ")[0];
  const has = (name, line) => assert.ok(section(name).split("\n").includes(line), `${line}\nis not in\n${section(name)}`);
  assert.deepEqual([...report.matchAll(/^## (.*)$/gm)].map((m) => m[1]),
    ["Summary", "Recommendations", "Cost by project", "Cost by tool", "Most expensive sessions", "Models", "Daily usage", "Tokens", "Pace and runway", "Network budget"]);
  has("Summary", "- **API-equivalent cost**: $1.50* over 22 sessions, at list prices");
  has("Summary", "- **Change**: Up 50% from $1.00 in the previous 7 days.");
  has("Summary", "- **Largest project**: shop \\| \\*new\\*, $1.25* (83.3% of the cost)");
  assert.match(report, /Partial cost estimate/);
  // The rows left out are summed, so each table still adds up.
  has("Cost by project", "| Project | Tools | Sessions | Tokens | API cost | Share | Previous 7 days |");
  has("Cost by project", "| shop \\| \\*new\\* | Claude Code, Codex | 2 | 2,500 | $1.25* | 83.3% | $0.90 |");
  has("Cost by project", "| No folder recorded | Codex | 1 | 10 | $0.01 | 0.7% | $0.00 |");
  has("Cost by project", "| *2 other projects* | | 2 | 20 | $0.02 | 1.3% | $0.10 |");
  has("Cost by tool", "| Claude Code | 2 | 2,500 | $1.25* | 83.3% | $1.00 |");
  has("Cost by tool", "| Codex | 20 | 500 | $0.25 | 16.7% | $0.00 |");
  assert.doesNotMatch(section("Cost by tool"), /Gemini/, "a tool without usage is left out");
  const rows = section("Most expensive sessions").split("\n").slice(4).filter(Boolean);
  // A title cannot break the table or add formatting.
  assert.match(rows[0], /^\| Claude Code · Fix \\\*checkout\\\* \\\| pay \(\+1 sub-agent\) \| shop \|[^|]*\| opus-5-5 \$1\.25, mystery — \| 2,500 \| \$1\.25\* \|$/);
  assert.match(rows[1], /session abcdef12 \| api \|[^|]*\| opus-5-5 \| 500 \| \$0\.25 \|$/);
  assert.equal(rows.length, 21);
  assert.equal(rows[20], "| *2 other sessions* | | | | 2 | <$0.01 |");
  assert.match(section("Models"), /^\| \*\*Anthropic\*\* \|.*\| \*\*\$1\.50\*\* \|$/m, "the company's total");
  assert.match(section("Models"), /^\| opus-5-5 \| Claude Code \| 2 \| 2 \| 2,000 \|.*\| \$1\.50 \|$/m);
  assert.match(section("Models"), /^\| mystery \| Claude Code \| 1 \|.*\| — \|$/m, "a model without a price has no cost, not $0");
  assert.equal(report.match(/\| opus-5-5 \| Claude Code/g).length, 1);
  has("Daily usage", "| 2026-10-19 | 0 | 0 | — |");
  has("Daily usage", "| 2026-10-20 | 2 | 3,000 | $1.50* |");
  assert.match(report, /checked 2026-11-17.*up to the same time of day/);
});

test("the report leaves out the earlier column when there is nothing to compare, and small costs read as such", () => {
  const { generateReport } = load("src/insights-window.js", { electron });
  const alone = generateReport({ days: 30, tokens, comparison: { available: false, span: "previous 30 days", text: "Not compared." } });
  assert.match(alone, /\*\*Change\*\*: Not compared\./);
  assert.match(alone, /\| API cost \| Share \|\n\|---\|---\|---:\|---:\|---:\|---:\|\n/);
  const cents = generateReport({ days: 7, tokens: { summary: { ...counts(10, 0.004), cache_efficiency_pct: 0, avg_turn_tokens: 5, sessions: 1 }, by_model: [], by_session: [] } });
  assert.match(cents, /API-equivalent cost\*\*: <\$0\.01 over 1 session, at/);
});

test("a period from saved days says which days are compared, and why some are not", () => {
  const { compare } = load("src/insights-window.js", { electron }, ["compare"]);
  const time = (m, d, h = 0) => new Date(2026, m - 1, d, h).getTime();
  const report = { summary: { total: 10, cost: 9 } }, before = { available: true, summary: { total: 10, cost: 2, priced: true }, compared: { cost: 3, total: 10 } };
  const days = compare(report, { ...before, days: 90, kind: "finished", since: time(6, 26), until: time(9, 23) - 1 });
  assert.equal(days.text, "Up 50% from $2.00 in the previous 90 days, not counting today.", "today's cost is on the page but not in the change");
  const soFar = compare(report, { ...before, days: "2026-12", kind: "finished", since: time(11, 1), until: time(11, 22) - 1 });
  assert.match(soFar.text, /^Up 50% from \$2\.00 for .*1.*21.*, not counting today\.$/);
  assert.equal(soFar.same_time, false);
  const whole = compare(report, { ...before, compared: { cost: 9, total: 10 }, days: "2026-11", kind: "month", since: time(10, 1), until: time(11, 1) - 1 });
  assert.match(whole.text, /^Up 350% from \$2\.00 in .*2026\.$/);
  const none = compare(report, { available: false, reason: "unsaved", days: "2026-11", kind: "month", since: time(10, 1) });
  assert.match(none.text, /^Not compared with .*2026: some of its days were not saved\.$/);
  const german = compare(report, { ...before, days: "2026-11", kind: "month", since: time(10, 1), until: time(11, 1) - 1 }, "de");
  assert.equal(german.span, "Oktober 2026", "the page asks in its own language");
  assert.match(compare(report, { available: false, reason: "started", days: "2026-12", kind: "finished" }).text, /no finished day/);
});

test("months and 90 days come from the saved totals; plan readings stay within the last 30 days", async () => {
  const calls = [], asked = [];
  let recorded = 0;
  const module = load("src/insights-window.js", {
    electron,
    "./token-history": {
      scanTokens({ days }) { calls.push(["scanTokens", days]); return { summary: { total: 1 }, hourly: [1] }; },
      savedReport({ period, file }) {
        calls.push(["savedReport", period, file]);
        return { summary: { total: 5, cost: 2, priced: true }, period, hourly: [5], by_model: [], by_provider: { grok: { total: 5 } },
          saved: { complete: false, complete_from: "2026-11-23" }, previous: { available: false, reason: "unsaved", days: period, kind: "month", since: 0 } };
      },
      savedMonths({ maxAge }) {
        calls.push(["savedMonths", maxAge]);
        const month = (name, cost, complete = true, current = false) => ({ month: name, cost, total: 1, complete, current });
        return { months: [month("2027-01", 9, true, true), month("2026-12", 3), month("2026-11", 2), month("2026-10", 1, false)], recorded };
      },
    },
  }, ["view"]);
  module.init({ cfg: {}, historyFile: "history.json", insights: { report: (days) => { asked.push(days); return []; }, budgetView: () => ({}), data: { events: [], lastSuccess: {} } } });
  const first = await module.view("2026-11", "tokens");
  assert.deepEqual([first.period, first.days, first.readings_days, first.history, first.history_pending], ["2026-11", 30, 30, null, true]);
  assert.deepEqual(first.missing_days, { from: "2026-11-23" });
  assert.match(first.comparison.text, /^Not compared/);
  await new Promise((resolve) => setImmediate(resolve));
  const next = await module.view("2026-11", "tokens", first.tokenRevision);
  assert.equal(next.tokensUnchanged, true);
  assert.deepEqual(next.history.months.map((m) => m.change), [null, "up 50%", null, null], "only whole months are compared");
  assert.equal((await module.view(90, "overview")).tokens.summary.total, 5);
  const history = (await module.view("2026-11", "usage")).tokens;
  assert.deepEqual(history.hourly, [5], "hourly totals cover the selected month");
  assert.equal(history.by_provider.grok.total, 5);
  assert.equal((await module.view("2026-13", "battery")).period, 7, "not a month");
  assert.deepEqual([...new Set(asked)], [30, 7]);
  assert.deepEqual(calls, [["savedReport", "2026-11", "history.json"], ["savedMonths", undefined], ["savedReport", 90, "history.json"]]);

  // Recorded in the background only when the last reading is old.
  calls.length = 0;
  await module.recordHistory();
  recorded = Date.now();
  await module.recordHistory();
  await module.recordHistory();
  assert.deepEqual(calls, [["savedMonths", 12 * 3600_000], ["savedMonths", 12 * 3600_000]]);
  module.providersChanged();
  await module.recordHistory();
  assert.equal(calls.length, 3, "a tool switched on is read soon");
});

test("a report on a long period names it, lists months and says what may be missing", () => {
  const { generateReport } = load("src/insights-window.js", { electron });
  const day = (date, cost, priced = true) => ({ date, ...counts(cost * 100, cost, priced) });
  const daily = [...Array.from({ length: 30 }, (_, i) => day(`2026-11-${String(i + 1).padStart(2, "0")}`, 1)), day("2026-12-01", 2), day("2026-12-02", 3, false)];
  const long = generateReport({ days: 30, period: 90, readings_days: 30, series: [1], tokens: { ...tokens, daily, saved: { complete: false, complete_from: "2026-11-05" } }, comparison: { ...comparison, same_time: false, finished: true } });
  assert.match(long, /^Period: 90 days,/m);
  assert.match(long, /\*\*Windows recorded\*\*: 1 in the last 30 days/);
  assert.match(long, /\*\*Some days may be missing\.\*\* Saved history is complete from .*5/);
  assert.match(long, /## Monthly usage\n.*\n.*\n\| 2026-11 \| 60 \| 3,000 \| \$30\.00 \|\n\| 2026-12 \| 4 \| 500 \| \$5\.00\* \|/);
  assert.doesNotMatch(long, /## Daily usage|same time of day/);
  assert.match(long, /leaves out today/);
  assert.match(generateReport({ days: 30, period: "2026-11", tokens }), /^Period: [^|\d]*2026/m);
});
