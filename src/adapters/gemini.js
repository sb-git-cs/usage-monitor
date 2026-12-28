const fs = require("fs");
const {
  geminiOAuth,
  antigravityToken,
  agyBinaryCandidates,
  cliPath,
  cliOnPath,
  fileExists,
  writeSecretFile,
} = require("../paths");
const { windowOf, emptyProvider } = require("../models");
const { getJson, postJson, postForm } = require("../http");
const { readGenericCredential, writeGenericCredential } = require("../wincred");
const { jwtClaims } = require("../jwt");
const { createAgyCli } = require("../agy-cli");
const { WINCRED_TARGET, tokenBlock, updatedLogin } = require("../agy-login");

const DISPLAY = "Gemini";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
// cloudcode-pa still returns the Gemini group (weekly and 5-hour). The daily host's
// summary dropped that group and only has a shared model fraction, so it is the fallback.
const API_HOSTS = [
  "https://cloudcode-pa.googleapis.com",
  "https://daily-cloudcode-pa.googleapis.com",
];
const USER_AGENT = "antigravity/windows/amd64";
// Avoid asking the Windows helper about the same sign-in on every poll.
const WINCRED_HIT_MS = 60_000;
const WINCRED_MISS_MS = 2 * 60_000;
const MAX_BINARY_BYTES = 512 * 1024 * 1024;

let memCreds = null;
let refreshing = null;
let refusal = null;
let generation = 0;
const wincred = { at: 0, blob: undefined };
const agy = createAgyCli(findAgyBinary, mapSummary);
// Which Google account an access token belongs to, asked once per token: the Antigravity
// sign-in blob has no ID token to read it from.
const USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo";
const identities = new Map();

async function identityOf(token) {
  if (!token) return null;
  if (identities.has(token)) return identities.get(token);
  let found = null;
  try {
    const res = await getJson(USERINFO_URL, { Authorization: `Bearer ${token}`, Accept: "application/json" });
    const email = res.status === 200 && res.json && typeof res.json.email === "string" ? res.json.email : "";
    const sub = res.status === 200 && res.json && typeof res.json.sub === "string" ? res.json.sub : "";
    if (email || sub) found = { email: email || null, sub: sub || null };
  } catch {
    found = null;
  }
  if (identities.size > 16) identities.delete(identities.keys().next().value);
  identities.set(token, found);
  return found;
}

// The account behind the saved sign-in, if it was looked up already; no network here.
function knownIdentity(token) {
  if (!token) return null;
  if (token === memCreds?.saved.access_token) token = memCreds.value.access_token;
  return identities.get(token) || null;
}

function requestRefresh() {
  wincred.at = 0;
  agy.requestRefresh();
}

// After a sign-in was switched or added, the next poll reads the saved sign-in afresh.
function forgetCredentials() {
  generation++;
  memCreds = null;
  refreshing = null;
  refusal = null;
  wincred.at = 0;
  wincred.blob = undefined;
  wincred.pending = null;
  projects.clear();
  agy.forget();
}
const clientLookup = { key: null, result: null };
const poolKinds = new Map();

function probe() {
  return {
    cli_on_path: !!(cliOnPath("agy") || cliOnPath("gemini")),
    creds_present:
      fileExists(antigravityToken()) ||
      fileExists(geminiOAuth()) ||
      process.platform === "win32",
  };
}

function empty(status) {
  return emptyProvider("gemini", DISPLAY, status);
}

function findAgyBinary() {
  const fromPath = cliPath("agy");
  if (fromPath) return fromPath;
  for (const p of agyBinaryCandidates()) {
    if (fileExists(p)) return p;
  }
  return null;
}

