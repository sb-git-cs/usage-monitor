// Shared by the usage and battery charts. Keep the full timeline for inspection.
(function () {
  function nearest(points, t) {
    if (!points.length) return -1;
    let lo = 0, hi = points.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (points[mid].t < t) lo = mid + 1;
      else hi = mid;
    }
    return lo > 0 && t - points[lo - 1].t <= points[lo].t - t ? lo - 1 : lo;
  }

  // Reduce only the painted line. Retain both ends and both extremes of each
  // horizontal pixel in time order, so a brief peak or reset stays visible.
  function forPlot(points, x, field, width) {
    if (points.length <= width * 2) return points;
    const out = [];
    for (let i = 0; i < points.length;) {
      const col = Math.floor(x(points[i]));
      let low = i, high = i, j = i + 1;
      while (j < points.length && Math.floor(x(points[j])) === col) {
        if (points[j][field] < points[low][field]) low = j;
        if (points[j][field] > points[high][field]) high = j;
        j++;
      }
      out.push(points[i]);
      const a = Math.min(low, high), b = Math.max(low, high);
      if (a > i && a < j - 1) out.push(points[a]);
      if (b !== a && b > i && b < j - 1) out.push(points[b]);
      if (j - i > 1) out.push(points[j - 1]);
      i = j;
    }
    return out;
  }

  window.ChartPoints = { nearest, forPlot };
})();
