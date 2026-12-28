// Which account each plan meter is reading, and how to sign in as a different one.
// Tokens never leave this module. Callers get an email or a name, and sign-in instructions.
const fs = require("fs");
const path = require("path");
const {
  home,
  claudeCredentials,
  codexAuth,
  grokAuth,
  geminiOAuth,
  antigravityToken,
  cursorAuth,
  cursorStateDb,
  fileExists,
} = require("./paths");
const { readGenericCredential } = require("./wincred");
const { readValue } = require("./cursor-local");
const githubAuth = require("./github-auth");
const vault = require("./account-vault");
const geminiAdapter = require("./adapters/gemini");
const { WINCRED_TARGET, tokenBlock } = require("./agy-login");

const TOOLS = {
  claude: { label: "Claude Code", url: "https://claude.ai/login", file: "claude", args: ["auth", "login"] },
  codex: { label: "Codex", url: "https://chatgpt.com/auth/login/", file: "codex", args: ["login"] },
  gemini: { label: "Gemini", url: "https://accounts.google.com/ServiceLogin", file: "agy", args: ["login"] },
  grok: { label: "Grok Build", url: "https://accounts.x.ai/sign-in", file: "grok", args: ["login"] },
  cursor: { label: "Cursor", url: "https://cursor.com/login", file: "cursor-agent", args: ["login"] },
  copilot: { label: "Copilot", url: "https://github.com/login", file: "gh", args: ["auth", "login"] },
  windsurf: { label: "Windsurf", url: "https://app.devin.ai/settings/usage", file: "devin", args: ["auth", "login"] },
  kiro: { label: "Kiro", url: "https://kiro.dev/pricing/", file: "kiro-cli", args: ["login"] },
  amp: { label: "Amp", url: "https://ampcode.com/settings", file: "amp", args: ["login"] },
  opencode: { label: "OpenCode", url: "https://opencode.ai/console", file: "opencode", args: ["auth", "login"] },
  qwen: { label: "Qwen Code", url: "https://chat.qwen.ai/?memberPlan=qwen_code&entry=qwen_code", file: "qwen", args: [] },
  kimi: { label: "Kimi Code", url: "https://www.kimi.com/code/console", file: "kimi", args: ["login"] },
};

const ACCOUNT_ID = /^[A-Za-z0-9_.:@-]{1,200}$/;

function blank(id) {
  return {
    id, label: TOOLS[id].label, login_command: [TOOLS[id].file, ...TOOLS[id].args].join(" "),
    signed_in: false, account: null, account_id: null, detail: null, choices: [],
    // Saved copies of this tool's sign-in can be removed; Grok's and gh's own lists cannot from here.
    removable: vault.TOOLS.includes(id),
  };
}

function clean(value) {
  const text = String(value || "").replace(/[\u0000-\u001f]/g, "").trim();
  return text.length > 80 ? text.slice(0, 80) : text;
}

function emailOf(claims) {
  const email = clean(claims && claims.email);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "";
}

