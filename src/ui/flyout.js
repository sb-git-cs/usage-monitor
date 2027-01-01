const body = document.getElementById("body");
const root = document.getElementById("root");
const dockBtn = document.getElementById("dock");
const updated = document.getElementById("updated");
document.getElementById("insights").addEventListener("click", () => window.usage.openInsights());
document.getElementById("files").addEventListener("click", (e) => {
  e.stopPropagation();
  window.usage.openFiles();
});
let display = { order: [], hidden: [] };
let enabled = {};
const details = document.getElementById("planDetails");
details.addEventListener("click", () => {
  const open = root.classList.toggle("show-details");
  details.setAttribute("aria-expanded", String(open));
  details.textContent = open ? "Less detail" : "Details";
  scheduleFit();
});
function applyDisplay(prefs) {
  enabled = prefs.providers_enabled || {};
  display = prefs.display || { order: [], hidden: [] };
  root.classList.toggle("light", display.theme === "light" || (display.theme === "system" && !prefs.dark));
  root.classList.toggle("compact", !!display.compact);
  scheduleFit();
}
document.getElementById("settings").addEventListener("click", (e) => {
  e.stopPropagation();
  window.usage.openSettings();
});
document.getElementById("refresh").addEventListener("click", (e) => {
  e.stopPropagation();
  refreshingSince = Date.now();
  renderUpdated();
  window.usage.refresh();
});
document.getElementById("network").addEventListener("click", (e) => {
  e.stopPropagation();
  window.usage.openNetwork();
});
document.getElementById("close").addEventListener("click", (e) => {
  e.stopPropagation();
  window.usage.hideFlyout();
});
dockBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  window.usage.toggleFlyoutDock();
});

function applyFlyoutState(state) {
  if (!state) return;
  // Taskbar snapping only exists on Windows.
  dockBtn.hidden = state.canDock === false;
  dockBtn.classList.toggle("active", !!state.docked);
  dockBtn.setAttribute("aria-pressed", state.docked ? "true" : "false");
  dockBtn.title = state.docked ? "Keep panel open: on (click to hide it when focus leaves)" : "Keep panel open";
  root.classList.toggle("docked", !!state.docked);
}


window.usage.onFlyoutState(applyFlyoutState);
window.usage.getFlyoutState().then(applyFlyoutState);

// ---- fit to the screen's height ------------------------------------------------------
// Main sizes the window to the work area's height and to the width asked for here. The panel is
// laid out 620 CSS px wide and zoomed, so its natural height does not depend on the zoom.

const PANEL_WIDTH = 620;
const DENSE = ["fit-dense-1", "fit-dense-2", "fit-dense-3"];
let fitFrame = 0;
let fitting = false;
let lastWidth = 0;
let pendingWidth = 0; // a width asked of main that the window has not taken yet
let pendingTimer = 0;
let widthCap = 0; // the width a display too narrow gave instead of the one asked for
let lastHeight = 0;

function scheduleFit() {
  if (fitFrame) return;
  fitFrame = requestAnimationFrame(() => {
    fitFrame = 0;
    fit();
  });
}

// Layout px of the panel that do not fit its height.
function overflow() {
  return root.scrollHeight - root.clientHeight;
}

function sizeRoot(zoom, width, height) {
  root.style.zoom = String(zoom);
  root.style.width = root.style.maxWidth = `${width}px`;
  root.style.height = height ? `${height}px` : "auto";
}

// Free space above the footer beyond the usual gap, in the panel's CSS px. Rects are viewport px,
// so they are divided by the rendered scale.
function slack() {
  const last = [...root.children].filter((el) => el !== updateBar && el.getClientRects().length).at(-1);
  if (!last) return 0;
  const box = root.getBoundingClientRect();
  const scale = box.height / root.offsetHeight || 1;
  const style = getComputedStyle(root);
  const end = updateBar.hidden ? box.bottom - parseFloat(style.paddingBottom) * scale
    : updateBar.getBoundingClientRect().top - parseFloat(style.rowGap) * scale;
  return (end - last.getBoundingClientRect().bottom) / scale;
}

// Spare height shows two more recent sessions, then a taller battery chart. The second density step
// hides both; when it left room, a shorter chart comes back rather than a gap above the footer.
function useSlack() {
  if (root.classList.contains(DENSE[1])) {
    const room = Math.floor(slack());
    if (room < 50 || batteryCard.hidden || !batteryPoints?.length) return;
    root.classList.add("fit-chart");
    drawChart(Math.min(74, room - 6));
    if (overflow() > 0) {
      root.classList.remove("fit-chart");
      drawChart(0);
    }
    return;
  }
  if (recentRowsEl.children.length > RECENT_ROWS && slack() >= 48) {
    recentCount = RECENT_ROWS + 2;
    showRecent();
    if (overflow() > 0) {
      recentCount = RECENT_ROWS;
      showRecent();
    }
  }
  const room = Math.floor(slack());
  if (room < 1 || batteryCard.hidden || !batteryPoints?.length) return;
  drawChart(Math.min(190, 74 + room));
  root.classList.add("fit-grow");
  if (overflow() > 0) {
    drawChart(0);
    root.classList.remove("fit-grow");
  }
}

