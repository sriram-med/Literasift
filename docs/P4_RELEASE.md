# P4 pilot: open instantly

After P3, the first page load still downloaded and parsed the whole state. P4 makes the first screen appear at once and keeps the first download as small as a refresh. Brief 1 defines no P4; the scope ("lighter first load") was chosen with the product owner.

| Item | Flag | Default |
|---|---|---|
| Open from an encrypted copy in the browser, then fetch what changed | `local_cache` (area "Lean app (P3 pilot)") | **on** (shipped off) |

## Why a browser copy, not a partial first answer

Sending only open work would leave the landing pages (This Week, Dashboard) and many other tabs counting over a partial list, because they total the records on the page. Those counts would be wrong, or the rest would have to be downloaded at once anyway. A copy of the complete answer avoids both problems:

- every screen draws from complete data immediately;
- P3's delta brings it up to date.

## How it works

1. **Get the key.** On load the page asks `/api/p4/cache-key`.
   - The server answers before reading the state; the flag and the active people are remembered per state version tag.
   - With the flag on and an active profile, it returns a 256-bit key (HMAC of a random secret stored at `system/local-cache-secret`, outside the state, and the person's email) and a record id.
   - The key is kept in memory only.
2. **Paint from the copy.** If this browser holds a copy for that person, it is decrypted (AES-GCM) and the screen is drawn from it at once. A note says "Showing your last copy while the latest data loads…".
3. **Bring it up to date.** The page asks `/api/state?since=<the copy's tag>` (P3) and replaces the copy's data with the current data.
   - When the server no longer has the summary for that tag (for example after a restart or deploy), it sends the full answer, as before.
4. **Save.** The current data is saved back, encrypted, a few seconds after the last change and when the page is hidden.

## Safety

- **Encryption at rest:** the copy is encrypted in IndexedDB. It cannot be read without the key, and only a signed-in, active person gets the key.
- **One copy per person:** each person has their own record id and key. Another person signed in on the same browser cannot read it.
- **Sign-out:** deletes the copy before the form is sent. The server's sign-out answer also carries `Clear-Site-Data: "storage"`, so the browser clears the site's storage too. This also resets the light/dark theme choice.
- **Flag off:** copies are deleted at each person's next visit.
- **Bad copies:** a copy that does not decrypt, or does not draw (an older format after an update), is dropped and the page loads normally.
- **Stale data:** actions taken while the old copy is on screen are checked by the server as always (permissions, conflict detection on saves).
- **Revoking access:** deleting the secret object makes every copy unreadable.

## Measurements (Chromium, 10,000 synthetic records, manager)

| Visit | First screen | Up-to-date data | State download |
|---|---|---|---|
| First (no copy) | 1,033 ms | 1,040 ms | 391 KB (gzip) |
| Again, nothing changed | 170 ms (from the copy) | 696 ms | 521 B |
| Again, one change by someone else | 215 ms (from the copy) | 821 ms | 759 B |

- **Copy size:** about 10 MB encrypted, with no plaintext found in it.
- **After sign-out:** no copy left.
- **Page errors:** none.

## Migration

- **New object:** `system/local-cache-secret`, created on first use.
- **State:** no change.
- **Browser data:** an IndexedDB database `literasift-cache` per browser, deleted on sign-out or when the flag is off.

## Rollback

- Turn `local_cache` off: copies are deleted at the next visit and the page loads as before.
- Or redeploy `f3ec615`.

## Tests

- **`test/p4.test.mjs` (3 tests):**
  - the key: flag, active people only, per person, `no-store`, secret not in the state, flag change seen at once;
  - the copy: encrypted at rest, read back exactly, unreadable to another person even under their id, damaged copies dropped, deleted on sign-out and when the flag is off;
  - the first load after a copy is a delta.
- **Full suite:** 648 tests, 647 pass, 1 skipped (pre-existing), 0 fail. Build and validate pass.

## Not done or not checked

- **Server work:** the server still builds the full answer to compute a delta. When it has no summary for the copy's tag (after each restart or deploy), the first load is a full download, though the screen is still painted from the copy.
- **Browsers:** not tried in Safari or Firefox, only Chromium. Older Safari may ignore `Clear-Site-Data`; the page deletes the copy itself before signing out anyway.
- **Storage limits:** very large states take browser storage space (about 1 KB per record, encrypted). If the browser refuses to store it, the page simply loads as before.

## Changed files

- **New:** `worker/modules/p4-client.js`, `test/p4.test.mjs`, `docs/P4_RELEASE.md`.
- **Changed:** `worker/index.js`, `worker/modules/flags.js`, `server/index.mjs` (sign-out header).
