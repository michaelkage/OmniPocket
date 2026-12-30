# OmniPocket

OmniPocket is a multi-purpose financial services platform. People can use everyday services such as bank transfers, USSD handoffs, data purchases and currency conversion without tracking expenses; optional wealth, account and money-management tools are available when they want them.

## V1 foundation

- Multiple supported account types and currencies
- Base-currency net worth aggregation
- Income, expense, transfer, withdrawal, and reconciliation transactions
- Two-sided transfers between accounts
- Cross-currency transfers with calculated or manually supplied FX
- Historical transaction dates
- `Handle later` status for quick entries
- Multiple goals with account selection
- Hideable financial values
- Local-first persistence with a versioned state migration path
- PWA shell and offline mode foundation

## Architecture direction

The financial state is treated as a domain model rather than a collection of UI counters. Transactions describe money movement; account balances are maintained as the current materialized state; reconciliation is recorded as an adjustment rather than silently changing history.

The current persistence adapter uses IndexedDB as the primary local store, with a one-time migration from the original localStorage snapshot. localStorage remains a marked recovery fallback only when IndexedDB is unavailable or a write fails; a marked fallback takes precedence over an older IndexedDB snapshot on the next load. The domain model is intentionally separated from the UI so the storage and synchronization adapters can evolve without rewriting the product model.

## Status

Active V1 development.


## Operational completion

The current build includes historical wealth snapshots, cached/live FX handling, dashboard workspace controls, account connection lifecycle, payment intents and reconciliation, local CSV/XLSX statement import, local receipt OCR, offline bank-sync queueing, anonymous-session email linking, PWA health handling, exports, and static/domain smoke checks.

Production provider credentials remain server-side. OmniPocket does not treat an external bank-app or USSD handoff as successful until provider/bank activity can be reconciled.


## Production hardening

The bank pipeline now uses Supabase as the canonical provider-data boundary and the PWA as a local projection. Bank sync has explicit freshness/reconciliation state, transaction provenance, duplicate fingerprints, provider adapters, webhook event persistence and operational diagnostics. See docs/IMPLEMENTATION-40.md for the complete 40-item implementation map.

## Deployment

`pages.yml` generates `_build.js` at deploy time and **fails the build** if these GitHub repository variables are missing (Settings → Secrets and variables → Actions → Variables):

- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`
- `MONO_PUBLIC_KEY` (optional)

Locally, `_build.js` carries committed defaults so the app runs without setup.

Database changes are applied with `supabase db push`; migrations are the only source of truth for the schema, and `npm test` fails if an edge function writes a column no migration creates.


## Native Android

A native Android application is being developed alongside the existing web/PWA. The additive Kotlin/Jetpack Compose module lives in [android/](android/) and the DadPay USSD/SIM-routing foundation is being integrated there. See [docs/NATIVE-ANDROID-MIGRATION.md](docs/NATIVE-ANDROID-MIGRATION.md) for scope, architecture, safeguards and delivery phases. The existing web client and its financial data model remain supported.


## Money management

The web app includes dedicated **Budgets** and **Recurring payments** workspaces. Budgets support weekly, monthly, quarterly and yearly limits, convert eligible expenses into the budget currency, and exclude pending, failed, reversed, superseded and review-only activity. Recurring schedules support income and expenses, explicit next dates, pause/resume, and a deliberate **Record as paid** action. Recording creates a linked ledger transaction, updates the account balance through the canonical balance engine, and advances that occurrence exactly once. Schedules are reminders and forecasts only; they never initiate payments. Historical recurring-pattern detection remains separate from user-managed schedules.\n\nThe Insights workspace includes ledger-based financial reports with selectable 6/12/24-month and year-to-date periods, monthly income-versus-expense comparisons, category breakdowns, savings-rate KPIs, month drill-downs and CSV export. Reports convert effective recorded movements to base currency and exclude pending, failed, reversed, superseded, review-only and transfer movements. The Home Money Overview combines period-based recorded income, expenses and net savings with active account balances, budget health and normalized recurring commitments. Its income and expense totals drill into the matching Activity period. The Activity ledger includes last-30-day cash-flow totals, direct income/expense/transfer entry, flexible categories, date/type/status/category filters, and CSV export of matching transactions.

## Financial services experience

The primary Services workspace puts payments, GTBank USSD shortcuts (data purchase, balance check, bank transfers and Kuda top-up) and a standalone FX converter ahead of optional personal-finance tracking. USSD handoffs open the device dialer and are completed by the bank or mobile operator; OmniPocket does not claim that a dialer handoff is a successful payment. The FX tool uses the app's current cached/live rate matrix and labels the result as indicative. The web client cannot select a SIM or verify USSD completion; the native Android DadPay SIM-routing layer remains the platform for explicit SIM selection.

## Nigerian mobile services

The native Android Services shortcuts support per-SIM handoff for airtime recharge, data-plan menus, airtime/data balance checks and sharing. The web Services workspace offers the same harmonised USSD starting codes where a phone dialer is available. Codes are based on the Nigerian Communications Commission's harmonised short-code publications: `*310#` airtime balance, `*311#` credit recharge, `*312#` data plan, `*321#` sharing, and `*323#` data-plan balance. Carrier menus, bundle catalogue, prices and final purchase confirmation remain with the mobile network. GTBank's separate `*737*4#` data-purchase route remains available as a distinct bank-funded option.


