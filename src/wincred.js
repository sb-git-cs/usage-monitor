// Generic Windows credentials whose blob is UTF-8 text, the way the Antigravity CLI stores its
// sign-in. They are read and written by the resident Windows helper ("cred" channel); each read
// used to start PowerShell and compile a small C# reader.
const winhelper = require("./winhelper");
// Keep the exact bytes represented by a read (including any prefix) only while
// the parsed object is in use, for conditional replacements after a renewal.
const originals = new WeakMap();

// The credential's JSON (from its first "{"), or null when it is missing, unreadable or not JSON.
function readGenericCredential(target, timeoutMs = 12000) {
  if (process.platform !== "win32") return Promise.resolve(null);
  return winhelper.request("cred", JSON.stringify({ op: "read", target: String(target) }), { timeoutMs })
    .then((line) => {
      const text = JSON.parse(line).text;
      if (typeof text !== "string" || !text) return null;
      const start = text.indexOf("{");
      const value = JSON.parse(start >= 0 ? text.slice(start) : text);
      if (value && typeof value === "object") originals.set(value, text);
      return value;
    })
    .catch(() => null);
}

function writeGenericCredential(target, text, timeoutMs = 12000, previous = null) {
  if (process.platform !== "win32") return Promise.resolve(false);
  const request = { op: "write", target: String(target), text: String(text) };
  if (previous) {
    const expected = originals.get(previous);
    if (!expected) return Promise.resolve(false);
    request.op = "replace";
    request.expected = expected;
    request.text = expected.slice(0, expected.indexOf("{")) + text;
  }
  return winhelper.request("cred", JSON.stringify(request), { timeoutMs })
    .then((line) => JSON.parse(line).ok === true)
    .catch(() => false);
}

module.exports = { readGenericCredential, writeGenericCredential };
