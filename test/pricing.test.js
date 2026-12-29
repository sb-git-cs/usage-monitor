const test = require("node:test");
const assert = require("node:assert/strict");
const { costOf, claudeKey } = require("../src/pricing");

const tokens = (fields) => ({ input: 0, cache_read: 0, cache_write: 0, cache_write_1h: 0, output: 0, ...fields });
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

test("current Astra and Sol use per-response short and long prices including cached context", () => {
  for (const model of ["gpt-6.2-astra", "gpt-6.3-astra", "openai/gpt-6.3-astra-2026-12-01"]) {
    const item = tokens({ input: 1000, cache_read: 270000, cache_write: 1000, output: 1000 });
    close(costOf("codex", model, item), (8000 + 108000 + 10000 + 40000) / 1e6);
    close(costOf("codex", model, { ...item, input: 1001 }), (16016 + 216000 + 20000 + 60000) / 1e6);
  }
  close(costOf("codex", "gpt-6.2-sol", tokens({ input: 1000, output: 1000, cache_read: 1000 })), 0.0121);
  close(costOf("codex", "gpt-6.2-sol", tokens({ input: 300000, output: 1000 })), 1.215);
});

test("the model maker sets rates regardless of which client recorded the tokens", () => {
  close(costOf("codex", "anthropic/claude-opus-5.5", tokens({ input: 1000 })), 0.004);
  close(costOf("claude", "openai/gpt-6.3-astra", tokens({ input: 1000 })), 0.008);
  close(costOf("codex", "xai/grok-4.7", tokens({ input: 1000, cache_read: 1000, output: 1000 })), 0.0085);
  close(costOf("gemini", "gemini-3.1-pro-preview", tokens({ input: 1000, cache_read: 200000, output: 1000 })), 0.102);
});

test("Claude costs use each cache write's lifetime, fast mode and US-only inference", () => {
  // Opus 5.5: $4 input, $5 5-minute write, $8 1-hour write, $0.20 cache read, $20 output per million.
  const item = tokens({ input: 1000, cache_read: 1_000_000, cache_write: 200_000, cache_write_1h: 150_000, output: 10_000 });
  close(costOf("claude", "opus-5-5", item), (1000 * 4 + 50_000 * 5 + 150_000 * 8 + 1_000_000 * 0.20 + 10_000 * 20) / 1e6);
  close(costOf("claude", "opus-5-5", item), 1.854);
  // Fast mode: $8 / $40, with the cache multipliers on top of the fast input price.
  close(costOf("claude", "opus-5-5", { ...item, speed: "fast" }), (1000 * 8 + 50_000 * 10 + 150_000 * 16 + 1_000_000 * 0.40 + 10_000 * 40) / 1e6);
  close(costOf("claude", "opus-5-5", { ...item, geo: "us" }), 1.854 * 1.1);
  // Fable 5.2 reads cache at 0.025x input.
  close(costOf("claude", "fable-5-2", tokens({ cache_read: 1_000_000, output: 1_000_000 })), 0.20 + 40);
  // Fast mode and US-only inference only change the models that have them.
  close(costOf("claude", "sonnet-4-5", tokens({ input: 1_000_000, speed: "fast", geo: "us" })), 3);
});

test("Opus 5.6 and Sonnet 5.6 are priced, fast mode and US-only inference included", () => {
  const item = tokens({ input: 1000, cache_read: 1_000_000, cache_write: 200_000, cache_write_1h: 150_000, output: 10_000 });
  close(costOf("claude", "opus-5-6", item), 1.854);
  close(costOf("claude", "claude-opus-5-6-20261201", { ...item, geo: "us" }), 1.854 * 1.1);
  close(costOf("claude", "opus-5-6", tokens({ input: 1_000_000, output: 1_000_000, speed: "fast" })), 48);
  close(costOf("claude", "sonnet-5-6", item), (1000 * 2 + 50_000 * 2.5 + 150_000 * 4 + 1_000_000 * 0.10 + 10_000 * 10) / 1e6);
  // Sonnet has no fast mode: the flag changes nothing.
  close(costOf("claude", "sonnet-5-6", { ...item, speed: "fast" }), costOf("claude", "sonnet-5-6", item));
});