function jwtClaims(token) {
  try {
    const part = String(token || "").split(".")[1];
    if (!part) return null;
    const json = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    return json && typeof json === "object" ? json : null;
  } catch {
    return null;
  }
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function readClaude() {
  const base = blank("claude");
  const json = readJson(path.join(home(), ".claude.json"));
  const acct = json && json.oauthAccount && typeof json.oauthAccount === "object" ? json.oauthAccount : null;
  const email = acct ? emailOf({ email: acct.emailAddress }) : "";
  const name = acct ? clean(acct.displayName || acct.fullName) : "";
  if (!email && !name && !fileExists(claudeCredentials())) return base;
  return {
    ...base,
    signed_in: true,
    account: email || name || null,
    account_id: email || null,
    detail: name && email && name !== email ? name : null,
  };
}

function readCodex() {
  const base = blank("codex");
  const auth = readJson(codexAuth());
  if (!auth || typeof auth !== "object") return base;
  const tokens = auth.tokens && typeof auth.tokens === "object" ? auth.tokens : {};
  const claims = jwtClaims(tokens.id_token);
  const email = emailOf(claims);
  const name = clean(claims && (claims.name || claims.preferred_username));
  if (tokens.access_token || email) {
    return {
      ...base,
      signed_in: true,
      account: email || name || "ChatGPT account",
      account_id: email || null,
      detail: name && email && name !== email ? name : null,
    };
  }
  if (auth.api_key || auth.OPENAI_API_KEY) {
    return { ...base, signed_in: true, account: "API key", detail: "Subscription meters need a ChatGPT sign-in" };
  }
  return base;
}

function readGrok(preferred) {
  const base = blank("grok");
  const json = readJson(grokAuth());
  if (!json || typeof json !== "object") return base;
  const found = [];
  for (const [key, entry] of Object.entries(json)) {
    if (!entry || typeof entry !== "object" || !entry.key) continue;
    // Grok Build 2.0's Cursor sign-in ("cursor::session") is not an xAI account to choose.
    if (/^cursor::/i.test(key)) continue;
    const email = emailOf({ email: entry.email });
    const name = clean(entry.first_name);
    const id = clean(entry.user_id) || email;
    if (!ACCOUNT_ID.test(id)) continue;
    found.push({ id, label: email || name || "Signed in", name, create_time: String(entry.create_time || "") });
  }
  found.sort((a, b) => b.create_time.localeCompare(a.create_time));
  const choices = [];
  const seen = new Set();
  for (const entry of found) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    choices.push(entry);
  }
  if (!choices.length) return base;
  const want = typeof preferred === "string" ? preferred : "";
  const active = choices.find((entry) => entry.id === want) || choices[0];
  return {
    ...base,
    signed_in: true,
    account: active.label,
    account_id: active.id,
    detail: active.name && active.label !== active.name ? active.name : null,
    choices: choices.map((entry) => ({ id: entry.id, label: entry.label, active: entry.id === active.id })),
  };
}

function geminiIdentity(json) {
  const token = tokenBlock(json);
  if (!token) return null;
  const claims = jwtClaims(json.id_token) || jwtClaims(json.token && json.token.id_token);
  // Antigravity keeps no ID token beside its access token; the account is then what the usage
  // reader learned about that token (Google's userinfo), once it has read it.
  const known = geminiAdapter.knownIdentity(token.access_token || token.accessToken);
  const email = emailOf(claims) || emailOf(known || {});
  const sub = clean((claims && claims.sub) || (known && known.sub));
  const id = email || (ACCOUNT_ID.test(sub) ? sub : null);
  return { ...blank("gemini"), signed_in: true, account: email || (id ? "Google account" : null), account_id: id };
}

function readCursor() {
  const base = blank("cursor");
  let token = false;
  let email = "";
  try {
    const auth = readJson(cursorAuth());
    token = !!(auth && typeof auth.accessToken === "string" && auth.accessToken.length > 20);
  } catch {
    token = false;
  }
  // Grok Build 2.0 keeps a Cursor sign-in in its own auth file.
  if (!token) {
    let grok = null;
    try { grok = readJson(grokAuth()); } catch { grok = null; }
    token = !!(grok && typeof grok === "object" && Object.entries(grok).some(([k, v]) => /^cursor::/i.test(k) && v && typeof v.key === "string" && v.key.length > 20));
  }
  try {
    email = emailOf({ email: readValue(cursorStateDb(), "cursorAuth/cachedEmail") });
  } catch {
    email = "";
  }
  if (!token && !email) return base;
  return { ...base, signed_in: true, account: email || null, account_id: email || null };
}

async function readCopilot() {
  const base = blank("copilot");
  let found = "";
  try { found = await githubAuth.token(); } catch { found = ""; }
  if (!found) return base;
  const prev = cached.copilot;
  // gh keeps a token per login, so every saved login is a choice and the active one is current.
  let saved = { active: null, logins: [] };
  try { saved = githubAuth.users(); } catch { saved = { active: null, logins: [] }; }
  const active = saved.active && ACCOUNT_ID.test(saved.active) ? saved.active : null;
  return {
    ...base,
    signed_in: true,
    account: active || (prev && prev.account ? prev.account : null),
    account_id: active || (prev && prev.account_id ? prev.account_id : null),
    choices: saved.logins.filter((login) => ACCOUNT_ID.test(login)).map((login) => ({ id: login, label: login, active: login === active })),
  };
}

async function readGemini() {
  // Use the same precedence as the meter when more than one tool is installed.
  try {
    const found = geminiIdentity(await readGenericCredential(WINCRED_TARGET));
    if (found) return found;
  } catch {
    /* Credential Manager can be unavailable; the meter still works. */
  }
  for (const file of [antigravityToken(), geminiOAuth()]) {
    const found = geminiIdentity(readJson(file));
    if (found) return found;
  }
  const status = await geminiAdapter.cliStatus?.();
  if (status?.signedIn) {
    const email = emailOf(status) || null;
    return { ...blank("gemini"), signed_in: true, account: email, account_id: email,
      cli_managed: true, detail: "Antigravity manages this sign-in and renews it automatically." };
  }
  return blank("gemini");
}

