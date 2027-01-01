const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("./helpers");
const models = require("../src/models");
const { consolidate } = require("../src/subscription");

const DAY = 86400000;
const iso = (days, from = Date.now()) => new Date(from + days * DAY).toISOString();
const noPaths = { cliOnPath: () => false, fileExists: () => false };
const flush = () => new Promise((resolve) => setImmediate(resolve));

test("a renewal keeps only what the provider reported", () => {
  const at = iso(5);
  assert.deepEqual(models.renewalOf({ endsAt: at, renews: false }), { ends_at: at, renews: false });
  assert.deepEqual(models.renewalOf({ endsAt: at }), { ends_at: at, renews: null }, "a date alone does not say what happens then");
  assert.deepEqual(models.renewalOf({ endsAt: at, renews: "false", overdue: "yes" }), { ends_at: at, renews: null });
  assert.deepEqual(models.renewalOf({ endsAt: null, renews: null, overdue: true }), { ends_at: null, renews: null, overdue: true });
  for (const nothing of [undefined, {}, { endsAt: "soon" }, { endsAt: null, renews: null }]) assert.equal(models.renewalOf(nothing), null);
});

test("renewals are read hourly, a cancelled or unreadable one every ten minutes, and at once after Refresh now", async () => {
  const { renewalReader, requestRefresh } = load("src/plan-renewal.js");
  const start = Date.now();
  let now = start;
  let answer = { ends_at: iso(20), renews: true };
  let calls = 0;
  const reader = renewalReader({ now: () => now });
  const read = async () => { const value = await reader.read("a", async () => { calls++; if (answer instanceof Error) throw answer; return answer; }); await flush(); return value; };
  assert.deepEqual(await read(), answer);
  now += 59 * 60_000; await read();
  assert.equal(calls, 1, "a plan that renews is asked about hourly");
  answer = { ends_at: iso(20), renews: false };
  now += 60_000;
  assert.equal((await read()).renews, true, "the kept answer is used while the new one is read");
  assert.equal(calls, 2);
  assert.equal((await read()).renews, false);
  now += 10 * 60_000; await read();
  assert.equal(calls, 3, "a cancelled plan is asked about every ten minutes");
  const cancelled = answer;
  answer = new Error("offline");
  now += 10 * 60_000; await read();
  assert.deepEqual(await read(), cancelled, "a failed read keeps the last answer");
  assert.equal(calls, 4, "and is not repeated on every poll");
  answer = { ends_at: iso(50), renews: true };
  requestRefresh();
  assert.deepEqual(await read(), answer, "Refresh now waits for the new answer");
  now = start + 51 * DAY; await read();
  const before = calls;
  now += 10 * 60_000; await read();
  assert.equal(calls, before + 1, "a date that has passed is checked again within ten minutes");
});

test("a slow renewal never holds up the meters, and accounts are kept apart", async () => {
  const { renewalReader } = load("src/plan-renewal.js");
  const reader = renewalReader({ waitMs: 20 });
  let finish;
  let calls = 0;
  const slow = () => { calls++; return new Promise((resolve) => { finish = resolve; }); };
  assert.equal(await reader.read("a", slow), null);
  assert.equal(await reader.read("a", slow), null);
  assert.equal(calls, 1, "one request at a time");
  assert.deepEqual(await reader.read("b", async () => ({ ends_at: null, renews: false })), { ends_at: null, renews: false });
  finish({ ends_at: null, renews: true });
  await flush();
  assert.deepEqual(await reader.read("a", slow), { ends_at: null, renews: true });
});

function codexWith(subscription, idToken) {
  const urls = [];
  const codex = load("src/adapters/codex.js", {
    fs: { readFileSync: () => JSON.stringify({ tokens: { access_token: "fake", account_id: "acct one", id_token: idToken } }) },
    "../paths": { ...noPaths, codexAuth: () => "auth.json", fileExists: () => true },
    "../http": { getJson: async (url, headers) => {
      urls.push(url);
      assert.equal(headers.Authorization, "Bearer fake");
      if (url.endsWith("/wham/usage")) return { status: 200, json: { plan_type: "plus", rate_limit: { primary_window: { used_percent: 5, limit_window_seconds: 18000 } } } };
      return subscription;
    } },
  });
  return { codex, urls };
}