function fit() {
  if (fitting) return;
  fitting = true;
  try {
    // A text size chosen in Settings is kept; anything else fits the panel to the screen.
    const user = [100, 115, 130].includes(display.scale) ? display.scale : "auto";
    let zoom = user === "auto" ? 1 : user / 100;
    // Measuring resets the scroll position; a scrolling panel gets it back.
    const scrolled = root.scrollTop;
    root.classList.remove(...DENSE, "fit-scroll", "fit-grow", "fit-chart");
    recentCount = RECENT_ROWS;
    showRecent(false);
    if (chartHeight) drawChart(0);
    root.style.minWidth = "0";
    root.style.maxHeight = "none";
    if (user === "auto") {
      // Measured at the width the panel has once main applies the width asked for below.
      root.classList.remove("narrow");
      sizeRoot(1, PANEL_WIDTH, 0);
      const natural = root.scrollHeight;
      // A display too narrow for the width asked for gives less: past that zoom the panel would fold to one column.
      // The cap stays, or the next fit would ask for the full width again and the panel would keep resizing.
      if (lastWidth && !pendingWidth && window.innerWidth < lastWidth - 1) widthCap = window.innerWidth;
      const clamped = widthCap ? Math.max(0.85, Math.floor(widthCap / PANEL_WIDTH * 20 + 1e-6) / 20) : Infinity;
      zoom = natural > 0 ? Math.min(1.3, clamped, Math.max(0.85, Math.floor(window.innerHeight / natural * 20 + 1e-6) / 20)) : 1;
    }
    const width = window.innerWidth / zoom;
    sizeRoot(zoom, width, window.innerHeight / zoom);
    root.classList.toggle("narrow", width < 580);
    for (const step of DENSE) {
      if (overflow() <= 0) break;
      root.classList.add(step);
    }
    if (overflow() > 0) root.classList.add("fit-scroll");
    else if (!recentExpanded) useSlack();
    showRecent();
    // Showing every recent session never changes the zoom; the panel scrolls instead.
    if (recentExpanded && overflow() > 0) root.classList.add("fit-scroll");
    root.scrollTop = root.classList.contains("fit-scroll") ? scrolled : 0;
    const request = Math.ceil(PANEL_WIDTH * zoom);
    if (request !== lastWidth) {
      lastWidth = request;
      // Until the window has taken the new width (or had half a second to), its width says nothing.
      pendingWidth = request;
      clearTimeout(pendingTimer);
      // A window still narrower then was given less than asked for, and the next fit caps the zoom to it.
      pendingTimer = setTimeout(() => {
        pendingWidth = 0;
        scheduleFit();
      }, 500);
      window.usage.resizeFlyout(window.innerHeight, request);
    }
  } finally {
    fitting = false;
  }
}
window.addEventListener("resize", () => {
  // Only the width asked for ends the wait: main also moves and heightens the panel on its own,
  // and a resize from that, before the new width lands, would read as a display too narrow.
  if (Math.abs(window.innerWidth - pendingWidth) <= 1) pendingWidth = 0;
  // A new height is a new screen or work area, whose width is tried afresh.
  if (window.innerHeight !== lastHeight) {
    lastHeight = window.innerHeight;
    widthCap = 0;
  }
  scheduleFit();
});
document.fonts.ready.then(scheduleFit);

// Newest successful reading among the shown providers, for the header.
let freshest = null;
let refreshingSince = 0;
// A short message from an account switch, shown in the header in place of the freshness line.
let notice = { text: "", until: 0 };
function showNotice(text) {
  notice = { text: String(text || ""), until: Date.now() + 8000 };
  renderUpdated();
}

function renderUpdated() {
  const refreshing = refreshingSince > 0 && Date.now() - refreshingSince < 15000;
  const refresh = document.getElementById("refresh");
  if (refresh.disabled !== refreshing) {
    refresh.disabled = refreshing;
    refresh.setAttribute("aria-busy", String(refreshing));
  }
  updated.classList.remove("warn");
  if (notice.text && Date.now() < notice.until) {
    updated.textContent = notice.text;
    delete updated.dataset.time;
    updated.title = notice.text;
    return;
  }
  // Until the next snapshot arrives, at most 15 s.
  if (refreshing) {
    updated.textContent = "Refreshing…";
    return;
  }
  if (!freshest) {
    delete updated.dataset.time;
    updated.removeAttribute("title");
    updated.textContent = window.__last ? "No current readings" : "Waiting for readings…";
    return;
  }
  const age = Date.now() - freshest;
  const text = `Updated ${formatAgo(freshest)}`;
  if (updated.textContent !== text) updated.textContent = text;
  if (updated.dataset.time !== String(freshest)) {
    updated.dataset.time = String(freshest);
    updated.title = new Date(freshest).toLocaleString();
  }
  updated.classList.toggle("warn", age > 30 * 60000);
}

function names(list) {
  const shown = list.slice(0, 2).join(", ");
  return list.length > 2 ? `${shown} +${list.length - 2}` : shown;
}

// A reading that arrives while an account menu is open waits until it closes, so the open
// menu is not replaced under the pointer.
let pendingSnapshot = null;
const ACCOUNT_TOOLS = UsageModels.PROVIDERS.map((p) => p.id);

function accountMenu(p) {
  if (!ACCOUNT_TOOLS.includes(p.id)) return "";
  const picks = Array.isArray(p.accounts) ? p.accounts : [];
  if (!picks.length && !p.account) return "";
  const active = picks.find((a) => a.active);
  const options = picks.map((a) => `<option value="${escapeHtml(a.id)}"${a.active ? " selected" : ""}>${escapeHtml(a.label)}</option>`);
  if (!active && p.account) options.push(`<option value="" selected>${escapeHtml(p.account)}</option>`);
  options.push(`<option value="__add">Add account…</option>`);
  return `<div class="p-account"><select class="account-pick" data-tool="${escapeHtml(p.id)}" aria-label="${escapeHtml(p.display_name)} account" title="Switch the ${escapeHtml(p.display_name)} account">${options.join("")}</select></div>`;
}

