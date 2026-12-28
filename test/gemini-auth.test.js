const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { load } = require("./helpers");
const { createAgyCli } = require("../src/agy-cli");

const NOW = Date.parse("2026-12-01T12:00:00Z");
const login = () => ({ user: "keep", token: {
  access_token: "old", refresh_token: "original", token_type: "Bearer", expiry: new Date(NOW - 1000).toISOString(),
} });
const response = () => ({ status: 200, json: { access_token: "fresh", refresh_token: "rotated", expires_in: 3600 } });
const groups = [{ name: "Gemini", buckets: [
  { name: "Weekly", window: "WEEKLY", remaining_fraction: 0.75, reset_time: new Date(NOW + 86400000).toISOString() },
  { name: "5 hours", window: "FIVE_HOUR", remaining_fraction: 0, reset_time: new Date(NOW + 3600000).toISOString() },
] }, { name: "Other", buckets: [{ window: "weekly", remaining_fraction: 0 }] }];

// Only mock stores, CLI and HTTP responses. No command is started by these tests.
function harness(t, options = {}) {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  for (const [key, value] of Object.entries({
    AGY_CLIENT_ID: "test", AGY_CLIENT_SECRET: "test", ANTIGRAVITY_ACCESS_TOKEN: "", ANTIGRAVITY_REFRESH_TOKEN: "",
  })) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => { if (old == null) delete process.env[key]; else process.env[key] = old; });
  }
  const state = {
    saved: login(), refresh: response, writes: [], refreshes: [], api: [], commands: [],
    signedIn: true, email: "alice@example.com", ...options,
  };
  const command = async (_file, args) => {
    state.commands.push(args);
    if (args[0] === "login") return { code: state.signedIn ? 0 : 1, text: `Signed in as ${state.email}` };
    if (state.usage) return state.usage();
    return { code: 0, text: JSON.stringify({ response: "private", command: { data: { groups } } }) };
  };
  function write(target, text) {
    if (state.readOnly) throw Error("read-only");
    state.writes.push(target);
    state.saved = JSON.parse(text);
    return true;
  }
  const loadAdapter = () => load("src/adapters/gemini.js", {
    "../agy-cli": { createAgyCli: (find, map) => createAgyCli(find, map, command) },
    "../paths": {
      cliOnPath: () => true, fileExists: () => !!state.saved, agyBinaryCandidates: () => [],
      cliPath: () => path.resolve("mock", "agy.exe"), antigravityToken: () => "agy-file", geminiOAuth: () => "gemini-file",
      writeSecretFile: write,
    },
    "../wincred": {
      readGenericCredential: async () => state.wincred ? structuredClone(state.saved) : null,
      writeGenericCredential: async (target, text) => write(target, text),
    },
    fs: { readFileSync: (file) => {
      if (state.wincred || file !== "agy-file" || !state.saved) throw Error("missing");
      return JSON.stringify(state.saved);
    } },
    "../http": {
      getJson: async () => ({ status: 200, json: { email: state.email, sub: "one" } }),
      postForm: async (_url, _headers, fields) => {
        state.refreshes.push(fields.refresh_token);
        return state.refresh();
      },
      postJson: async (url, headers, body) => {
        state.api.push({ url, auth: headers.Authorization, body });
        if (state.quota) return state.quota(url, headers.Authorization);
        return { status: 200, json: url.endsWith("loadCodeAssist") ? { cloudaicompanionProject: "one" } : { groups } };
      },
    },
  });
  state.adapter = loadAdapter();
  state.restart = loadAdapter;
  return state;
}

test("an AGY-managed sign-in uses the CLI's own login and shares one reading across polls and Settings", async (t) => {
  const s = harness(t, { saved: null });
  const [id, status, result, other] = await Promise.all([
    s.adapter.accountRef(), s.adapter.cliStatus(), s.adapter.fetchUsage({}), s.adapter.fetchUsage({}),
  ]);
  assert.equal(id, s.email);
  assert.equal(status.signedIn, true);
  assert.equal(result.status.state, "ok");
  assert.equal(result.account_id, id);
  assert.equal(result.source, "cli");
  assert.deepEqual(result.windows.map((w) => [w.kind, w.used_pct]), [["weekly", 25], ["five_hour", 100]]);
  assert.ok(result.windows.every((w) => Date.parse(w.resets_at) > NOW));
  assert.equal(JSON.stringify(result).includes("private"), false);
  assert.deepEqual(result, other);
  t.mock.timers.tick(5000);
  assert.equal((await s.adapter.fetchUsage({})).fetched_at, result.fetched_at);
  assert.deepEqual(s.commands, [["login", "--status"], ["usage", "--json"]]);
  assert.equal(await s.adapter.linkToken({}), null);
  assert.deepEqual([...s.refreshes, ...s.api, ...s.writes], []);
  t.mock.timers.tick(30_000);
  s.email = "new@example.com";
  assert.equal(await s.adapter.accountRef(), s.email);
  const next = await s.adapter.fetchUsage({});
  assert.notEqual(next.fetched_at, result.fetched_at);
  assert.equal(next.account, s.email);
  assert.equal(s.commands.length, 4);
});

