const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { cacheDir } = require("./paths");
const { sameReset } = require("./models");
const { periodStart, firstAt } = require("./report-period");
const { enabledAt } = require("./provider-history");

const DAY = 86400000;
// Byte counters and last-success times change every second or poll. On their own they are
// written at most this often; new readings and events still save within a minute.
const MINOR_SAVE_MS = 15 * 60000;
const PROVIDERS = ["claude", "codex", "gemini", "grok", "cursor", "copilot", "windsurf", "kiro", "amp", "opencode", "qwen", "kimi", "x_subscription"];
const digest = (value) => crypto.createHash("sha256").update(String(value)).digest("hex").slice(0, 16);
const identity = (p) => p.cache_scope || p.account_id || p.account || null;
function seriesId(p, w, account) {
  return digest(`${p.subscription_regime || "legacy"}|${p.id}|${account}|${w.kind}|${w.label || ""}`);
}
function localDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function cycleAt(now, day) {
  const d = new Date(now);
  const start = (year, month) => new Date(year, month, Math.min(day, new Date(year, month + 1, 0).getDate())).getTime();
  const current = start(d.getFullYear(), d.getMonth());
  return current <= now ? { start: current, end: start(d.getFullYear(), d.getMonth() + 1) }
    : { start: start(d.getFullYear(), d.getMonth() - 1), end: current };
}
function displayPrefs(raw = {}) {
  const displayProviders = PROVIDERS.filter((id) => id !== "x_subscription");
  const ids = [...new Set((Array.isArray(raw.order) ? raw.order : []).filter((id) => displayProviders.includes(id)))];
  return { theme: ["system", "light", "dark"].includes(raw.theme) ? raw.theme : "system",
    scale: [100, 115, 130].includes(Number(raw.scale)) ? Number(raw.scale) : "auto",
    compact: raw.compact === true, riskFirst: raw.riskFirst === true, order: [...ids, ...displayProviders.filter((id) => !ids.includes(id))],
    hidden: (Array.isArray(raw.hidden) ? raw.hidden : []).filter((id) => PROVIDERS.includes(id)) };
}
class Insights {
  constructor({ file = path.join(cacheDir(), "insights.json"), now = Date.now } = {}) {
    this.file = file; this.now = now; this.savedAt = 0; this.dirty = false; this.minor = false; this.error = false;
    this.lastSample = null;
    this.data = { series: {}, events: [], days: {}, coverage: {}, lastSuccess: {}, snoozeUntil: 0, observedSince: now(), budget: { limit: 0, day: 1 }, budgetFired: {} };
    try {
      const raw = JSON.parse(fs.readFileSync(file, "utf8"));
      if (raw.version === 1) {
        this.data.snoozeUntil = Number.isFinite(raw.snoozeUntil) ? raw.snoozeUntil : 0;
        this.data.observedSince = Number.isFinite(raw.observedSince) ? raw.observedSince : now();
        for (const id of PROVIDERS) if (Number.isFinite(Date.parse(raw.lastSuccess?.[id]))) this.data.lastSuccess[id] = raw.lastSuccess[id];
        this.setBudget(raw.budget);
        for (const [key, s] of Object.entries(raw.series || {})) {
          if (!s || !PROVIDERS.includes(s.provider) || !Array.isArray(s.points)) continue;
          this.data.series[key] = { provider: s.provider, account: /^[a-f0-9]{16}$/.test(s.account) ? s.account : "unidentified", kind: String(s.kind).slice(0, 60), label: String(s.label).slice(0, 80),
            points: s.points.filter((p) => Number.isFinite(p?.t) && Number.isFinite(p.used) && typeof p.cycle === "string").sort((a, b) => a.t - b.t) };
        }
        this.data.events = (Array.isArray(raw.events) ? raw.events : []).filter((e) => Number.isFinite(e.at) && typeof e.title === "string" && typeof e.body === "string").slice(-200);
        for (const [key, value] of Object.entries(raw.days || {})) if (/^\d{4}-\d\d-\d\d$/.test(key) && Number.isFinite(value) && value >= 0) this.data.days[key] = value;
        for (const [key, c] of Object.entries(raw.coverage || {})) {
          if (Object.hasOwn(this.data.days, key) && Number.isFinite(c?.ms) && c.ms >= 0 && c.ms <= 26 * 3600000 &&
            Number.isFinite(c.bytes) && c.bytes >= 0) this.data.coverage[key] = { ms: c.ms, bytes: c.bytes };
        }
        this.data.budgetFired = raw.budgetFired && typeof raw.budgetFired === "object" ? raw.budgetFired : {};
      }
    } catch (err) { this.error = err.code !== "ENOENT"; }
    this.prune();
  }
  prune() {
    const now = this.now(), cutoff = now - 31 * DAY;
    for (const [key, s] of Object.entries(this.data.series)) {
      const points = s.points;
      if (points.at(-1)?.t > now) points.length = firstAt(points, now + 1);
      const skip = Math.max(points.length - 9000, firstAt(points, cutoff));
      if (skip > 0) points.splice(0, skip);
      if (!points.length) delete this.data.series[key];
    }
    for (const key of Object.keys(this.data.days)) if (Date.parse(key) < now - 65 * DAY) {
      delete this.data.days[key];
      delete this.data.coverage[key];
    }
    this.data.events = this.data.events.filter((e) => e.at >= cutoff).slice(-200);
    for (const key of Object.keys(this.data.budgetFired)) if (Number(key) < this.now() - 65 * DAY) delete this.data.budgetFired[key];
  }
  record(snapshot) {
    const now = this.now();
    for (const p of snapshot?.providers || []) {
      if (p.status?.state !== "ok" || !PROVIDERS.includes(p.id)) continue;
      if (Number.isFinite(Date.parse(p.fetched_at))) { this.data.lastSuccess[p.id] = p.fetched_at; this.minor = true; }
      const account = identity(p) ? digest(identity(p)) : "unidentified";
      for (const w of p.windows || []) {
        if (!Number.isFinite(w.used_pct)) continue;
        const key = seriesId(p, w, account);
        const s = this.data.series[key] ||= { provider: p.id, account, kind: w.kind, label: w.label || w.kind, points: [] };
        if (s.points.at(-1)?.t > now) s.points.length = firstAt(s.points, now);
        const last = s.points.at(-1);
        const reset = Number.isFinite(Date.parse(w.resets_at)) ? w.resets_at : "unknown";
        let cycle = last && sameReset(last.reset, reset) ? last.cycle : `${reset}-${now}`;
        if (last && w.used_pct < last.used - 1) cycle = `${reset}-${now}`;
        if (last && now - last.t < 300000 && last.cycle === cycle) continue;
        s.points.push({ t: now, used: w.used_pct, cycle, reset }); this.dirty = true;
      }
    }
    this.prune(); this.save();
  }
  event(title, body, delivery, provider) {
    this.data.events.push({ at: this.now(), title: String(title).slice(0, 160), body: String(body).slice(0, 500), delivery, ...(provider ? { provider } : {}) });
    this.prune(); this.dirty = true; this.save(true);
  }
  snooze(minutes) {
    if (![0, 15, 60, 240].includes(minutes)) return false;
    this.data.snoozeUntil = minutes ? this.now() + minutes * 60000 : 0;
    this.dirty = true; this.save(true); return true;
  }
  isSnoozed() { return this.data.snoozeUntil > this.now(); }
  setBudget(raw) {
    if (!raw || !Number.isFinite(Number(raw.limit)) || Number(raw.limit) < 0 || Number(raw.limit) > 1e15 || !Number.isInteger(Number(raw.day)) || raw.day < 1 || raw.day > 31) return false;
    this.data.budget = { limit: Number(raw.limit), day: Number(raw.day) };
    this.dirty = true; return true;
  }
  traffic(sample) {
    if (!Array.isArray(sample?.apps)) return;
    let bytes = 0;
    for (const a of sample?.apps || []) for (const value of [a.rx, a.tx]) if (Number.isFinite(value) && value > 0) bytes += value;
    const now = this.now();
    const key = localDate(new Date(now));
    // Capture providers send one sample per second. Count quiet intervals too, but
    // never extrapolate across sleep, a stopped helper or a restart.
    const gap = this.lastSample == null ? 0 : now - this.lastSample;
    this.lastSample = now;
    this.data.days[key] = (this.data.days[key] || 0) + bytes;
    if (gap > 0 && gap <= 5000) {
      const add = (day, ms) => {
        const c = this.data.coverage[day] ||= { ms: 0, bytes: 0 };
        c.ms += ms;
        c.bytes += bytes * ms / gap;
      };
      // A sample spanning local midnight covers part of each day.
      const previous = this.lastCaptureDay;
      if (previous && previous !== key) {
        const midnight = new Date(`${key}T00:00:00`).getTime();
        const today = Math.max(0, Math.min(gap, now - midnight));
        add(previous, gap - today);
        add(key, today);
      } else add(key, gap);
    }
    this.lastCaptureDay = key;
    this.minor = true; this.save();
  }
  budgetView() {
    const now = this.now();
    const cycle = cycleAt(now, this.data.budget.day);
    let used = 0, capturedMs = 0, measuredBytes = 0;
    for (const [key, bytes] of Object.entries(this.data.days)) {
      const date = new Date(`${key}T00:00:00`).getTime();
      if (date < cycle.start || date >= cycle.end) continue;
      used += bytes;
      capturedMs += this.data.coverage[key]?.ms || 0;
      measuredBytes += this.data.coverage[key]?.bytes || 0;
    }
    return { ...this.data.budget, ...cycle, used, observedSince: this.data.observedSince, capturedMs,
      projected: capturedMs >= DAY ? used + measuredBytes / capturedMs * (cycle.end - now) : null };
  }
  budgetCrossing(threshold) {
    if (!this.data.budget.limit) return null;
    const b = this.budgetView();
    if (!b.limit || b.used < b.limit * threshold / 100 || this.data.budgetFired[b.start]) return null;
    this.data.budgetFired[b.start] = true; this.dirty = true; this.save(true); return b;
  }
  report(days = 7, enabled = () => true, snapshot, maxPoints = Infinity, history) {
    this.prune();
    const now = this.now();
    const since = periodStart(now, [1, 7, 14, 30].includes(days) ? days : 7);
    const live = new Map();
    for (const p of snapshot?.providers || []) {
      if (!enabled(p.id) || p.status?.state !== "ok") continue;
      const account = identity(p) ? digest(identity(p)) : "unidentified";
      for (const w of p.windows || []) {
        if (!Number.isFinite(w.used_pct) || Date.parse(w.resets_at) <= now) continue;
        live.set(seriesId(p, w, account), { w, at: Date.parse(p.fetched_at) });
      }
    }
    const result = [];
    for (const [id, s] of Object.entries(this.data.series)) {
      const on = enabled(s.provider);
      if (!on && !history) continue;
      const start = Math.max(firstAt(s.points, since), s.points.length - maxPoints);
      const points = history ? s.points.slice(start).filter((p) => enabledAt(history, s.provider, p.t, on)) : s.points.slice(start);
      if (!points.length) continue;
      const row = { id, ...s, points };
      if (snapshot !== undefined) {
        const reading = live.get(id);
        row.current = !!reading;
        // Attach a transient point to the view, leaving persisted sampling unchanged.
        if (reading) {
          const last = points.at(-1);
          const t = Number.isFinite(reading.at) ? Math.min(now, Math.max(last.t, reading.at)) : now;
          const point = { ...last, t, used: reading.w.used_pct, reset: reading.w.resets_at || "unknown" };
          if (last.t === t) points[points.length - 1] = point;
          else points.push(point);
        }
      }
      result.push(row);
    }
    return result;
  }
  export(days, format, enabled, history) {
    const series = this.report(days, enabled, undefined, Infinity, history);
    if (format === "json") return JSON.stringify({ unit: "quota_percent_used", days, series }, null, 2);
    const cell = (v) => `"${String(v).replace(/"/g, '""').replace(/^[=+@-]/, "'$&")}"`;
    return ["provider,account_ref,window,reset_or_segment,time,used_percent", ...series.flatMap((s) => s.points.map((p) => [s.provider, s.account, s.label, p.cycle, new Date(p.t).toISOString(), p.used].map(cell).join(",")))].join("\n");
  }
  save(force = false) {
    if (!this.dirty && !this.minor) return;
    if (!force && this.now() - this.savedAt < (this.dirty ? 60000 : MINOR_SAVE_MS)) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(`${this.file}.tmp`, JSON.stringify({ version: 1, ...this.data }), { encoding: "utf8", mode: 0o600 });
      fs.renameSync(`${this.file}.tmp`, this.file); this.savedAt = this.now(); this.dirty = false; this.minor = false; this.error = false;
    } catch { this.error = true; }
  }
}
module.exports = { Insights, cycleAt, displayPrefs, digest, identity };
