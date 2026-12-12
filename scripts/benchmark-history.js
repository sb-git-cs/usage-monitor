// node scripts/benchmark-history.js
// Synthetic 30-day histories. Measures in-memory work only, with disk saves disabled.
const { performance } = require("node:perf_hooks");
const { Insights } = require("../src/insights");
const { BatteryHistory } = require("../src/battery");

const now = Date.now();
const options = { file: "", now: () => now };
const insights = new Insights(options);
const battery = new BatteryHistory(options);
insights.save = () => {};

const quota = Array.from({ length: 8640 }, (_, i) => ({
  t: now - (8639 - i) * 300000, used: 34, cycle: "a", reset: "unknown",
}));
for (let i = 0; i < 16; i++) {
  insights.data.series[i] = { provider: "codex", points: quota.slice(), kind: "weekly", label: "W" };
}
battery.points = Array.from({ length: 43200 }, (_, i) => ({
  t: now - (43199 - i) * 60000, state: "discharging", percent: 50, present: true,
}));
const snapshot = { providers: [{ id: "codex", status: { state: "ok" },
  windows: [{ kind: "weekly", label: "W", used_pct: 34 }] }] };

function measure(label, iterations, run) {
  for (let i = 0; i < 6; i++) run();
  const timings = [];
  for (let trial = 0; trial < 5; trial++) {
    const start = performance.now();
    for (let i = 0; i < iterations; i++) run();
    timings.push((performance.now() - start) / iterations);
  }
  timings.sort((a, b) => a - b);
  console.log(label, timings[2].toFixed(4), "ms per call (median)");
}

measure("Unchanged quota poll", 30, () => insights.record(snapshot));
measure("One-hour battery view", 50, () => battery.view(1 / 24));
measure("Seven-day quota history", 20, () => insights.report(7));