test("manual refresh checks the current AGY account and joins a command already in progress", async (t) => {
  const s = harness(t, { saved: null });
  const first = await s.adapter.fetchUsage({});
  s.email = "next@example.com";
  s.adapter.requestRefresh();
  const started = Promise.withResolvers();
  const pending = Promise.withResolvers();
  s.usage = () => { started.resolve(); return pending.promise; };
  const next = s.adapter.fetchUsage({});
  await started.promise;
  s.adapter.requestRefresh();
  const shared = s.adapter.fetchUsage({});
  pending.resolve({ code: 0, text: JSON.stringify({ groups }) });
  assert.equal((await next).account, s.email);
  assert.notEqual((await next).account, first.account);
  assert.deepEqual(await shared, await next);
  assert.equal(s.commands.length, 4);
});

test("a slow automatic AGY read can run in the background only for the same account and a fresh quota", async (t) => {
  const s = harness(t, { saved: null });
  const result = { code: 0, text: JSON.stringify({ groups }) };
  s.usage = () => { t.mock.timers.tick(8000); return result; };
  const first = await s.adapter.fetchUsage({});
  t.mock.timers.tick(22_000);
  const pending = Promise.withResolvers();
  s.usage = () => pending.promise;
  assert.deepEqual(await s.adapter.fetchUsage({}), first);
  assert.equal(s.commands.length, 4, "the next reading is already in flight");
  t.mock.timers.tick(5000);
  assert.deepEqual(await s.adapter.fetchUsage({}), first);
  t.mock.timers.tick(3000);
  const expired = s.adapter.fetchUsage({});
  pending.resolve(result);
  const second = await expired;
  assert.notEqual(second.fetched_at, first.fetched_at);
  assert.equal(s.commands.length, 4);
  t.mock.timers.tick(22_000);
  s.email = "different@example.com";
  s.usage = () => result;
  const changed = await s.adapter.fetchUsage({});
  assert.equal(changed.account, s.email, "even a recent result belongs to the previous login");
});

test("a quota reset stops reuse before the normal AGY refresh interval", async (t) => {
  const s = harness(t, { saved: null });
  const short = structuredClone(groups);
  short[0].buckets[0].reset_time = new Date(NOW + 2500).toISOString();
  s.usage = () => ({ code: 0, text: JSON.stringify({ groups: short }) });
  const first = await s.adapter.fetchUsage({});
  t.mock.timers.tick(3000);
  s.usage = null;
  assert.notEqual((await s.adapter.fetchUsage({})).fetched_at, first.fetched_at);
  assert.equal(s.commands.length, 4);
});

test("AGY sign-out never opens an interactive login, and CLI failures do not request a new token", async (t) => {
  const s = harness(t, { saved: null, signedIn: false });
  assert.equal((await s.adapter.fetchUsage({})).status.state, "logged_out");
  assert.deepEqual(s.commands, [["login", "--status"]]);
  s.signedIn = true;
  s.usage = () => ({ code: 0, text: "bad JSON" });
  s.adapter.forgetCredentials();
  assert.equal((await s.adapter.fetchUsage({})).status.state, "fetch_failed");
  assert.equal((await s.adapter.fetchUsage({})).status.state, "fetch_failed");
  assert.equal(s.commands.length, 3, "a broken CLI is not invoked every five seconds");
  t.mock.timers.tick(16_000);
  s.usage = () => { throw Error("timeout"); };
  assert.equal((await s.adapter.fetchUsage({})).status.state, "fetch_failed");
  s.adapter.forgetCredentials();
  s.usage = null;
  assert.equal((await s.adapter.fetchUsage({})).status.state, "ok");
});