// The agy binary is over 200 MB. It is searched a few megabytes at a time as bytes: read as one
// string, it stayed on the heap for good, because the client id and secret kept were slices of it.
const SCAN_CHUNK = 4 * 1024 * 1024;
// Longer than any client id or secret. Windows overlap by twice this, and each owns the matches
// that start between its two edges, so a match on a chunk boundary is read whole, once.
const SCAN_EDGE = 4096;
const ID_SUFFIX = Buffer.from(".apps.googleusercontent.com", "latin1");
const SECRET_PREFIX = Buffer.from("GOCSPX-", "latin1");
const isDigit = (c) => c >= 48 && c <= 57;
const isIdChar = (c) => isDigit(c) || (c >= 97 && c <= 122);
const isSecretChar = (c) => isIdChar(c) || (c >= 65 && c <= 90) || c === 95;

// Client ids as /\d{10,}-[a-z0-9]+\.apps\.googleusercontent\.com/g finds them, and secrets as
// GOCSPX- followed by 20 to 40 of [A-Za-z0-9_] (ending at the next GOCSPX-), that start in
// buf[lo, hi). Each is copied out, so nothing keeps buf alive.
function clientMatches(buf, lo, hi, ids, secrets) {
  for (let q = buf.indexOf(ID_SUFFIX); q !== -1; q = buf.indexOf(ID_SUFFIX, q + ID_SUFFIX.length)) {
    let run = q;
    while (run > 0 && isIdChar(buf[run - 1])) run--;
    if (run === q || run < 2 || buf[run - 1] !== 45) continue;
    let start = run - 1;
    while (start > 0 && isDigit(buf[start - 1])) start--;
    // A digit run that reaches the window's start may begin earlier: the previous window owns it.
    if (run - 1 - start < 10 || start < lo || start >= hi) continue;
    ids.push(buf.toString("latin1", start, q + ID_SUFFIX.length));
  }
  for (let p = buf.indexOf(SECRET_PREFIX); p !== -1;) {
    const next = buf.indexOf(SECRET_PREFIX, p + SECRET_PREFIX.length);
    const from = p + SECRET_PREFIX.length;
    const limit = Math.min(from + 40, next === -1 ? buf.length : next);
    let end = from;
    while (end < limit && isSecretChar(buf[end])) end++;
    if (end - from >= 20 && p >= lo && p < hi) secrets.push(buf.toString("latin1", p, end));
    p = next;
  }
}

async function scanBinary(file, { chunk = SCAN_CHUNK, edge = SCAN_EDGE } = {}) {
  const ids = [];
  const secrets = [];
  const fh = await fs.promises.open(file, "r");
  try {
    const buf = Buffer.allocUnsafe(chunk + 2 * edge);
    for (let offset = 0; ;) {
      const { bytesRead } = await fh.read(buf, 0, buf.length, offset);
      const last = bytesRead < buf.length;
      clientMatches(buf.subarray(0, bytesRead), offset === 0 ? 0 : edge, last ? bytesRead : bytesRead - edge, ids, secrets);
      if (last) break;
      offset += bytesRead - 2 * edge;
    }
  } finally {
    await fh.close();
  }
  if (!ids.length || !secrets.length) return null;
  return { clientId: ids.find((id) => id.startsWith("1071")) || ids[0], clientSecret: secrets[0] };
}

// The OAuth client is embedded in the agy binary. The binary is read asynchronously, and a
// lookup that found nothing is not repeated until the binary changes.
async function extractOauthClient(binPath) {
  const envId = process.env.AGY_CLIENT_ID || process.env.GEMINI_OAUTH_CLIENT_ID;
  const envSecret = process.env.AGY_CLIENT_SECRET || process.env.GEMINI_OAUTH_CLIENT_SECRET;
  if (envId && envSecret) return { clientId: envId, clientSecret: envSecret };
  if (!binPath) return null;
  let stat;
  try {
    stat = await fs.promises.stat(binPath);
  } catch {
    return null;
  }
  const key = `${binPath}|${stat.size}|${stat.mtimeMs}`;
  if (clientLookup.key === key) return clientLookup.result;
  if (!stat.isFile() || stat.size > MAX_BINARY_BYTES) return null;
  clientLookup.key = key;
  clientLookup.result = scanBinary(binPath).catch(() => {
    if (clientLookup.key === key) clientLookup.key = null;
    return null;
  });
  return clientLookup.result;
}

