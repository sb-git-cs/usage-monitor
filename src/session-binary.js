const { pathToFileURL } = require("node:url");

// Read-only, and nothing made beside the database: one in WAL mode whose -wal holds no frames is
// opened immutable, which creates no -wal or -shm; one whose -wal holds frames is opened plainly,
// so the rows still in the -wal are seen.
function openDb(file, wal) {
  const { DatabaseSync } = require("node:sqlite");
  return new DatabaseSync(wal ? file : `${pathToFileURL(file).href}?immutable=1`, { readOnly: true });
}

// A protobuf message with more fields than this is not one of the records read here.
const PB_FIELDS = 4096;

// Protobuf, read defensively: every length is checked against the bytes left, a message stops at
// PB_FIELDS fields, and a field is decoded only when asked for. Fields are [number, wire type,
// value], the value a number for a varint and a view of the bytes for a length-delimited field.
function varint(buf, pos) {
  let v = 0;
  for (let i = 0, mul = 1; i < 10 && pos < buf.length; i++, mul *= 128) {
    const b = buf[pos++];
    v += (b & 0x7f) * mul;
    if (b < 0x80) return [v, pos];
  }
  return null;
}

function pbFields(buf) {
  if (!buf) return null;
  const out = [];
  let pos = 0;
  while (pos < buf.length) {
    const tag = out.length < PB_FIELDS ? varint(buf, pos) : null;
    if (!tag || tag[0] < 8) return null;
    const wt = tag[0] % 8;
    pos = tag[1];
    if (wt === 0) {
      const v = varint(buf, pos);
      if (!v) return null;
      out.push([Math.floor(tag[0] / 8), 0, v[0]]);
      pos = v[1];
    } else if (wt === 2) {
      const n = varint(buf, pos);
      if (!n || n[0] > buf.length - n[1]) return null;
      out.push([Math.floor(tag[0] / 8), 2, buf.subarray(n[1], n[1] + n[0])]);
      pos = n[1] + n[0];
    } else if (wt === 1 || wt === 5) {
      pos += wt === 1 ? 8 : 4;
      if (pos > buf.length) return null;
    } else return null;
  }
  return out;
}

function pbGet(fields, no, wt) {
  for (const f of fields || []) if (f[0] === no && f[1] === wt) return f[2];
  return undefined;
}

const pbBytes = (fields, no) => pbGet(fields, no, 2);
const pbNum = (fields, no) => pbGet(fields, no, 0);

function pbStr(fields, no) {
  const b = pbBytes(fields, no);
  return b && b.length <= 8192 ? b.toString("utf8") : "";
}

// A google.protobuf.Timestamp, in milliseconds.
function pbTime(buf) {
  const f = pbFields(buf);
  const s = pbNum(f, 1);
  return s > 0 ? s * 1000 + Math.floor((pbNum(f, 2) || 0) / 1e6) : null;
}

// A field holding milliseconds since 1970, or null for anything else.
function pbMs(fields, no) {
  const v = pbNum(fields, no);
  return v > 1e12 && v < 1e14 ? v : null;
}

const asBuffer = (v) => (v instanceof Uint8Array ? Buffer.from(v.buffer, v.byteOffset, v.byteLength) : null);

module.exports = { openDb, pbFields, pbBytes, pbNum, pbStr, pbTime, pbMs, asBuffer };