## Personalised everyday-finance setup

Native Setup starts by asking what the customer wants to do: banking/transfers, mobile data, airtime, bills/subscriptions, optional money tracking, and FX. Customers can select multiple purposes, banks and mobile operators. The choices are stored locally in Android DataStore. The preferred SIM can be selected separately, and the Services screen shows the selected banks' main USSD entry points.

The initial Nigerian bank directory includes GTBank (*737#), Access (*901#), Zenith (*966#), UBA (*919#), FirstBank (*894#), Fidelity (*770#), Stanbic IBTC (*909#), Sterling (*822#), Wema (*945#), Union (*826#), Polaris (*833#), FCMB (*329#), Ecobank (*326#) and Keystone (*7111#). These are bank menu entry points, not universal deep links for every transaction type. The bank's own menu handles registration, authorization, fees and final confirmation. Customers should verify the code with their bank before use.

Reference lists: [Pryme Nigerian bank USSD guide](https://www.mypryme.com/blog/ussd-codes-all-nigerian-banks-list), [AbokiCalculator bank code guide](https://abokicalculator.com/nigeria-bank-ussd-codes/), and [FirstBank ways to bank](https://www.firstbanknigeria.com/Switch_Issue1_2023.pdf).


## Direct airtime and data checkout

The Services workspace includes a provider-backed checkout UI for airtime and mobile data. The server-side Supabase function integrates Flutterwave hosted payment and VTpass catalogue, fulfilment and status requery. Payment must be verified server-side before VTpass is called. Ambiguous provider outcomes are reconciled with the original request ID and are never blindly resubmitted. See docs/SERVICE-CHECKOUT.md for required secrets, webhook setup, sandbox testing and go-live controls. Provider credentials and a configured merchant funding/payment path are required before live purchases can be enabled.


## Omni AI financial action engine

Omni AI now has a provider-neutral [`omnipocket.action` v1 JSON Schema](schemas/omnipocket.action.v1.schema.json) for payment and bank-transfer intents, a dedicated review workspace, server-backed granular permissions, per-transaction and daily limits, source-account/provider/currency allowlists, an emergency pause, expiry, scheduled approval, cancellation and a visible server audit trail. Approval and execution reserve fee-inclusive daily limits atomically in Postgres, calculated separately per currency. AI can fill suggested form fields but cannot approve or execute an action.

The Supabase Action Engine encrypts recipient details with AES-256-GCM, stores only masked recipient details alongside the ciphertext, validates user ownership and permissions server-side, binds approvals to an immutable action/fee/total hash, and uses idempotent execution claims. Uncertain provider results are held for reconciliation rather than blindly resubmitted. See [docs/OMNI-ACTION-ENGINE.md](docs/OMNI-ACTION-ENGINE.md) for the schema, lifecycle, secrets and scheduler setup.

**Backend deployment status (26 December 2026):** the OmniPocket Supabase project (`cgdfrmdghosgtvvprmix`, `eu-west-1`) is now selected. The `omni_ai_action_engine` migration is applied and the `omni-actions` Edge Function is deployed (ACTIVE, version 1). The function's required encryption/worker secrets and a trusted scheduler still need configuration. The provider adapter registry remains empty and fail-closed; live fee quotes, approvals and money movement are not enabled. No live transfer or payment is claimed.


## Google Drive backup

The Settings workspace can connect a user's own Google Drive using Google Identity Services and the narrow `drive.appdata` OAuth scope. OmniPocket stores versioned JSON snapshots in the hidden Drive `appDataFolder`, retains the newest ten restore points, and supports manual and daily/weekly automatic backups while the app is open and Google authorization is valid. Backups are encrypted in the browser with AES-256-GCM and PBKDF2-SHA-256 before upload; Google receives ciphertext only. The backup passphrase and OAuth access token are memory-only, never persisted, and cannot be recovered. Automatic backups run only while the app is open and the passphrase remains entered in that tab; users may need to reconnect and re-enter it in a later browser session. Restore previews record counts and replaces the current local ledger only after explicit confirmation. Pending provider/outbox jobs are deliberately excluded from restore so an old backup cannot replay a money movement. Google OAuth Web client setup and authorized JavaScript origins are required; see [docs/GOOGLE-DRIVE-BACKUP.md](docs/GOOGLE-DRIVE-BACKUP.md).


The native Android Import & sync workspace can also export an encrypted, cross-platform backup through Android's document picker. Users can choose Google Drive as the destination. It includes the financial ledger and Android DataStore preferences (saved beneficiaries, preferred SIM, selected banks, purposes and mobile operators). The portable AES-256-GCM/PBKDF2-SHA-256 file can be restored in the web or Android client with the same passphrase. Android also supports direct Drive backup history, selecting older restore points with a validated preview and explicit replace confirmation, plus daily/weekly WorkManager backups. Scheduled backups require network and a battery that is not low; the passphrase is wrapped by a non-exportable Android Keystore key. Google sign-in must remain valid. Disconnect cancels scheduled work and clears the wrapped passphrase without deleting cloud snapshots. Live Google OAuth still requires a matching Android OAuth client and device testing.


Android and web Google Drive backup safety, authorization recovery and restore rollback are documented in `docs/GOOGLE-DRIVE-BACKUP.md`. Encrypted restores validate the KDF/cipher parameters, salt, nonce, authentication tag and a 100 MiB payload ceiling; Android tests decrypt a fixed Web Crypto-generated fixture to guard cross-platform compatibility. Android Drive retention only prunes files matching OmniPocket's own backup filename pattern.


The web Google Drive panel includes a recovery-readiness view with snapshot freshness and an on-demand integrity check for a selected backup. Verification decrypts and validates the backup without modifying local data; restore remains a separate, explicitly confirmed operation. Drive downloads validate file metadata and enforce a 100 MiB transfer ceiling.


### Cross-device restore protection

Before a web/PWA restore replaces a non-empty device ledger, OmniPocket now shows a local-versus-cloud collection comparison and requires a separate confirmation. It first uploads the current device state as another encrypted Drive recovery point, then checks that the local ledger and selected cloud snapshot have not changed since review. If either has changed, or the protective upload fails, restore stops without replacing local data. This is a recovery safeguard, not an automatic merge or live synchronization; collection counts are a high-level inventory, and users should verify the exact snapshot before confirming. Pending provider/outbox work remains excluded.


## Encrypted multi-device sync

OmniPocket includes an opt-in, local-first sync engine backed by Supabase Realtime and an append-only revisioned event log. Each financial record change is encrypted in the browser with PBKDF2-HMAC-SHA-256 (310,000 iterations) and AES-256-GCM before upload; Supabase stores ciphertext and limited routing metadata, not readable ledger values. Users must link/sign in with the same permanent email account and enter the same sync passphrase on every device. The passphrase and derived key are memory-only. Local edits are durably queued in IndexedDB while offline; Realtime notifications trigger incremental catch-up from the server event sequence. Concurrent edits to the same record are detected by unique per-record revisions and pause sync rather than silently overwrite either copy. First-time setup refuses to merge two non-empty ledgers automatically; use the encrypted Google Drive restore workflow to select a starting ledger. Bank connection objects, provider credentials, payment intents and provider/outbox jobs are excluded. This is an opt-in sync layer; live multi-device account testing is still required before claiming production readiness.


## Native Android Cloud Sync

Android now has the native half of the existing encrypted Cloud Sync protocol: email OTP authentication, a device-bound Keystore session vault, a durable encrypted Room outbox, the web-compatible entity projection, encrypted local baseline, ordered event pull, idempotent event upload, and conflict-safe remote application. Ledger mutations are captured through the native wealth workflow. The Import & sync screen lets a signed-in user unlock, manually run **Sync now**, or pause sync with the same 12+ character passphrase used on the web. Manual sync refreshes the device-bound auth session; normal ledger saves stay responsive and queue encrypted events locally if the network is unavailable.

The protocol matches the web client's PBKDF2-HMAC-SHA-256 derivation (310,000 rounds), AES-256-GCM v2 envelope and event-bound AAD. Financial values are encrypted before upload. Provider credentials, bank connection objects, Android-only preferences, payment intents and money-movement outbox jobs are excluded. Initial sync refuses to merge two non-empty ledgers; same-record edits and revision gaps pause without automatic overwrite. Remote ledger application uses the existing compensating JSON/Room restore path.

Configure both Supabase email templates to display `{{ .Token }}` for Android numeric OTP entry. Android still needs real-device OTP and two-device synchronization testing before production readiness can be claimed. See [docs/NATIVE-CLOUD-SYNC.md](docs/NATIVE-CLOUD-SYNC.md).
