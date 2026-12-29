// Switching a tool off must not erase yesterday's usage, and switching it back on
// must not import work done in the meantime. Track transitions, not poll times.
// Each list starts at the first time the app knew the setting. Its initial state
// also determines whether older logs may be imported, but never adds enable time.
const { PROVIDERS } = require("./models");
const ids = PROVIDERS.map(({ id }) => id);

function recordSettings(previous, enabled, now = Date.now()) {
  const history = {};
  for (const id of ids) {
    const changes = [];
    for (const entry of Array.isArray(previous?.[id]) ? previous[id] : []) {
      if (!Array.isArray(entry)) continue;
      const [at, on] = entry;
      if (!Number.isSafeInteger(at) || at < 0 || at > now || typeof on !== "boolean" ||
          at <= changes.at(-1)?.[0] || on === changes.at(-1)?.[1]) continue;
      changes.push([at, on]);
    }
    const on = enabled[id] !== false;
    if (changes.at(-1)?.[0] === now) changes.pop();
    if (changes.at(-1)?.[1] !== on) changes.push([now, on]);
    history[id] = changes;
  }
  return history;
}

// Changes take effect at the instant the setting changes. A tool may supply many
// thousands of rows in no particular order, so look up its state by timestamp.
function enabledAt(history, id, t, fallback) {
  if (id === "x_subscription" && history) return ["grok", "cursor"].some((p) => enabledAt(history, p, t, fallback));
  const entries = history?.[id];
  if (!entries?.length) return fallback;
  let lo = 0, hi = entries.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (entries[mid][0] <= t) lo = mid + 1;
    else hi = mid;
  }
  return entries[Math.max(0, lo - 1)][1];
}

function timings(history, since, until) {
  const result = {};
  for (const id of ids) {
    const entries = history?.[id];
    if (!entries?.length || entries[0][0] > until) continue;
    let ms = 0;
    for (let i = 0; i < entries.length; i++) {
      const [at, on] = entries[i];
      if (on) ms += Math.max(0, Math.min(until, entries[i + 1]?.[0] ?? until) - Math.max(since, at));
    }
    const enabled = enabledAt(history, id, until);
    if (ms || enabled) result[id] = { ms, enabled, since: Math.max(since, entries[0][0]) };
  }
  return result;
}

// Direct scanner callers historically opted in to everything except Claude and
// Codex. The desktop app passes an explicit setting for every registered tool.
function selected(enabled = {}) {
  return ids.filter((id) => (id === "claude" || id === "codex") ? enabled[id] !== false : enabled[id] === true);
}

module.exports = { recordSettings, enabledAt, timings, selected };