let cached = Object.fromEntries(Object.keys(TOOLS).map((id) => [id, blank(id)]));

function list() {
  return Object.keys(TOOLS).map((id) => ({ ...cached[id], choices: cached[id].choices.map((choice) => ({ ...choice })) }));
}

// Tools whose sign-in is one credential file: the vault keeps a copy per account.
const SAVED_TOOLS = vault.TOOLS;

// Keeps the tool's current sign-in in the vault under its account, so signing in to another
// account (or switching) never loses it. Silent when the current sign-in has no identity.
async function stash(id, row = cached[id]) {
  if (!SAVED_TOOLS.includes(id) || !row || row.cli_managed || !row.signed_in || !row.account_id) return false;
  try {
    return await vault.capture(id, { id: row.account_id, label: row.account, detail: row.detail });
  } catch {
    return false;
  }
}

// The saved sign-ins of a tool as choices, the current one marked. A current sign-in that could
// not be saved (no identity) is still listed as the active choice when it has an id.
function withSaved(id, row) {
  if (!SAVED_TOOLS.includes(id)) return row;
  let saved = [];
  try { saved = vault.list(id); } catch { saved = []; }
  const choices = saved.map((entry) => ({ id: entry.id, label: entry.label, active: row.signed_in && entry.id === row.account_id, saved_at: entry.saved_at }));
  if (row.signed_in && row.account_id && !choices.some((choice) => choice.active)) {
    choices.unshift({ id: row.account_id, label: row.account || row.account_id, active: true });
  }
  return { ...row, choices };
}

function hasChoice(provider, accountId) {
  if (!TOOLS[provider] || !ACCOUNT_ID.test(accountId || "")) return false;
  if (provider === "grok") return readGrok(accountId).choices.some((choice) => choice.id === accountId);
  if (provider === "copilot") {
    try { return githubAuth.users().logins.includes(accountId); } catch { return false; }
  }
  return vault.has(provider, accountId);
}

// Makes a saved sign-in the one the tool and the meters use. Grok keeps every login in its
// own file, so the meters just follow the chosen one; gh switches with its own command; the
// other tools get their saved credential file put back. The current sign-in is saved first.
async function select(provider, accountId) {
  if (!hasChoice(provider, accountId)) return { ok: false, error: "That account is not saved on this computer." };
  if (provider === "grok") {
    cached.grok = readGrok(accountId);
    return { ok: true };
  }
  if (provider === "copilot") {
    const switched = await githubAuth.switchUser(accountId);
    if (!switched) return { ok: false, error: "gh could not switch to that login. Run: gh auth switch" };
    try { cached.copilot = await readCopilot(); } catch { /* keep the previous row */ }
    return { ok: true };
  }
  await stash(provider);
  const result = await vault.activate(provider, accountId);
  if (!result.ok) return result;
  try {
    const fresh = provider === "gemini" ? await readGemini() : provider === "claude" ? readClaude() : provider === "codex" ? readCodex() : readCursor();
    cached[provider] = withSaved(provider, fresh);
  } catch {
    /* the next refresh reads it */
  }
  return { ok: true };
}

// Saves the tool's current sign-in now, and says what happened, so a user can make sure an
// account is kept before signing in to another one.
async function keep(provider) {
  if (!TOOLS[provider]) return { ok: false, message: "Unknown tool" };
  const row = cached[provider] || blank(provider);
  const name = row.label;
  if (row.cli_managed) return { ok: false, message: "Antigravity manages this sign-in. There is no token file to copy." };
  if (!SAVED_TOOLS.includes(provider)) {
    return { ok: true, message: provider === "grok" ? `${name} keeps every login in its own file; each one is already offered here.` : `${name} follows gh's saved logins; each one is already offered here.` };
  }
  if (!row.signed_in) return { ok: false, message: `${name} is not signed in on this computer.` };
  if (!row.account_id) {
    return { ok: false, message: `${name}'s sign-in has no account name yet. It is kept as soon as the meter has read it; try again after the next reading.` };
  }
  const changed = await stash(provider, row);
  let saved = [];
  try { saved = vault.list(provider); } catch { saved = []; }
  if (saved.some((entry) => entry.id === row.account_id)) {
    cached[provider] = withSaved(provider, { ...row, choices: [] });
    return { ok: true, message: `${changed ? "Kept" : "Already kept"} ${row.account} for ${name}. ${saved.length} saved sign-in${saved.length === 1 ? "" : "s"}.` };
  }
  let source = "none";
  try { source = await vault.sourceOf(provider); } catch { source = "none"; }
  if (source === "none") {
    return { ok: false, message: provider === "claude" && process.platform === "darwin"
      ? "Claude Code keeps its login in the macOS Keychain, which cannot be copied here."
      : `No ${name} sign-in file was found to copy.` };
  }
  return { ok: false, message: `${name}'s sign-in could not be saved. Check the log for details.` };
}

