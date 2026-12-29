const api = window.insightsApi;
const $ = (id) => document.getElementById(id);

const names = {
  claude: "Claude Code",
  codex: "Codex",
  gemini: "Gemini",
  grok: "Grok Build",
  cursor: "Cursor",
  copilot: "Copilot",
  windsurf: "Windsurf",
  kiro: "Kiro",
  amp: "Amp",
  opencode: "OpenCode",
  qwen: "Qwen Code",
  kimi: "Kimi Code",
  x_subscription: "X Subscription",
};

let state = null;
let picked = "auto";
let showEvents = false;
let activeTab = "tokens";
let tokenModel = "all";
let plot = null;
let hoverPoint = null;
let sessionPage = 0;
const PAGE_SIZE = 25;
let allProjects = false;
let shownCosts = null;
const TOP_PROJECTS = 10;
const clockTime = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const monthYear = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const sessionTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const money = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function value(id, next) {
  const el = $(id);
  if (el && document.activeElement !== el) el.value = next;
}

function message(result, done = "Saved.") {
  const el = $("message");
  if (!el) return;
  const text = result?.error || (result?.ok ? done : "");
  el.textContent = text;
  el.className = result?.error ? "msg-error" : result?.ok ? "msg-success" : "";
  clearTimeout(message.timer);
  if (result?.ok) message.timer = setTimeout(() => { if (el.textContent === text) { el.textContent = ""; el.className = ""; } }, 4000);
}

// Cost at API list prices: "—" when nothing in the row has a published price, * when part of it has none.
function formatUsd(x) {
  if (!x || !Number.isFinite(x.cost) || !(x.priced || x.cost > 0)) return "—";
  const text = x.cost > 0 && x.cost < 0.01 ? "<$0.01" : `$${money.format(x.cost)}`;
  return x.priced === false ? `${text}*` : text;
}

function formatTokens(n) {
  const num = Number(n) || 0;
  if (num >= 1e9) return `${(num / 1e9).toFixed(2)}B`;
  if (num >= 1e6) return `${(num / 1e6).toFixed(1)}M`;
  if (num >= 1e3) return `${(num / 1e3).toFixed(1)}K`;
  return num.toLocaleString();
}

const plural = (n, label) => `${n.toLocaleString()} ${label}${n === 1 ? "" : "s"}`;
const bytes = (n) => `${((Number(n) || 0) / 1e9).toFixed(2)} GB`;
// As on the panel and chips: never 100% before the limit is reached.
const shown = (used) => (used < 100 ? Math.min(99, Math.round(used)) : Math.round(used));

function formatBurn(burn) {
  const b = Number(burn) || 0;
  const rounded = Math.abs(b) >= 10 ? Math.round(b) : Math.round(b * 10) / 10;
  return `${b > 0 ? "+" : ""}${rounded}%/h`;
}

// "1 day", "2.5 days".
function dayCount(hours) {
  const days = Math.round((hours / 24) * 10) / 10;
  return `${days} day${days === 1 ? "" : "s"}`;
}

function formatHours(h) {
  if (h == null || !Number.isFinite(h)) return "—";
  if (h < 1) return `< 1h (${Math.min(59, Math.round(h * 60))}m)`;
  if (h < 24) return `~${(Math.round(h * 10) / 10)}h`;
  return `~${dayCount(h)}`;
}

function seriesName(series, all = []) {
  const base = `${names[series.provider] || series.provider} · ${series.label}`;
  const shared = all.filter((other) => other.provider === series.provider && other.label === series.label).length > 1;
  return shared ? `${base} · ${String(series.account || "").slice(0, 4)}` : base;
}