test("a late CLI reading is discarded after switching accounts", async (t) => {
  const s = harness(t, { saved: null });
  const pending = Promise.withResolvers();
  const started = Promise.withResolvers();
  s.usage = () => { started.resolve(); return pending.promise; };
  const fetch = s.adapter.fetchUsage({});
  await started.promise;
  s.adapter.forgetCredentials();
  pending.resolve({ code: 0, text: JSON.stringify({ groups }) });
  assert.equal((await fetch).status.state, "fetch_failed");
});

test("a near-expiry token is renewed once for the phone and desktop, then reused after restart", async (t) => {
  const s = harness(t);
  s.saved.token.expiry = new Date(NOW + 50_000).toISOString();
  const [result, token] = await Promise.all([s.adapter.fetchUsage({}), s.adapter.linkToken({})]);
  assert.equal(result.status.state, "ok");
  assert.ok(s.api.every((r) => r.auth === "Bearer fresh"));
  assert.deepEqual(token, { access_token: "fresh", expires_at: NOW + 3600000, ide_type: "ANTIGRAVITY" });
  assert.deepEqual(s.saved, { user: "keep", token: {
    access_token: "fresh", refresh_token: "rotated", token_type: "Bearer", expiry: new Date(NOW + 3600000).toISOString(),
  } });
  assert.equal((await s.restart().fetchUsage({})).status.state, "ok");
  assert.deepEqual(s.writes, ["agy-file"]);
  assert.deepEqual(s.refreshes, ["original"]);
  assert.deepEqual(s.commands, []);
  assert.doesNotMatch(JSON.stringify(result), /fresh|original|rotated/);
});

test("a flat login keeps its format and refresh token when Google only sends an access token", async (t) => {
  const s = harness(t, { saved: { refreshToken: "original", expiry_date: NOW - 1000, extra: 2 },
    refresh: () => ({ status: 200, json: { access_token: "updated", expires_in: 300 } }) });
  assert.equal((await s.adapter.fetchUsage({})).status.state, "ok");
  assert.deepEqual(s.saved, { accessToken: "updated", refreshToken: "original", expiry_date: NOW + 300_000, extra: 2 });
});

test("Windows renews a Credential Manager login in place and reuses it", { skip: process.platform !== "win32" }, async (t) => {
  const s = harness(t, { wincred: true });
  assert.equal((await s.adapter.fetchUsage({})).status.state, "ok");
  assert.equal((await s.adapter.linkToken({})).access_token, "fresh");
  assert.deepEqual(s.writes, ["gemini:antigravity"]);
  assert.deepEqual(s.refreshes, ["original"]);
  assert.equal(s.saved.token.refresh_token, "rotated");
});

test("a write failure retains the rotated refresh token until the stored sign-in changes", async (t) => {
  const s = harness(t, { readOnly: true });
  await s.adapter.fetchUsage({});
  await s.adapter.fetchUsage({});
  t.mock.timers.tick(3600_000);
  await s.adapter.fetchUsage({});
  assert.deepEqual(s.refreshes, ["original", "rotated"]);
  s.saved.token.refresh_token = "different";
  await s.adapter.fetchUsage({});
  assert.deepEqual(s.refreshes, ["original", "rotated", "different"]);
});

test("an in-memory renewal keeps the same account even when its saved file is read-only", async (t) => {
  const s = harness(t, { readOnly: true });
  assert.equal((await s.adapter.fetchUsage({})).account_id, "one");
  assert.equal(await s.adapter.accountRef(), "one");
  s.adapter.requestRefresh();
  assert.equal((await s.adapter.fetchUsage({})).account_id, "one");
  assert.deepEqual(s.refreshes, ["original"]);
});

test("a sign-in switched or removed during renewal cannot be overwritten or sent to a phone", async (t) => {
  const s = harness(t);
  s.refresh = () => {
    s.saved = { token: { access_token: "different" } };
    return response();
  };
  assert.equal(await s.adapter.linkToken({}), null);
  assert.equal((await s.adapter.linkToken({})).access_token, "different");
  s.saved = login();
  s.refresh = () => { s.saved = null; return response(); };
  assert.equal(await s.adapter.linkToken({}), null);
  s.saved = login();
  s.refresh = () => { s.adapter.forgetCredentials(); return response(); };
  assert.equal(await s.adapter.linkToken({}), null);
  assert.deepEqual(s.writes, []);
});

