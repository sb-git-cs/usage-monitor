// Additional local JSON/JSONL formats. Only use timestamped token counters.
// Message length, context size, credits and quota percentages are not usage.
const { count, text, modelName, timestamp, usage, splitUsage, hasUsage } = require("./token-usage");
const { fromFileUri } = require("./session-records");

const fields = {
  qwen: ['"usageMetadata"', '"sessionId"', '"cwd"'],
  kimi: ['"usage.record"', '"llm.request"', '"StatusUpdate"'],
  copilot: ['"session.start"', '"session.model_change"', '"session.usage_record"', '"session.shutdown"', '"assistant.usage"', '"outputTokens"'],
  kiro: ['"request_metadata"', '"token_usage"', '"usage"'],
};

function push(items, t, model, value, key) {
  if (!Number.isFinite(t) || !hasUsage(value)) return;
  items.push({ t, model: modelName(model, "Unknown model"), ...value, key: key || null });
}

function ampRows(data, meta) {
  meta.id = text(data.id);
  meta.cwd = text(fromFileUri(data.env?.initial?.trees?.[0]?.uri, process.platform), 1024);
  meta.title = text(data.title);
  const items = [], ledger = data.usageLedger?.events, seen = new Set();
  for (const event of Array.isArray(ledger) ? ledger : []) {
    const u = event?.tokens, t = timestamp(event?.timestamp);
    if (!u || !Number.isFinite(t)) continue;
    const tokens = usage(u.input, u.output, u.cacheReadInputTokens, u.cacheCreationInputTokens);
    if (!hasUsage(tokens)) continue;
    push(items, t, event.model, tokens);
    if (event.toMessageId != null) seen.add(event.toMessageId);
  }
  for (const msg of Array.isArray(data.messages) ? data.messages : []) {
    const u = msg?.usage;
    if (!u || msg.role !== "assistant" || seen.has(msg.messageId)) continue;
    if (items.length && Array.isArray(ledger) && ledger.length && (!seen.size || msg.messageId == null)) continue;
    push(items, timestamp(u.timestamp ?? msg.meta?.sentAt ?? msg.timestamp), u.model || msg.model,
      usage(u.inputTokens, u.outputTokens, u.cacheReadInputTokens, u.cacheCreationInputTokens));
  }
  return items;
}

function kiroRow(items, event, fallback) {
  const m = event?.request_metadata || event?.message?.request_metadata || event?.usage;
  if (!m) return;
  const u = m.token_usage || m.usage || m;
  const v = usage(u.input_tokens ?? u.uncached_input_tokens ?? u.inputTokenCount ?? u.inputTokens,
    u.output_tokens ?? u.outputTokenCount ?? u.outputTokens, u.cache_read_input_tokens ?? u.cache_read_tokens ?? u.cacheReadInputTokens,
    u.cache_write_input_tokens ?? u.cache_creation_input_tokens ?? u.cacheWriteInputTokens, u.reasoning_tokens);
  const t = timestamp(m.stream_end_timestamp_ms ?? m.request_start_timestamp_ms ?? event.timestamp ?? event.createdAt);
  push(items, t, m.model_id || event.modelId || event.model || fallback, v, m.request_id && "kiro:" + m.request_id);
}

function qwenRow(items, event, meta) {
  meta.id ||= text(event.sessionId);
  meta.cwd ||= text(event.cwd, 1024);
  const u = event.usageMetadata;
  if (event.type !== "assistant" || !u) return;
  const input = count(u.promptTokenCount), output = count(u.candidatesTokenCount), thinking = count(u.thoughtsTokenCount);
  // OpenAI-compatible responses include thinking in candidates, Gemini adds it.
  const included = u.totalTokenCount === input + output || (u.totalTokenCount === 0 && output);
  push(items, timestamp(event.timestamp), event.model || "qwen-unknown",
    splitUsage(input, output + (included ? 0 : thinking), u.cachedContentTokenCount, 0, thinking),
    event.uuid && "qwen:" + event.uuid);
}

function kimiRow(items, event, state) {
  if (event.type === "llm.request") state.model = text(event.model);
  if (event.type === "usage.record" && event.usageScope === "turn") {
    const u = event.usage;
    if (u) push(items, timestamp(event.time), event.model || state.model || "kimi-unknown",
      usage(u.inputOther, u.output, u.inputCacheRead, u.inputCacheCreation), event.id && "kimi:" + event.id);
  } else if (event.message?.type === "StatusUpdate") {
    const payload = event.message.payload, u = payload?.token_usage;
    if (u) push(state.legacy, timestamp(event.timestamp), event.model || payload.model || "kimi-unknown",
      usage(u.input_other, u.output, u.input_cache_read, u.input_cache_creation), payload.message_id && "kimi:" + payload.message_id);
  }
}

function copilotRow(items, e, meta, state) {
  const d = e.data || {}, t = timestamp(e.timestamp);
  if (e.type === "session.start") {
    meta.id = text(d.sessionId);
    meta.cwd = text(d.context?.cwd || d.context?.gitRoot, 1024);
    state.model = text(d.selectedModel);
  } else if (e.type === "session.model_change") state.model = text(d.newModel);
  else if (["session.usage_record", "assistant.usage", "assistant.message"].includes(e.type)) {
    const u = d.usage || d, key = u.serviceRequestId || e.id;
    const primary = e.type === "session.usage_record";
    push(primary ? items : state.legacy, t, u.model || d.model || state.model,
      splitUsage(u.inputTokens, u.outputTokens, u.cacheReadTokens, u.cacheWriteTokens, u.reasoningTokens), key && "copilot:" + key);
  } else if (e.type === "session.shutdown") {
    // Older clients emit only cumulative counters at each shutdown. Subtract
    // the previous observation per model before applying any date filters.
    for (const [name, entry] of Object.entries(d.modelMetrics || {})) {
      const u = entry?.usage;
      if (!u || !Number.isFinite(t)) continue;
      const old = state.last.get(name);
      const reset = !old || count(u.inputTokens) < count(old.inputTokens) || count(u.outputTokens) < count(old.outputTokens);
      const delta = (field) => Math.max(0, count(u[field]) - (reset ? 0 : count(old[field])));
      state.last.set(name, u);
      push(state.totals, t, name === "auto" ? state.model : name,
        splitUsage(delta("inputTokens"), delta("outputTokens"), delta("cacheReadTokens"), delta("cacheWriteTokens"), delta("reasoningTokens")));
    }
  }
}

async function eventRows(kind, lines, meta) {
  const items = [], state = { legacy: [], totals: [], last: new Map() };
  for await (const line of lines) {
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (!e || typeof e !== "object") continue;
    if (kind === "qwen") qwenRow(items, e, meta);
    if (kind === "kimi") kimiRow(items, e, state);
    if (kind === "copilot") copilotRow(items, e, meta, state);
    if (kind === "kiro") kiroRow(items, e, meta.model);
  }
  if (kind === "copilot" && !items.length && !state.legacy.length) return state.totals;
  return items.length ? items : state.legacy;
}

module.exports = { fields, eventRows, ampRows, kiroRow };