function dayKey(t) {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const fullDay = (key) => new Date(`${key}T12:00:00`).toLocaleDateString(undefined, { dateStyle: "medium" });
const monthLabel = (month) => monthYear.format(new Date(`${month}-15T12:00:00`));

// What the picker shows: a number of days, or a month as "2026-11".
function period() {
  const value = $("period").value;
  return value.includes("-") ? value : Number(value);
}

function dayLabel(key) {
  return shortDate.format(new Date(`${key}T12:00:00`));
}

function byDay(points) {
  const map = new Map();
  for (const p of points) {
    const key = dayKey(p.t);
    if (!map.has(key) || p.used >= map.get(key).used) map.set(key, p);
  }
  return [...map.values()];
}

// Readings since the window's last reset; earlier cycles would turn each reset into a drop.
function currentCycle(points) {
  const cycle = points?.at(-1)?.cycle;
  return (points || []).filter((p) => p.cycle === cycle);
}

// The "warn at" level from Settings, so Insights colours match the flyout and chips.
function warnAt() {
  const n = Number(state?.alert_threshold);
  return Number.isFinite(n) && n > 0 && n <= 100 ? n : 80;
}

function heat(used) {
  return used >= warnAt() ? "hot" : used >= 50 ? "warm" : "cool";
}

function latestUsed(series) {
  const last = series.points?.at(-1);
  if (!last || series.current === false || Date.parse(last.reset) <= Date.now()) return -1;
  return last.used;
}

// Fullest current window first; equal readings keep a stable order by name.
function rankSeries(list = []) {
  return [...list].sort((a, b) => latestUsed(b) - latestUsed(a) || seriesName(a, list).localeCompare(seriesName(b, list)));
}

function plotted(series) {
  return $("viewMode")?.value === "daily" ? byDay(series.points) : series.points;
}

function resetAt(point) {
  const t = Date.parse(point?.reset);
  return Number.isFinite(t) && t > Date.now() ? t : null;
}

function resetLabel(t) {
  if (!t) return "None scheduled";
  const d = new Date(t);
  const opts = { hour: "numeric", minute: "2-digit" };
  if (d.toDateString() !== new Date().toDateString()) Object.assign(opts, { month: "short", day: "numeric" });
  return d.toLocaleString(undefined, opts);
}

function countdownLabel(t) {
  if (!t) return "";
  const diffMs = t - Date.now();
  if (diffMs <= 0) return "resets now";
  const diffMins = Math.round(diffMs / 60000);
  if (diffMins < 60) return `in ${diffMins}m`;
  const hours = Math.floor(diffMins / 60);
  const mins = diffMins % 60;
  if (hours < 24) return `in ${hours}h ${mins}m`;
  return `in ${dayCount(hours)}`;
}

function paceOf(series) {
  const pts = currentCycle(series.points);
  if (!pts || pts.length < 2) return null;
  const hours = (pts.at(-1).t - pts[0].t) / 3600000;
  if (hours < 0.25) return null;
  return (pts.at(-1).used - pts[0].used) / hours;
}

function deltaText(all) {
  const points = currentCycle(all);
  if (points.length < 2) return "";
  const delta = points.at(-1).used - points[0].used;
  const hours = (points.at(-1).t - points[0].t) / 3600000;
  if (hours >= 0.25 && delta < -0.5) return `down ${Math.abs(Math.round(delta))} pts`;
  if (Math.round(delta) === 0) return "flat";
  return `${delta > 0 ? "+" : ""}${Math.round(delta)} pts`;
}

function untilFull(all) {
  const points = currentCycle(all);
  if (points.length < 2) return "";
  const last = points.at(-1);
  const hours = (last.t - points[0].t) / 3600000;
  if (hours < 0.25 || last.used >= 100) return "";
  const burn = (last.used - points[0].used) / hours;
  if (burn <= 0.5) return "";
  const left = (100 - last.used) / burn;
  return left < 1 ? "<1h to limit" : `~${Math.round(left)}h to limit`;
}

function fact(label, text, subtext = "") {
  const card = node("div", null, "token-kpi-card");
  card.append(node("span", label, "kpi-label"), node("div", text, "kpi-val"));
  if (subtext) card.append(node("p", subtext, "kpi-hint"));
  return card;
}

// ---------------- CHART RENDERING ----------------
function chart(canvas, points) {
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const displayWidth = Math.round(rect.width || canvas.clientWidth || 600);
  const displayHeight = Math.round(rect.height || 200);

  if (canvas.width !== Math.round(displayWidth * dpr)) canvas.width = Math.round(displayWidth * dpr);
  if (canvas.height !== Math.round(displayHeight * dpr)) canvas.height = Math.round(displayHeight * dpr);
  const c = canvas.getContext("2d");
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  const kept = document.activeElement === canvas ? hoverPoint?.t : null;
  hideReading();
  plot = null;

  const style = getComputedStyle(document.body);
  const muted = style.getPropertyValue("--muted").trim() || "#94a3b8";
  const accent = style.getPropertyValue("--accent").trim() || "#38bdf8";
  const border = style.getPropertyValue("--border").trim() || "#334155";

  const left = 48;
  const right = displayWidth - 16;
  const top = 16;
  const bottom = displayHeight - 28;

  const yOf = (used) => bottom - (Math.min(100, Math.max(0, used)) / 100) * (bottom - top);

  c.clearRect(0, 0, displayWidth, displayHeight);

  // Background Grid Lines
  c.font = "11px 'Segoe UI', system-ui, sans-serif";
  c.textBaseline = "middle";
  c.lineWidth = 1;

  for (const pct of [0, 50, 100]) {
    const y = yOf(pct);
    c.strokeStyle = border;
    c.globalAlpha = 0.5;
    c.beginPath();
    c.moveTo(left, y);
    c.lineTo(right, y);
    c.stroke();

    c.globalAlpha = 1;
    c.fillStyle = muted;
    c.textAlign = "right";
    c.fillText(`${pct}%`, left - 8, y);
  }

  // Alert threshold line
  const warn = warnAt();
  c.strokeStyle = "#ef4444";
  c.fillStyle = "#ef4444";
  c.globalAlpha = 0.7;
  c.setLineDash([4, 4]);
  c.beginPath();
  c.moveTo(left, yOf(warn));
  c.lineTo(right, yOf(warn));
  c.stroke();
  c.setLineDash([]);
  c.fillText(`${warn}%`, left - 8, yOf(warn));
  c.globalAlpha = 1;

  if (!points.length) {
    c.fillStyle = muted;
    c.textAlign = "center";
    c.font = "13px 'Segoe UI', system-ui, sans-serif";
    c.fillText("No usage readings in this period.", displayWidth / 2, displayHeight / 2);
    return;
  }

  const from = points[0].t;
  const span = points.at(-1).t - from;
  const xOf = (t) => (span ? left + ((t - from) / span) * (right - left) : (left + right) / 2);

  plot = { points, from, span, left, right, top, bottom, xOf, yOf, displayWidth };
  const line = ChartPoints.forPlot(points, (p) => xOf(p.t) * dpr, "used", displayWidth * dpr);
  // Gradient area under curve
  const grad = c.createLinearGradient(0, top, 0, bottom);
  grad.addColorStop(0, "rgba(56, 189, 248, 0.35)");
  grad.addColorStop(1, "rgba(56, 189, 248, 0.02)");

  c.beginPath();
  line.forEach((p, i) => {
    const x = xOf(p.t);
    const y = yOf(p.used);
    if (i === 0) c.moveTo(x, y);
    else c.lineTo(x, y);
  });
  c.lineTo(xOf(points.at(-1).t), bottom);
  c.lineTo(xOf(points[0].t), bottom);
  c.closePath();
  c.fillStyle = grad;
  c.fill();

  // Primary curve line
  c.beginPath();
  line.forEach((p, i) => {
    const x = xOf(p.t);
    const y = yOf(p.used);
    if (i === 0) c.moveTo(x, y);
    else c.lineTo(x, y);
  });
  c.strokeStyle = accent;
  c.lineWidth = 2.5;
  c.stroke();

  // Draw points if reasonable count
  if (points.length <= 60) {
    for (const p of points) {
      c.fillStyle = accent;
      c.beginPath();
      c.arc(xOf(p.t), yOf(p.used), 3.5, 0, Math.PI * 2);
      c.fill();
    }
  }

  // Time Axis Ticks
  c.fillStyle = muted;
  c.font = "10px 'Segoe UI', system-ui, sans-serif";
  c.textAlign = "center";
  c.textBaseline = "alphabetic";

  const ticks = [points[0], points[Math.floor((points.length - 1) / 2)], points.at(-1)];
  const tickFormat = span < 86400000 && $("viewMode").value !== "daily" ? clockTime : shortDate;
  const seenLabels = new Set();
  for (const p of ticks) {
    const label = tickFormat.format(p.t);
    if (seenLabels.has(label)) continue;
    seenLabels.add(label);
    const tx = Math.min(right - 24, Math.max(left + 24, xOf(p.t)));
    c.fillText(label, tx, displayHeight - 8);
  }
  if (kept != null) showReading(ChartPoints.nearest(points, kept));
}

// ---------------- TAB SWITCHING ----------------
function setupTabs() {
  const tabs = document.querySelectorAll(".nav-tab");
  tabs.forEach((tab) => {
    tab.onclick = () => {
      const target = tab.dataset.tab;
      if (activeTab === "usage") { hideReading(); plot = null; }
      activeTab = target;
      tabs.forEach((t) => {
        const isMatch = t.dataset.tab === target;
        t.classList.toggle("active", isMatch);
        t.setAttribute("aria-selected", isMatch ? "true" : "false");
      });
      document.querySelectorAll(".tab-panel").forEach((panel) => {
        panel.classList.toggle("active", panel.id === `tab-${target}`);
      });
      state = null;
      hoverPoint = null;
      load();
    };
  });
}

// ---------------- RENDERERS ----------------
function renderHealthHero(health) {
  const score = health?.score;
  const known = Number.isFinite(score);
  const grade = known ? health.grade || "A" : "unknown";
  const label = known ? health.label : "No current readings";

  const badge = $("globalHealthBadge");
  if (badge) {
    badge.className = `health-pill grade-${grade.toLowerCase()}`;
    badge.querySelector(".status-dot").className = `status-dot${!known ? " unknown" : score < 50 ? " critical" : score < 75 ? " warning" : ""}`;
    $("healthScoreText").textContent = known ? `Quota health: ${label} · ${score}` : label;
  }

  if (activeTab !== "overview") return;
  if ($("heroHealthGrade")) {
    $("heroHealthGrade").textContent = known ? `Grade ${grade}` : "Waiting";
    $("heroHealthGrade").className = `grade-badge grade-${grade.toLowerCase()}`;
  }
  if ($("heroHealthScore")) $("heroHealthScore").textContent = known ? String(score) : "—";
  if ($("heroHealthDesc")) {
    const desc = !known ? "Waiting for a current plan reading." : score >= 90
      ? "All monitored quota windows are operating comfortably within scheduled reset allowances."
      : score >= 75
      ? "Most windows are sustainable, but one or more are experiencing elevated usage."
      : score >= 50
      ? "Attention required: rapid consumption or quota nearing exhaustion on active models."
      : "Critical: active quotas exhausted or overburning ahead of reset window.";
    $("heroHealthDesc").textContent = desc;
  }

  const recsContainer = $("recommendationsList");
  if (recsContainer) {
    recsContainer.replaceChildren();
    for (const rec of health?.recommendations || []) {
      const item = node("div", null, `rec-item ${rec.type}`);
      const text = node("div", null, "rec-text");
      text.append(node("strong", rec.title, "rec-title"), node("p", rec.body, "rec-body"));
      item.append(node("span", null, "rec-dot"), text);
      recsContainer.append(item);
    }
  }
}

function renderSummary(s) {
  const ranked = rankSeries(s.series).filter((row) => latestUsed(row) >= 0);
  const top = ranked[0];
  const burns = [...(s.burn || [])].sort((a, b) => b.burn_rate - a.burn_rate);
  const resets = ranked.map((series) => resetAt(series.points?.at(-1))).filter(Boolean).sort((a, b) => a - b);

  let paceText = burns.length ? "Steady" : "—";
  let paceSub = burns.length ? "No window is rising" : "Waiting for readings";
  if (burns[0]?.burn_rate > 0.5) {
    paceText = formatBurn(burns[0].burn_rate);
    paceSub = `Fastest: ${names[burns[0].provider] || burns[0].provider} · ${burns[0].label}`;
  }
  const periodEvents = s.events || [];

  const tokenSummary = s.tokens?.summary;
  const tokenFormatted = tokenSummary?.total ? formatTokens(tokenSummary.total) : "No data";
  const tokenSub = tokenSummary?.total ? `${formatUsd(tokenSummary)} estimated API cost` + (s.comparison?.cost ? `, ${s.comparison.cost} from ${s.comparison.against}` : "") : "Token readings";

  const nextResetText = resets.length ? resetLabel(resets[0]) : "None reported";
  const nextResetSub = resets.length ? countdownLabel(resets[0]) : "";

  const summaryEl = $("summary");
  if (summaryEl) {
    summaryEl.replaceChildren(
      fact("Fullest window", top ? `${shown(latestUsed(top))}%` : "No readings", top ? seriesName(top, ranked) : "No current window"),
      fact("Fastest pace", paceText, paceSub),
      fact("Next reset", nextResetText, nextResetSub),
      fact("Tokens", tokenFormatted, tokenSub),
      fact("Network this cycle", bytes(s.budget?.used || 0), s.budget?.limit ? `of ${bytes(s.budget.limit)} allowance` : "No allowance set"),
      fact("Alerts", periodEvents.length ? String(periodEvents.length) : "None", s.snooze_until > Date.now() ? "Notifications snoozed" : "In this period")
    );
  }
}

function renderQuotaMatrix(s) {
  const matrix = $("quotaMatrix");
  if (!matrix) return;
  matrix.replaceChildren();

  const burnMap = new Map((s.burn || []).map((w) => [w.id, w]));
  const list = rankSeries(s.series);

  if (!list.length) {
    matrix.append(node("p", "No active quota series recorded yet. Start using a CLI tool to see live readings.", "empty-state"));
    return;
  }

  for (const series of list) {
    const w = burnMap.get(series.id);
    const last = series.points?.at(-1);
    const passed = Date.parse(last?.reset) <= Date.now();
    const available = latestUsed(series) >= 0;
    const used = available ? shown(last.used) : 0;
    const tone = available ? heat(used) : "unknown";
    const card = node("div", null, `quota-card ${tone}`);

    const header = node("div", null, "quota-card-head");
    header.append(
      node("strong", seriesName(series, list), "quota-name"),
      node("span", available ? `${used}%` : "—", `heat-badge ${tone}`)
    );

    const meter = node("div", null, "meter-bar");
    const fill = node("div", null, `meter-fill ${heat(used)}`);
    fill.style.width = `${Math.min(100, Math.max(0, used))}%`;
    meter.append(fill);

    const footer = node("div", null, "quota-card-foot");
    const burnLabel = w ? `${formatBurn(w.burn_rate)}` : deltaText(series.points);
    const resetInfo = !available ? `Last read ${shown(last.used)}%` : resetAt(last) ? `Resets ${countdownLabel(resetAt(last))}` : "Reset time not reported";
    footer.append(
      node("span", passed ? "Not read since the reset" : !available ? "No current reading" : `Pace: ${burnLabel || "flat"}`, "quota-foot-item"),
      node("span", resetInfo, "quota-foot-item")
    );

    card.append(header, meter, footer);
    matrix.append(card);
  }
}

function enabledTime(ms) {
  const mins = Math.floor(ms / 60000), hours = Math.floor(mins / 60);
  if (!mins) return ms ? "<1 min" : "0 min";
  return [hours >= 24 && `${Math.floor(hours / 24)}d`, hours % 24 && `${hours % 24}h`, mins % 60 && `${mins % 60}m`].filter(Boolean).join(" ");
}

function renderToolHistory(tokens) {
  const section = $("toolHistory"), rows = $("toolHistoryRows");
  if (!section || !rows) return;
  const tools = tokens?.by_provider || {}, times = tokens?.coverage?.timing || {};
  const ids = [...new Set([...Object.keys(times), ...Object.keys(tools).filter((id) => tools[id].total)])];
  section.hidden = !ids.length;
  rows.replaceChildren();
  if (!ids.length) return;
  const since = Math.min(...Object.values(times).map((t) => t.since));
  $("toolHistoryNote").textContent = (Number.isFinite(since) ? `Time switched on since ${sessionTime.format(since)}. ` : "") +
    "Totals include available older logs. A dash means no token counts were reported.";
  for (const id of ids.sort((a, b) => (tools[b]?.total || 0) - (tools[a]?.total || 0))) {
    const when = times[id], tool = tools[id], row = node("tr");
    const label = node("td", names[id] || id);
    if (when && !when.enabled) label.append(node("span", " · Off", "fine"));
    const models = (tokens.models || []).filter((m) => m.provider === id);
    const list = node("td", models.map((m) => models.length > 1 ? `${m.model} (${formatTokens(m.total)})` : m.model).join(", ") || "—");
    list.title = models.map((m) => `${m.model} · ${m.total.toLocaleString()} tokens`).join("\n");
    row.append(label, node("td", when ? enabledTime(when.ms) : "—"), list, node("td", tool?.total ? tool.total.toLocaleString() : "—"));
    rows.append(row);
  }
}

function renderHistory(s) {
  renderToolHistory(s.tokens);
  const ranked = rankSeries(s.series);
  if (picked !== "auto" && !ranked.some((series) => series.id === picked)) picked = "auto";

  const model = $("model");
  if (model) {
    const current = model.value;
    const focused = document.activeElement === model;
    model.replaceChildren(new Option("Fullest window", "auto"));
    for (const series of ranked) model.append(new Option(seriesName(series, ranked), series.id));
    const prefer = focused ? current : picked;
    model.value = [...model.options].some((o) => o.value === prefer) ? prefer : "auto";
  }

  const focus = (picked === "auto" ? ranked[0] : ranked.find((series) => series.id === picked)) || null;
  const points = focus ? plotted(focus) : [];
  const daily = $("viewMode")?.value === "daily";

  if ($("trendTitle")) $("trendTitle").textContent = focus ? seriesName(focus, ranked) : "Usage";
  const current = focus && latestUsed(focus) >= 0 ? focus.points.at(-1) : null;
  const meta = [
    daily ? "Highest reading each day" : "Every reading",
    current ? `${shown(current.used)}% current` : points.length ? "No current reading" : "",
    deltaText(focus?.points || []),
    current ? untilFull(focus.points) : "",
    resetAt(current) ? `resets ${resetLabel(resetAt(current))}` : "",
  ].filter(Boolean);
  if ($("trendMeta")) $("trendMeta").textContent = meta.join(" · ");

  const canvas = $("trend");
  if (canvas) {
    canvas.setAttribute("aria-label", points.length ? `${$("trendTitle")?.textContent}: ${shown(points[0].used)}% to ${shown(points.at(-1).used)}%` : "No usage history in this period");
    chart(canvas, points);
  }

  const history = $("history");
  if (history) {
    // Rows are rebuilt on every refresh; keyboard focus stays on the same series.
    const focusedId = history.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    history.replaceChildren();
    if (!ranked.length) {
      history.append(node("p", "No observations in this period yet.", "empty-state"));
      if ($("historyNote")) $("historyNote").textContent = "";
    }

    for (const series of ranked) {
      const isSelected = series.id === focus?.id;
      const row = node("button", null, isSelected ? "usage-row selected" : "usage-row");
      row.type = "button";
      row.dataset.id = series.id;
      row.onclick = () => {
        picked = series.id;
        renderHistory(state);
      };

      const last = series.points?.at(-1);
      const usedPct = last ? shown(last.used) : 0;
      const who = node("span", seriesName(series, ranked), "who");
      const pill = node("span", latestUsed(series) < 0 ? `Last ${usedPct}%` : `${usedPct}%`, `heat ${heat(usedPct)}`);
      const info = [deltaText(series.points), resetAt(last) ? `resets ${resetLabel(resetAt(last))}` : ""].filter(Boolean).join(" · ");
      const metaEl = node("span", info, "row-meta");

      const strip = node("span", null, "strip");
      for (const p of byDay(series.points).slice(-7)) {
        const cell = node("i", "", heat(p.used));
        cell.title = `${dayLabel(dayKey(p.t))}: ${shown(p.used)}%`;
        strip.append(cell);
      }

      row.append(who, pill, metaEl, strip);
      history.append(row);
      if (series.id === focusedId) row.focus({ preventScroll: true });
    }
    if (ranked.length && $("historyNote")) $("historyNote").textContent = "Each square in the strip is that day's highest reading. Select a row to chart it.";
  }

  // Peak Hours Chart
  renderPeakHours(s);
}

function renderPeakHours(s) {
  const container = $("peakHoursChart");
  if (!container) return;
  container.replaceChildren();
  // Some older saved months contain daily totals only.
  const missing = !!s.readings_days && !s.tokens?.hourly?.length;
  if ($("peakHoursHeading")) $("peakHoursHeading").hidden = missing;
  container.hidden = missing;
  if (missing) return;

  const hourly = s.tokens?.hourly || Array.from({ length: 24 }, (_, i) => ({ hour: i, tokens: 0, turns: 0 }));
  const maxTokens = Math.max(1, ...hourly.map((h) => h.tokens || h.turns || 0));

  for (const h of hourly) {
    const val = h.tokens || h.turns || 0;
    const pct = Math.round((val / maxTokens) * 100);
    const col = node("div", null, "hourly-col");
    const barWrapper = node("div", null, "hourly-bar-wrap");
    const bar = node("div", null, "hourly-bar");
    bar.style.height = `${Math.max(4, pct)}%`;
    if (pct >= 75) bar.classList.add("peak");

    barWrapper.append(bar);
    const label = node("span", `${h.hour}`, "hourly-label");
    col.title = `${h.hour}:00 · ${formatTokens(h.tokens)} tokens · ${h.turns || 0} responses`;
    col.append(barWrapper, label);
    container.append(col);
  }
}

function renderBurnAnalysis(s) {
  const burnList = s.burn || [];
  const paceCards = $("burnPaceCards");
  if (paceCards && !burnList.length) {
    paceCards.replaceChildren(node("p", "Waiting for current readings.", "fine"));
  } else if (paceCards) {
    paceCards.replaceChildren();
    const highestBurn = [...burnList].sort((a, b) => b.burn_rate - a.burn_rate)[0];
    const atRiskCount = burnList.filter((w) => w.will_exhaust || w.status === "exhausted").length;
    const shortest = burnList.filter((w) => Number.isFinite(w.runway_hours) && (w.will_exhaust || w.hours_to_reset == null))
      .sort((x, y) => x.runway_hours - y.runway_hours)[0];
    const who = (w) => `${names[w.provider] || w.provider} · ${w.label}`;

    paceCards.append(
      fact("Fastest pace", highestBurn && highestBurn.burn_rate > 0 ? formatBurn(highestBurn.burn_rate) : "Steady", highestBurn && highestBurn.burn_rate > 0 ? who(highestBurn) : "No window is rising"),
      fact("At risk", String(atRiskCount), atRiskCount ? "Run out before they reset at this pace" : "Every window lasts until its reset"),
      fact("Safe pace", highestBurn?.safe_rate != null ? `${highestBurn.safe_rate}%/h` : "—", highestBurn?.safe_rate != null ? `Lasts until ${who(highestBurn)} resets` : "No reset time reported"),
      fact("Shortest runway", shortest ? formatHours(shortest.runway_hours) : "—", shortest ? `${who(shortest)} reaches 100% first` : "No window reaches 100% before its reset")
    );
  }

  const tbody = $("burnTableBody");
  if (tbody) {
    tbody.replaceChildren();
    if (!burnList.length) {
      const tr = node("tr");
      const td = node("td", "No active quota windows found to analyze burn rate.", "empty-cell");
      td.colSpan = 7;
      tr.append(td);
      tbody.append(tr);
      return;
    }

    for (const w of burnList) {
      const tr = node("tr");
      const prov = node("td");
      prov.append(node("strong", `${names[w.provider] || w.provider}`), node("span", ` (${w.label})`, "fine"));

      const usedTd = node("td");
      usedTd.append(node("span", `${shown(w.used)}%`, `heat-badge ${heat(w.used)}`));

      const burnTd = node("td", formatBurn(w.burn_rate));
      if (w.burn_rate > 5) burnTd.classList.add("text-danger");

      const safeTd = node("td", w.safe_rate != null ? `${w.safe_rate}%/h` : "—");
      const runway = w.used >= 100 ? "Used up" : w.runway_hours == null ? "Not rising"
        : w.hours_to_reset != null && w.runway_hours >= w.hours_to_reset ? "Lasts until reset" : formatHours(w.runway_hours);
      const runwayTd = node("td", runway);
      if (w.will_exhaust || w.used >= 100) runwayTd.classList.add("text-danger");

      const resetTd = node("td", w.resets_at ? `${countdownLabel(Date.parse(w.resets_at))}` : "Not reported");
      if (w.resets_at) resetTd.title = new Date(w.resets_at).toLocaleString();

      const STATUS = { exhausted: "Used up", critical: "Runs out", elevated: "Watch", sustainable: "On pace", cooling: "Falling", idle: "Idle" };
      const statusBadge = node("span", STATUS[w.status] || w.status, `badge badge-${w.status}`);
      const statusTd = node("td");
      statusTd.append(statusBadge);

      tr.append(prov, usedTd, burnTd, safeTd, runwayTd, resetTd, statusTd);
      tbody.append(tr);
    }
  }
}

function renderCompanyCosts(tokens, missing = null) {
  const summary = tokens?.summary, coverage = tokens?.coverage;
  const groups = tokens?.by_company || [];
  const partial = coverage?.skipped_files || coverage?.truncated;
  const label = (item) => item.total === item.unpriced ? "Unpriced" : formatUsd(item);
  $("costsCsv").disabled = !groups.length;
  $("costTotal").textContent = summary?.total ? label(summary) : tokens ? "No recorded usage" : "Unavailable";
  $("costTotal").title = summary?.cost > 0 ? `USD ${summary.cost.toFixed(6)}` : "";
  $("costPeriod").textContent = tokens?.since && tokens.until
    ? `USD · ${shortDate.format(tokens.since)} – ${shortDate.format(tokens.until)} · ${clockTime.format(tokens.until)}` : "USD";
  const warnings = [];
  if (partial) warnings.push("Partial scan." + (coverage.skipped_files ? ` Skipped ${plural(coverage.skipped_files, "file")}.` : "")
    + (coverage.truncated ? " Some records exceeded scan limits." : ""));
  if (summary?.unpriced) warnings.push(`${plural(summary.unpriced, "token")} have no known rate. * marks a partial cost.`);
  if (missing && summary?.total) warnings.push("Some days of this period may be missing." + (missing.from ? ` Saved history is complete from ${fullDay(missing.from)}.` : ""));
  $("costWarning").hidden = !warnings.length;
  $("costWarning").textContent = warnings.join(" ");
  const grid = $("companyCosts");
  grid.replaceChildren();
  for (const g of groups) {
    const card = node("article", null, "company-cost");
    card.dataset.company = g.company;
    const head = node("div", null, "company-head");
    const name = node("h3", g.company);
    const amount = node("strong", label(g));
    if (g.cost > 0) amount.title = `USD ${g.cost.toFixed(6)}`;
    head.append(name, amount);
    const share = summary.cost > 0 ? Math.min(100, 100 * g.cost / summary.cost) : 0;
    const info = node("div", null, "company-info");
    info.append(node("span", formatTokens(g.total) + " tokens"),
      node("span", g.cost > 0 ? `${share.toFixed(1)}% of priced cost` : "Rate unavailable"));
    const track = node("div", null, "cost-track");
    const fill = node("div");
    fill.style.width = share + "%";
    track.append(fill);
    card.append(head, info, track);
    for (const m of g.models) {
      const row = node("div", null, "cost-model");
      const title = node("span", m.model);
      title.title = m.sources.map((id) => names[id] || id).join(", ") + " · " + plural(m.total, "token");
      const price = node("strong", label(m));
      if (m.cost > 0) price.title = `USD ${m.cost.toFixed(6)}`;
      row.append(title, node("span", formatTokens(m.total), "cost-volume"), price);
      card.append(row);
    }
    grid.append(card);
  }
  const checked = tokens?.pricing?.checked;
  $("costBasis").textContent = summary?.total
    ? `API list prices${checked ? " checked " + checked : ""}. Totals use unrounded costs. Actual charges depend on your plan, discounts and fees.` : "";
}

// What changed since the period before, the split by tool, and each project. The comparison can arrive
// after the totals, so these are drawn again when it does.
function renderCostDetails(s) {
  const tokens = s.tokens, compared = s.comparison?.available ? s.comparison : null;
  const change = $("costChange");
  const text = tokens?.summary?.total ? s.comparison?.text || (s.comparison_pending ? "Reading the previous period…" : "") : "";
  change.hidden = !text;
  change.textContent = text;
  change.title = compared ? `${sessionTime.format(compared.since)} to ${sessionTime.format(compared.until)}${compared.same_time ? ", up to the same time of day" : ""}` : "";

  const cost = tokens?.summary?.cost || 0;
  const share = (x) => cost > 0 && x.cost > 0 ? `${(100 * x.cost / cost).toFixed(1)}%` : "—";
  const before = (rows, id) => compared ? formatUsd(rows[id] || { cost: 0, priced: true }) : "—";
  const tools = Object.entries(tokens?.by_provider || {}).filter(([, t]) => t.total).sort(([, a], [, b]) => b.cost - a.cost || b.total - a.total);
  $("toolCosts").hidden = tools.length < 2;
  $("toolCosts").replaceChildren(node("h3", "By tool"), ...tools.map(([id, t]) => {
    const item = node("div", null, "tool-cost");
    item.append(node("span", names[id] || id), node("strong", formatUsd(t)), node("span", share(t), "cost-volume"));
    item.title = `${plural(t.sessions || 0, "session")} · ${plural(t.total, "token")}` + (compared ? ` · ${before(compared.by_provider, id)} ${compared.during}` : "");
    return item;
  }));

  const rows = $("projectRows"), projects = tokens?.by_project || [];
  const focused = rows.contains(document.activeElement) ? document.activeElement.dataset.project : null;
  $("projectsCsv").disabled = !projects.length;
  $("projectBefore").textContent = compared ? compared.span : "Previous period";
  $("projectBefore").title = change.title;
  rows.replaceChildren(...(allProjects ? projects : projects.slice(0, TOP_PROJECTS)).map((p) => {
    const row = node("tr"), name = node("td");
    const label = p.name || "No folder recorded";
    if (p.cwd) {
      const open = node("button", label, "project-link");
      open.type = "button";
      open.dataset.project = p.id;
      open.title = p.cwd;
      open.onclick = () => openProject(p.cwd);
      name.append(open);
    } else name.append(label);
    name.append(node("div", p.tools.map((id) => names[id] || id).join(", "), "fine"));
    const total = node("td", formatTokens(p.total));
    total.title = plural(p.total, "token");
    row.append(name, node("td", formatUsd(p)), node("td", share(p)), node("td", before(compared?.by_project, p.id)), node("td", p.sessions.toLocaleString()), total);
    return row;
  }));
  if (!projects.length) {
    const row = node("tr"), cell = node("td", tokens ? "No project usage recorded in this period." : "Project usage unavailable.", "empty-cell");
    cell.colSpan = 6;
    row.append(cell);
    rows.append(row);
  }
  if (focused) rows.querySelector(`[data-project="${focused}"]`)?.focus();
  $("projectMore").hidden = projects.length <= TOP_PROJECTS;
  $("projectMore").textContent = allProjects ? `Show the top ${TOP_PROJECTS}` : `Show all ${projects.length.toLocaleString()} projects`;
}

// The months with saved totals, in the picker and in their own table. Rebuilt only when they change, so
// an open picker and the keyboard focus stay as they are.
let shownMonths = null;
function renderMonths(s) {
  const months = s.history?.months || [], key = JSON.stringify([s.history, s.history_pending]);
  if (key === shownMonths) return;
  shownMonths = key;
  const picker = $("period"), chosen = picker.value, group = $("periodMonths");
  group.replaceChildren(...months.map((m) => new Option(monthLabel(m.month), m.month)));
  // A month that is on screen stays in the picker, also after the history was cleared.
  if (chosen.includes("-") && !months.some((m) => m.month === chosen)) group.append(new Option(monthLabel(chosen), chosen));
  group.hidden = !group.children.length;
  picker.value = chosen;

  const from = s.history?.complete_from;
  $("monthNote").textContent = "Each day's totals are saved on this computer, so they stay after the tools delete their logs." +
    (from ? ` Complete from ${fullDay(from)}.` : "");
  $("historyClear").disabled = !months.length;
  $("monthRows").replaceChildren(...months.map((m) => {
    const row = node("tr"), name = node("td"), open = node("button", monthLabel(m.month), "project-link");
    open.type = "button";
    open.onclick = () => { picker.value = m.month; picker.onchange(); scrollTo(0, 0); };
    name.append(open);
    const note = [m.current && "so far", !m.complete && "some days may be missing"].filter(Boolean).join(", ");
    if (note) name.append(node("div", note[0].toUpperCase() + note.slice(1), "fine"));
    const total = node("td", formatTokens(m.total));
    total.title = plural(m.total, "token");
    row.append(name, node("td", formatUsd(m)), node("td", m.change || "—"), node("td", m.sessions.toLocaleString()), total);
    return row;
  }));
  if (!months.length) {
    const row = node("tr"), cell = node("td", s.history_pending ? "Reading the logs the tools still have…" : s.history ? "No usage saved yet." : "Saved history unavailable.", "empty-cell");
    cell.colSpan = 5;
    row.append(cell);
    $("monthRows").append(row);
  }
}

// The Sessions tab, limited to one folder and with the most expensive first.
function openProject(cwd) {
  $("sessionSearch").value = cwd;
  $("sessionOrder").value = "cost";
  sessionPage = 0;
  document.querySelector('[data-tab="sessions"]').click();
}

function renderTokenIntelligence(allTokens) {
  renderCompanyCosts(allTokens, state?.missing_days);
  const select = $("tokenModel");
  const models = allTokens?.by_model || [];
  if (select && (document.activeElement !== select || !models.some((m) => m.id === tokenModel))) {
    select.replaceChildren(new Option("All models", "all"), ...models.map((m) => new Option(`${names[m.provider] || m.provider || ""} · ${m.model}`, m.id)));
    if (!models.some((m) => m.id === tokenModel)) tokenModel = "all";
    select.value = tokenModel;
  }
  const selected = models.find((m) => m.id === tokenModel);
  const tokens = selected ? { ...allTokens, by_model: [{ ...selected, pct: 100 }],
    daily: (allTokens.daily || selected.daily).map((d) => selected.daily.find((v) => v.date === d.date) ||
      { date: d.date, label: d.label, total: 0, turns: 0 }),
    summary: { ...selected, cache_efficiency_pct: selected.input + selected.cache_read + selected.cache_write > 0
      ? Math.round(selected.cache_read / (selected.input + selected.cache_read + selected.cache_write) * 1000) / 10 : 0,
      avg_turn_tokens: selected.turns ? Math.round(selected.total / selected.turns) : 0 } } : allTokens;
  const sources = [...new Set(models.map((m) => m.provider))];
  if ($("modelCoverage")) $("modelCoverage").textContent = !allTokens ? "Could not read token usage. Try refreshing." : (sources.length
    ? `Local records from ${sources.map((id) => names[id] || id).join(", ")}. Plan percentages do not count toward cost.`
    : "No local token counts for this period. See History for enabled tools.");
  const rows = $("modelUsageRows");
  if (rows) {
    rows.replaceChildren();
    for (const m of tokens?.by_model || []) {
      const row = node("tr");
      for (const text of [`${names[m.provider] || m.provider || ""} · ${m.model}`, formatUsd(m), m.total, m.sessions ?? "—", m.input, m.cache_read, m.cache_write, m.output, m.reasoning, m.turns])
        row.append(node("td", typeof text === "number" ? text.toLocaleString() : text));
      rows.append(row);
    }
    if (!rows.children.length) { const row = node("tr"), cell = node("td", allTokens ? "No model usage observed in this period." : "Model usage unavailable.", "empty-cell"); cell.colSpan = 10; row.append(cell); rows.append(row); }
  }
  const kpiGrid = $("tokenKpiGrid");
  if (kpiGrid) {
    kpiGrid.replaceChildren();
    const sm = tokens?.summary;
    if (sm && sm.total > 0) kpiGrid.append(
      fact("Total tokens", formatTokens(sm.total), plural(sm.turns, "model response")),
      fact("API-equivalent cost", formatUsd(sm), "At API list prices" +
        (sm.unpriced ? ` · ${formatTokens(sm.unpriced)} tokens without a price` : "")),
      fact("Sessions", (sm.sessions || 0).toLocaleString(), sm.sessions ? `${formatTokens(Math.round(sm.total / sm.sessions))} tokens per session` : ""),
      fact("Read from cache", `${sm.cache_efficiency_pct}%`, `${formatTokens(sm.cache_read)} of the prompt tokens`),
      fact("Prompt / output", `${formatTokens(sm.input + sm.cache_read + sm.cache_write)} / ${formatTokens(sm.output)}`, "Prompt includes cached tokens"),
      fact("Reasoning", formatTokens(sm.reasoning), "Counted within output"),
      fact("Per response", sm.avg_turn_tokens.toLocaleString(), "Average tokens"),
      fact("Written to cache", formatTokens(sm.cache_write), "Prompt tokens stored for reuse"),
    );
  }

  // Model Distribution
  const modelList = $("modelDistributionList");
  if (modelList) {
    modelList.replaceChildren();
    const models = tokens?.by_model || [];
    if (!models.length) {
      modelList.append(node("p", "No token data recorded for models in this period.", "empty-state"));
    } else {
      for (const m of models) {
        const row = node("div", null, "model-bar-row");
        const head = node("div", null, "model-bar-head");
        head.append(node("strong", m.model), node("span", `${formatTokens(m.total)} (${m.pct}%)`));
        const barWrap = node("div", null, "model-bar-track");
        const barFill = node("div", null, "model-bar-fill");
        barFill.style.width = `${Math.min(100, m.pct)}%`;
        barWrap.append(barFill);
        row.append(head, barWrap);
        modelList.append(row);
      }
    }
  }

  // Token Composition
  const comp = $("tokenComposition");
  if (comp) {
    comp.replaceChildren();
    const sm = tokens?.summary;
    if (!sm || !sm.total) {
      comp.append(node("p", "No token composition data available.", "empty-state"));
    } else {
      const items = [
        { label: "Cache Read", count: sm.cache_read, color: "var(--accent)" },
        { label: "Prompt Input", count: sm.input, color: "#10b981" },
        { label: "Cache Write", count: sm.cache_write, color: "#34d399" },
        { label: "Output (non-reasoning)", count: Math.max(0, sm.output - sm.reasoning), color: "#f59e0b" },
        { label: "Reasoning", count: sm.reasoning, color: "#8b5cf6" },
      ];
      for (const it of items) {
        const pct = sm.total > 0 ? ((it.count / sm.total) * 100).toFixed(1) : 0;
        const row = node("div", null, "comp-row");
        const dot = node("span", "", "comp-dot");
        dot.style.background = it.color;
        const label = node("span", `${it.label}: `, "comp-label");
        const val = node("strong", `${formatTokens(it.count)} (${pct}%)`);
        row.append(dot, label, val);
        comp.append(row);
      }
    }
  }

  // Daily Token Trend
  const dailyBars = $("dailyTokenBars");
  if (dailyBars) {
    dailyBars.replaceChildren();
    $("dailyDetail").textContent = "Local calendar days in this period.";
    const days = tokens?.daily || [];
    // More than a month of days: thin bars that fit the width, each week labelled.
    const dense = days.length > 31;
    dailyBars.classList.toggle("dense", dense);
    if (!days.length) {
      dailyBars.append(node("p", "No daily token records available.", "empty-state"));
    } else {
      const maxTokens = Math.max(1, ...days.map((d) => d.total));
      for (const d of days) {
        const pct = Math.round((d.total / maxTokens) * 100);
        const col = node("div", null, "daily-col");
        const barWrap = node("div", null, "daily-bar-wrap");
        const bar = node("div", null, "daily-bar");
        bar.style.height = d.total ? `${Math.max(1, pct)}%` : "0";
        bar.hidden = !d.total;
        barWrap.append(bar);
        const label = node("span", dense && days.indexOf(d) % 7 ? "" : d.label || d.date.slice(5), "daily-label");
        col.title = `${d.date} · ${plural(d.total, "token")} · ${plural(d.turns, "response")}` + (d.total ? " · " + formatUsd(d) : "");
        col.setAttribute("aria-label", col.title);
        col.tabIndex = 0;
        col.onmouseenter = col.onfocus = () => { $("dailyDetail").textContent = col.title; };
        if (d === days.at(-1)) $("dailyDetail").textContent = col.title;
        col.append(barWrap, label);
        dailyBars.append(col);
      }
    }
  }
}

function renderEvents(events = []) {
  const container = $("events");
  if (!container) return;
  container.replaceChildren();

  if (!events.length) {
    container.append(node("p", "No alerts or events recorded yet.", "empty-state"));
    return;
  }

  const list = showEvents ? events : events.slice(0, 6);
  const hidden = events.length - list.length;

  if (hidden > 0) {
    const more = node("button", `Show ${hidden} older event${hidden === 1 ? "" : "s"}`, "btn btn-secondary btn-sm mb-md");
    more.type = "button";
    more.onclick = () => {
      showEvents = true;
      renderEvents(state.events);
    };
    container.append(more);
  } else if (showEvents && events.length > 6) {
    const less = node("button", "Show the newest only", "btn btn-secondary btn-sm mb-md");
    less.type = "button";
    less.onclick = () => {
      showEvents = false;
      renderEvents(state.events);
    };
    container.append(less);
  }

  for (const e of list) {
    const row = node("div", null, "event-card");
    const head = node("div", null, "event-head");
    head.append(
      node("strong", e.title, "event-title"),
      node("span", `${new Date(e.at).toLocaleString()} · ${{ requested: "Shown", suppressed: "Quiet hours or snoozed", unsupported: "Notifications unavailable" }[e.delivery] || e.delivery}`, "meta")
    );
    row.append(head, node("p", e.body, "event-body"));
    container.append(row);
  }
}

function renderNetworkBudget(s) {
  value("limit", s.budget.limit ? s.budget.limit / 1e9 : "");
  value("day", s.budget.day || 1);

  const stats = $("budgetStats");
  if (stats) {
    stats.replaceChildren();
    for (const [label, amount] of [
      ["Recorded this cycle", bytes(s.budget.used)],
      ["Allowance", s.budget.limit ? bytes(s.budget.limit) : "Not set"],
      ["Projected for the cycle", s.budget.projected == null ? "Needs 24 hours of capture" : bytes(s.budget.projected)],
    ]) {
      const item = fact(label, amount);
      stats.append(item);
    }
  }

  const progressWrap = $("budgetProgressWrapper");
  if (progressWrap && s.budget.limit > 0) {
    progressWrap.replaceChildren();
    const pct = Math.min(100, Math.round((s.budget.used / s.budget.limit) * 100));
    const labelRow = node("div", null, "progress-label-row");
    labelRow.append(
      node("span", `${pct}% of the allowance used`),
      node("span", `${bytes(s.budget.used)} of ${bytes(s.budget.limit)}`)
    );
    const bar = node("div", null, "meter-bar");
    const fill = node("div", null, `meter-fill ${heat(pct)}`);
    fill.style.width = `${pct}%`;
    bar.append(fill);
    progressWrap.append(labelRow, bar);
  } else if (progressWrap) {
    progressWrap.replaceChildren();
  }

  if ($("budgetNote")) {
    $("budgetNote").textContent = `Billing cycle: ${new Date(s.budget.start).toLocaleDateString()} – ${new Date(s.budget.end).toLocaleDateString()}. Captured ${((s.budget.capturedMs || 0) / 3600000).toFixed(1)} hours this cycle. Recording gaps are excluded.`;
  }
}

function renderDiagnostics(s) {
  const diagContainer = $("diagnostics");
  if (!diagContainer) return;
  diagContainer.replaceChildren();

  const diag = s.diagnostics;
  const human = (text) => String(text ?? "unknown").replace(/_/g, " ");
  const sysInfo = node("p", `Storage: ${human(diag.storage)} · Network recording: ${human(diag.network.state)} (${diag.network.coverage})`, "fine mb-md");
  diagContainer.append(sysInfo);

  for (const p of diag.providers) {
    const row = node("div", null, "diagnostic-row");
    const info = node("div", null, "diag-info");
    info.append(
      node("strong", names[p.id] || p.id),
      node("span", ` · ${human(p.state)} · last successful reading ${p.last_success ? new Date(p.last_success).toLocaleString() : "never"}`, "fine")
    );
    const login = node("button", "Sign in", "btn btn-secondary btn-sm");
    login.type = "button";
    login.onclick = async () => {
      const r = await api.action("login", p.id);
      message(r, r?.message || "Sign-in opened in your browser.");
    };
    row.append(info, login);
    diagContainer.append(row);
  }
}

function render(s) {
  if (s.tokensUnchanged) s.tokens = state.tokens;
  state = s;
  const light = s.display.theme === "light" || (s.display.theme === "system" && !s.dark);
  document.body.classList.toggle("light", light);
  // "auto" only fits the panel; Insights keeps its normal size.
  const scale = typeof s.display.scale === "number" ? s.display.scale : 100;
  document.body.style.fontSize = `${14 * scale / 100}px`;

  const note = !s.readings_days ? "" : { overview: "Tokens cover the chosen period. ", usage: "Tool usage covers the chosen period. ", battery: "", alerts: "" }[activeTab];
  $("periodNote").hidden = !s.readings_days || note == null;
  $("periodNote").textContent = `${note}Plan readings, alerts and battery history are kept for a month, so the last ${s.readings_days} days are shown.`;

  renderHealthHero(s.health);
  renderMonths(s);
  switch (activeTab) {
    case "overview": renderSummary(s); renderQuotaMatrix(s); break;
    case "usage": renderHistory(s); break;
    case "burn": renderBurnAnalysis(s); break;
    case "tokens": {
      if (!s.tokensUnchanged) renderTokenIntelligence(s.tokens);
      const costs = `${s.comparison?.since ?? ""}|${s.comparison?.until ?? ""}|${s.comparison?.text ?? !!s.comparison_pending}`;
      if (!s.tokensUnchanged || costs !== shownCosts) renderCostDetails(s);
      shownCosts = costs;
      break;
    }
    case "sessions": renderSessionUsage(s); renderRecentSessions(s.recent_sessions); break;
    case "battery": renderBattery(s.battery); break;
    case "network": renderNetworkBudget(s); break;
    case "alerts": renderEvents(s.events); break;
    case "diagnostics": renderDiagnostics(s); break;
  }

  clearTimeout(render.timer);
  if ((s.comparison_pending || s.history_pending) && !document.hidden) render.timer = setTimeout(load, 2000);

  if ($("snoozeState")) {
    $("snoozeState").textContent = s.snooze_until > Date.now()
      ? `Alert notifications snoozed until ${new Date(s.snooze_until).toLocaleTimeString()}. Metrics are still actively recorded.`
      : "Alert notifications active.";
  }
}

// ---------------- CANVAS INTERACTION ----------------
function hideReading() {
  hoverPoint = null;
  $("chartCursor").hidden = $("chartTooltip").hidden = true;
}

function showReading(index) {
  const point = plot.points[index];
  if (!point || point === hoverPoint) return;
  hoverPoint = point;
  plot.index = index;
  const x = plot.xOf(point.t), y = plot.yOf(point.used);
  const cursor = $("chartCursor"), tooltip = $("chartTooltip");
  cursor.hidden = tooltip.hidden = false;
  cursor.style.transform = `translateX(${x}px)`;
  cursor.style.top = plot.top + "px";
  cursor.style.height = (plot.bottom - plot.top) + "px";
  cursor.style.setProperty("--point-y", (y - plot.top) + "px");
  tooltip.style.left = Math.max(4, Math.min(plot.displayWidth - 148, x - 72)) + "px";
  tooltip.style.top = (y < 66 ? y + 12 : y - 58) + "px";
  tooltip.replaceChildren(node("strong", shown(point.used) + "%"),
    " · " + clockTime.format(point.t), node("br"), shortDate.format(point.t));
}

function setupCanvasInteractions() {
  const canvas = $("trend");
  canvas.onmousemove = (e) => {
    if (!plot || !state) return;
    const x = e.clientX - canvas.getBoundingClientRect().left;
    const time = plot.from + (x - plot.left) / (plot.right - plot.left) * plot.span;
    showReading(ChartPoints.nearest(plot.points, time));
  };
  canvas.onmouseleave = canvas.onblur = hideReading;
  canvas.onkeydown = (e) => {
    if (!plot) return;
    if (e.key === "Escape") return hideReading();
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const last = plot.points.length - 1;
    const index = hoverPoint ? plot.index : last;
    showReading(e.key === "Home" ? 0 : e.key === "End" ? last
      : Math.min(last, Math.max(0, index + (e.key === "ArrowLeft" ? -1 : 1))));
  };
  new ResizeObserver(() => {
    if (plot && activeTab === "usage" && canvas.clientWidth && plot.displayWidth !== canvas.clientWidth)
      chart(canvas, plot.points);
  }).observe(canvas);
}

// ---------------- LOAD & EVENT BINDINGS ----------------
let requestId = 0;
async function load() {
  const id = ++requestId;
  const panel = $("tab-" + activeTab);
  if (!state) panel.setAttribute("aria-busy", "true");
  try {
    const s = await api.get(period(), activeTab, state?.tokenRevision || state?.battery?.revision);
    if (s && id === requestId) {
      panel.removeAttribute("aria-busy");
      document.body.classList.remove("refreshing-providers");
      render(s);
    }
  } catch {
    if (id === requestId) message({ error: "Could not refresh insights. Please try again." });
  }
}

api.onProviders(() => {
  state = null;
  tokenModel = "all";
  sessionPage = 0;
  $("sessionSearch").value = "";
  picked = "auto";
  document.body.classList.add("refreshing-providers");
  load();
});

setupTabs();
setupCanvasInteractions();

if ($("period")) $("period").onchange = () => { state = null; sessionPage = 0; plot = null; hideReading(); load(); };
if ($("model")) $("model").onchange = () => { picked = $("model").value; if (state) renderHistory(state); };
if ($("viewMode")) $("viewMode").onchange = () => { if (state) renderHistory(state); };

if ($("snooze")) {
  $("snooze").onchange = async () => {
    message(await api.action("snooze", Number($("snooze").value)), Number($("snooze").value) ? "Notifications snoozed." : "Notifications are on.");
    await load();
  };
}

if ($("budgetForm")) {
  $("budgetForm").onsubmit = async (e) => {
    e.preventDefault();
    message(await api.action("budget", {
      limit: Number($("limit").value) * 1e9,
      day: Number($("day").value),
    }), "Allowance saved.");
    await load();
  };
}

if ($("refresh")) $("refresh").onclick = async () => { message(await api.action("retry"), "Reading every plan meter…"); setTimeout(load, 4000); };
if ($("network")) $("network").onclick = () => api.action("network");
if ($("openSettings")) $("openSettings").onclick = () => api.action("settings");

if ($("csv")) $("csv").onclick = async () => message(await api.export("csv", period()), "CSV saved.");
if ($("toolsCsv")) $("toolsCsv").onclick = async () => message(await api.export("tools-csv", period()), "Tool history saved.");
if ($("json")) $("json").onclick = async () => message(await api.export("json", period()), "JSON saved.");
if ($("reportExport")) $("reportExport").onclick = async () => message(await api.export("report", period()), "Report saved.");
if ($("support")) $("support").onclick = async () => message(await api.export("diagnostics", period()), "Support report saved.");

setInterval(() => {
  if (!document.hidden && !document.querySelector("form:focus-within")) load();
}, 10000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });

