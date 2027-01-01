const fs = require("fs");
const { cacheDir, snapshotCachePath, alertStatePath } = require("./paths");
const { PROVIDERS, windowOf, renewalOf } = require("./models");

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

// Polls run every few seconds; a file is rewritten only when its content changed, and the
// snapshot (whose timestamps change on every poll) at most once a minute while the readings
// themselves stay the same.
const SNAPSHOT_MIN_GAP_MS = 60_000;
const written = new Map();

function writeJson(file, data, sig = null) {
  const prev = written.get(file);
  const text = JSON.stringify(data, null, 2);
  if (prev && prev.text === text) return false;
  fs.mkdirSync(cacheDir(), { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, text, { encoding: "utf8" });
  fs.renameSync(tmp, file);
  written.set(file, { text, sig, at: Date.now() });
  return true;
}

function snapshotSig(snapshot) {
  return JSON.stringify([snapshot.subscription_regime || "legacy", (snapshot.providers || []).map((p) => [p.id, p.cache_scope, p.status && p.status.state, p.plan, p.renewal, p.windows, p.shared_weekly])]);
}

const savedRenewal = (r) => renewalOf({ endsAt: r.ends_at, renews: r.renews, overdue: r.overdue });

function loadSnapshot() {
  const data = readJson(snapshotCachePath());
  if (!data || !Array.isArray(data.providers)) return null;
  const normalizeProviders = (items) => items.filter((p) => p && PROVIDERS.some((known) => known.id === p.id) &&
    Array.isArray(p.windows) && p.status && typeof p.status.state === "string" &&
    Number.isFinite(Date.parse(p.fetched_at))).map((p) => ({ ...p, ...(p.renewal ? { renewal: savedRenewal(p.renewal) } : {}), windows: p.windows
      .filter((w) => w && typeof w.kind === "string" && typeof w.label === "string")
      .map((w) => {
        const win = windowOf({ kind: w.kind, label: w.label, usedPct: w.used_pct, resetsAt: w.resets_at });
        if (p.id === "codex" && w.kind === "credits" && Array.isArray(w.banked)) {
          win.banked = w.banked.filter((b) => typeof b?.expires_at === "string" && Date.parse(b.expires_at) > Date.now())
            .map((b) => ({ title: typeof b.title === "string" ? b.title.slice(0, 200) : null,
              granted_at: Number.isFinite(Date.parse(b.granted_at)) ? new Date(b.granted_at).toISOString() : null,
              expires_at: new Date(b.expires_at).toISOString() }));
        }
        return win;
      }) }));
  const providers = normalizeProviders(data.providers);
  const readings = normalizeProviders(Object.values(data.cached_readings || {}));
  return providers.length || readings.length ? { ...data, providers, cached_readings: Object.fromEntries(readings.filter((p) => /^[a-f0-9]{32}$/.test(p.cache_scope)).map((p) => [`${p.id}|${p.cache_scope}`, p])) } : null;
}

function saveSnapshot(snapshot, previous) {
  // Skip rebuilding, sorting and serializing the whole cache on a timestamp-only poll.
  const file = snapshotCachePath();
  const sig = snapshotSig(snapshot);
  const prev = written.get(file);
  const age = prev && Date.now() - prev.at;
  if (prev?.sig === sig && age >= 0 && age < SNAPSHOT_MIN_GAP_MS) return false;
  if (previous === undefined) previous = loadSnapshot();
  const readings = { ...previous?.cached_readings };
  for (const p of snapshot.providers || []) if (p.cache_scope && p.status?.state === "ok") readings[`${p.id}|${p.cache_scope}`] = p;
  const recent = Object.entries(readings).sort((a, b) => Date.parse(b[1].fetched_at) - Date.parse(a[1].fetched_at)).slice(0, 60);
  return writeJson(file, { ...snapshot, cached_readings: Object.fromEntries(recent) }, sig);
}

function loadAlertState() {
  const state = readJson(alertStatePath());
  return state && state.fired && typeof state.fired === "object" && !Array.isArray(state.fired)
    ? state : { fired: {} };
}

function saveAlertState(state) {
  return writeJson(alertStatePath(), state);
}

module.exports = { loadSnapshot, saveSnapshot, loadAlertState, saveAlertState };
