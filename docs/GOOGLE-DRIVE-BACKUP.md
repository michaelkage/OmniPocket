# Google Drive backup setup

## Web / PWA

1. In Google Cloud Console, enable the Google Drive API and configure the OAuth consent screen.
2. Create an OAuth client ID for a **Web application**. Add the deployed OmniPocket origin (GitHub Pages: `https://michaelkage.github.io`) under **Authorized JavaScript origins**. Add localhost only when using a local development server.
3. In **OmniPocket → Settings → Google Drive**, enter the Web client ID and a strong backup passphrase (at least 12 characters), then connect the Google account.
4. Review Google's consent screen. OmniPocket requests only `https://www.googleapis.com/auth/drive.appdata`, which limits access to its private application data folder rather than ordinary Drive files.
5. Choose **Back up now** for a manual snapshot. Web daily/weekly backups run only while the app is open, Google authorization is valid and the passphrase remains in that tab. OAuth access tokens and the passphrase are memory-only in the browser. Each backup is encrypted before upload with AES-256-GCM and a PBKDF2-SHA-256-derived key (310,000 iterations). Google receives ciphertext only.
6. To restore, choose a dated snapshot, select **Review & restore**, inspect the record counts and explicitly confirm. Restore replaces the local web/PWA ledger on that device.

## Native Android

The native **Import & sync → Encrypted full backup** action uses Android's system document picker. A user can choose Google Drive as the file destination. This portable encrypted file includes the financial ledger and DataStore preferences (saved beneficiaries, preferred SIM, selected banks, service purposes and mobile operators) and can be restored by either web or Android with the same passphrase.

The native app also supports a **direct Google Drive connection**. It requests only the Drive `appDataFolder` scope, keeps access tokens out of persistent app storage, and stores encrypted snapshots in the user's private application-data folder. The history list shows dated restore points newest first and retains the newest ten snapshots. Selecting a snapshot decrypts and validates the ledger and native preferences, then shows account, transaction, goal, budget, recurring-item and currency counts. The user must explicitly choose **Replace & restore**; cancelling leaves the current data untouched. Restore is never performed in the background.

### Scheduled Android backups

Daily and weekly background backups are implemented with unique WorkManager periodic work. Jobs require network connectivity and a battery that is not low. The passphrase is wrapped with AES-GCM by a non-exportable Android Keystore key; plaintext passphrases and OAuth access tokens are not stored. The worker reads the current local ledger and native preferences, encrypts a fresh snapshot, uploads it, and prunes older snapshots beyond the newest ten. It never restores or changes the ledger.

A valid Google sign-in and Drive app-data grant are required. If authorization needs user interaction, reconnect Google Drive in the app; WorkManager cannot display the interactive consent screen itself. Disconnecting revokes the Google grant where possible, signs out, cancels scheduled work and clears the wrapped passphrase. It does not delete existing cloud snapshots.

### Google Cloud Android OAuth setup

Enable the Drive API and create an **Android OAuth client** for package `com.omnipocket.android` with the SHA-1 signing-certificate fingerprint used by the installed APK. For a locally built debug APK, obtain the debug fingerprint with:

```bash
keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android -keypass android
```

Register that SHA-1 in the Android OAuth client. A release build needs its own release signing certificate and matching OAuth client. Google sign-in may require consent the first time the Drive scope is requested.

## Backup contents and safety

Backups contain local financial domain state: settings, accounts, transactions, goals, recurring schedules, budgets, tombstones and wealth snapshots. Native Android additionally includes the supported DataStore setup preferences described above. The durable offline outbox is intentionally excluded because restoring old pending bank/provider operations could duplicate an external financial action. Connected bank/provider credentials and server-side payment intents are not exported. Receipt image blobs that were never part of the domain state are not included.

The newest ten Drive snapshots are retained. Disconnecting does not delete cloud backups. The backup passphrase is not recoverable; keep it safe. Older unencrypted web backups remain restorable for backward compatibility, but should be replaced with a newly encrypted backup. Live Google OAuth and Drive transfer still require the matching Web/Android OAuth client configuration and device/account testing.


### Authorization recovery and restore safety

Scheduled workers cannot launch Google's interactive consent screen. If Google returns a recoverable authorization error, the worker records an **Action required** status and stops retrying that authorization failure indefinitely. Reconnect the Google account from Import & sync; a later scheduled run can then resume. Transient network/I/O failures remain eligible for WorkManager retry. The workspace displays the last scheduler status and the last successful scheduled backup time.

Restore spans Android DataStore preferences and the local JSON/Room ledger, which have separate transaction boundaries. OmniPocket validates the complete backup and preferences before writing, applies the preferences and ledger through a coordinated restore, and compensates by restoring the prior snapshots if a later step fails. Rollback runs even if the restore coroutine is cancelled. If a rollback itself fails, the app reports that explicitly rather than claiming the old state was preserved. Room replacement remains transactional; the JSON recovery copy is written atomically.


### Backup integrity and cross-platform compatibility

Encrypted backup envelopes are validated before key derivation: the KDF and cipher identifiers, iteration bounds, creation timestamp, 16-byte salt, 12-byte AES-GCM nonce and authentication-tag-bearing ciphertext length must all be valid. Web and Android reject damaged or oversized encrypted payloads before restore; the encrypted payload is capped at 100 MiB. AES-GCM authentication detects tampering before any ledger data is accepted. Android's unit suite includes a fixed Web Crypto-generated ciphertext fixture, so the native decryptor is checked against the actual browser-side PBKDF2-SHA-256/AES-256-GCM format rather than only testing its own encrypt/decrypt round trip.

Android Drive history and retention now accept only files named with the OmniPocket backup prefix and .json suffix. This prevents cleanup from deleting unrelated files that might share the private application-data folder.


### Backup recovery centre (web/PWA)

The Settings → Google Drive panel now reports cloud snapshot count and the newest Drive modification time, with freshness warnings based on the selected daily or weekly schedule. Restore downloads first verify Drive file name, MIME type and metadata, and enforce a 100 MiB transfer ceiling. **Verify selected backup** downloads the chosen restore point, decrypts it when encrypted, and validates the OmniPocket data collections and record limits without changing local data. A successful integrity check is distinct from restore: the user must still choose **Review & restore** and explicitly confirm replacement.


## Cross-device restore conflict protection

The web/PWA restore flow compares account, transaction, goal, recurring-schedule, budget and wealth-snapshot counts on the current device against the selected Drive snapshot. The comparison is deliberately described as an inventory rather than a merge: OmniPocket does not attempt to reconcile concurrent edits or deduplicate transactions across devices. A restore candidate remains in memory only until confirmation. Before replacing non-empty local data, OmniPocket uploads that exact local snapshot as an encrypted recovery point using the same passphrase. The restore aborts if the protection upload fails, local state changes after preview, or the selected cloud snapshot no longer matches the reviewed candidate. Only then is the cloud payload migrated and saved. Pending provider/outbox jobs and credentials remain excluded.
