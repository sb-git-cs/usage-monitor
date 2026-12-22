# Phone link protocol (v1)

How the Android app reads plan meters from Usage Monitor on a computer. The computer side is `src/phone.js`; the phone side is `android/app/src/main/java/io/github/sbgitcs/usagemonitor/pairing/`. Both are tested against the same vectors in `test/fixtures/phone-vectors.json`.

## Turning it on

**Pair** on the flyout, or **Pair a phone…** in Settings → Phone, turns sharing on and shows a code at once. The checkbox **Share plan meters with my phone over this network** does the same without a code. Off by default. When on, the app listens on TCP port 47329 (changeable) on every IPv4 interface. Nothing is served without a valid signature.

## Pairing

**Pair a phone…** (Settings or the flyout) creates a 20-character code from `ABCDEFGHJKMNPQRSTVWXYZ23456789` (about 98 bits), shown at once as `XXXXX-XXXXX-XXXXX-XXXXX` and as a QR code. Closing Settings leaves the code on the flyout. **Cancel** withdraws it. A second click keeps the same code until it expires:

```
usagemonitor://pair?h=192.168.1.20,100.101.102.103&p=47329&c=ABCDE-FGHJK-MNPQR-STVWX&n=Studio+PC
```

`h` lists the computer's IPv4 addresses, LAN first (a Tailscale or other VPN address is included, so the phone can reach the computer away from home). `n` is the computer's name. The code is valid for 10 minutes and pairs one phone. It never crosses the network: both sides derive everything from it.

- normalized code: upper case, only letters and digits (`ABCDEFGHJKMNPQRSTVWX`)
- device id: first 16 hex digits of `SHA-256("um-id:" + normalized code)`
- master key: `HKDF-SHA256(ikm = normalized code, salt = "usage-monitor", info = "um-key-v1", 32 bytes)`
- MAC key: `HKDF-SHA256(ikm = master key, salt = empty, info = "um-mac-v1", 32 bytes)`
- encryption key: `HKDF-SHA256(ikm = master key, salt = empty, info = "um-enc-v1", 32 bytes)`

The first correctly signed request with the pending code's device id completes the pairing; the computer then stores the id, the master key and the phone's name (`X-UM-Name`, URL-encoded). The phone then replaces the code-derived master key through `/v1/rekey` (below); the random key takes its place, and the MAC and encryption keys derive from it the same way. **Remove** in Settings revokes a phone.

## Requests

```
GET /v1/ping        confirms a pairing; answers { ok: true, name }
GET /v1/snapshot    plan meters and live readings
X-UM-Id:   device id
X-UM-Time: milliseconds since 1970, within 5 minutes of the computer's clock
X-UM-Sig:  base64url(HMAC-SHA256(MAC key, "GET\n" + path + "\n" + time))
X-UM-Name: phone name (optional, used when pairing)
```

Wrong or missing signatures get `401`; more than 20 failures a minute from one address get `429`. A correct signature whose time is more than 5 minutes off gets `400 { "error": "clock" }`, so the phone can ask for its clock to be checked instead of a new pairing.

```
POST /v1/rekey     answers { ok: true, key }
```

The pairing key derives from the code, which was on screen. Right after pairing, and once for pairings made before this request existed, the phone asks for a random 32-byte `key` (base64url) and signs every later request with it. The computer accepts the old key until the first request signed with the new one, then forgets the old key, so a lost reply does not break the pairing. A computer without this request answers `404`, and the phone keeps its key.

```
POST /v1/account/<tool>          ask the computer to open that tool's sign-in
POST /v1/account/<tool>/<id>     ask the computer to meter a saved sign-in
```

`<tool>` is `claude`, `codex`, `gemini`, `grok`, `cursor`, `copilot`, `windsurf`, `kiro`, `amp`, `opencode`, `qwen` or `kimi`. `<id>` is the saved account id from the snapshot (letters, digits and `_. : @ -`). The signature uses `POST` as the method. Every POST is accepted once: the same id, path and time again gets `409`, so a request recorded on the network cannot be replayed while its time is still valid. The computer confirms before it switches, and answers `{ ok: true, provider, account }` immediately. The snapshot's `account` is the email or name the meter is reading, and `accounts` lists the saved sign-ins (from 1.12.0 whenever any are saved, before only when there was more than one). Every tool after Grok in that list is included in the snapshot only when it is installed or signed in on the computer; the phone shows them all except Copilot.

