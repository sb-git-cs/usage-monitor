// Recent Antigravity versions can be signed in without exposing an OAuth file or the
// old Windows credential. Let agy use and renew that login itself. Never start its TUI,
// pass tokens on the command line, or forward its output to logs or the renderer.
const { execFile } = require("node:child_process");
const path = require("node:path");

const READ_MS = 30_000;
const RETRY_MS = 15_000;

function run(binary, args, timeout) {
  return new Promise((resolve) => {
    const options = { cwd: path.dirname(binary), windowsHide: true, timeout, maxBuffer: 512 * 1024, encoding: "utf8" };
    const child = execFile(binary, args, options, (err, stdout) => {
      resolve({ code: err ? err.code : 0, text: err ? "" : stdout });
    });
    child.stdin?.on("error", () => {}).end();
  });
}

function createAgyCli(findBinary, mapSummary, execute = run) {
  // Settings, account lookup and quota polling can all arrive together. Keep just
  // one status check and one reading for that check, including their original times.
  let session = null;
  function forget() {
    session = null;
  }

  function requestRefresh() {
    // An explicit refresh skips a completed reading but joins a running command.
    if (session?.busy) session.previous = null;
    else forget();
  }

  async function check(entry) {
    const binary = findBinary();
    if (!binary || !path.isAbsolute(binary) || (process.platform === "win32" && !/\.exe$/i.test(binary))) return null;
    entry.binary = binary;
    const result = await execute(binary, ["login", "--status"], 4000);
    if (result.code === 1) return { signedIn: false };
    if (result.code !== 0) return { unavailable: true };
    const email = result.text.match(/[\w.%+-]+@[\w.-]+\.[a-z]{2,}/i)?.[0];
    return { signedIn: true, email: email && email.length <= 200 ? email : null };
  }

  function current() {
    const now = Date.now();
    if (session && (session.busy || (now >= session.start && now < session.until))) return session;
    const entry = { start: now, busy: true, previous: session?.cached };
    entry.status = check(entry).catch(() => ({ unavailable: true })).then((status) => {
      entry.busy = false;
      entry.until = Date.now() + (status && !status.signedIn ? RETRY_MS : READ_MS);
      return status;
    });
    session = entry;
    return entry;
  }

  async function read(entry, account) {
    const result = await execute(entry.binary, ["usage", "--json"], 15_000);
    if (result.code !== 0) return null;
    const json = JSON.parse(result.text);
    const windows = mapSummary(json?.command?.data || json || {});
    if (!windows.length) return null;
    const now = Date.now();
    let until = now + READ_MS;
    for (const win of windows) {
      const reset = Date.parse(win.resets_at);
      if (reset > now) until = Math.min(until, reset);
    }
    const value = { windows, account, account_id: account, fetched_at: new Date(now).toISOString(), source: "cli" };
    entry.until = Math.min(entry.until, until);
    entry.cached = { value, until };
    return value;
  }

  async function usage() {
    const entry = current();
    const status = await entry.status;
    if (session !== entry || status?.unavailable) return { unavailable: true };
    if (!status?.signedIn) return null;
    if (!entry.reading) {
      entry.busy = true;
      entry.reading = read(entry, status.email).catch(() => null).then((result) => {
        entry.busy = false;
        entry.previous = null;
        if (!result) entry.until = Math.min(entry.until, Date.now() + RETRY_MS);
        return result;
      });
    }
    // A slow usage command can finish several seconds after the status check.
    // Start the next command at the usual interval. While it runs the original
    // reading can still be under 30 seconds old, so other meters needn't wait.
    const prev = entry.previous;
    if (prev && status.email && status.email === prev.value.account &&
        Date.now() >= Date.parse(prev.value.fetched_at) && Date.now() < prev.until) return prev.value;
    const result = await entry.reading;
    return session === entry && result ? result : { unavailable: true };
  }

  return { status: () => current().status, usage, forget, requestRefresh };
}

module.exports = { createAgyCli };
