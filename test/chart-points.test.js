const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const window = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../src/ui/chart-points.js"), "utf8"), { window });
const { nearest, forPlot } = window.ChartPoints;

test("chart inspection finds the nearest real sample with ties going to the earlier one", () => {
  const points = [0, 3, 9, 100].map((t) => ({ t }));
  assert.equal(nearest([], 100), -1);
  for (let t = -10; t <= 110; t++) {
    const distances = points.map((p) => Math.abs(p.t - t));
    assert.equal(nearest(points, t), distances.indexOf(Math.min(...distances)));
  }
});

test("dense charts retain endpoints, short peaks and troughs in chronological order", () => {
  const points = [10, 11, 100, 0, 18, 19, 21, 1, 80, 50, 53, 54].map((percent, t) => ({ t, percent }));
  const visible = forPlot(points, (p) => p.t / 6, "percent", 2);
  assert.deepEqual(Array.from(visible, (p) => p.t), [0, 2, 3, 5, 6, 7, 8, 11]);
  assert.equal(nearest(points, 4), 4, "a visually redundant reading is still inspectable");
  assert.equal(forPlot(points, (p) => p.t, "percent", 50), points);
});