test("Codex shows a cancelled plan's end, and never the older date in its sign-in", async () => {
  const end = iso(12);
  const old = `h.${Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_subscription_active_until: iso(-30) } })).toString("base64url")}.s`;
  const body = { active_until: end, will_renew: false, is_delinquent: false, is_active: true };
  const { codex, urls } = codexWith({ status: 200, json: body }, old);
  assert.deepEqual((await codex.fetchUsage()).renewal, { ends_at: end, renews: false });
  assert.deepEqual(urls, ["https://chatgpt.com/backend-api/wham/usage", "https://chatgpt.com/backend-api/subscriptions?account_id=acct%20one"]);
  await codex.fetchUsage();
  assert.equal(urls.length, 3, "the next poll reads only the usage");
  const renewing = await codexWith({ status: 200, json: { ...body, will_renew: true, is_delinquent: true } }).codex.fetchUsage();
  assert.deepEqual(renewing.renewal, { ends_at: end, renews: true, overdue: true });
  // No plan, a refused request and a changed answer say nothing, and the meters still show.
  for (const res of [{ status: 200, json: { active_until: null, will_renew: false } }, { status: 403, json: null }, { status: 404, json: { detail: "none" } }, { status: 200, json: { detail: "changed" } }]) {
    const result = await codexWith(res, old).codex.fetchUsage();
    assert.equal(result.status.state, "ok");
    assert.equal(result.windows.length, 1);
    assert.equal("renewal" in result, false, JSON.stringify(res));
  }
});

test("Cursor says renews only for a plan it bills by the month, and reports a planned cancellation", async () => {
  const end = Date.now() + 20 * DAY;
  const at = new Date(end).toISOString();
  const plan = { planInfo: { planName: "Pro", billingCycleEnd: String(end) } };
  const active = { subscriptionStatus: "active", pendingCancellationDate: null, isYearlyPlan: false, lastPaymentFailed: false };
  const { mapRenewal } = load("src/adapters/cursor.js", {}, ["mapRenewal"]);
  assert.deepEqual(mapRenewal(plan, active), { ends_at: at, renews: true });
  for (const cancels of [iso(8, end), String(end + 8 * DAY), end + 8 * DAY]) {
    assert.deepEqual(mapRenewal(plan, { ...active, pendingCancellationDate: cancels }), { ends_at: iso(8, end), renews: false });
  }
  assert.deepEqual(mapRenewal(plan, { ...active, pendingCancellationDate: "soon" }), { ends_at: at, renews: false });
  const unknown = { ends_at: at, renews: null };
  assert.deepEqual(mapRenewal({ ...plan, isMerged: true }, active), unknown, "billed by xAI, where it may be cancelled");
  assert.deepEqual(mapRenewal(plan, { ...active, isYearlyPlan: true }), unknown, "the monthly cycle is not the renewal");
  assert.deepEqual(mapRenewal(plan, { subscriptionStatus: "active" }), unknown, "no word on a cancellation");
  assert.deepEqual(mapRenewal(plan, null), unknown);
  assert.deepEqual(mapRenewal(plan, { ...active, subscriptionStatus: "past_due" }), { ...unknown, overdue: true });
  assert.equal(mapRenewal({ planInfo: { planName: "Free", billingCycleEnd: String(end) } }, active), null);
  assert.equal(mapRenewal(null, active), null, "without the plan it is not known who bills it");

  const urls = [];
  const http = (profile) => ({ postJson: async (url) => ({ status: 200, json: url.endsWith("GetPlanInfo") ? plan : { planUsage: { totalPercentUsed: 5 } } }), getJson: async (url) => { urls.push(url); return profile; } });
  assert.deepEqual((await load("src/adapters/cursor.js", { "../http": http({ status: 200, json: active }) }).readUsage("t")).renewal, { ends_at: at, renews: true });
  assert.deepEqual(urls, ["https://api2.cursor.sh/auth/full_stripe_profile"]);
  const refused = await load("src/adapters/cursor.js", { "../http": http({ status: 500 }) }).readUsage("t");
  assert.deepEqual(refused.renewal, unknown, "the date still comes from the plan");
  assert.equal(refused.status.state, "ok");
});

