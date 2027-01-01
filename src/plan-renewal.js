// When a plan renews or ends, as the tool's own service reports it. Usage is polled every few
// seconds and these dates change rarely, so the last answer is kept per account and read again in
// the background. A slow or failed read never holds up or fails the meters.
const SETTLED_MS = 60 * 60_000;
// A plan that is cancelled, past its date or not readable is asked about more often, so a renewal shows soon.
const RECHECK_MS = 10 * 60_000;
const FIRST_WAIT_MS = 2500;
const MAX_ACCOUNTS = 8;

const readers = new Set();

function renewalReader({ now = Date.now, waitMs = FIRST_WAIT_MS } = {}) {
  const entries = new Map();

  function due(entry) {
    if (!entry.settled) return true;
    const age = now() - entry.at;
    const quiet = entry.ok && entry.value?.renews === true && !(Date.parse(entry.value.ends_at) <= now());
    return age < 0 || age >= (quiet ? SETTLED_MS : RECHECK_MS);
  }

  // load resolves to a renewal (models.js renewalOf), to null when the plan has none, or to
  // undefined when the answer could not be read; the last answer is then kept.
  async function read(account, load) {
    let entry = entries.get(account);
    if (!entry) {
      entry = { value: null, ok: false, settled: false, at: 0, pending: null };
      entries.set(account, entry);
      if (entries.size > MAX_ACCOUNTS) entries.delete(entries.keys().next().value);
    }
    if (!entry.pending && due(entry)) {
      entry.pending = Promise.resolve().then(load).catch(() => undefined).then((value) => {
        entry.ok = value !== undefined;
        if (entry.ok) entry.value = value;
        Object.assign(entry, { settled: true, at: now(), pending: null });
      });
    }
    if (entry.pending && !entry.settled) {
      let timer;
      await Promise.race([entry.pending, new Promise((resolve) => { timer = setTimeout(resolve, waitMs); })]);
      clearTimeout(timer);
    }
    return entry.value;
  }

  const reader = { read, refresh: () => entries.forEach((entry) => { entry.settled = false; }) };
  readers.add(reader);
  return reader;
}

// Refresh now: the next poll asks again, so a plan renewed a moment ago is not shown as cancelled.
function requestRefresh() {
  for (const reader of readers) reader.refresh();
}

module.exports = { renewalReader, requestRefresh };