async function pickAccount(select) {
  const tool = select.dataset.tool;
  const value = select.value;
  const current = [...select.options].find((o) => o.defaultSelected);
  if (current) select.value = current.value;
  // "" is the sign-in already in use when it has no saved copy: nothing to switch to.
  if (value === "" || (current && value === current.value)) return;
  const result = await window.usage.switchAccount(tool, value === "__add" ? null : value);
  // The next reading shows the account now in use; it is held while the menu has focus.
  select.blur();
  if (!result) return;
  showNotice(result.message || result.error || "");
}

// A plan's credits line. Banked resets (Codex) list when each one expires, soonest first; one
// that has expired since the last reading is left out.
const BANKED_SHOWN = 5;
function creditsHtml(w) {
  const now = Date.now();
  const banked = (Array.isArray(w.banked) ? w.banked : []).filter((b) => b && Date.parse(b.expires_at) > now);
  if (!banked.length) return `<div class="credits">${escapeHtml(w.label)}</div>`;
  const titles = [...new Set(banked.map((b) => b.title || ""))];
  const shared = titles.length === 1 && titles[0] ? titles[0] : "";
  const rows = banked.slice(0, BANKED_SHOWN).map((b) => {
    const granted = formatWhen(b.granted_at);
    const tip = `${b.title || "Banked reset"} · expires ${formatWhen(b.expires_at)}${granted ? ` · granted ${granted}` : ""}`;
    const what = shared ? "" : `${b.title || "Banked reset"} · `;
    return `<li title="${escapeHtml(tip)}"><span class="banked-when">${escapeHtml(`${what}Expires ${formatDay(b.expires_at, now)}`)}</span><span class="banked-left">${escapeHtml(timeLeft(b.expires_at, now))}</span></li>`;
  });
  if (banked.length > BANKED_SHOWN) rows.push(`<li class="banked-more">+${banked.length - BANKED_SHOWN} more</li>`);
  return `<div class="credits banked"><div class="banked-head">${escapeHtml(w.label)}${shared ? ` <span class="banked-title">· ${escapeHtml(shared)}</span>` : ""}</div><ul class="banked-list">${rows.join("")}</ul></div>`;
}

// When the plan renews or ends. A cancelled plan also says that it has to be renewed.
function renewalHtml(p) {
  const r = renewalNote(p);
  if (!r) return "";
  return `<div class="renewal${r.tone ? ` ${r.tone}` : ""}" title="${escapeHtml(r.title)}"><div class="renewal-line"><span class="renewal-when">${escapeHtml(r.text)}</span>${r.left ? `<span class="renewal-left">${escapeHtml(r.left)}</span>` : ""}</div>${r.note ? `<div class="renewal-note">${escapeHtml(r.note)}</div>` : ""}</div>`;
}

// The plan badge's tooltip says when a paid plan's renewal is not known.
function planTitle(p) {
  if (!p.plan) return "";
  return p.renewal || /^free$/i.test(p.plan) || p.id === "x_subscription" ? p.plan : `${p.plan} · renewal date not reported`;
}

// A chip opens the same panel as the tray and points to the matching card.
let highlightedCard = null;
let highlightTimer;
window.usage.onFocusCard((id) => {
  requestAnimationFrame(() => {
    const target = id === "sessions" ? document.getElementById("sessions")
      : [...body.querySelectorAll(".provider")].find((card) => card.dataset.id === id);
    if (!target || target.hidden) return;
    clearTimeout(highlightTimer);
    root.querySelector(".from-chip")?.classList.remove("from-chip");
    highlightedCard = id;
    target.classList.add("from-chip");
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "nearest" });
    highlightTimer = setTimeout(() => {
      highlightedCard = null;
      root.querySelector(".from-chip")?.classList.remove("from-chip");
    }, 2200);
  });
});

