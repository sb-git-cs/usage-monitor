const DAY = 86400000;

// The picker offers a rolling 24 hours and longer periods in local calendar days.
// The panel also requests a rolling hour of battery data.
function periodStart(now, days) {
  if (days <= 1) return now - days * DAY;
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - days + 1).getTime();
}

// Histories are chronological. Avoid walking weeks of points to fetch the last hour.
function firstAt(points, time) {
  let lo = 0, hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (points[mid].t < time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

module.exports = { periodStart, firstAt };
