const fs = require("fs");
const { grokAuth, cliOnPath, fileExists, writeSecretFile } = require("../paths");
const { windowOf, emptyProvider } = require("../models");
const { getJson, postForm, request } = require("../http");
const { jwtExpMs, jwtClaims } = require("../jwt");
const { sharedWeekly } = require("../subscription");
const cursor = require("./cursor");

const BILLING_URL = "https://cli-chat-proxy.grok.com/v1/billing?format=credits";
const GRPC_CREDITS_URL = "https://grok.com/grok_api_v2.GrokBuildBilling/GetGrokCreditsConfig";
const GRPC_TIMEOUT_MS = 4000;
// GetGrokCreditsConfigRequest { bool exclude_legacy_monthly_usage = 1; } as a grpc-web frame.
const GRPC_REQUEST = Buffer.from([0, 0, 0, 0, 2, 0x08, 0x00]);

function probe() {
  return {
    cli_on_path: cliOnPath("grok"),
    creds_present: fileExists(grokAuth()),
  };
}

// A refresh whose write failed is kept until the file changes, so its rotated refresh token is not lost.
let unsaved = null;

function readAuth() {
  const file = grokAuth();
  const { mtimeMs } = fs.statSync(file);
  const json = JSON.parse(fs.readFileSync(file, "utf8"));
  if (unsaved && unsaved.file === file && unsaved.mtimeMs === mtimeMs && json && json[unsaved.topKey]) json[unsaved.topKey] = { ...unsaved.entry };
  return { json, mtimeMs };
}

// Grok Build 2.0 also keeps its Cursor sign-in here ("cursor::session"). That token is not an
// xAI login: the billing endpoint answers 401 to it, so it must never be picked as the account.
function isXaiLogin(key, value) {
  if (!value || !value.key || /^cursor::/i.test(key)) return false;
  return !/(^|[./])cursor\.(com|sh)(\/|$)/i.test(String(value.oidc_issuer || ""));
}

function pickEntry(json, preferredId) {
  const withKey = Object.entries(json || {}).filter(([k, v]) => isXaiLogin(k, v)).map(([, v]) => v);
  if (!withKey.length) return null;
  if (preferredId) {
    const chosen = withKey.find((v) => v.user_id === preferredId || v.email === preferredId);
    if (chosen) return chosen;
  }
  withKey.sort((a, b) => String(b.create_time || "").localeCompare(String(a.create_time || "")));
  return withKey[0];
}

function cliHeaders(token, entry) {
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
    "X-XAI-Token-Auth": "xai-grok-cli",
    "User-Agent": "grok-cli/1.0",
  };
  if (entry && entry.user_id) headers["x-userid"] = String(entry.user_id);
  return headers;
}

// A refused refresh is remembered for a few minutes, so a dead refresh token is not sent on every poll.
const REFRESH_RETRY_MS = 5 * 60_000;
const refusal = { token: null, at: 0 };
// Accounts whose 403 outlasted a refresh. Refreshing them on every poll would only keep rotating
// the CLI's login; a later 401 or success clears the entry.
const forbidden = new Set();

async function refreshGrok(entry, credsPath, mtimeMs, topKey) {
  const issuer = (entry.oidc_issuer || "https://auth.x.ai").replace(/\/$/, "");
  const clientId = entry.oidc_client_id;
  const refreshToken = entry.refresh_token;
  if (!clientId || !refreshToken) return null;
  if (refusal.token === refreshToken && Date.now() - refusal.at < REFRESH_RETRY_MS) return null;
  let tokenUrl = issuer + "/oauth/token";
  try {
    const disc = await getJson(issuer + "/.well-known/openid-configuration", {
      Accept: "application/json",
    });
    if (disc.status === 200 && disc.json && disc.json.token_endpoint) {
      tokenUrl = disc.json.token_endpoint;
    }
  } catch {
    /* use default */
  }
  const res = await postForm(tokenUrl, { Accept: "application/json" }, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: clientId,
  });
  if (res.status !== 200 || !res.json || !res.json.access_token) {
    Object.assign(refusal, { token: refreshToken, at: Date.now() });
    return null;
  }

  try {
    const saved = readAuth();
    if (saved.mtimeMs !== mtimeMs) return res.json.access_token;
    const json = saved.json;
    const current = json[topKey];
    if (!current || current.key !== entry.key) return res.json.access_token;
    current.key = res.json.access_token;
    if (res.json.refresh_token) current.refresh_token = res.json.refresh_token;
    if (res.json.expires_in) {
      current.expires_at = new Date(Date.now() + res.json.expires_in * 1000).toISOString();
    }
    try {
      writeSecretFile(credsPath, JSON.stringify(json, null, 2));
      unsaved = null;
    } catch {
      unsaved = { file: credsPath, mtimeMs, topKey, entry: current };
    }
  } catch {
    /* in-memory token still usable */
  }
  return res.json.access_token;
}