// Drops a saved sign-in that is not the current one.
function forget(provider, accountId) {
  if (!SAVED_TOOLS.includes(provider) || !ACCOUNT_ID.test(accountId || "")) return false;
  const row = cached[provider];
  if (row && row.signed_in && row.account_id === accountId) return false;
  const dropped = vault.forget(provider, accountId);
  if (dropped) cached[provider] = withSaved(provider, { ...row, choices: [] });
  return dropped;
}

// A tool that is switched off is not read; its saved sign-ins stay in the vault.
async function refresh(preferred, enabled = () => true) {
  const on = (id, read) => (enabled(id) ? read() : blank(id));
  const next = {
    claude: on("claude", readClaude),
    codex: on("codex", readCodex),
    gemini: blank("gemini"),
    grok: on("grok", () => readGrok(preferred && preferred.grok)),
    cursor: on("cursor", readCursor),
    copilot: blank("copilot"),
    // Their labels arrive through observe() once the adapters read them.
    windsurf: blank("windsurf"),
    kiro: blank("kiro"),
    amp: blank("amp"),
    opencode: blank("opencode"),
    qwen: blank("qwen"),
    kimi: blank("kimi"),
  };
  try {
    if (enabled("gemini")) next.gemini = await readGemini();
  } catch {
    next.gemini = blank("gemini");
  }
  try {
    if (enabled("copilot")) next.copilot = await readCopilot();
  } catch {
    next.copilot = blank("copilot");
  }
  if (next.copilot.signed_in && !next.copilot.account && cached.copilot && cached.copilot.account) {
    next.copilot.account = cached.copilot.account;
    next.copilot.account_id = cached.copilot.account_id;
  }
  for (const id of SAVED_TOOLS) {
    if (!enabled(id)) { next[id] = blank(id); continue; }
    await stash(id, next[id]);
    next[id] = withSaved(id, next[id]);
  }
  cached = next;
  return list();
}

function observe(id, account, accountId) {
  if (!TOOLS[id]) return;
  const label = clean(account);
  if (!label) return;
  const current = cached[id] || blank(id);
  const chosen = ACCOUNT_ID.test(String(accountId || "")) ? String(accountId) : current.account_id;
  cached[id] = { ...current, signed_in: true, account: label, account_id: chosen || null, choices: current.choices || [] };
}

function decorate(provider) {
  if (!provider || !TOOLS[provider.id]) return provider;
  const row = cached[provider.id];
  const next = { ...provider };
  // Persisted readings carry the identity of the fetch, even when a newer login
  // has been observed while they were cached.
  if (!provider.account_id && !provider.account && !(provider.status?.state === "stale" && provider.cache_scope)) {
    if (row.signed_in && row.account_id) next.account_id = row.account_id;
    else delete next.account_id;
    if (row.signed_in && row.account) next.account = row.account;
    else delete next.account;
  }
  // Every saved sign-in, so the panel can offer them; one entry still lets a phone pick it.
  if (row.choices.length) next.accounts = row.choices.map(({ id, label, active }) => ({ id, label, active }));
  else delete next.accounts;
  return next;
}

// Only fixed provider sign-in URLs can be opened; browser cookies do not replace CLI logins.
async function openLogin(id, openExternal = (url) => require("electron").shell.openExternal(url)) {
  if (!Object.hasOwn(TOOLS, id)) return { ok: false, error: "Unknown tool" };
  const spec = TOOLS[id];
  try {
    await openExternal(spec.url);
    return { ok: true };
  } catch {
    return { ok: false, error: "Couldn't open the sign-in page in your browser." };
  }
}

module.exports = { list, refresh, decorate, select, hasChoice, forget, stash, keep, observe, openLogin, TOOLS, SAVED_TOOLS };
