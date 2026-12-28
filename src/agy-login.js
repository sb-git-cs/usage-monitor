// The meter, account list and vault must agree about which Google login to use.
const WINCRED_TARGET = "gemini:antigravity";

function tokenBlock(saved) {
  for (const block of [saved?.token, saved]) {
    if (block && typeof block === "object" && !Array.isArray(block) &&
        [block.access_token, block.accessToken, block.refresh_token, block.refreshToken].some((v) => typeof v === "string" && v.trim())) {
      return block;
    }
  }
  return null;
}

// Keep the original names, date format and unrelated fields. Go stores its expiry
// in ISO format, but some older sign-ins use seconds or milliseconds.
function updatedLogin(saved, next) {
  const original = tokenBlock(saved);
  const block = { ...original };
  const camel = "accessToken" in block || "refreshToken" in block;
  for (const [snake, alias] of [["access_token", "accessToken"], ["refresh_token", "refreshToken"]]) {
    if (!(snake in block) && !(alias in block)) block[camel ? alias : snake] = next[snake];
    else {
      if (snake in block) block[snake] = next[snake];
      if (alias in block) block[alias] = next[snake];
    }
  }
  const fields = ["expiry", "expiry_date", "expires_at", "expiresAt"].filter((key) => key in block);
  const ms = Math.round(next.expiry_epoch * 1000);
  for (const key of fields.length ? fields : ["expiry"]) {
    const old = block[key];
    if ((old == null && key === "expiry") || (typeof old === "string" && !Number.isFinite(Number(old)))) {
      block[key] = new Date(ms).toISOString();
    } else {
      const millis = Number(old) > 0 ? Number(old) > 1e12 : key === "expiry_date" || key === "expiresAt";
      const value = millis ? ms : Math.floor(ms / 1000);
      block[key] = typeof old === "string" ? String(value) : value;
    }
  }
  return original === saved ? block : { ...saved, token: block };
}

module.exports = { WINCRED_TARGET, tokenBlock, updatedLogin };
