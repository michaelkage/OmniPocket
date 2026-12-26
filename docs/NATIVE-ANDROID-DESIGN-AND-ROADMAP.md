# OmniPocket native Android: design and delivery plan

## Visual direction

The native client uses a restrained, editorial wealth interface rather than a generic expense-tracker template:

- Reuse OmniPocket's existing web theme tokens from `theme.mjs`: light canvas `#F7F4EF`, text `#111111`, surface `#EFECE6`, evergreen accent `#3B6E52`, muted `#686962`, border `#C9C5BC`, and danger `#A33D32`.
- Dark tokens are also defined in the shared web theme: background `#121414`, surface `#1C1F1F`, text `#ECEDED`, accent `#4E8F6C`, muted `#A5AAA6`, border `#414644`, and danger `#E07B70`; native dark-mode wiring is not enabled yet.
- Keep the warm danger colour semantic for spending/errors; do not use it as a general accent.
- Mirror the shared `theme.tokens.json` 8dp baseline grid and Material typography scale for display, headline, title, body and label roles. Android currently uses the platform system font; bundling the shared Roboto Flex font and enabling the dark token set are follow-up polish tasks.
- Compact 4dp card/control geometry from the existing web shape tokens, clear section hierarchy, and a seven-destination native navigation.
- Currency is part of the product identity: the active base currency determines the primary amount mark (for example NGN ₦, USD $, GBP £, EUR €); secondary currencies retain their own symbols. The mark is a restrained editorial cue, not wallpaper or decorative noise.
- Income and spending use consistent semantic colour and directional cues.
- No decorative chart pretending to represent account history; historical charts will appear only when dated balance history is available.

The implementation follows Google's Material 3 / Material 3 Expressive guidance for Compose theming, typography, shapes, motion and component hierarchy:
- https://developer.android.com/develop/ui/compose/designsystems/material3
- https://developer.android.com/develop/ui/compose/designsystems/material3

The current native navigation glyphs are bundled Android vector drawables in a Material-style visual language. Google identifies Material Symbols as the current icon family and recommends downloading vector drawable XML for Android rather than depending on the older Compose Material Icons bundle:
- https://fonts.google.com/icons
- https://github.com/google/material-design-icons

The Android palette and type scale are derived from OmniPocket's own `theme.mjs` and `theme.tokens.json` rather than an unrelated template. Material 3 Expressive and Google Material Symbols are the external implementation references. Do not copy third-party app branding or proprietary screens.

## Native wealth workspace delivered in this slice

- Overview: net-worth snapshot, account count, income and spending totals, recent activity, goals, and a separate banking-tools entry.
- Accounts: active and archived balances, account creation with opening balance and currency, plus archive/restore controls.
- Activity: transaction history with all / income / spending filters, searchable descriptions/categories/accounts/dates, local income and spending entry, tap-to-edit supported income/expense entries, and confirmed deletion from the local working copy.
- Calendar & recurring: month grid with recorded ledger activity visually distinguished from planned occurrences; recurring salary, rent, subscriptions and bills support weekly, monthly and yearly cadence, optional end dates, and explicit Mark posted actions. Planned items never change balances until posted. Posting writes an idempotency key to the ledger and advances the next due date, preserving month-end anchors (for example the 31st remains the 31st where possible).
- Statistics: monthly income/spending/net cash flow and current-month category spending are derived from effective dated transactions. Currency conversion is included only when the transaction has a usable rate or override. Historical net-worth lines use saved, base-currency daily snapshots only; no generated or interpolated balances are plotted. With no snapshots, the screen explains why no history chart is available.
- Goals & budgets: savings-goal progress, monthly category budgets, spending-to-limit progress, over-budget state, and local creation. Budget progress is calculated from effective expense transactions matching category, month and currency.
- Import & sync: OmniPocket JSON backup selection, CSV statement staging, destination-account mapping, currency checks, explicit confirmation, duplicate suppression and local-first sync status.
- Backup persistence: the selected JSON is copied byte-for-byte into app-private storage on initial import and reloaded on next launch; subsequent native entries update only this app-private working copy, never the user's source file.
- Statement CSV import: common date, description/narration, amount, currency, combined debit/credit and separate debit/credit columns, and category headers are recognized. Dates are normalized, the user maps rows to an active account, currency must match, and posting requires explicit confirmation. Exact account/date/type/amount/currency/description duplicates are skipped, including duplicates within the same statement.
- Tests cover CSV parsing of quoted descriptions, debit/credit signs, common date formats, default currency and invalid headers, plus account creation/archive, statement duplicate/currency safeguards, recurring occurrence idempotency, monthly date advancement and backup parsing.

## Important boundaries

- A backup import currently creates an app-private working copy and renders its wealth snapshot. It is not yet a full Room database migration.
- Statement import currently supports common CSV headers and one destination account per import. Bank-specific column mapping, multi-account split imports and stronger duplicate reconciliation remain future work.
- Native cloud sync is not connected. Encrypted full backup export/import is available through Android’s system document picker; users may choose Google Drive as the file destination. This is manual file transfer, not background OAuth sync.
- Native income and spending creation, transaction edit/delete, goal creation, monthly category budget creation, account creation, archive/restore, recurring schedules and recurring posting are implemented against the local JSON working copy. Goal and budget editing/deletion remain outstanding.
- Statistics and historical charts are delivered. Cash-flow and category summaries are derived from effective dated transactions; historical net-worth charts use saved daily snapshots only. No illustrative or interpolated balances are plotted.
- The native client still imports a backup into an app-private JSON working copy rather than migrating it into a versioned Room database. Transactional Room migration is the next major persistence milestone. The encrypted portable backup now includes Android DataStore preferences and saved beneficiaries.
- DadPay USSD remains a user-mediated handoff. Dialer launch is not payment confirmation.

## Next implementation gates

1. Add a versioned Room-backed ledger and import the validated backup transactionally with rollback.
2. Complete goal and budget edit/delete flows, then add receipt attachment and card settlement tracking.
3. Expand CSV import with bank-specific column mapping, multi-account split imports and stronger duplicate reconciliation.
4. Migrate the app-private JSON working copy into a versioned Room database with transactional backup import, rollback and schema migration tests.
5. Define a sync provider contract and implement authenticated sync against the existing OmniPocket backend only after auth, conflict resolution, idempotency and encryption decisions are reviewed.
6. Add fixtures shared with the web ledger and parity tests for all money-moving calculations.
7. Complete TalkBack, font-scale, dark-theme and device-size testing, then validate historical snapshots against the web ledger and expand reporting filters.