let lastCards = "";
function render(snapshot) {
  const picker = document.activeElement;
  if (picker?.classList?.contains("account-pick") && enabled[picker.dataset.tool] !== false) {
    pendingSnapshot = snapshot;
    return;
  }
  pendingSnapshot = null;
  const focused = document.activeElement?.dataset.id;
  // Hidden providers have no card, so they are left out of the overview too.
  const visible = (snapshot.providers || []).filter((p) => p.id === "x_subscription"
    ? !["grok", "cursor"].every((id) => (display.hidden || []).includes(id)) : !(display.hidden || []).includes(p.id))
    .sort((a, b) => (display.order || []).indexOf(a.id === "x_subscription" ? "grok" : a.id) - (display.order || []).indexOf(b.id === "x_subscription" ? "grok" : b.id));
  details.hidden = !visible.length;
  const overview = UsageOverview.summarize(visible, alertThreshold);
  if (display.riskFirst && overview.attention) {
    const risk = new Set(overview.atRisk);
    visible.sort((a, b) => Number(risk.has(b.display_name)) - Number(risk.has(a.display_name)));
  }
  document.getElementById("overviewReporting").textContent = `${overview.reporting} of ${visible.length}`;
  document.getElementById("overviewReportingSub").textContent = !visible.length ? "No plans shown"
    : overview.unavailable ? `${overview.unavailable} not current` : "All current";
  const attention = document.getElementById("overviewAttention");
  attention.textContent = overview.attention ? `${overview.attention} at risk` : overview.reporting ? "None" : "No current data";
  attention.classList.toggle("at-risk", overview.attention > 0);
  attention.parentElement.classList.toggle("needs-action", overview.attention > 0);
  attention.classList.toggle("calm", !overview.attention && overview.reporting > 0);
  document.getElementById("overviewAttentionSub").title = overview.atRisk.join(", ");
  document.getElementById("overviewAttentionSub").textContent = overview.attention ? names(overview.atRisk)
    : overview.reporting ? `All below ${alertThreshold}%` : "";
  const coverage = document.getElementById("overviewCoverage");
  coverage.textContent = overview.unavailable ? `${overview.unavailable} unavailable or cached` : visible.length ? `Alert at ${alertThreshold}%` : "";
  coverage.classList.toggle("warn", overview.unavailable > 0);
  const reset = document.getElementById("overviewReset");
  reset.dataset.reset = overview.nextReset ? new Date(overview.nextReset.at).toISOString() : "";
  reset.textContent = overview.nextReset ? formatEta(reset.dataset.reset) : "Not reported";
  reset.title = overview.nextReset ? formatWhen(reset.dataset.reset) : "No current reset time reported";
  document.getElementById("overviewResetSub").textContent = overview.nextReset ? `${overview.nextReset.provider} · ${overview.nextReset.label}` : "";
  freshest = visible.reduce((best, p) => {
    const t = p.status?.state === "ok" ? Date.parse(p.fetched_at) : NaN;
    return Number.isFinite(t) && (!best || t > best) ? t : best;
  }, null) || (overview.reporting ? lastSnapshotAt : null);
  refreshingSince = 0;
  renderUpdated();
  const parts = [];
  if (!visible.length) {
    parts.push((snapshot.providers || []).length
      ? `<div class="empty-card">All plans are hidden. Choose which to show in Settings → Appearance.</div>`
      : UsageModels.PROVIDERS.every((p) => enabled[p.id] === false)
        ? '<div class="empty-card">All plan meters are off. Enable a tool in Settings → Providers.</div>'
        : '<div class="empty-card">No plan meters yet. Install a selected tool and sign in to see its usage.</div>');
  }
  for (const p of visible) {
    const hint = statusText(p);
    const state = p.status?.state;
    const stale = state === "stale";
    const age = stale && Number.isFinite(p.status.age_secs) ? ` · saved ${formatAgo(Date.now() - p.status.age_secs * 1000)}` : "";
    const priority = state === "ok" && overview.atRisk.includes(p.display_name);
    parts.push(`<section class="provider accent-${escapeHtml(p.id)}${priority ? " at-risk" : ""}${stale ? " cached" : ""}" data-id="${escapeHtml(p.id)}" role="button" tabindex="0" aria-label="Open ${escapeHtml(p.display_name)} usage page" title="Open the ${escapeHtml(p.display_name)} usage page">
      <div class="p-head"><span class="p-name"><span class="tool-symbol">${mark(p.id)}</span><span>${escapeHtml(p.display_name)}</span></span><span class="p-meta"><span class="p-plan" title="${escapeHtml(planTitle(p))}">${escapeHtml(p.plan || "")}</span>${stale ? `<span class="pill warn" title="The last reading failed; showing saved readings${escapeHtml(age)}">stale</span>` : ""}</span></div>`);
    const fetched = Date.parse(p.fetched_at);
    if (Number.isFinite(fetched) && (stale || state === "ok")) {
      parts.push(`<div class="read-time${stale || Date.now() - fetched >= 120000 ? " delayed" : ""}">${stale ? "Saved" : "Updated"} ${formatAgo(fetched)}</div>`);
    }
    const menu = accountMenu(p);
    if (menu) parts.push(menu);
    else if (p.account) parts.push(`<div class="p-account">${escapeHtml(p.account)}</div>`);
    if (hint && !(p.windows && p.windows.length)) {
      const tone = state === "fetch_failed" ? "bad" : state === "logged_out" || state === "not_installed" ? "warn" : "";
      parts.push(`<div class="status-line ${tone}">${escapeHtml(hint)}</div>`);
    } else {
      const extras = [];
      parts.push(`<div class="metrics">`);
      for (const w of p.windows || []) {
        if (w.kind === "credits" && w.used_pct == null) {
          extras.push(creditsHtml(w));
          continue;
        }
        const alert = alerting(w) ? " alert" : "";
        const pct = formatUsed(w);
        const width = Number.isFinite(w.used_pct) ? Math.max(0, Math.min(100, w.used_pct)) : 0;
        const color = alerting(w) ? "red" : "green";
        const when = formatWhen(w.resets_at);
        parts.push(`<div class="row${alert}${width === 100 ? " exhausted" : ""}">
          <span class="row-label" title="${escapeHtml(flyoutLabel(w))}">${escapeHtml(flyoutLabel(w))}</span>
          <div class="meter" role="progressbar" aria-label="${escapeHtml(flyoutLabel(w))} usage" aria-valuemin="0" aria-valuemax="100" ${Number.isFinite(w.used_pct) ? `aria-valuenow="${width}" aria-valuetext="${escapeHtml(pct)} used"` : 'aria-valuetext="Usage unavailable"'}><div class="fill ${color}" data-width="${width}"></div></div>
          <span class="pct">${pct}</span>
          <span class="eta" data-reset="${escapeHtml(w.resets_at || "")}"${when ? ` title="Resets ${escapeHtml(when)}"` : ""}>${formatEta(w.resets_at)}</span>
        </div>`);
        if (state === "ok" && Date.parse(w.forecast_at) > Date.now() && Number.isFinite(w.used_pct)) {
          const pace = Number.isFinite(w.burn_per_hour) ? ` (+${w.burn_per_hour}%/h)` : "";
          extras.push(`<div class="forecast" title="Projected from the recent pace; the window resets ${escapeHtml(when || "later")}">${escapeHtml(flyoutLabel(w))} reaches 100% around ${escapeHtml(formatClock(w.forecast_at))} at this pace${escapeHtml(pace)}</div>`);
        }
      }
      parts.push(`</div>`);
      if (hint) extras.unshift(`<div class="hint">${escapeHtml(hint)}${stale ? " · showing saved readings" : ""}</div>`);
      extras.forEach((html) => parts.push(html));
    }
    parts.push(renewalHtml(p));
    parts.push("</section>");
  }
  const html = parts.join("");
  if (html === lastCards) return;
  lastCards = html;
  body.innerHTML = html;
  body.querySelectorAll(".fill[data-width]").forEach((el) => {
    el.style.width = `${Number(el.dataset.width) || 0}%`;
  });
  body.querySelectorAll(".provider").forEach((el) => {
    if (el.dataset.id === highlightedCard) el.classList.add("from-chip");
    el.addEventListener("click", () => window.usage.openUsage(el.dataset.id));
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        el.click();
      }
    });
    if (el.dataset.id === focused) el.focus({ preventScroll: true });
  });
  body.querySelectorAll(".account-pick").forEach((select) => {
    // The menu sits on a card that opens the usage page; its clicks and keys stay on the menu.
    for (const type of ["click", "pointerdown", "mousedown", "keydown", "keyup"]) select.addEventListener(type, (e) => e.stopPropagation());
    select.addEventListener("change", () => pickAccount(select));
    for (const type of ["blur", "focusout"]) {
      select.addEventListener(type, () => {
        if (pendingSnapshot) render(pendingSnapshot);
      });
    }
  });
  scheduleFit();
}

