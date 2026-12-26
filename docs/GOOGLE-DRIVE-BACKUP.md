# Google Drive backup setup

1. In Google Cloud Console, create or select a project and enable the **Google Drive API**.
2. Configure the OAuth consent screen and create an **OAuth client ID → Web application**.
3. Add the deployed OmniPocket origin (for GitHub Pages, `https://michaelkage.github.io`) under **Authorized JavaScript origins**. Add localhost origins only if you use a local development server.
4. Copy the OAuth client ID into **OmniPocket → More → Google Drive → Google OAuth Web client ID** and select **Connect Google Drive**.
5. Review the Google consent screen. OmniPocket requests only `https://www.googleapis.com/auth/drive.appdata`, which limits access to its private application data folder; it does not request broad access to the user's Drive files.
6. Use **Back up now** for an immediate snapshot. Choose Daily, Weekly or Off for automatic backups while OmniPocket is open and a valid Google authorization is available. Browser OAuth access tokens are kept in memory only and expire; on a later browser session the user may need to reconnect.
7. **Restore** lists available snapshots. Choose one, select **Review & restore**, inspect the counts, then explicitly confirm. Restore replaces the local ledger on this device.

Backups contain the local financial domain state: settings, accounts, transactions, goals, recurring schedules, budgets, tombstones and wealth snapshots. The durable offline outbox is intentionally excluded: restoring old pending bank/provider operations could duplicate an external financial action. Connected bank/provider credentials and server-side payment intents are not exported by this local-state backup. Receipt image blobs that were never part of the domain state are not included.

The newest ten OmniPocket Drive backups are retained. Disconnecting removes the local authorization marker and revokes the current access token where possible; it does not delete existing Drive backups. Users can delete app data through their Google Account's third-party app controls.