function expiryEpoch(value) {
  if (value == null || value === "") return null;
  if (typeof value === "number") {
    return value > 1e12 ? value / 1000 : value;
  }
  const n = Number(value);
  if (Number.isFinite(n)) return n > 1e12 ? n / 1000 : n;
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : t / 1000;
}

// The Google account a saved sign-in belongs to, from the ID token kept beside its access token.
function accountOf(saved) {
  const claims = jwtClaims(saved && saved.id_token) || jwtClaims(saved && saved.token && saved.token.id_token);
  return (claims && (claims.sub || claims.email)) || null;
}

function fromLogin(saved, source, file = null) {
  const token = tokenBlock(saved);
  if (!token) return null;
  const access = token.access_token || token.accessToken;
  const refresh = token.refresh_token || token.refreshToken;
  if (!access && !refresh) return null;
  return {
    access_token: access || null,
    refresh_token: refresh || null,
    expiry_epoch: expiryEpoch(token.expiry ?? token.expiry_date ?? token.expires_at ?? token.expiresAt),
    source, file, saved,
    account_id: accountOf(saved),
  };
}

function fromFile(filePath) {
  try {
    const json = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return fromLogin(json, "file", filePath);
  } catch {
    return null;
  }
}

async function readWinCred(fresh = false) {
  const age = Date.now() - wincred.at;
  if (!fresh && wincred.blob !== undefined && age >= 0 && age < (wincred.blob ? WINCRED_HIT_MS : WINCRED_MISS_MS)) return wincred.blob;
  if (wincred.pending) return wincred.pending;
  const version = generation;
  wincred.pending = readGenericCredential(WINCRED_TARGET).then((blob) => {
    if (version !== generation) return null;
    wincred.at = Date.now();
    wincred.blob = blob || null;
    return wincred.blob;
  }).finally(() => { if (version === generation) wincred.pending = null; });
  return wincred.pending;
}

async function readStoredCreds(fresh = false) {
  if (process.platform === "win32") {
    const blob = await readWinCred(fresh);
    const fromCred = fromLogin(blob, "wincred");
    if (fromCred) return fromCred;
  }
  const fileCred = fromFile(antigravityToken()) || fromFile(geminiOAuth());
  if (fileCred) return fileCred;
  const envRefresh = process.env.ANTIGRAVITY_REFRESH_TOKEN;
  const envAccess = process.env.ANTIGRAVITY_ACCESS_TOKEN;
  if (envRefresh || envAccess) {
    return {
      access_token: envAccess || null,
      refresh_token: envRefresh || null,
      expiry_epoch: null,
      source: "env",
    };
  }
  return null;
}

function accessValid(creds, margin = 60) {
  if (!creds || !creds.access_token) return false;
  return creds.expiry_epoch == null || creds.expiry_epoch - Date.now() / 1000 > margin;
}

function sameLogin(a, b) {
  return !!a && !!b && a.source === b.source && a.file === b.file && a.account_id === b.account_id &&
    a.access_token === b.access_token && a.refresh_token === b.refresh_token;
}

function expired() {
  return empty({ state: "logged_out", hint: "Run: agy login  (sign-in expired)" });
}

function unavailable() {
  return empty({ state: "fetch_failed", message: "Couldn't renew the Google sign-in. Retrying automatically." });
}