function renderBattery(view) {
  const r = view?.latest;
  $("batterySummary").textContent = `${r?.percent != null ? Math.round(r.percent) + "% · " : ""}${BatteryModel.label(r)}${r ? " · Updated " + new Date(r.t).toLocaleString() : ""}${view?.error ? " · History could not be saved" : ""}`;
  if (view?.unchanged) return;
  drawBatteryChart($("batteryChart"), view?.points, $("batteryPoint"));
  const list = $("batterySessions");
  list.replaceChildren();
  if (!view?.sessions?.length) list.append(node("p", "No charge or discharge sessions observed yet.", "fine"));
  for (const s of view?.sessions || []) list.append(node("p", `${s.state === "charging" ? "Charging" : "Discharging"} · ${new Date(s.start).toLocaleString()} · ${new Date(s.end).toLocaleString()} · ${Math.round(s.from)}% · ${Math.round(s.to)}% · ${s.delta > 0 ? "+" : ""}${Math.round(s.delta)} pp · ${Math.round(s.duration / 60000)}m observed${s.partial ? " · Partial" : ""}`, "battery-session"));
}
$("batteryCsv").onclick = async () => message(await api.export("battery-csv", period()), "Battery CSV saved.");
$("batteryClear").onclick = async () => {
  if (!window.confirm("Clear battery history on this computer?")) return;
  message(await api.action("clear-battery"), "Battery history cleared."); await load();
};
const selectBattery = (tab) => { if (tab === "battery") document.querySelector('[data-tab="battery"]')?.click(); };
api.onTab(selectBattery);
if (new URLSearchParams(location.search).get("tab") === "battery") selectBattery("battery");
else load();