test("401 is retried once and another 401 does not loop or demand sign-in after a successful renewal", async (t) => {
  const s = harness(t, { quota: () => ({ status: 401 }) });
  delete s.saved.token.expiry;
  assert.equal((await s.adapter.fetchUsage({})).status.state, "fetch_failed");
  assert.equal((await s.adapter.fetchUsage({})).status.state, "fetch_failed");
  assert.equal(await s.adapter.linkToken({}), null);
  assert.deepEqual(s.api.map((r) => r.auth), ["Bearer old", "Bearer fresh"]);
  assert.deepEqual(s.refreshes, ["original"]);
});

test("network and server failures keep the last reading eligible, while a revoked grant needs sign-in", async (t) => {
  const s = harness(t, { refresh: () => { throw Error("private network error"); } });
  for (const failure of [s.refresh, () => ({ status: 503 }), () => ({ status: 400, json: { error: "invalid_client" } })]) {
    s.refresh = failure;
    const result = await s.adapter.fetchUsage({});
    assert.equal(result.status.state, "fetch_failed");
    assert.doesNotMatch(JSON.stringify(result), /private|original|login/);
    assert.equal(await s.adapter.linkToken({}), null);
    t.mock.timers.tick(31_000);
  }
  s.refresh = () => ({ status: 400, json: { error: "invalid_grant" } });
  for (let i = 0; i < 5; i++) assert.equal((await s.adapter.fetchUsage({})).status.state, "logged_out");
  assert.equal(s.refreshes.length, 4);
  assert.deepEqual(s.api, []);
  s.saved.token.refresh_token = "new";
  s.refresh = response;
  assert.equal((await s.adapter.fetchUsage({})).status.state, "ok");
});

test("a throttled renewal honours Retry-After even for phone requests", async (t) => {
  const s = harness(t, { refresh: () => ({ status: 429, headers: { "retry-after": "180" } }) });
  const result = await s.adapter.fetchUsage({});
  assert.equal(result._rateLimited, true);
  assert.equal(Date.parse(result._retryAfter), NOW + 180_000);
  t.mock.timers.tick(120_000);
  assert.equal(await s.adapter.linkToken({}), null);
  assert.equal(s.refreshes.length, 1);
  assert.equal(s.api.length, 0);
});

test("disabling token refresh skips renewal and never sends a missing bearer token", async (t) => {
  const s = harness(t, { saved: { refresh_token: "refresh-only" } });
  const cfg = { adapters: { gemini: { refresh_tokens: false } } };
  assert.equal(await s.adapter.linkToken(cfg), null);
  assert.equal((await s.adapter.fetchUsage(cfg)).status.state, "logged_out");
  assert.deepEqual([...s.refreshes, ...s.commands, ...s.writes, ...s.api], []);
  s.saved = null;
  const managed = await s.adapter.fetchUsage(cfg);
  assert.equal(managed.status.state, "unknown");
  assert.match(managed.status.hint, /disabled/);
  assert.deepEqual(s.commands, [["login", "--status"]], "a status check never runs the usage command");
});

test("only Gemini project metadata is reused, scoped by account and host, for at most one minute", async (t) => {
  const s = harness(t, { saved: { access_token: "first" } });
  const loads = () => s.api.filter((r) => r.url.endsWith("loadCodeAssist")).length;
  await s.adapter.fetchUsage({});
  assert.equal(loads(), 2);
  await s.adapter.fetchUsage({});
  assert.equal(loads(), 2);
  assert.equal(s.api.length, 10, "the four quota requests still run every poll");
  assert.ok(s.api.slice(-4).every((r) => r.body.project === "one"));
  s.saved.access_token = "second";
  await s.adapter.fetchUsage({});
  assert.equal(loads(), 4);
  t.mock.timers.tick(60_000);
  await s.adapter.fetchUsage({});
  assert.equal(loads(), 6);
});

test("a secondary host failing authentication cannot invalidate a successful primary reading", async (t) => {
  const s = harness(t, { saved: { access_token: "current", refresh_token: "rt" },
    quota: (url) => url.includes("daily-cloudcode") ? { status: 401 } : { status: 200, json: { groups } } });
  const result = await s.adapter.fetchUsage({});
  assert.equal(result.status.state, "ok");
  assert.equal(result.windows.length, 2);
  assert.equal(s.refreshes.length, 0);
  assert.equal((await s.adapter.linkToken({})).access_token, "current");
});