### Direct reading

```
POST /v1/link      ask to read usage directly; answers { ok: true, direct }
POST /v1/unlink    stop; answers { ok: true, direct: false }
GET  /v1/tokens    current access tokens, once allowed; 403 until then
```

`/v1/link` answers at once and, if the phone is not yet allowed, asks on the computer (**Allow** / **Cancel**). Allowing sets `direct: true` on that paired device; **Stop direct reading** in Settings → Phone, `/v1/unlink` or **Remove** clears it. `/v1/tokens` plaintext:

```json
{
  "v": 1,
  "generated_at": "2026-10-01T10:00:00.000Z",
  "tokens": {
    "claude": { "access_token": "…", "expires_at": 1790000000000, "plan": "Max 20x" },
    "codex":  { "access_token": "…", "account_id": "…", "expires_at": 1790000000000 },
    "gemini": { "access_token": "…", "expires_at": 1790000000000, "ide_type": "ANTIGRAVITY" },
    "grok":   { "access_token": "…", "user_id": "…", "expires_at": 1790000000000 },
    "cursor": { "access_token": "…", "expires_at": 1790000000000 }
  }
}
```

Only current access tokens are sent, never refresh tokens, so the phone cannot rotate a tool's sign-in on the computer; an expired token is left out. A tool that is not signed in is absent. Copilot is never included. The phone fetches tokens at most every 10 minutes, keeps them encrypted with an Android Keystore key, and uses them only while the computer's own reading is not current.

## Responses

### Subscription metadata (1.6.0)

Snapshots and every linked token include `subscription_regime: "legacy" | "combined"`. Missing or unknown values default to `legacy`, preserving old snapshots/credentials. In combined snapshots, `x_subscription` replaces Grok and Cursor in the visible `providers` list; their account connection routes and token entries remain separate. Its primary window is `weekly`, and `credits` windows are labelled Additional Usage. `pool_reader` identifies the authoritative billing reader (`grok` or `cursor`) for the dashboard link. A missing shared total produces an unknown weekly window, never a sum or a monthly conversion.

Provider `account_id` and opaque `cache_scope` metadata keep cached readings attached to their fetched account and regime. Direct-reading caches preserve `shared_weekly` evidence until it expires. Phone-owned sign-ins use the phone's regime; linked tokens and paired snapshots use the computer's regime. A phone-owned Grok/Cursor group does not borrow another computer account's pool or credits. Stable account IDs allow shared-pool alert deduplication when a linked read replaces a computer read; history still separates sources.

```json
{ "v": 1, "iv": "<12 bytes, base64url>", "data": "<ciphertext + 16-byte tag, base64url>" }
```

AES-256-GCM with the encryption key, and the request's `X-UM-Time` (as a decimal string) as additional authenticated data, so an answer recorded earlier fails to decrypt for a new request.

`/v1/snapshot` plaintext:

```json
{
  "v": 1,
  "app_version": "1.3.0",
  "name": "Studio PC",
  "generated_at": "2026-09-29T10:00:00.000Z",
  "alert_threshold": 80,
  "providers": [
    {
      "id": "claude", "display_name": "Claude Code", "plan": "Max 20x",
      "status": { "state": "ok", "hint": null },
      "fetched_at": "2026-09-29T09:59:58.000Z",
      "windows": [
        { "kind": "five_hour", "label": "5h", "used_pct": 62, "resets_at": "2026-09-29T12:10:00.000Z",
          "forecast_at": "2026-09-29T11:20:00.000Z", "burn_per_hour": 28.5 }
      ]
    }
  ],
  "system": { "cpu": 12.5, "mem": 48.1, "gpu": 3, "disk": 8, "disk_rate": null, "space": 71.2 },
  "network": { "state": "running", "rx_rate": 125000, "tx_rate": 8000, "hour": { "rx": 1.2e9, "tx": 9e7 }, "top": [] }
}
```

`forecast_at` is present only when the window is on course to reach 100% before `resets_at`. Unknown fields are ignored by the phone; new fields may be added without changing `v`.
