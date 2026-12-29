const count = (n) => Number.isSafeInteger(n) && n >= 0 ? n : 0;
const text = (value, max = 200) => typeof value === "string" && value.trim() ? value.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max) : null;
const modelName = (value, fallback) => text(value, 160) || fallback;
function timestamp(value) {
  const v = typeof value === "string" && /^\d+(\.\d+)?$/.test(value) ? Number(value) : value;
  if (typeof v === "string") return Date.parse(v);
  return typeof v === "number" && v > 0 ? (v < 1e11 ? v * 1000 : v) : NaN;
}

// Report buckets are disjoint except for reasoning, a subset of output.
function usage(input, output, read, write, reasoning) {
  return { input: count(input), output: count(output), cache_read: count(read), cache_write: count(write),
    reasoning: Math.min(count(output), count(reasoning)) };
}
function splitUsage(input, output, read, write, reasoning) {
  const cache_read = Math.min(count(input), count(read)), cache_write = Math.min(count(input) - cache_read, count(write));
  return usage(count(input) - cache_read - cache_write, output, cache_read, cache_write, reasoning);
}
const hasUsage = (u) => u && (u.input || u.output || u.cache_read || u.cache_write);
module.exports = { count, text, modelName, timestamp, usage, splitUsage, hasUsage };
