// A worker can exit between reports. Reuse unchanged large Claude/Codex
// transcripts across those launches. The index is disposable and separate
// from saved daily history. It contains only counts, hashed IDs, dates and
// the same folder / tool-provided title as the report.
const fs = require("node:fs");
const path = require("node:path");
const { PRICES_CHECKED } = require("./pricing");
const { enabledAt } = require("./provider-history");

const indexPath = (file) => file + ".index.sqlite";
const MAX_BYTES = 48 * 1024 * 1024;
const MAX_ENTRY = 4 * 1024 * 1024;
const MAX_AGE = 31 * 86400000;
const VERSION = "1/" + PRICES_CHECKED;
const numeric = (value) => Number.isFinite(value) && value >= 0;

function encode(data, provider, history) {
  const rows = [];
  for (const r of data.items) {
    if (!numeric(r.t) || !enabledAt(history, provider, r.t, true)) continue;
    rows.push([r.key, r.model, r.t, r.input, r.output, r.cache_read, r.cache_write, r.reasoning, r.cost]);
  }
  return Buffer.from(JSON.stringify([data.session, !!data.agent, data.meta.id, data.meta.cwd, data.meta.title, rows]));
}

function decode(payload, provider, stat) {
  const [session, agent, id, cwd, title, rows] = JSON.parse(Buffer.from(payload).toString("utf8"));
  if (typeof session !== "string" || typeof agent !== "boolean" || !Array.isArray(rows) ||
      ![id, cwd, title].every((s) => s == null || typeof s === "string")) return null;
  const items = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 9 || (row[0] != null && typeof row[0] !== "string") ||
        typeof row[1] !== "string" || !row.slice(2, 8).every(numeric) || !(row[8] === null || numeric(row[8]))) return null;
    const [key, model, t, input, output, cache_read, cache_write, reasoning, cost] = row;
    items.push({ provider, session, key, model, t, input, output, cache_read, cache_write, reasoning, cost });
  }
  return { session, agent, meta: { id, cwd, title }, items, sessions: new Map(), truncated: false,
    mtime: stat.mtimeMs, size: stat.size, stamp: null };
}

function createIndex({ file, history }) {
  if (!file || !history) return null;
  let db, get, put, broken = false, changed = false;
  function open() {
    if (db) return;
    const { DatabaseSync } = require("node:sqlite");
    const target = indexPath(file);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.closeSync(fs.openSync(target, "a", 0o600));
    db = new DatabaseSync(target);
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA synchronous=NORMAL; CREATE TABLE IF NOT EXISTS scans (id TEXT PRIMARY KEY, stamp TEXT, updated INTEGER, payload BLOB)");
    get = db.prepare("SELECT payload FROM scans WHERE id=? AND stamp=? AND length(payload)<=?");
    put = db.prepare("INSERT OR REPLACE INTO scans VALUES (?,?,?,?)");
  }
  function stamp(stat) {
    return [VERSION, stat.size, stat.mtimeMs, stat.ctimeMs].join("/");
  }
  return {
    read(id, provider, stat) {
      if (broken) return null;
      try {
        open();
        const hit = get.get(id, stamp(stat), MAX_ENTRY);
        return hit && decode(hit.payload, provider, stat);
      } catch { broken = true; return null; }
    },
    save(id, provider, stat, data) {
      if (broken || data.truncated || data.items.length > 60_000) return;
      try {
        const bytes = encode(data, provider, history);
        if (bytes.length > MAX_ENTRY) return;
        open();
        put.run(id, stamp(stat), Date.now(), bytes);
        changed = true;
      } catch { broken = true; }
    },
    close() {
      if (!db) return;
      try {
        if (!changed || broken) return;
        const oldest = Date.now() - MAX_AGE;
        let left = MAX_BYTES;
        const remove = db.prepare("DELETE FROM scans WHERE id=?");
        for (const row of db.prepare("SELECT id,updated,length(payload) AS size FROM scans ORDER BY updated DESC").all()) {
          if (row.updated < oldest || row.size > left) remove.run(row.id);
          else left -= row.size;
        }
      } catch { /* a cache error cannot invalidate the report */ }
      finally { db.close(); }
    },
  };
}

module.exports = { createIndex, indexPath };
