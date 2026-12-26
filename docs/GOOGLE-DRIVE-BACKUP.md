# Google Drive backup setup

1. In Google Cloud Console, create or select a project and enable the **Google Drive API**.
2. Configure the OAuth consent screen and create an **OAuth client ID → Web application**.
3. Add the deployed OmniPocket origin (for GitHub Pages, `https://michaelkage.github.io`) under **Authorized JavaScript origins**. Add localhost origins only if you use a local development server.
4. Set a strong backup passphrase (at least 12 characters) in **OmniPocket → More → Google Drive → Backup encryption passphrase**. Then copy the OAuth client ID into **Google OAuth Web client ID** and select **Connect Google Drive**.
5. Review the Google consent screen. OmniPocket requests only `https://www.googleapis.com/auth/drive.appdata`, which limits access to its private application data folder; it does not request broad access to the user's Drive files.
6. Use **Back up now** for an immediate snapshot. Choose Daily, Weekly or Off for automatic backups while OmniPocket is open and a valid Google authorization is available. Browser OAuth access tokens and the backup passphrase are kept in memory only and are never persisted by OmniPocket. Each backup is encrypted in the browser with AES-256-GCM using a key derived from the passphrase with PBKDF2-SHA-256 (310,000 iterations) and a fresh random salt/IV. Google receives only ciphertext. The passphrase is not recoverable; keep it safe. Automatic backups run only while the app is open, Google authorization is valid and the passphrase remains entered in that tab. After a later browser session, reconnect and re-enter the passphrase.
7. **Restore** lists available snapshots. Choose one, select **Review & restore**, inspect the counts, then explicitly confirm. Restore replaces the local ledger on this device.

Backups contain the local financial domain state: settings, accounts, transactions, goals, recurring schedules, budgets, tombstones and wealth snapshots. The durable offline outbox is intentionally excluded: restoring old pending bank/provider operations could duplicate an external financial action. Connected bank/provider credentials and server-side payment intents are not exported by this local-state backup. Receipt image blobs that were never part of the domain state are not included.

New backups are client-side encrypted before upload. Older unencrypted OmniPocket backups remain restorable for backward compatibility, but should be replaced with a newly encrypted backup. The newest ten OmniPocket Drive backups are retained. Disconnecting removes the local authorization marker and revokes the current access token where possible; it does not delete existing Drive backups. Users can delete app data through their Google Account's third-party app controls.


## Native Android backup

The native Android **Import & sync → Encrypted full backup** action uses Android's system document picker. Select Google Drive as the destination to save a portable backup in the user's own Drive account. This is a user-initiated file save, not a background OAuth connection or automatic sync. The file uses the same interoperable PBKDF2-SHA-256 (310,000 iterations) and AES-256-GCM envelope as the web app, so it can be decrypted by either client with the same passphrase.

The Android export includes the financial ledger plus DataStore preferences: saved beneficiaries, preferred SIM subscription, selected bank profiles, selected service purposes and selected mobile operators. Android import accepts the encrypted portable envelope, validates and restores the financial ledger, then restores those native preferences. The Android file picker can also select an encrypted backup stored in Google Drive. As with web backups, the passphrase is never persisted and cannot be recovered.


## Direct Android Google Drive connection

The Android app can connect directly to a Google account and upload/download encrypted snapshots in the private Drive `appDataFolder`; this is separate from the Android document-picker export above. It requests only the `drive.appdata` OAuth scope, keeps access tokens in memory for each operation, and retains the newest ten snapshots. This is manual, user-initiated backup/restore; it does not run a background schedule.

Google Cloud setup for Android requires enabling the Drive API and creating an **Android OAuth client** for package `com.omnipocket.android` with the SHA-1 signing certificate fingerprint used by the installed APK. For a locally built debug APK, obtain the debug certificate fingerprint with `keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android -keypass android`. Register that SHA-1 in the Android OAuth client. A release build needs its own release signing certificate and matching OAuth client. Google sign-in may require consent the first time the Drive scope is requested.

The app does not request access to ordinary Drive files, does not store the access token or backup passphrase, and never uploads an unencrypted ledger. Automatic/background Android sync is not enabled; backups are triggered by the user from Import & sync.
