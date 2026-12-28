const path = require("path");
const fs = require("fs");
const { cursorAuth, cursorStateDb, grokAuth, cliOnPath, fileExists } = require("../paths");
const { readValue } = require("../cursor-local");
const { windowOf, emptyProvider } = require("../models");
const { postJson } = require("../http");
const { jwtExpMs, jwtClaims } = require("../jwt");
const { sharedWeekly } = require("../subscription");

const DISPLAY = "Cursor";
const PLAN_URL = "https://api2.cursor.sh/aiserver.v1.DashboardService/GetPlanInfo";
const USAGE_URL = "https://api2.cursor.sh/aiserver.v1.DashboardService/GetCurrentPeriodUsage";

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function authFiles() {
  const files = [];
  try { files.push(cursorAuth()); } catch { /* platform path */ }
  try {
    const ide = path.join(path.dirname(path.dirname(path.dirname(cursorStateDb()))), "auth.json");
    if (!files.includes(ide)) files.push(ide);
  } catch { /* platform path */ }
  return files;
}

function tokenFromFiles() {
  for (const file of authFiles()) {
    const json = readJson(file);
    const token = json && (json.accessToken || json.access_token);
    if (typeof token === "string" && token.length > 20) return token;
  }
  return "";
}

// Grok Build 2.0 (the "unified" channel) signs in through Cursor and keeps that session in its
// own auth file as "cursor::session", beside the xAI logins. It is a Cursor session token: the
// Cursor dashboard API accepts it and the Grok billing endpoint refuses it.
function cursorSessionOf(json) {
  if (!json || typeof json !== "object") return "";
  const found = Object.entries(json)
    .filter(([k, v]) => /^cursor::/i.test(k) && v && typeof v.key === "string" && v.key.length > 20)
    .map(([, v]) => v)
    .sort((a, b) => String(b.create_time || "").localeCompare(String(a.create_time || "")));
  return found.length ? found[0].key : "";
}

function grokSessionToken() {
  try { return cursorSessionOf(readJson(grokAuth())); } catch { return ""; }
}

function accessToken() {
  return tokenFromFiles() || readValue(safeDb(), "cursorAuth/accessToken") || grokSessionToken();
}

function safeDb() {
  try { return cursorStateDb(); } catch { return ""; }
}

function installed() {
  return authFiles().some((file) => fileExists(file)) || fileExists(safeDb()) || cliOnPath("cursor") || cliOnPath("cursor-agent") || !!grokSessionToken();
}

function headers(token) {
  return {
    Authorization: `Bearer ${token}`,
    "Connect-Protocol-Version": "1",
    "User-Agent": "usage-monitor",
  };
}

function finite(value) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function resetsAt(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  const date = new Date(n < 1e12 ? n * 1000 : n);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function planName(json) {
  const name = json && json.planInfo && json.planInfo.planName;
  const text = String(name || "").replace(/[\u0000-\u001f]/g, "").trim();
  return text ? text.slice(0, 40) : null;
}

// A Cursor account merged with xAI (Grok Build 2.0) has a weekly included-usage pool.
function periodKind(plan) {
  return /WEEKLY/i.test(String((plan && plan.planInfo && plan.planInfo.includedUsagePeriod) || "")) ? "weekly" : "monthly";
}

function provider(plan, usage) {
  const kind = periodKind(plan);
  const end = (kind === "weekly" && resetsAt(plan.planInfo.includedUsageResetsAt)) || resetsAt(usage && usage.billingCycleEnd);
  const spend = usage && usage.planUsage && typeof usage.planUsage === "object" ? usage.planUsage : {};
  const windows = [];
  const add = (label, value) => {
    const used = finite(value);
    if (used == null) return;
    windows.push(windowOf({ kind, label, usedPct: used, resetsAt: end }));
  };
  add("Included", spend.totalPercentUsed);
  add("Auto", spend.autoPercentUsed);
  add("API", spend.apiPercentUsed);
  return {
    id: "cursor",
    display_name: DISPLAY,
    status: windows.length ? { state: "ok" } : { state: "ok", hint: "No metered limits" },
    plan: planName(plan),
    windows,
    fetched_at: new Date().toISOString(),
    source: "api",
    shared_weekly: sharedWeekly(usage?.config || usage),
  };
}

function failed(state, extra) {
  const result = emptyProvider("cursor", DISPLAY, { state, ...extra });
  return result;
}

async function fetchUsage() {
  const token = accessToken();
  if (!token) {
    const present = installed();
    return failed(present ? "logged_out" : "not_installed", {
      hint: present ? "Sign in to Cursor, or run: cursor-agent login" : "Install Cursor and sign in",
    });
  }
  return readUsage(token);
}

// Grok Build and Cursor can share a dashboard login. Share the two HTTP calls
// during a poll, but give each adapter its own result to tag with its cache scope.
const pendingUsage = new Map();
async function readUsage(token) {
  if (!pendingUsage.has(token)) {
    pendingUsage.set(token, readDashboard(token).finally(() => pendingUsage.delete(token)));
  }
  return { ...await pendingUsage.get(token) };
}

async function readDashboard(token) {
  let planRes;
  let usageRes;
  try {
    [planRes, usageRes] = await Promise.all([
      postJson(PLAN_URL, headers(token), {}),
      postJson(USAGE_URL, headers(token), {}),
    ]);
  } catch (err) {
    return failed("fetch_failed", { message: String(err.message || err) });
  }
  if (usageRes.status === 401) {
    return failed("logged_out", { hint: "Sign in to Cursor, or run: cursor-agent login" });
  }
  if (planRes.status === 429 || usageRes.status === 429) {
    const result = failed("fetch_failed", { message: "rate limited" });
    result._rateLimited = true;
    result._retryAfter = (usageRes.status === 429 ? usageRes : planRes).headers?.["retry-after"];
    return result;
  }
  if (usageRes.status !== 200 || !usageRes.json) {
    return failed("fetch_failed", { message: `HTTP ${usageRes.status}` });
  }
  return provider(planRes.status === 200 ? planRes.json : null, usageRes.json);
}

// The current access token for a phone that reads usage directly.
function linkToken() {
  const token = accessToken();
  if (!token) return null;
  const exp = jwtExpMs(token);
  if (exp && exp <= Date.now()) return null;
  return { access_token: token, expires_at: exp };
}

// The Cursor user the saved session belongs to; it stays the same when the session is renewed.
function accountRef() {
  const claims = jwtClaims(accessToken());
  return (claims && claims.sub) || null;
}

module.exports = { id: "cursor", displayName: DISPLAY, fetchUsage, readUsage, accessToken, cursorSessionOf, grokSessionToken, linkToken, accountRef };
