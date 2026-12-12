// electron scripts/benchmark-insights.js [path to a src directory]
// Render synthetic data in a hidden window. No providers, real sessions or IPC scans.
const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("node:path");
const profile = path.resolve(__dirname, "../.qa/benchmark-profile");
app.setPath("userData", profile);
app.disableHardwareAcceleration();

function measureDisplay() {
  const now = Date.now();
  function measure(label, repeats, work) {
    const times = [];
    for (let i = 0; i <= repeats; i++) {
      const start = performance.now();
      work(i);
      // Include style and layout, exclude compositor and IPC time.
      document.body.getBoundingClientRect();
      if (i) times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    return [label, +times[Math.floor(times.length / 2)].toFixed(3)];
  }
  const show = (tab) => {
    activeTab = tab;
    for (const panel of document.querySelectorAll(".tab-panel")) panel.classList.toggle("active", panel.id === "tab-" + tab);
  };
  const sessions = Array.from({ length: 1000 }, (_, i) => ({
    id: String(i), provider: "codex", title: "Session " + i, folder: "project-" + (i % 20),
    first: now - i * 60000 - 900000, last: now - i * 60000, total: 15000 + i,
    cost: 0.21, priced: true, models: [{ model: "Example", total: 15000 + i, cost: 0.21, priced: true }],
  }));
  show("sessions");
  const table = measure("sessionsMs", 5, (i) => {
    sessions[0].total = 15000 + i;
    renderSessionUsage({ tokens: { by_session: sessions } });
  });
  const visibleRows = document.querySelectorAll("#sessionUsageRows tr").length;
  show("usage");
  const points = Array.from({ length: 8640 }, (_, i) => ({
    t: now - (8639 - i) * 300000, used: (i % 300) / 3, cycle: String(Math.floor(i / 300)),
  }));
  const trend = document.getElementById("trend");
  state = { series: [{ points, label: "Weekly", id: "trend", provider: "codex" }] };
  renderHistory(state);
  const rect = trend.getBoundingClientRect();
  const hover = measure("history120MovesMs", 5, () => {
    for (let i = 0; i < 120; i++) trend.dispatchEvent(new MouseEvent("mousemove", {
      clientX: rect.left + rect.width * i / 120, clientY: rect.top + 70,
    }));
  });
  trend.dispatchEvent(new MouseEvent("mouseleave"));
  show("battery");
  const battery = { points: Array.from({ length: 43200 }, (_, i) => ({
    t: now - (43199 - i) * 60000, percent: 100 - Math.floor(i / 432), state: "discharging", present: true,
  })) };
  const graph = measure("batteryMs", 5, () => renderBattery(battery));
  return { ...Object.fromEntries([table, hover, graph]), visibleRows };
}

app.whenReady().then(async () => {
  const src = path.resolve(process.argv[2] || "src");
  ipcMain.handle("insights:get", () => ({ display: {}, series: [], events: [] }));
  const win = new BrowserWindow({ show: false, width: 1100, height: 800, webPreferences: {
    preload: path.join(src, "insights-preload.js"), sandbox: true, contextIsolation: true, offscreen: true,
  } });
  await win.loadFile(path.join(src, "ui/insights.html"));
  console.log(JSON.stringify(await win.webContents.executeJavaScript(
    "load().then(" + measureDisplay.toString() + ")"
  )));
  win.destroy();
  app.quit();
}).catch((err) => { console.error(err); app.exit(1); });
