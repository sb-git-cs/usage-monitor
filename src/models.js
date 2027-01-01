const ALERT_USED_PCT = 80;

const PROVIDERS = [
  { id: "claude", displayName: "Claude Code" },
  { id: "codex", displayName: "Codex" },
  { id: "gemini", displayName: "Gemini" },
  { id: "grok", displayName: "Grok Build" },
  { id: "cursor", displayName: "Cursor" },
  { id: "copilot", displayName: "Copilot" },
  { id: "windsurf", displayName: "Windsurf" },
  { id: "kiro", displayName: "Kiro" },
  { id: "amp", displayName: "Amp" },
  { id: "opencode", displayName: "OpenCode" },
  { id: "qwen", displayName: "Qwen Code" },
  { id: "kimi", displayName: "Kimi Code" },
];

// These stay off the strip until the app is installed or a login is present.
const OPTIONAL_PROVIDERS = new Set(["cursor", "copilot", "windsurf", "kiro", "amp", "opencode", "qwen", "kimi"]);

function percentage(value) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, n) : null;
}

// Shown rounded, but never as 100% before the limit: 99.6% used shows as 99%.
function shownPct(used) {
  return used < 100 ? Math.min(99, Math.round(used)) : Math.round(used);
}

function remainingPct(used) {
  const value = percentage(used);
  return value == null ? null : Math.max(0, 100 - value);
}

function windowOf({ kind, label, usedPct, resetsAt }) {
  const used = percentage(usedPct);
  const reset = Date.parse(resetsAt);
  return {
    kind,
    label,
    used_pct: used,
    remaining_pct: remainingPct(used),
    resets_at: Number.isFinite(reset) ? new Date(reset).toISOString() : null,
  };
}

// Providers repeat a window's reset time with up to a second of jitter; a new window moves it by hours.
function sameReset(a, b) {
  return a === b || Math.abs(Date.parse(a) - Date.parse(b)) < 5 * 60_000;
}

// When a plan renews or ends, as its provider reports it. renews is null when the provider gives a
// date without saying what happens then. With nothing reported the result is null, never a guess.
function renewalOf({ endsAt, renews, overdue } = {}) {
  const end = Date.parse(endsAt);
  const ends_at = Number.isFinite(end) ? new Date(end).toISOString() : null;
  const known = typeof renews === "boolean" ? renews : null;
  if (!ends_at && known == null && overdue !== true) return null;
  return { ends_at, renews: known, ...(overdue === true ? { overdue: true } : {}) };
}

function emptyProvider(id, displayName, status) {
  return {
    id,
    display_name: displayName,
    status,
    plan: null,
    windows: [],
    fetched_at: new Date().toISOString(),
    source: "none",
  };
}

function currentWindow(provider) {
  if (provider.id === "x_subscription") return (provider.windows || []).find((w) => w.kind === "weekly" && Number.isFinite(w.used_pct)) || null;
  const numeric = (provider.windows || []).filter((w) => Number.isFinite(w.used_pct) &&
    (!["grok", "cursor"].includes(provider.id) || w.kind !== "credits"));
  if (!numeric.length) return null;
  // A model's own 5h limit (Codex) never stands in for the plan's 5h window.
  const plain = numeric.filter((w) => w.kind === "five_hour" && w.label === "5h");
  const windows = plain.length ? plain : numeric.filter((w) => w.kind === "five_hour");
  if (!windows.length) windows.push(...numeric.filter((w) => w.kind === "daily"));
  return (windows.length ? windows : numeric).reduce((a, b) => (a.used_pct >= b.used_pct ? a : b));
}

function isAlerting(provider, threshold = ALERT_USED_PCT) {
  return (provider.windows || []).some(
    (w) => w.used_pct != null && w.used_pct >= threshold
  );
}

function statusOk(provider) {
  const s = provider.status && provider.status.state;
  return s === "ok" || s === "stale";
}

function applyLocalResets(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.providers)) {
    return { snapshot, changed: false };
  }
  const now = Date.now();
  // This runs every second. Copy only the windows and providers that roll over.
  let providers;
  for (let i = 0; i < snapshot.providers.length; i++) {
    const p = snapshot.providers[i];
    let windows;
    let expired = false;
    for (let j = 0; j < p.windows?.length; j++) {
      const w = p.windows[j];
      if (!w.resets_at) continue;
      const t = Date.parse(w.resets_at);
      if (!Number.isFinite(t) || t > now) continue;
      windows ||= p.windows.slice();
      // A reading taken after the reset is still current; the provider has not rolled over yet.
      if (!(Date.parse(p.fetched_at) > t)) expired = true;
      windows[j] = {
        ...w,
        used_pct: null,
        remaining_pct: null,
        resets_at: null,
      };
    }
    if (!windows) continue;
    providers ||= snapshot.providers.slice();
    providers[i] = { ...p, windows, ...(expired ? { status: { ...p.status, state: "stale" } } : {}) };
  }
  return providers ? { snapshot: { ...snapshot, providers }, changed: true } : { snapshot, changed: false };
}

const UsageModels = {
  ALERT_USED_PCT,
  PROVIDERS,
  OPTIONAL_PROVIDERS,
  windowOf,
  sameReset,
  remainingPct,
  shownPct,
  percentage,
  renewalOf,
  emptyProvider,
  currentWindow,
  isAlerting,
  statusOk,
  applyLocalResets,
};
if (typeof module !== "undefined") module.exports = UsageModels;
