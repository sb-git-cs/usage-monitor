// Grok Build 2.0 (the "unified" channel) runs its sessions in an agent host built on Cursor's.
// ~/.grok/agent-host/sessions/<id>/ holds meta.json (title, folder, times), the model and effort
// last chosen (grok-session-model, grok-session-effort) and the conversation in session.sqlite:
// cursorDiskKV rows "agentKv:blob:<sha256>" carrying the same agent.v1 blobs Cursor Agent writes.
// Grok 1.x sessions under ~/.grok/sessions stay where they are; a 1.x session opened in 2.0 is
// imported under the same id, so readers of both stores keep the host's copy of an id.
const fs = require("node:fs");
const path = require("node:path");

const ID_RE = /^[0-9A-Za-z][0-9A-Za-z_-]{0,127}$/;
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}$/;
const EFFORT_RE = /^[a-z][a-z_-]{0,19}$/;
const META_MAX = 256 * 1024;

function hostSessionsRoot(grokDir) {
  return path.join(grokDir, "agent-host", "sessions");
}

function hostSessionIds(grokDir) {
  try {
    return fs.readdirSync(hostSessionsRoot(grokDir)).filter((id) => ID_RE.test(id));
  } catch {
    return [];
  }
}

// The session's folder, or null when it has no meta.json (not a 2.0 session).
function hostSessionDir(grokDir, id) {
  if (!ID_RE.test(String(id || ""))) return null;
  const dir = path.join(hostSessionsRoot(grokDir), id);
  try {
    return fs.statSync(path.join(dir, "meta.json")).isFile() ? dir : null;
  } catch {
    return null;
  }
}

const positive = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

// meta.json: { schemaVersion, sessionId, origin, createdAtMs, updatedAtMs?, title?, isArchived,
// workspacePaths?, latestRootBlobIdHex }.
function parseHostMeta(text, id) {
  const m = JSON.parse(text);
  if (!m || typeof m !== "object" || Array.isArray(m)) return null;
  if (typeof m.sessionId === "string" && id && m.sessionId !== id) return null;
  const paths = Array.isArray(m.workspacePaths) ? m.workspacePaths.filter((p) => typeof p === "string" && p) : [];
  return {
    id: typeof m.sessionId === "string" && ID_RE.test(m.sessionId) ? m.sessionId : id,
    title: typeof m.title === "string" ? m.title : "",
    cwd: paths[0] || "",
    created: positive(m.createdAtMs),
    updated: positive(m.updatedAtMs),
    archived: m.isArchived === true,
  };
}

function readHostMeta(dir) {
  try {
    const file = path.join(dir, "meta.json");
    if (fs.statSync(file).size > META_MAX) return null;
    return parseHostMeta(fs.readFileSync(file, "utf8"), path.basename(dir));
  } catch {
    return null;
  }
}

function firstLines(file, max = 256) {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(max);
    const n = fs.readSync(fd, buf, 0, max, 0);
    return buf.subarray(0, n).toString("utf8").split(/\r?\n/).map((s) => s.trim());
  } finally {
    fs.closeSync(fd);
  }
}

// The model the session runs and its reasoning effort: grok-session-effort holds "model\neffort",
// grok-session-model the model alone.
function readHostModel(dir) {
  let model = null;
  let effort = null;
  try {
    const [m, e] = firstLines(path.join(dir, "grok-session-effort"));
    if (MODEL_RE.test(m || "")) model = m;
    if (EFFORT_RE.test(e || "")) effort = e;
  } catch {
    /* not chosen yet */
  }
  if (!model) {
    try {
      const [m] = firstLines(path.join(dir, "grok-session-model"));
      if (MODEL_RE.test(m || "")) model = m;
    } catch {
      /* not chosen yet */
    }
  }
  return model ? { model, effort } : null;
}

module.exports = { hostSessionsRoot, hostSessionIds, hostSessionDir, parseHostMeta, readHostMeta, readHostModel };