function finiteNumber(value) {
  if (!["number", "string"].includes(typeof value) || String(value).trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function productPercents(cfg) {
  return (Array.isArray(cfg.productUsage) ? cfg.productUsage : [])
    .map((p) => (p && typeof p.product === "string" ? finiteNumber(p.usagePercent) : null))
    .filter((n) => n != null);
}

function weeklyPct(cfg) {
  const explicit = finiteNumber(cfg.creditUsagePercent);
  if (explicit != null) return explicit;
  const used = finiteNumber(cfg.used && cfg.used.val);
  const limit = finiteNumber(cfg.monthlyLimit && cfg.monthlyLimit.val);
  if (used != null && limit > 0) return (used / limit) * 100;
  return null;
}

function periodEnd(cfg) {
  return (cfg.currentPeriod && cfg.currentPeriod.end) || cfg.billingPeriodEnd || null;
}

function hasActivePeriod(cfg) {
  const start = (cfg.currentPeriod && cfg.currentPeriod.start) || cfg.billingPeriodStart;
  const end = periodEnd(cfg);
  if (!start && !end) return false;
  const startMs = Date.parse(start);
  const endMs = Date.parse(end);
  const now = Date.now();
  if (Number.isFinite(startMs) && Number.isFinite(endMs)) return startMs <= now && now < endMs;
  if (Number.isFinite(endMs)) return now < endMs;
  return Number.isFinite(startMs) && startMs <= now;
}

function periodMeta(cfg, fromCreditsPercent) {
  const type = String((cfg.currentPeriod && cfg.currentPeriod.type) || "");
  if (/WEEKLY/i.test(type)) return { kind: "weekly", label: "Weekly" };
  if (/MONTHLY/i.test(type)) return { kind: "monthly", label: "Monthly" };
  if (fromCreditsPercent) return { kind: "weekly", label: "Weekly" };
  if (cfg.monthlyLimit && Number(cfg.monthlyLimit.val) > 0) return { kind: "monthly", label: "Monthly" };
  return { kind: "weekly", label: "Weekly" };
}

function mapBilling(body) {
  const cfg = (body && (body.config || body)) || {};
  const windows = [];
  let pct = weeklyPct(cfg);
  const fromCredits = finiteNumber(cfg.creditUsagePercent) != null;
  if (pct != null) {
    const { kind, label } = fromCredits ? periodMeta(cfg, true) : { kind: "monthly", label: "Monthly" };
    const reset = fromCredits || /MONTHLY/i.test(cfg.currentPeriod?.type || "") ? periodEnd(cfg) : cfg.billingPeriodEnd;
    windows.push(windowOf({ kind, label, usedPct: pct, resetsAt: reset }));
  }
  const prepaid = finiteNumber(cfg.prepaidBalance && cfg.prepaidBalance.val);
  const cap = finiteNumber(cfg.onDemandCap && cfg.onDemandCap.val);
  const used = finiteNumber(cfg.onDemandUsed && cfg.onDemandUsed.val);
  if (cap > 0) {
    windows.push(
      windowOf({
        kind: "credits",
        label: "Credits",
        usedPct: used == null ? null : (used / cap) * 100,
        resetsAt: null,
      })
    );
  } else if (prepaid > 0) {
    windows.push({
      kind: "credits",
      label: `Credits $${Number(prepaid).toFixed(2)}`,
      used_pct: null,
      remaining_pct: null,
      resets_at: null,
    });
  }
  const footnotes = (Array.isArray(cfg.productUsage) ? cfg.productUsage : [])
    .filter((p) => p && typeof p.product === "string" && p.usagePercent != null)
    .map((p) => `${p.product.replace(/^Grok/, "")} ${p.usagePercent}% of pool`);
  return {
    id: "grok",
    display_name: "Grok Build",
    status: { state: "ok" },
    plan: "SuperGrok",
    windows,
    footnotes,
    fetched_at: new Date().toISOString(),
    source: "api",
    shared_weekly: sharedWeekly(cfg),
  };
}

function readVarint(buf, offset) {
  let result = 0;
  let shift = 0;
  let next = offset;
  while (next < buf.length && shift <= 35) {
    const byte = buf[next++];
    result |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return { value: result >>> 0, next };
    shift += 7;
  }
  return null;
}

function firstGrpcWebDataMessage(bytes) {
  let offset = 0;
  while (offset + 5 <= bytes.length) {
    const compressed = bytes[offset];
    const length = bytes.readUInt32BE(offset + 1);
    offset += 5;
    if (length < 0 || offset + length > bytes.length) return null;
    const frame = bytes.subarray(offset, offset + length);
    offset += length;
    if (compressed === 0x80) continue;
    if (compressed !== 0) continue;
    if (frame.length >= 11 && frame.subarray(0, 11).toString("ascii") === "grpc-status") continue;
    return Buffer.from(frame);
  }
  return null;
}

function walkProto(buf, onField) {
  let offset = 0;
  while (offset < buf.length) {
    const tag = readVarint(buf, offset);
    if (!tag) break;
    const field = tag.value >>> 3;
    const wire = tag.value & 7;
    offset = tag.next;
    if (wire === 2) {
      const len = readVarint(buf, offset);
      if (!len) break;
      const end = len.next + len.value;
      if (end > buf.length) break;
      onField(field, wire, buf.subarray(len.next, end));
      offset = end;
    } else if (wire === 5) {
      if (offset + 4 > buf.length) break;
      onField(field, wire, buf.subarray(offset, offset + 4));
      offset += 4;
    } else if (wire === 1) {
      if (offset + 8 > buf.length) break;
      onField(field, wire, buf.subarray(offset, offset + 8));
      offset += 8;
    } else if (wire === 0) {
      const v = readVarint(buf, offset);
      if (!v) break;
      onField(field, wire, v.value);
      offset = v.next;
    } else {
      break;
    }
  }
}

function parseCreditsGrpcWeb(buffer) {
  if (!buffer || !buffer.length) return null;
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const message = firstGrpcWebDataMessage(bytes);
  if (!message) return null;
  let config = null;
  walkProto(message, (field, wire, value) => {
    if (field === 1 && wire === 2) config = Buffer.from(value);
  });
  if (!config) config = message;
  let percent = null;
  walkProto(config, (field, wire, value) => {
    if (field !== 1) return;
    if (wire === 5 && value.length === 4) percent = Buffer.from(value).readFloatLE(0);
    else if (wire === 1 && value.length === 8) percent = Buffer.from(value).readDoubleLE(0);
  });
  if (percent == null || !Number.isFinite(percent)) return { creditUsagePercent: null };
  return { creditUsagePercent: percent };
}

async function fetchCreditsGrpc(token) {
  const res = await request("POST", GRPC_CREDITS_URL, {
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/grpc-web+proto",
      "x-grpc-web": "1",
      "X-XAI-Token-Auth": "xai-grok-cli",
      Accept: "application/grpc-web+proto",
      Origin: "https://grok.com",
      Referer: "https://grok.com/?_s=usage",
      "User-Agent": "grok-cli/1.0",
    },
    body: GRPC_REQUEST,
    raw: true,
    timeout: GRPC_TIMEOUT_MS,
  });
  if (res.status !== 200 || !res.buffer) return null;
  const grpcStatus = res.headers && res.headers["grpc-status"];
  if (grpcStatus && String(grpcStatus) !== "0") return null;
  return parseCreditsGrpcWeb(res.buffer);
}

// With only the Cursor sign-in (or an xAI login that no longer works), the merged plan's pool is
// read from Cursor's dashboard API, the same pool the Grok billing endpoint reports.
async function viaCursor(token) {
  const r = await cursor.readUsage(token);
  if (!r.status || r.status.state !== "ok") {
    const out = emptyProvider("grok", "Grok Build", r.status && r.status.state === "logged_out"
      ? { state: "logged_out", hint: "Run: grok login" }
      : { state: "fetch_failed", message: (r.status && r.status.message) || "Cursor sign-in not readable" });
    if (r._rateLimited) Object.assign(out, { _rateLimited: true, _retryAfter: r._retryAfter });
    return out;
  }
  const included = r.windows.find((w) => w.label === "Included") || r.windows[0];
  const windows = included ? [{ ...included, label: included.kind === "weekly" ? "Weekly" : "Monthly" }] : [];
  const sub = (jwtClaims(token) || {}).sub || null;
  return { ...r, id: "grok", display_name: "Grok Build", plan: r.plan || "SuperGrok", windows, source: "api",
    account_id: sub, account: null };
}

async function fetchUsage(cfg) {
  const p = probe();
  if (!p.creds_present && !p.cli_on_path) {
    return emptyProvider("grok", "Grok Build", {
      state: "not_installed",
      hint: "Install Grok Build, then run: grok login",
    });
  }
  if (!p.creds_present) {
    return emptyProvider("grok", "Grok Build", {
      state: "logged_out",
      hint: "Run: grok login",
    });
  }

  let json;
  let mtimeMs;
  try {
    ({ json, mtimeMs } = readAuth());
  } catch {
    return emptyProvider("grok", "Grok Build", {
      state: "logged_out",
      hint: "Run: grok login",
    });
  }
  const entry = pickEntry(json, cfg && cfg.accounts && cfg.accounts.grok);
  const topKey = Object.keys(json || {}).find((k) => json[k] === entry);
  const cursorToken = cursor.cursorSessionOf(json);
  if (!entry) {
    if (cursorToken) return viaCursor(cursorToken);
    return emptyProvider("grok", "Grok Build", {
      state: "unknown",
      message: "Grok is on an API key — SuperGrok weekly % is a subscription meter",
    });
  }

  let token = entry.key;
  let refreshed = false;
  const refreshEnabled = cfg?.adapters?.grok?.refresh_tokens !== false;
  const expMs = Date.parse(entry.expires_at || "") || jwtExpMs(token);
  if (refreshEnabled && expMs && expMs - Date.now() < 60_000) {
    try {
      const next = await refreshGrok(entry, grokAuth(), mtimeMs, topKey);
      if (next) { token = next; refreshed = true; }
    } catch {
      /* continue */
    }
  }

  const headers = cliHeaders(token, entry);
  let res = await getJson(BILLING_URL, headers);
  const who = String(entry.user_id || entry.email || topKey);
  if ((res.status === 401 || (res.status === 403 && !forbidden.has(who))) && refreshEnabled && !refreshed) {
    try {
      const next = await refreshGrok(entry, grokAuth(), mtimeMs, topKey);
      if (next) {
        token = next;
        res = await getJson(BILLING_URL, cliHeaders(token, entry));
      }
    } catch {
      /* fall through */
    }
  }
  if (res.status === 403) forbidden.add(who);
  else forbidden.delete(who);
  if (res.status === 401) {
    if (cursorToken) return viaCursor(cursorToken);
    return emptyProvider("grok", "Grok Build", {
      state: "logged_out",
      hint: "Run grok login (token expired)",
    });
  }
  if (res.status === 429) {
    const err = emptyProvider("grok", "Grok Build", {
      state: "fetch_failed",
      message: "rate limited",
    });
    err._rateLimited = true;
    err._retryAfter = res.headers && res.headers["retry-after"];
    return err;
  }
  if (res.status !== 200 || !res.json) {
    return emptyProvider("grok", "Grok Build", {
      state: "fetch_failed",
      message: `HTTP ${res.status}`,
    });
  }
  const body = res.json;
  const billing = body.config || body;
  if (weeklyPct(billing) == null) {
    try {
      const grpc = await fetchCreditsGrpc(token);
      if (grpc && grpc.creditUsagePercent != null) billing.creditUsagePercent = grpc.creditUsagePercent;
    } catch {
      /* REST period still maps */
    }
  }
  return { ...mapBilling(body), account_id: entry.user_id || entry.email || null, account: entry.email || entry.user_id || null };
}

// The current access token for a phone that reads usage directly; the refresh token stays here.
function linkToken(cfg) {
  let json;
  try {
    json = readAuth().json;
  } catch {
    return null;
  }
  const entry = pickEntry(json, cfg && cfg.accounts && cfg.accounts.grok);
  if (!entry) return null;
  const exp = Date.parse(entry.expires_at || "") || jwtExpMs(entry.key);
  if (exp && exp <= Date.now()) return null;
  return { access_token: entry.key, user_id: entry.user_id ? String(entry.user_id) : null, expires_at: exp || null };
}

// The account the meters read: the saved login the user picked, else the newest.
function accountRef(cfg) {
  try {
    const { json } = readAuth();
    const entry = pickEntry(json, cfg && cfg.accounts && cfg.accounts.grok);
    if (entry) return entry.user_id || entry.email ? String(entry.user_id || entry.email) : null;
    return (jwtClaims(cursor.cursorSessionOf(json)) || {}).sub || null;
  } catch {
    return null;
  }
}

module.exports = { id: "grok", displayName: "Grok Build", probe, fetchUsage, linkToken, accountRef };