// "This computer" heads the network and battery cards while either is shown.
function syncSystemCaption() {
  document.getElementById("systemCaption").hidden = netCard.hidden && document.getElementById("batteryCard").hidden;
}

// ---- network card ---------------------------------------------------------------

const netCard = document.getElementById("net");
const NET_IDLE = {
  setup_required: "Setup needed",
  disabled: "Recording off",
  not_running: "Helper not running",
  error: "Not recording",
  starting: "Starting…",
};

function setNetText(id, text) {
  const node = document.getElementById(id);
  if (node.textContent !== text) node.textContent = text;
}

function renderNet(summary) {
  const wasHidden = netCard.hidden;
  if (!summary) {
    if (!wasHidden) {
      netCard.hidden = true;
      syncSystemCaption();
      scheduleFit();
    }
    return;
  }
  netCard.hidden = false;
  syncSystemCaption();
  const running = summary.state === "running";
  setNetText("netRx", running ? NetFormat.formatRate(summary.rx_rate) : "—");
  setNetText("netTx", running ? NetFormat.formatRate(summary.tx_rate) : "—");
  setNetText("netHour", summary.hour ? `↓ ${NetFormat.formatBytes(summary.hour.rx)} ↑ ${NetFormat.formatBytes(summary.hour.tx)}` : "—");
  setNetText("netState", running ? "Open monitor ›" : `${NET_IDLE[summary.state] || "Not recording"} · Open ›`);
  let top;
  if (!running) top = summary.message || "Open the monitor to start recording network usage.";
  else if (!summary.top.length) top = "No app is using the network right now.";
  else top = `Now: ${summary.top.map((a) => `${a.name} ${NetFormat.formatRateShort(a.rx_rate + a.tx_rate)}`).join(" · ")}`;
  setNetText("netTop", top);
  if (wasHidden) scheduleFit();
}

netCard.addEventListener("click", (e) => {
  e.stopPropagation();
  window.usage.openNetwork();
});
netCard.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    netCard.click();
  }
});
window.usage.onNet(renderNet);

// ---- coding sessions -------------------------------------------------------------

const sessionCard = document.getElementById("sessions");
const autoResume = document.getElementById("autoResume");
const TOOL_NAMES = { claude: "Claude Code", codex: "Codex", grok: "Grok Build", gemini: "Gemini", cursor: "Cursor Agent", copilot: "Copilot CLI",
  windsurf: "Devin CLI", kiro: "Kiro CLI", amp: "Amp", opencode: "OpenCode", qwen: "Qwen Code", kimi: "Kimi Code" };

// [text, element carrying a countdown]
function sessionLine(s) {
  if (s.state === "working") return ["Working", null];
  // Claude Code and Codex say when they wait for input; the other CLIs only that they are open.
  if (s.state === "running") return ["Running", null];
  if (s.state !== "limited") return ["Waiting for you", null];
  const reset = Date.parse(s.resets_at);
  if (!Number.isFinite(reset)) return [s.resume === "scheduled" ? "Limit reached · reset time not reported" : "Limit reached", null];
  switch (s.resume) {
    case "scheduled": return ["Limit reached · resumes in", s.resume_at];
    case "retrying": return ["Limit reset · resuming", null];
    case "pending": return ["Limit reset · meters still full", null];
    case "sent": return ["Resumed", null];
    case "failed": return ["Limit reset · couldn't type into the terminal", null];
    default: return reset > Date.now() ? ["Limit reached · resets in", s.resets_at] : ["Limit reset · type continue to resume", null];
  }
}

// ---- recently closed sessions ----

const sessionEmpty = document.getElementById("sessionEmpty");
const recentWrap = document.getElementById("recentWrap");
const recentRowsEl = document.getElementById("recentRows");
const recentMore = document.getElementById("recentMore");
const RECENT_ROWS = 3;
// Rows shown while collapsed: 3, or 5 when the fit pass finds room for them.
let recentCount = RECENT_ROWS;
let recentExpanded = false;
let recentHtml = "";
// Keys resumed in the last 3 s: their buttons stay disabled across re-renders.
const resuming = new Set();