function renderSessionUsage(s) {
  const active = $("activeSessions");
  active.replaceChildren();
  for (const session of s.active_sessions || []) active.append(node("p", `${session.label || names[session.tool] || session.tool} · ${session.name || session.label || "Session"} · ${session.state || "Unknown"}`, "battery-session"));
  if (!active.children.length) active.append(node("p", "No running coding sessions.", "fine"));
  if (!s.tokensUnchanged) renderSessionPage(s.tokens);
}

function renderSessionPage(tokens) {
  const rows = $("sessionUsageRows");
  const sessions = tokens?.by_session || [];
  // A folder is found whichever slashes it is written with.
  const plain = (value) => value?.toLowerCase().replace(/\\/g, "/");
  const query = plain($("sessionSearch").value.trim());
  const order = $("sessionOrder").value;
  const filtered = query ? sessions.filter((s) =>
    [s.title, s.folder, s.cwd, s.provider, names[s.provider], s.id, ...s.models.map((m) => m.model)]
      .some((value) => plain(value)?.includes(query))) : sessions;
  // The scanner returns newest first. Keep its order intact for later searches.
  const sorted = order === "last" ? filtered : [...filtered].sort((a, b) =>
    b[order] - a[order] || b.last - a.last);
  sessionPage = Math.max(0, Math.min(sessionPage, Math.ceil(sorted.length / PAGE_SIZE) - 1));
  const start = sessionPage * PAGE_SIZE;
  const page = sorted.slice(start, start + PAGE_SIZE);
  $("sessionPrev").disabled = !start;
  $("sessionNext").disabled = start + page.length >= sorted.length;
  $("sessionRange").textContent = sorted.length
    ? `${start + 1}–${start + page.length} of ${sorted.length.toLocaleString()}` : "0 sessions";
  const when = (t) => Number.isFinite(t) ? sessionTime.format(t) : "—";
  const fragment = document.createDocumentFragment();
  for (const session of page) {
    const row = node("tr");
    const name = node("td");
    name.append(node("div", session.title || `Session ${String(session.id).slice(0, 8)}`, "session-title"));
    const where = node("div", [names[session.provider] || session.provider, session.folder,
      session.agents ? `+${session.agents} sub-agent${session.agents === 1 ? "" : "s"}` : null].filter(Boolean).join(" · "), "fine");
    if (session.cwd) where.title = session.cwd;
    name.append(where);
    const models = node("td");
    for (const m of session.models || []) models.append(node("div", `${m.model} · ${formatTokens(m.total)} · ${formatUsd(m)}`));
    const total = node("td", formatTokens(session.total));
    total.title = session.total.toLocaleString() + " tokens";
    const duration = node("td", when(session.first));
    if (session.first !== session.last) duration.append(node("div", "to " + when(session.last), "fine"));
    row.append(name, models, duration, total, node("td", formatUsd(session)));
    fragment.append(row);
  }
  if (!page.length) {
    const row = node("tr");
    const cell = node("td", !tokens ? "Could not read session usage. Try refreshing." :
      sessions.length ? "No matching sessions." : "No session usage recorded in this period.", "empty-cell");
    cell.colSpan = 5;
    row.append(cell);
    fragment.append(row);
  }
  rows.replaceChildren(fragment);
  const summary = $("sessionUsageSummary");
  const sm = tokens?.summary;
  summary.textContent = sessions.length && sm
    ? `Period total · ${plural(sessions.length, "session")} · ${plural(sm.total, "token")} · ${formatUsd(sm)} at API list prices` +
      (tokens.pricing?.checked ? ` (prices checked ${tokens.pricing.checked})` : "")
    : "";
}

