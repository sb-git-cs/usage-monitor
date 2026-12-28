// node scripts/benchmark-polling.js [path-to-src]
// One minute of five-second polls with an empty PATH fixture, synthetic credentials and a
// loopback server. Count work instead of making the results depend on Internet latency.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const { load } = require("../test/helpers");

const root = path.resolve(process.argv[2] || "src");
const polls = 12;
const names = ["claude", "codex", "agy", "gemini", "grok", "cursor", "cursor-agent", "gh",
  "copilot", "devin", "kiro-cli", "amp", "opencode", "qwen", "kimi"];

async function polling() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "um-poll-"));
  const previousPath = process.env.PATH;
  const now = Date.now;
  let at = now(), probes = 0, requests = 0, probeMs = 0;
  try {
    Date.now = () => at;
    process.env.PATH = Array.from({ length: 24 }, (_, i) => path.join(dir, String(i))).join(path.delimiter);
    const paths = load(path.join(root, "paths.js"), {
      fs: { existsSync: (file) => { probes++; return fs.existsSync(file); } },
    });
    const gemini = load(path.join(root, "adapters/gemini.js"), {
      fs: { readFileSync: () => JSON.stringify({ token: { access_token: "synthetic" } }) },
      "../paths": { ...paths, cliOnPath: () => true, fileExists: () => true },
      "../wincred": { readGenericCredential: async () => null },
      "../http": {
        getJson: async () => ({ status: 200, json: { sub: "fixture" } }),
        postJson: async (url) => {
          requests++;
          if (url.endsWith("loadCodeAssist")) return { status: 200, json: { cloudaicompanionProject: "fixture" } };
          if (url.endsWith("retrieveUserQuotaSummary")) return { status: 200, json: {
            groups: [{ name: "Gemini", buckets: [{ window: "weekly", remainingFraction: 0.5 }] }],
          } };
          return { status: 200, json: { buckets: ["gemini-pro", "gemini-flash"].map((modelId) => ({
            modelId, remainingFraction: 0.75, resetTime: new Date(at + 3600000).toISOString(),
          })) } };
        },
      },
    });
    for (let poll = 0; poll < polls; poll++, at += 5000) {
      const start = performance.now();
      for (const name of names) assert.equal(paths.cliOnPath(name), false);
      probeMs += performance.now() - start;
      const result = await gemini.fetchUsage({});
      assert.deepEqual(result.windows.map((w) => w.used_pct), [50, 25]);
    }
    return { probes, probeMs: +probeMs.toFixed(2), geminiRequests: requests };
  } finally {
    Date.now = now;
    process.env.PATH = previousPath;
    fs.rmdirSync(dir);
  }
}

async function connections() {
  const { request } = require(path.join(root, "http.js"));
  const server = http.createServer((_req, res) => res.end("ok"));
  let count = 0;
  server.on("connection", () => count++);
  await new Promise((resolve, reject) => server.on("error", reject).listen(0, "127.0.0.1", resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/usage`;
    for (let i = 0; i < polls; i++) assert.equal((await request("GET", url)).text, "ok");
    return { loopbackRequests: polls, connections: count };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

// Measure when a ready meter can first appear while another provider is slow.
async function startup() {
  const { PROVIDERS } = require(path.join(root, "models.js"));
  const slowProviderMs = 1200;
  const mocks = { "./cache": { loadSnapshot: () => null, saveSnapshot: () => {} } };
  for (const { id } of PROVIDERS) {
    mocks[`./adapters/${id}`] = { fetchUsage: async () => {
      if (id === "gemini") await new Promise((resolve) => setTimeout(resolve, slowProviderMs));
      return { id, status: { state: "ok" }, windows: [{ used_pct: 20 }] };
    } };
  }
  const poller = load(path.join(root, "poller.js"), mocks);
  const start = performance.now();
  let firstMeterMs;
  const visible = (snapshot) => {
    if (snapshot.providers.some((p) => p.id === "claude" && p.windows[0]?.used_pct === 20)) {
      firstMeterMs ??= Math.round(performance.now() - start);
    }
  };
  const done = Promise.withResolvers();
  const poll = poller.start({}, done.resolve, visible);
  try {
    const snapshot = await done.promise;
    visible(snapshot);
    assert.ok(firstMeterMs != null && snapshot.providers.every((p) => p.status.state === "ok"));
    return { slowProviderMs, firstMeterMs };
  } finally {
    poll.stop();
  }
}

(async () => {
  console.log(JSON.stringify({ polls, ...await polling(), ...await connections(), ...await startup() }, null, 2));
})().catch((err) => { console.error(err); process.exitCode = 1; });