async function renew(creds, version) {
  const original = sameLogin(memCreds?.value, creds) ? memCreds.saved : creds;
  const client = await extractOauthClient(findAgyBinary());
  if (!client || generation !== version) return { error: unavailable() };
  const res = await postForm(
    TOKEN_URL,
    { Accept: "application/json" },
    {
      client_id: client.clientId,
      client_secret: client.clientSecret,
      refresh_token: creds.refresh_token,
      grant_type: "refresh_token",
    }
  );
  // The CLI can sign out, renew, or switch users while the request is in flight.
  // Never put the old account back, even if its refresh succeeded.
  const current = await readStoredCreds(true);
  if (generation !== version || !sameLogin(current, original)) return { changed: true, error: unavailable() };
  if (res.status !== 200 || typeof res.json?.access_token !== "string" || !res.json.access_token) {
    if (res.json?.error === "invalid_grant") return { error: expired() };
    const error = unavailable();
    if (res.status === 429) Object.assign(error, { _rateLimited: true, _retryAfter: parse429Reset(res) });
    return { error };
  }
  const ttl = Number(res.json.expires_in ?? 3600);
  if (!Number.isFinite(ttl) || ttl <= 0) return { error: unavailable() };
  const next = {
    ...current,
    access_token: res.json.access_token,
    refresh_token: typeof res.json.refresh_token === "string" && res.json.refresh_token || creds.refresh_token,
    expiry_epoch: Date.now() / 1000 + ttl,
  };
  let written = false;
  if (current.source === "wincred" || current.file === antigravityToken()) {
    next.saved = updatedLogin(current.saved, next);
    try {
      if (current.source === "wincred") {
        written = await writeGenericCredential(WINCRED_TARGET, JSON.stringify(next.saved), 12_000, current.saved);
        if (version !== generation) return { changed: true, error: unavailable() };
        if (written) Object.assign(wincred, { at: Date.now(), blob: next.saved });
      } else {
        writeSecretFile(current.file, JSON.stringify(next.saved));
        written = true;
      }
    } catch { /* Keep the rotated token in memory while the saved sign-in is unchanged. */ }
    if (current.source === "wincred" && !written) {
      const latest = await readStoredCreds(true);
      if (generation !== version || !sameLogin(latest, original)) return { changed: true, error: unavailable() };
    }
  }
  const identity = knownIdentity(creds.access_token);
  if (identity) {
    identities.delete(creds.access_token);
    identities.set(next.access_token, identity);
  }
  memCreds = { saved: written ? next : current, value: next };
  return { creds: next, refreshed: true };
}

// A desktop poll and an approved phone can ask for the same renewal at once. Do it
// once, and back off a refusal without repeatedly presenting the rejected token.
function refreshAccess(creds) {
  if (sameLogin(refreshing?.creds, creds)) return refreshing.promise;
  if (sameLogin(refusal?.creds, creds) && Date.now() < refusal.until) return { error: refusal.error };
  const version = generation;
  const request = { creds };
  request.promise = renew(creds, version).catch(() => ({ error: unavailable() })).then((result) => {
    if (refreshing === request) {
      refreshing = null;
      if (result.error && !result.changed) {
        const retry = result.error.status.state === "logged_out" ? 300_000 : 30_000;
        refusal = { creds, error: result.error, until: Math.max(Date.now() + retry, Date.parse(result.error._retryAfter) || 0) };
      } else refusal = null;
    }
    return result;
  });
  refreshing = request;
  return request.promise;
}

async function getCreds(cfg) {
  const saved = await readStoredCreds();
  if (!sameLogin(memCreds?.saved, saved)) memCreds = null;
  const creds = memCreds?.value || saved;
  if (!creds) return {};
  if (sameLogin(refusal?.creds, creds) && Date.now() < refusal.until) return { error: refusal.error };
  if (!accessValid(creds) && creds.refresh_token && cfg?.adapters?.gemini?.refresh_tokens !== false) {
    return refreshAccess(creds);
  }
  return accessValid(creds, 0) ? { creds } : { error: expired() };
}

function authHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    "User-Agent": USER_AGENT,
  };
}

function extractProject(data) {
  const project = data && data.cloudaicompanionProject;
  if (typeof project === "string" && project) return project;
  if (project && typeof project === "object" && project.id) return project.id;
  return null;
}

function tierFields(tier) {
  if (typeof tier === "string" && tier) return { name: tier, id: tier };
  if (tier && typeof tier === "object") {
    return { name: tier.name || tier.id || null, id: tier.id || null };
  }
  return { name: null, id: null };
}

function planLabel(load) {
  const paid = tierFields(load.paidTier);
  if (paid.name) return paid.name;
  const current = tierFields(load.currentTier);
  if (current.name) {
    if (current.id === "free-tier" || /free/i.test(current.name)) return "Free";
    return current.name;
  }
  return null;
}