function changeSessionPage(page) {
  sessionPage = page;
  if (activeTab === "sessions" && state) {
    renderSessionPage(state.tokens);
    $("sessionUsageRows").closest(".table-container").scrollTop = 0;
  }
}
$("sessionSearch").oninput = $("sessionOrder").onchange = () => changeSessionPage(0);
$("sessionPrev").onclick = () => changeSessionPage(sessionPage - 1);
$("sessionNext").onclick = () => changeSessionPage(sessionPage + 1);

function recentTime(iso) {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t).toLocaleString() : "—";
}

function renderRecentSessions(list) {
  const rows = $("recentSessionRows");
  if (!rows) return;
  rows.replaceChildren();
  for (const entry of list || []) {
    const row = node("tr");
    const action = node("td");
    if (entry.can_resume) {
      const resume = node("button", "Resume", "btn btn-secondary resume");
      resume.type = "button";
      resume.dataset.key = entry.key;
      resume.title = entry.godmode ? "Reopens in its folder and skips permissions, as before" : "Reopens in a terminal in its folder";
      resume.setAttribute("aria-label", `Resume ${entry.name || "session"} in ${entry.label || entry.tool}`);
      action.append(resume);
    } else {
      action.append(node("span", entry.reason || "Can't resume", "fine"));
    }
    const folder = node("td", entry.cwd || "—");
    if (entry.cwd) folder.title = entry.cwd;
    row.append(
      node("td", entry.label || names[entry.tool] || entry.tool),
      node("td", entry.name || "Session"),
      folder,
      node("td", recentTime(entry.last_active)),
      node("td", recentTime(entry.closed_at)),
      action,
    );
    rows.append(row);
  }
  if (!rows.children.length) {
    const row = node("tr"), cell = node("td", "No closed sessions recorded yet.", "empty-cell");
    cell.colSpan = 6;
    row.append(cell);
    rows.append(row);
  }
}

