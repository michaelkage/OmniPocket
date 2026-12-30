# Native Android Cloud Sync

## Delivered foundation

The Android module now includes native email authentication and an encrypted session vault, alongside the two protocol components below:

- Compose Cloud Sync sign-in UI in Import & sync.
- Email OTP request and verification using the Supabase Auth REST API.
- Session refresh on app launch and explicit local disconnect.
- Rotating access/refresh tokens encrypted with AES-GCM under a non-exportable Android Keystore key. The ciphertext is stored under `noBackupFilesDir`, so Android device backups cannot copy the session without its device-bound key.
- Room v2 durable pending-event outbox. Event payloads are encrypted before insertion; stable device ID, global pull cursor, per-record revisions, retry counts and last errors are persisted in Room metadata/tables.
- A Room migration from database v1 to v2 creates the new queue without replacing or clearing existing accounts, transactions, goals, budgets, recurring data, snapshots, metadata or the bank-sync outbox.



- `NativeCloudSyncCrypto`: UTF-8 PBKDF2-HMAC-SHA-256 with 310,000 iterations, 16-byte profile salt, 32-byte AES key, AES-GCM 12-byte IV, 128-bit authentication tag, v2 envelope and event-bound AAD.
- `NativeCloudSyncTransport`: Supabase email OTP request/verification, refresh-token exchange, permanent-user check, profile salt initialization, durable event-page reads and append-only event inserts.

The transport calls the same `omni_sync_profiles` and `omni_sync_changes` tables used by the web/PWA client. Supabase Auth must be configured to send a numeric email OTP for Android's code-entry flow. In Authentication → Email Templates, set both **Magic Link** and **Confirm signup** templates to include the code, for example:

```html
<h2>OmniPocket sign-in code</h2>
<p>Enter this one-time code in OmniPocket:</p>
<p style="font-size: 28px; font-weight: bold; letter-spacing: 5px">{{ .Token }}</p>
<p>If you did not request this code, you can ignore this email.</p>
```

The default Magic Link template sends a clickable link rather than a code, so the Android numeric-code screen will not work until the template is changed. Supabase uses the Confirm signup template for new or unconfirmed users and the Magic Link/OTP template for confirmed users. The app uses the public publishable key and the signed-in user's access token, so database RLS remains the authorization boundary. No service-role key is present in Android.

## Security and compatibility rules

- Android must reject anonymous Supabase identities for multi-device sync.
- The user supplies the same sync passphrase on every device. It must be at least 12 characters and is never sent to Supabase.
- The profile salt is public metadata; the derived encryption key is not persisted by these primitives.
- Each event's AAD binds user ID, entity type, entity ID, revision and operation. Moving ciphertext to another record or revision causes GCM authentication failure.
- Sync events are append-only. The server event sequence is the durable catch-up cursor; Realtime delivery is not assumed to be reliable.
- Provider credentials, bank connection tokens, payment intents and money-movement outbox jobs must never enter this sync stream.

## Native coordinator and ledger integration

The Android coordinator is now wired into the native wealth ledger workflow.

- The Import & sync panel offers passphrase unlock, a manual **Sync now** catch-up action, and explicit pause after email sign-in. The passphrase is held only by the coordinator in memory and is cleared when paused; the derived key is never persisted. Refresh attempts rotate and re-save the device-bound Supabase session before synchronization.
- A canonical projection maps native `recurringTransactions` to the web `recurring_payments` entity and maps the remaining supported collections to the web event names. It uses the same `preferences` settings ID and composite deleted-external-transaction ID as the browser.
- The projection recursively removes connection objects, credentials, tokens, secrets, passwords, PINs, authorization headers and API keys. Computed account balances are excluded. Local bank connection objects are preserved when remote account metadata is applied.
- The last-synced baseline is encrypted with the sync key before it is written to Room metadata. The Room outbox stores encrypted event envelopes only.
- On first use, an empty cloud is seeded from a non-empty local ledger; an empty local ledger downloads the cloud stream; and two non-empty ledgers pause for deliberate recovery rather than auto-merge.
- Upload uses the original event ID for idempotent retry. Upload acknowledgement does not advance the global pull cursor. Pull advances the cursor only after an event has been applied or safely recognized as already known.
- A pending local edit to the same record, a competing revision, or a revision gap pauses sync. Neither copy is automatically overwritten.
- Remote changes are applied through the native repository's compensating JSON/Room restore path. The Room mirror and JSON recovery ledger are updated together using the existing rollback mechanism.

### Remaining limitations

- Realtime subscriptions and scheduled background sync are not yet implemented on Android. Sync runs when the user unlocks the device, taps **Sync now**, or saves a native ledger mutation; use the web client for Realtime updates.
- A conflict pauses the coordinator and preserves both local and cloud event data, but there is not yet a dedicated conflict-resolution/merge screen. Resolve the starting copy through the encrypted backup workflow before re-enabling sync.
- A live Android email OTP and two-physical-device propagation test still requires the Supabase email templates to include `{{ .Token }}`, and a real Android device signed into the same permanent email account on both platforms.
- Native-only preferences, beneficiaries, SIM selection and bank connection credentials remain device-local by design. The existing encrypted Google Drive backup continues to carry native preferences when users explicitly choose that backup workflow.
- Cloud Sync does not synchronize provider/outbox jobs or money-movement intents. This prevents a restored or synchronized ledger from replaying financial actions.