function folderName(cwd) {
  return String(cwd || "").split(/[\\/]/).filter(Boolean).pop() || "";
}

// The model as a muted pill, the same one the godmode tag uses; the full id is its tooltip.
let showModel = true;
let lastSessionsView = null;
function modelPill(model) {
  return showModel && model ? `<span class="pill muted model" title="${escapeHtml(model)}">${escapeHtml(shortModel(model))}</span>` : "";
}

function recentRow(r, i) {
  const label = r.label || TOOL_NAMES[r.tool] || r.tool;
  const closed = Date.parse(r.closed_at);
  const when = Number.isFinite(closed) ? new Date(closed).toLocaleString() : "";
  const title = `${label} · ${r.cwd || ""} · closed ${when}${r.godmode ? " · skips permissions" : ""}${showModel && r.model ? ` · ${r.model}` : ""}`;
  const action = r.can_resume
    ? `<button class="text-btn resume" type="button" data-key="${escapeHtml(r.key)}" aria-label="${escapeHtml(`Resume ${r.name} in ${label}`)}"${resuming.has(r.key) ? " disabled" : ""}>Resume</button>`
    : `<span class="session-note">${escapeHtml(r.reason || "can't resume")}</span>`;
  // The pill says the resumed session gets its skip-permissions flag again.
  return `<div class="session-row recent accent-${escapeHtml(r.tool)}${i >= 2 ? " recent-extra" : ""}" title="${escapeHtml(title)}">
      ${sessionCells(r, r.godmode ? `<span class="pill muted">godmode</span>` : "")}
      <span class="session-state">${escapeHtml(folderName(r.cwd))}</span>
      <span class="session-when">${escapeHtml(formatAgo(closed))}</span>
      <span class="session-files">${filesButton(r)}</span>
      <span class="session-action">${action}</span>
    </div>`;
}

// The cells every row starts with, running or recent: the tool's mark, the name and the model.
function sessionCells(s, tag = "") {
  return `<span class="session-who">${mark(s.tool)}</span>
      <span class="session-name"><span class="session-title">${escapeHtml(s.name)}</span>${tag}</span>
      <span class="session-tag">${modelPill(s.model)}</span>`;
}

// The small "3 files" button on a session row; it opens the Session files window at that session.
function filesButton(s) {
  const n = Number(s.files) || 0;
  if (n <= 0) return "";
  return `<button class="text-btn files-btn" type="button" data-files-key="${escapeHtml(s.key)}" aria-label="${escapeHtml(`Show the ${n} ${n === 1 ? "file" : "files"} from ${s.name}`)}">${n} ${n === 1 ? "file" : "files"}</button>`;
}

function filesButtonFor(parent, key) {
  return [...parent.querySelectorAll("button.files-btn")].find((b) => b.dataset.filesKey === key);
}

function resumeButton(key) {
  return [...recentRowsEl.querySelectorAll("button.resume")].find((b) => b.dataset.key === key);
}

function renderRecent(recent) {
  recentWrap.hidden = !recent.length;
  const html = recent.map(recentRow).join("");
  if (html === recentHtml) return;
  // A periodic update keeps keyboard focus on the Resume button it was on.
  const at = recentRowsEl.contains(document.activeElement) ? document.activeElement : null;
  const focusedFiles = at && at.dataset.filesKey;
  const focused = at && at.dataset.key;
  recentHtml = html;
  recentRowsEl.innerHTML = html;
  showRecent();
  if (focusedFiles) filesButtonFor(recentRowsEl, focusedFiles)?.focus({ preventScroll: true });
  else if (focused) resumeButton(focused)?.focus({ preventScroll: true });
}

function showRecent(expand = recentExpanded) {
  const rows = [...recentRowsEl.children];
  const limit = expand ? rows.length : recentCount;
  rows.forEach((row, i) => { row.hidden = i >= limit; });
  recentWrap.classList.toggle("expanded", expand);
  const visible = root.classList.contains("fit-dense-2") ? Math.min(limit, 2) : limit;
  recentMore.hidden = !expand && rows.length <= visible;
  recentMore.textContent = expand ? "Show fewer" : `Show all (${rows.length})`;
  recentMore.setAttribute("aria-expanded", String(expand));
}

async function resumeRecent(button) {
  const key = button.dataset.key;
  if (resuming.has(key)) return;
  resuming.add(key);
  button.disabled = true;
  setTimeout(() => {
    resuming.delete(key);
    const again = resumeButton(key);
    if (again) again.disabled = false;
  }, 3000);
  let reply;
  try {
    reply = await window.usage.resumeSession(key);
  } catch {
    reply = { error: "Couldn't open a terminal." };
  }
  showNotice(reply?.message || reply?.error || "");
}

recentRowsEl.addEventListener("click", (e) => {
  const button = e.target.closest("button.resume");
  if (!button) return;
  e.stopPropagation();
  resumeRecent(button);
});
function openFilesFrom(e) {
  const button = e.target.closest("button.files-btn");
  if (!button) return;
  e.stopPropagation();
  window.usage.openFiles(button.dataset.filesKey);
}
recentRowsEl.addEventListener("click", openFilesFrom);
document.getElementById("sessionRows").addEventListener("click", openFilesFrom);
document.getElementById("sessionFiles").addEventListener("click", (e) => {
  e.stopPropagation();
  window.usage.openFiles();
});
recentMore.addEventListener("click", (e) => {
  e.stopPropagation();
  recentExpanded = !recentExpanded;
  showRecent();
  scheduleFit();
});