test("Gemini and Grok use their long-prompt prices and the ones announced for 2027", () => {
  const dec = Date.UTC(2026, 11, 31, 23), jan = Date.UTC(2027, 0, 1);
  for (const model of ["gemini-3.6-flash", "gemini-3.8-flash"]) {
    close(costOf("gemini", model, tokens({ t: dec, input: 1000, cache_read: 1000, output: 1000 })), (750 + 75 + 3750) / 1e6);
    close(costOf("gemini", model, tokens({ t: jan, input: 1000, cache_read: 1000, output: 1000 })), (1500 + 150 + 7500) / 1e6);
  }
  close(costOf("gemini", "gemini-4-carbon", tokens({ input: 1_000_000, cache_read: 1_000_000, output: 1_000_000 })), 24.2);
  close(costOf("gemini", "gemini-4-neon", tokens({ input: 1_000_000, output: 1_000_000 })), 18);
  close(costOf("gemini", "gemini-4-helium", tokens({ input: 1_000_000, cache_read: 1_000_000, output: 1_000_000 })), 9.075);
  close(costOf("gemini", "gemini-3-flash-preview", tokens({ input: 1_000_000, cache_read: 1_000_000, output: 1_000_000 })), 3.55);
  // Gemini 3.1 Pro's higher price starts over 200,000 prompt tokens; Grok 4.7's at 200,000.
  close(costOf("gemini", "gemini-3.1-pro-preview", tokens({ input: 200_000 })), 0.4);
  close(costOf("gemini", "gemini-3.1-pro-preview", tokens({ input: 200_001 })), 200_001 * 4 / 1e6);
  close(costOf("codex", "xai/grok-4.7", tokens({ input: 199_999 })), 199_999 * 2 / 1e6);
  assert.equal(costOf("grok", "grok-4.7", { ...tokens({ input: 300_000 }), turns: 3 }), null);
  close(costOf("codex", "xai/grok-4.7", tokens({ input: 100_000, cache_read: 100_000, output: 1000 })), (400_000 + 100_000 + 12_000) / 1e6);
  assert.equal(costOf("gemini", "constructor", tokens({ input: 1 })), null);
});

test("Haiku 5.5 prompts over 100,000 tokens, cache included, pay the higher prices", () => {
  close(costOf("claude", "haiku-5-5", tokens({ input: 50_000, cache_read: 40_000, output: 1000 })), (50_000 * 0.10 + 40_000 * 0.01 + 1000 * 0.50) / 1e6);
  close(costOf("claude", "haiku-5-5", tokens({ input: 50_000, cache_read: 60_000, output: 1000 })), (50_000 * 0.50 + 60_000 * 0.05 + 1000 * 2.50) / 1e6);
});

test("OpenAI costs price cached and newly cached input, and prompts over 272K tokens at the long rates", () => {
  // gpt-6.1-sol: $2 input, $0.10 cached, $2.50 cache write, $10 output; over 272K: $4, $0.20, $5, $15.
  close(costOf("codex", "gpt-6.1-sol", tokens({ input: 10_000, cache_read: 80_000, cache_write: 10_000, output: 1000 })),
    (10_000 * 2 + 80_000 * 0.10 + 10_000 * 2.5 + 1000 * 10) / 1e6);
  close(costOf("codex", "gpt-6.1-sol", tokens({ input: 50_000, cache_read: 200_000, cache_write: 50_000, output: 1000 })),
    (50_000 * 4 + 200_000 * 0.20 + 50_000 * 5 + 1000 * 15) / 1e6);
  // A model without a cache-write price pays plain input for written tokens.
  close(costOf("codex", "gpt-5.1", tokens({ cache_write: 1_000_000 })), 1.25);
});

test("dated snapshots are priced as their model; unlisted models stay unpriced instead of guessed", () => {
  assert.equal(claudeKey("claude-sonnet-4-5-20250929"), "sonnet-4-5");
  close(costOf("claude", "sonnet-4-5-20250929", tokens({ input: 1_000_000 })), 3);
  assert.equal(costOf("claude", "claude-unknown", tokens({ input: 1 })), null);
  close(costOf("codex", "gpt-5.1-codex-max", tokens({ input: 1000 })), 0.00125);
  assert.equal(costOf("codex", "gpt-unlisted", tokens({ input: 1 })), null);
  assert.equal(costOf("codex", "constructor", tokens({ input: 1 })), null);
  assert.equal(costOf("gemini", "anything", tokens({ input: 1 })), null);
});