function classifyBucket(bucket) {
  const label = String(bucket.displayName || bucket.name || bucket.bucketId || bucket.id || "");
  const window = String(bucket.window || "");
  const joined = `${label} ${window}`;
  if (/five.?hour|5[ _-]?h/i.test(joined)) return { kind: "five_hour", label: "5h" };
  if (/week/i.test(joined)) return { kind: "weekly", label: "Weekly" };
  if (/day|daily|RPD/i.test(joined)) return { kind: "daily", label: "Daily" };
  return { kind: "weekly_scoped", label: label || "Quota" };
}

function usedFromFraction(remaining) {
  if (typeof remaining !== "number" && typeof remaining !== "string") return null;
  if (typeof remaining === "string" && !remaining.trim()) return null;
  const frac = Number(remaining);
  if (!Number.isFinite(frac)) return null;
  return Math.max(0, Math.min(100, (1 - frac) * 100));
}

function fractionOf(row) {
  if (!row || typeof row !== "object") return null;
  if (row.remainingFraction != null) return row.remainingFraction;
  if (row.remaining_fraction != null) return row.remaining_fraction;
  const quota = row.quotaInfo || row.quota_info;
  if (quota && quota !== row) return fractionOf(quota);
  return null;
}

function resetOf(row) {
  if (!row || typeof row !== "object") return null;
  if (row.resetTime || row.reset_time) return row.resetTime || row.reset_time;
  const quota = row.quotaInfo || row.quota_info;
  if (quota && quota !== row) return resetOf(quota);
  return null;
}

function isGeminiGroup(group) {
  const name = String(group.displayName || group.name || group.groupId || "");
  return /gemini/i.test(name);
}

function isGeminiBucket(bucket) {
  return /gemini/i.test(String(bucket.bucketId || bucket.id || ""));
}

// A summary with both Gemini windows outranks a model-pool reading that only looks like 5h.
function quotaRank(windows) {
  const kinds = new Set((windows || []).map((win) => win.kind));
  if (kinds.has("weekly") && kinds.has("five_hour")) return 3;
  if (kinds.has("weekly")) return 2;
  return windows && windows.length ? 1 : 0;
}

function mapSummary(data) {
  const groups = Array.isArray(data.groups) ? data.groups : [];
  const selected = [];
  for (const group of groups) {
    if (!group) continue;
    const named = isGeminiGroup(group);
    const buckets = (Array.isArray(group.buckets) ? group.buckets : []).filter(
      (bucket) => bucket && (named || isGeminiBucket(bucket))
    );
    if (buckets.length) selected.push({ group, buckets });
  }
  const windows = [];
  for (const { group, buckets } of selected) {
    for (const bucket of buckets) {
      const used = usedFromFraction(fractionOf(bucket));
      if (used == null) continue;
      const cls = classifyBucket(bucket);
      windows.push(
        windowOf({
          kind: cls.kind,
          label: selected.length > 1 ? `${group.displayName || group.name || group.groupId} ${cls.label}` : cls.label,
          usedPct: used,
          resetsAt: resetOf(bucket),
        })
      );
    }
  }
  return windows;
}

