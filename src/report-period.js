const DAY = 86400000;

// The picker offers a rolling 24 hours and longer periods in local calendar days.
// The panel also requests a rolling hour of battery data.
function periodStart(now, days) {
  if (days <= 1) return now - days * DAY;
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - days + 1).getTime();
}

// The same stretch one period earlier. It ends at the same time of day, so a day still in progress
// is compared with the same part of a day.
function previousPeriod(now, days) {
  const back = (t) => {
    if (days <= 1) return t - days * DAY;
    const d = new Date(t);
    d.setDate(d.getDate() - days);
    return d.getTime();
  };
  return { since: back(periodStart(now, days)), until: back(now) };
}

const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
// The local days of a period read from saved daily totals, as day keys: a number of days ending
// today, or a month ("2026-11"). compared is the part of it that previous is set against: a period
// that includes today is compared without it, so an unfinished day is never set against a full one.
// For the current month previous is the same days of the month before.
function savedRange(period, now) {
  const today = new Date(now), y = today.getFullYear(), m = today.getMonth(), d = today.getDate();
  const span = (from, to) => ({ from: dayKey(from), to: dayKey(to) });
  if (typeof period === "number") {
    const first = new Date(y, m, d - period + 1);
    return { ...span(first, today), compared: span(first, new Date(y, m, d - 1)),
      previous: span(new Date(y, m, d - 2 * period + 1), new Date(y, m, d - period - 1)) };
  }
  const year = Number(period.slice(0, 4)), month = Number(period.slice(5)) - 1;
  const first = new Date(year, month, 1), before = new Date(year, month, 0);
  if (year !== y || month !== m) {
    const all = span(first, new Date(year, month + 1, 0));
    return { ...all, compared: all, previous: span(new Date(year, month - 1, 1), before) };
  }
  const finished = Math.min(d - 1, before.getDate());
  return { ...span(first, today), compared: finished ? span(first, new Date(year, month, finished)) : null,
    previous: finished ? span(new Date(year, month - 1, 1), new Date(year, month - 1, finished)) : null };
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

module.exports = { periodStart, previousPeriod, savedRange, dayKey, firstAt };