// One handler for the rebuilt buttons; the table is replaced on every refresh.
$("recentSessionRows").addEventListener("click", async (e) => {
  const button = e.target.closest("button.resume");
  if (!button || button.disabled) return;
  button.disabled = true;
  setTimeout(() => { button.disabled = false; }, 3000);
  const r = await api.action("resume", button.dataset.key);
  message(r, r?.message || "Opening a terminal…");
});
$("tokenModel").onchange = () => { tokenModel = $("tokenModel").value; if (state) renderTokenIntelligence(state.tokens); };
$("costsCsv").onclick = async () => message(await api.export("costs-csv", period(), "all"), "Cost breakdown saved.");
$("projectsCsv").onclick = async () => message(await api.export("projects-csv", period(), "all"), "Project costs saved.");
$("historyClear").onclick = async () => {
  if (!window.confirm("Clear the saved daily totals? Days whose logs the tools have already deleted cannot be restored.")) return;
  message(await api.action("clear-history"), "Saved history cleared. Days still in the tools' logs are read again.");
  state = null;
  if ($("period").value.includes("-")) $("period").value = "30";
  await load();
};
$("projectMore").onclick = () => { allProjects = !allProjects; if (state) renderCostDetails(state); };
for (const [id, format] of [["modelsCsv", "models-csv"], ["modelsDailyCsv", "models-daily-csv"], ["sessionsCsv", "sessions-csv"], ["modelsJson", "models-json"]]) {
  $(id).onclick = async () => message(await api.export(format, period(), tokenModel), "Export saved.");
}