test("Windsurf and Amp pass on the end of the paid period without claiming a renewal", () => {
  const { mapUserStatus } = load("src/adapters/windsurf.js");
  const status = (planName, planEnd) => ({ planStatus: { planInfo: { planName }, planEnd, weeklyQuotaRemainingPercent: 50 } });
  assert.deepEqual(mapUserStatus(status("Pro", "2027-02-03T00:00:00Z")).renewal, { ends_at: "2027-02-03T00:00:00.000Z", renews: null });
  for (const none of [status("Free", "2027-02-03T00:00:00Z"), status("Pro", undefined), status("Pro", "bad")]) assert.equal("renewal" in mapUserStatus(none), false);
  const { parseDisplayText } = load("src/adapters/amp.js");
  const now = Date.parse("2027-01-01T12:00:00Z");
  assert.deepEqual(parseDisplayText("Amp Gigawatt Subscription: 80% other usage and 25% orb usage remaining - resets upon renewal in 12 days", now).renewal, { ends_at: "2027-01-13T12:00:00.000Z", renews: null });
  assert.equal(parseDisplayText("Amp Free: 62% remaining today (resets daily)", now).renewal, undefined);
});

test("a saved reading keeps a valid renewal, and a changed one is saved at once", () => {
  const end = iso(3);
  const reading = (renewal) => ({ id: "codex", cache_scope: "a".repeat(32), fetched_at: new Date().toISOString(), status: { state: "ok" }, windows: [], renewal });
  const loaded = (renewal) => load("src/cache.js", { "./paths": { snapshotCachePath: () => "mock" },
    fs: { readFileSync: () => JSON.stringify({ providers: [reading(renewal)] }) } }).loadSnapshot().providers[0].renewal;
  assert.deepEqual(loaded({ ends_at: end, renews: false, extra: "drop" }), { ends_at: end, renews: false });
  assert.equal(loaded({ ends_at: "bad", renews: "no" }), null);
  const { snapshotSig } = load("src/cache.js", {}, ["snapshotSig"]);
  assert.notEqual(snapshotSig({ providers: [reading({ ends_at: end, renews: true })] }), snapshotSig({ providers: [reading({ ends_at: end, renews: false })] }));
});

test("the combined X card shows the renewal of the account it reads", () => {
  const weekly = { kind: "weekly", label: "Weekly", used_pct: 40, resets_at: iso(2) };
  const of = (id, renewal, shared) => ({ id, status: { state: "ok" }, windows: [], fetched_at: new Date().toISOString(), renewal, shared_weekly: shared });
  const mine = { ends_at: iso(9), renews: null };
  assert.deepEqual(consolidate([of("grok", { ends_at: iso(1), renews: false }, null), of("cursor", mine, weekly)], "combined")[0].renewal, mine);
});

test("the card's wording", () => {
  global.UsageModels = models;
  const { renewalNote, formatDay } = load("src/ui/format.js", {}, ["renewalNote", "formatDay"]);
  const now = new Date(2027, 0, 1, 12).getTime();
  const note = (renewal) => { const r = renewalNote({ display_name: "Codex", renewal }, now); return r && [r.text, r.left, r.note, r.tone]; };
  const day = (days) => formatDay(iso(days, now), now);
  assert.deepEqual(note({ ends_at: iso(11.5, now), renews: false }), [`Cancelled · ends ${day(11.5)}`, "11d left", "Renewal needed to keep this plan", "ending"]);
  assert.deepEqual(note({ ends_at: null, renews: false }), ["Cancelled", "", "Renewal needed to keep this plan", "ending"]);
  assert.deepEqual(note({ ends_at: iso(-3, now), renews: false }), [`Cancelled · ended ${day(-3)}`, "", "Renew to use this plan again", "ending"]);
  assert.equal(note({ ends_at: iso(-31, now), renews: false }), null, "an old subscription is not news");
  assert.deepEqual(note({ ends_at: iso(28.2, now), renews: true }), [`Renews automatically ${day(28.2)}`, "28d left", "", ""]);
  assert.deepEqual(note({ ends_at: iso(28.2, now), renews: null }), [`Billing period ends ${day(28.2)}`, "28d left", "", ""]);
  assert.deepEqual(note({ ends_at: iso(3, now), renews: true, overdue: true }), ["Payment overdue", "", "Pay to keep this plan", "ending"]);
  for (const renews of [true, null]) assert.equal(note({ ends_at: iso(-1, now), renews }), null, "a passed date is not shown as coming");
  assert.equal(note(undefined), null);
  assert.match(day(400), /2028/, "another year is named");
  assert.doesNotMatch(day(5), /2027/);
});