function shortModel(id) {
  const s = String(id || "");
  if (/3\.?8.*flash|3-flash|3\.8/i.test(s)) return "3 Flash";
  if (/3.*pro/i.test(s)) return "3 Pro";
  if (/flash/i.test(s)) return "Flash";
  if (/pro/i.test(s)) return "Pro";
  return s.replace(/^models\//, "").replace(/^gemini-/, "").slice(0, 14) || "Model";
}

// The quota summary no longer includes the Gemini group. Every Gemini model then
// carries the same remaining fraction, and that shared pool is the 5-hour allowance.
function mapGeminiPools(rows) {
  const pools = new Map();
  for (const row of rows) {
    if (!row || !/gemini/i.test(`${row.name || ""} ${row.id || ""}`)) continue;
    const remaining = fractionOf(row);
    const used = usedFromFraction(remaining);
    if (used == null) continue;
    const reset = resetOf(row);
    const key = `${remaining}|${reset || ""}`;
    const pool = pools.get(key);
    if (pool) pool.count += 1;
    else pools.set(key, { used, reset, count: 1, name: row.name || row.id, tokenType: row.tokenType || "" });
  }
  const list = [...pools.values()];
  if (!list.length) return [];
  if (list.length === 1 && list[0].count > 1 && list[0].reset) {
    const pool = list[0];
    const kind = /REQUESTS/i.test(pool.tokenType) ? "daily"
      : poolKinds.get(pool.reset) || (Date.parse(pool.reset) - Date.now() > 6 * 3600000 ? "weekly" : "five_hour");
    poolKinds.set(pool.reset, kind);
    if (poolKinds.size > 128) poolKinds.delete(poolKinds.keys().next().value);
    return [windowOf({ kind, label: kind === "weekly" ? "Weekly" : kind === "daily" ? "Daily" : "5h", usedPct: pool.used, resetsAt: pool.reset })];
  }
  list.sort((a, b) => b.used - a.used);
  return list.slice(0, 2).map((pool) =>
    windowOf({
      kind: /REQUESTS/i.test(pool.tokenType) ? "daily" : "quota",
      label: shortModel(pool.name),
      usedPct: pool.used,
      resetsAt: pool.reset,
    })
  );
}

function mapQuotaBuckets(data) {
  const buckets = Array.isArray(data.buckets) ? data.buckets : [];
  return mapGeminiPools(buckets.map((bucket) => bucket && {
    id: bucket.modelId || bucket.id || "",
    name: bucket.displayName || bucket.modelId || bucket.id || "",
    remainingFraction: bucket.remainingFraction,
    remaining_fraction: bucket.remaining_fraction,
    resetTime: bucket.resetTime || bucket.reset_time || null,
    tokenType: bucket.tokenType,
  }));
}

function mapModels(data) {
  const raw = data.models;
  const iterable = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object"
      ? Object.entries(raw).map(([id, model]) => ({ ...model, model: model?.model || id }))
      : [];
  return mapGeminiPools(iterable.map((model) => {
    if (!model || typeof model !== "object") return null;
    return {
      id: model.model || model.name || "",
      name: model.displayName || model.label || model.model || model.name || "",
      quotaInfo: model.quotaInfo || model.quota_info,
      tokenType: model.tokenType,
    };
  }));
}

async function assistPost(host, token, method, body) {
  return postJson(`${host}/v1internal:${method}`, authHeaders(token), body || {});
}

function parse429Reset(res) {
  if (!res) return null;
  const retryHeader = res.headers && (res.headers["retry-after"] || res.headers["Retry-After"]);
  if (retryHeader) {
    const sec = Number(retryHeader);
    if (Number.isFinite(sec)) return new Date(Date.now() + sec * 1000).toISOString();
    const parsed = Date.parse(retryHeader);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  const details = res.json?.error?.details;
  if (Array.isArray(details)) {
    for (const d of details) {
      if (d && (d["@type"]?.includes("RetryInfo") || d.retryDelay)) {
        const delayStr = d.retryDelay;
        if (typeof delayStr === "string") {
          const m = /^(\d+(?:\.\d+)?)s?$/i.exec(delayStr.trim());
          if (m) return new Date(Date.now() + Number(m[1]) * 1000).toISOString();
        } else if (delayStr && typeof delayStr === "object" && Number.isFinite(delayStr.seconds)) {
          return new Date(Date.now() + Number(delayStr.seconds) * 1000).toISOString();
        }
      }
    }
  }
  const msg = res.json?.error?.message || res.text || "";
  const rel = /(?:resets?|try again|available again) in ((?:\d+\s*(?:days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?:\b|(?=\d))[\s,]*(?:and\s+)?)+)/i.exec(msg);
  if (rel) {
    let ms = 0;
    for (const [, n, unit] of rel[1].matchAll(/(\d+)\s*([a-z]+)/gi)) {
      const u = unit.toLowerCase();
      ms += Number(n) * (u.startsWith("d") ? 86400_000 : u.startsWith("h") ? 3600_000 : u.startsWith("m") ? 60_000 : 1000);
    }
    if (ms > 0) return new Date(Date.now() + ms).toISOString();
  }
  return null;
}

function combineWindows(previous, current) {
  const windows = new Map();
  const prior = current?.some((w) => w.kind === "weekly" && w.used_pct > 0) && previous?.every((w) => w.used_pct === 0)
    ? previous.filter((w) => w.kind !== "five_hour") : previous || [];
  for (const w of [...prior, ...(current || [])]) {
    // The later successful endpoint is authoritative, including a legitimate decrease/reset.
    // Several Gemini groups carry their group name in the label and stay separate windows.
    const plain = !w.label || w.label === "Weekly" || w.label === "5h";
    const key = ["weekly", "five_hour"].includes(w.kind) && plain ? w.kind : `${w.kind}|${w.label}`;
    windows.set(key, w);
  }
  return [...windows.values()].sort((a, b) => (["weekly", "five_hour"].indexOf(a.kind) < 0 ? 2 : ["weekly", "five_hour"].indexOf(a.kind))
    - (["weekly", "five_hour"].indexOf(b.kind) < 0 ? 2 : ["weekly", "five_hour"].indexOf(b.kind)));
}

// Project and plan change much less often than quota. Keep one minute of metadata
// per host for the same token and client only. Always fetch the actual limits.
const projects = new Map();
async function fetchFromHost(host, token, loadBody) {
  const ide = loadBody?.metadata?.ideType;
  let info = projects.get(host);
  if (!info || info.token !== token || info.ide !== ide || Date.now() >= info.until) {
    const load = await assistPost(host, token, "loadCodeAssist", loadBody);
    if (load.status === 401) return { authFailed: true };
    if (load.status === 429) return { failed: true, status: 429, retryAt: parse429Reset(load) };
    if (load.status !== 200 || !load.json) return { failed: true, status: load.status };
    info = { token, ide, project: extractProject(load.json), plan: planLabel(load.json), until: Date.now() + 60_000 };
    projects.set(host, info);
  }
  const { project, plan } = info;
  const body = project ? { project } : {};
  let windows = [], lastStatus;
  for (const [method, map] of [["retrieveUserQuotaSummary", mapSummary], ["retrieveUserQuota", mapQuotaBuckets], ["fetchAvailableModels", mapModels]]) {
    const result = await assistPost(host, token, method, body);
    if ([400, 401, 403].includes(result.status)) projects.delete(host);
    if (result.status === 401) return { authFailed: true };
    if (result.status === 429) return { failed: true, status: 429, plan, windows, retryAt: parse429Reset(result) };
    if (result.status === 200 && result.json) {
      const mapped = map(result.json);
      windows = combineWindows(windows, mapped);
      if (method !== "retrieveUserQuotaSummary" && mapped.length) return { ok: true, plan, windows };
    } else lastStatus = result.status;
    if (method === "retrieveUserQuota" && windows.length) return { ok: true, plan, windows };
  }
  if (!windows.length) projects.delete(host);
  return windows.length ? { ok: true, plan, windows } : { failed: true, status: lastStatus, plan };
}

function ideType(creds) {
  return creds.source === "file" && creds.file === geminiOAuth()
    ? "IDE_UNSPECIFIED"
    : "ANTIGRAVITY";
}

async function fetchUsage(cfg) {
  const refreshEnabled = cfg?.adapters?.gemini?.refresh_tokens !== false;
  let auth;
  try {
    auth = await getCreds(cfg);
  } catch {
    return unavailable();
  }
  if (auth.error) return { ...auth.error };
  let { creds, refreshed } = auth;
  if (!creds) {
    if (refreshEnabled) {
      const reading = await agy.usage();
      if (reading?.unavailable) return empty({ state: "fetch_failed", message: "Antigravity quota unavailable" });
      if (reading) return { ...empty({ state: "ok" }), ...reading };
    } else if ((await agy.status())?.signedIn) {
      return empty({ state: "unknown", hint: "AGY token refresh is disabled in config.json" });
    }
    if (!probe().cli_on_path) {
      return empty({ state: "not_installed", hint: "Install Antigravity CLI, then run: agy login" });
    }
    return empty({
      state: "logged_out",
      hint: "Run: agy login  (sign in with Google)",
    });
  }

  const loadBody = {
    metadata: {
      ideType: ideType(creds),
      platform: "PLATFORM_UNSPECIFIED",
      pluginType: "GEMINI",
    },
  };

  let token = creds.access_token;
  let lastFail = null;
  let best = null;

  for (const host of API_HOSTS) {
    let result;
    try { result = await fetchFromHost(host, token, loadBody); }
    catch { lastFail = { failed: true }; continue; }
    // A secondary host's refusal must not discard a good reading from the first.
    if (result.authFailed && best) break;
    if (result.authFailed && !refreshed && refreshEnabled && creds.refresh_token) {
      const next = await refreshAccess(creds);
      if (next.error) return { ...next.error };
      creds = next.creds;
      token = creds.access_token;
      refreshed = true;
      try { result = await fetchFromHost(host, token, loadBody); }
      catch { lastFail = { failed: true }; continue; }
    }
    if (result.authFailed) {
      const error = refreshed ? unavailable() : expired();
      refusal = { creds, error, until: Date.now() + 60_000 };
      return { ...error };
    }
    if (result.ok) {
      if (!best) {
        best = result;
      } else {
        best = {
          ok: true,
          plan: result.plan || best.plan,
          windows: combineWindows(best.windows, result.windows),
        };
      }
      continue;
    }
    lastFail = result;
    if (result.status === 429) break;
  }

  // Quota read before a 429 is kept, unless it is all zero, which can be a placeholder.
  const limited = lastFail?.status === 429 ? lastFail : null;
  if (!best && limited && (limited.windows || []).some((w) => w.used_pct > 0)) best = limited;
  if (best) {
    // Which Google account this is, so several saved sign-ins can be told apart.
    const who = creds.account_id ? null : await identityOf(token);
    return {
      id: "gemini",
      display_name: DISPLAY,
      status: { state: "ok" },
      plan: best.plan,
      windows: best.windows,
      fetched_at: new Date().toISOString(),
      source: "api",
      ...(who && who.email ? { account: who.email } : {}),
      ...(creds.account_id || (who && who.sub) ? { account_id: creds.account_id || who.sub } : {}),
      ...(limited ? { _rateLimited: true, _retryAfter: limited.retryAt } : {}),
    };
  }

  if (limited) {
    const err = empty({ state: "fetch_failed", message: "rate limited" });
    err._rateLimited = true;
    err._retryAfter = limited.retryAt;
    return err;
  }

  return empty({
    state: "fetch_failed",
    message: lastFail && lastFail.status ? `HTTP ${lastFail.status}` : "quota unavailable",
  });
}

// The current access token for a phone that reads usage directly; the refresh token stays here.
async function linkToken(cfg) {
  let creds;
  try {
    ({ creds } = await getCreds(cfg));
  } catch {
    return null;
  }
  if (!accessValid(creds)) return null;
  return {
    access_token: creds.access_token,
    expires_at: creds.expiry_epoch ? Math.round(creds.expiry_epoch * 1000) : null,
    ide_type: ideType(creds),
  };
}

// The Google account of the saved sign-in, when the CLI kept its ID token.
async function accountRef() {
  const creds = await readStoredCreds();
  if (!creds) return (await agy.status())?.email || null;
  return creds.account_id || knownIdentity(creds.access_token)?.sub || null;
}

module.exports = {
  id: "gemini", displayName: DISPLAY, probe, fetchUsage, linkToken, accountRef, identityOf,
  knownIdentity, forgetCredentials, requestRefresh, cliStatus: agy.status,
};