function renderSessions(view) {
  lastSessionsView = view;
  const list = (view && view.sessions) || [];
  const recent = view && Array.isArray(view.recent) ? view.recent : [];
  const wasHidden = sessionCard.hidden;
  sessionCard.hidden = !list.length && !recent.length;
  if (sessionCard.hidden) {
    if (!wasHidden) scheduleFit();
    return;
  }
  const stopped = list.filter((s) => s.state === "limited").length;
  const count = document.getElementById("sessionCount");
  count.textContent = list.length ? `${list.length} running` : "";
  if (stopped) {
    const limit = document.createElement("span");
    limit.className = "at-limit";
    limit.textContent = ` · ${stopped} at limit`;
    count.append(limit);
  }
  document.getElementById("autoResumeRow").hidden = !view.can_resume;
  autoResume.checked = !!view.auto_resume;
  document.getElementById("autoResumeRow").title = 'Type "continue" into the terminal where a usage limit stopped a session, once the limit resets. Only while that terminal is open, still shows the limit message, and the session is idle.';
  const rowsEl = document.getElementById("sessionRows");
  const focusedFiles = rowsEl.contains(document.activeElement) ? document.activeElement.dataset.filesKey : null;
  rowsEl.innerHTML = list.map((s) => {
    const [text, at] = sessionLine(s);
    // "running" is a CLI that is open without saying whether it works or waits; anything else waits for the user.
    const tone = s.state === "limited" ? (s.resume === "failed" ? " alert" : " limited") : s.state === "working" ? " working" : s.state === "running" ? "" : " waiting";
    return `<div class="session-row${tone} accent-${escapeHtml(s.tool)}" title="${escapeHtml(`${s.label || TOOL_NAMES[s.tool] || s.tool} · ${s.cwd}${showModel && s.model ? ` · ${s.model}` : ""}`)}">
      ${sessionCells(s)}
      <span class="session-state">${escapeHtml(text)}</span>
      ${at ? `<span class="session-when eta" data-reset="${escapeHtml(at)}">${formatEta(at)}</span>` : `<span class="session-when"></span>`}
      <span class="session-files">${filesButton(s)}</span>
      <span class="session-action"></span>
    </div>`;
  }).join("");
  if (focusedFiles) filesButtonFor(rowsEl, focusedFiles)?.focus({ preventScroll: true });
  sessionEmpty.hidden = list.length > 0;
  renderRecent(recent);
  scheduleFit();
}

autoResume.addEventListener("change", (e) => {
  e.stopPropagation();
  window.usage.setAutoResume(autoResume.checked);
});
window.usage.onSessions(renderSessions);
window.usage.getSessions().then(renderSessions, () => {});

// ---- version and automatic updates -------------------------------------------------

const updateBar = document.getElementById("update");
const updateStatus = document.getElementById("updateStatus");
const updateBtn = document.getElementById("updateAction");

// [text, tone, action button]
function updateLine(u) {
  const v = u.latest || "the update";
  // Installer and Git copies install updates; the others can only offer the download.
  const installs = u.kind === "installer" || u.kind === "git";
  const automatic = !u.auto ? "" : installs ? " · updates install automatically" : " · checks for updates automatically";
  switch (u.status) {
    case "checking": return ["Checking for updates…", "busy", null];
    case "up-to-date": return [`Up to date${automatic}`, "good", "Check now"];
    case "downloading": return [`Downloading ${v}… ${Number(u.progress) || 0}%`, "busy", null];
    case "ready": return [u.auto ? `${v} is ready · installs and restarts shortly` : `${v} is ready · installs when Usage Monitor quits`, "busy", u.auto ? null : "Install now"];
    case "installing": return [`Installing ${v} · restarting…`, "busy", null];
    case "available": return [`${v} is available · this copy can't update itself`, "warn", "Download"];
    case "skipped": return [u.message || "Not updated", "warn", "Check now"];
    case "error": return ["Couldn't check for updates", "warn", "Retry"];
    case "off": return ["Automatic updates are off", "", "Check now"];
    default: return [!u.auto ? "Automatic updates are off" : installs ? "Updates install automatically" : "Checks for updates automatically", u.auto ? "good" : "", "Check now"];
  }
}

function renderUpdate(u) {
  if (!u || !u.current) {
    if (!updateBar.hidden) {
      updateBar.hidden = true;
      scheduleFit();
    }
    return;
  }
  const wasHidden = updateBar.hidden;
  updateBar.hidden = false;
  const [text, tone, action] = updateLine(u);
  setNetText("updateVersion", `v${u.current}${u.build ? ` · ${u.build}` : ""}`);
  if (updateStatus.textContent !== text) updateStatus.textContent = text;
  updateStatus.className = `update-status ${tone}`.trim();
  const checked = u.checked_at ? ` Last checked ${new Date(u.checked_at).toLocaleString()}.` : "";
  updateStatus.title = `${u.message || text}.${checked}`.replace(/\.\./g, ".");
  updateBtn.hidden = !action;
  if (action && updateBtn.textContent !== action) updateBtn.textContent = action;
  if (wasHidden) scheduleFit();
}

updateBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  window.usage.updateAction();
});
window.usage.onUpdate(renderUpdate);
window.usage.getUpdate().then(renderUpdate, () => {});

document.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  window.usage.openTrayMenu();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") window.usage.hideFlyout();
});

// ---- phone pairing -------------------------------------------------------------------

const pairCard = document.getElementById("pairCard");
const pairBtn = document.getElementById("pair");
let pairTimer = null;

function renderPairing(phone) {
  const pairing = phone && phone.pairing;
  pairBtn.classList.toggle("active", !!pairing);
  pairBtn.setAttribute("aria-pressed", pairing ? "true" : "false");
  if (!pairing) {
    clearInterval(pairTimer);
    const img = document.getElementById("pairQr");
    if (img) img.remove();
    if (!pairCard.hidden) {
      pairCard.hidden = true;
      scheduleFit();
    }
    return;
  }
  const wasHidden = pairCard.hidden;
  pairCard.hidden = false;
  let img = document.getElementById("pairQr");
  if (!img) {
    img = document.createElement("img");
    img.id = "pairQr";
    img.alt = "Pairing QR code";
    img.width = 176;
    img.height = 176;
    pairCard.insertBefore(img, pairCard.firstChild);
  }
  if (img.dataset.link !== pairing.link) {
    img.src = pairing.qr || "";
    img.dataset.link = pairing.link;
  }
  img.hidden = !pairing.qr;
  document.getElementById("pairCode").textContent = pairing.code;
  const where = phone.addresses && phone.addresses.length
    ? phone.addresses.map((a) => `${a}:${phone.port}`).join("   ")
    : "No network address found";
  document.getElementById("pairAddress").textContent = where;
  const state = document.getElementById("pairState");
  state.textContent = phone.error || (phone.listening ? "" : "Starting…");
  state.hidden = !state.textContent;
  const tick = () => {
    const left = Math.max(0, pairing.expires_at - Date.now());
    document.getElementById("pairExpires").textContent = left
      ? `Works for ${Math.ceil(left / 60000)} more minute${left > 60000 ? "s" : ""}, for one phone.`
      : "This code has expired. Click Pair again for a new one.";
  };
  clearInterval(pairTimer);
  tick();
  pairTimer = setInterval(tick, 5000);
  if (wasHidden) {
    scheduleFit();
    pairCard.scrollIntoView({ block: "nearest" });
  }
}

pairBtn.addEventListener("click", async (e) => {
  e.stopPropagation();
  // A second click withdraws the code, like Cancel.
  renderPairing(await (pairBtn.classList.contains("active") ? window.usage.cancelPair() : window.usage.pairPhone()));
});
document.getElementById("pairCancel").addEventListener("click", async (e) => {
  e.stopPropagation();
  renderPairing(await window.usage.cancelPair());
});
window.usage.onPairing(renderPairing);
window.usage.getPairing().then(renderPairing, () => {});
window.usage.onPrefs((prefs) => {
  if (!prefs) return;
  setAlertThreshold(prefs.alert_threshold);
  applyDisplay(prefs);
  applyShowModel(prefs);
  if (window.__last) render(window.__last);
});
window.usage.getPrefs().then((prefs) => {
  if (!prefs) return;
  setAlertThreshold(prefs.alert_threshold);
  applyDisplay(prefs);
  applyShowModel(prefs);
  if (window.__last) render(window.__last);
}, () => {});
function applyShowModel(prefs) {
  const next = prefs.show_session_model !== false;
  if (next === showModel) return;
  showModel = next;
  if (lastSessionsView) renderSessions(lastSessionsView);
}
let lastSnapshotAt = null;
window.usage.onSnapshot((s) => {
  window.__last = s;
  lastSnapshotAt = Date.now();
  render(s);
});
setInterval(() => {
  // A reading held back while an account menu was open is applied once the menu is closed.
  if (pendingSnapshot && !document.activeElement?.classList?.contains("account-pick")) {
    render(pendingSnapshot);
    return;
  }
  if (!window.__last) return;
  const next = applyLocalResets(window.__last);
  if (next.changed) {
    window.__last = next.snapshot;
    render(window.__last);
    return;
  }
  document.querySelectorAll("[data-reset]").forEach((el) => {
    const text = formatEta(el.dataset.reset) || (el.id === "overviewReset" ? "Not reported" : "");
    if (el.textContent !== text) el.textContent = text;
  });
  renderUpdated();
}, 1000);

const batteryCard = document.getElementById("batteryCard");
let batteryPoints = null;
// Height the fit pass gave the chart, in CSS px; 0 is its natural height.
let chartHeight = 0;

function drawChart(height) {
  chartHeight = height;
  const el = document.getElementById("batterySpark");
  if (height) el.style.setProperty("--chart-h", `${height}px`);
  else el.style.removeProperty("--chart-h");
  drawBatteryChart(el, batteryPoints, null, true, height ? { height } : {});
}

function renderBattery(view = {}) {
  const r = view.latest;
  batteryCard.hidden = r?.present === false;
  syncSystemCaption();
  document.getElementById("batteryLevel").textContent = `Battery${r?.percent != null ? ` · ${Math.round(r.percent)}%` : ""}`;
  document.getElementById("batteryStatus").textContent = BatteryModel.label(r);
  document.getElementById("batteryUpdated").textContent = r ? `Last reading ${new Date(r.t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "Waiting for this computer's battery";
  batteryCard.classList.toggle("low", r?.state === "discharging" && r.percent <= 20);
  batteryCard.classList.toggle("critical", r?.state === "discharging" && r.percent <= 10);
  batteryPoints = view.points;
  drawChart(chartHeight);
  scheduleFit();
}
window.usage.onBattery(renderBattery);
window.usage.getBattery().then(renderBattery, () => renderBattery());
window.usage.onFocusBattery(() => document.getElementById("batteryCard").focus());
document.getElementById("batteryHistory").onclick = () => window.usage.openInsights("battery");
