# OmniPocket native Android: design and delivery plan

## Visual direction

The native client uses a restrained, editorial wealth interface rather than a generic expense-tracker template:

- Reuse OmniPocket's existing web theme tokens from `theme.mjs`: light canvas `#F7F4EF`, text `#111111`, surface `#EFECE6`, evergreen accent `#3B6E52`, muted `#686962`, border `#C9C5BC`, and danger `#A33D32`.
- Dark tokens are also defined in the shared web theme: background `#121414`, surface `#1C1F1F`, text `#ECEDED`, accent `#4E8F6C`, muted `#A5AAA6`, border `#414644`, and danger `#E07B70`; native dark-mode wiring is not enabled yet.
- Keep the warm danger colour semantic for spending/errors; do not use it as a general accent.
- Mirror the shared `theme.tokens.json` 8dp baseline grid and Material typography scale for display, headline, title, body and label roles. Android currently uses the platform system font; bundling the shared Roboto Flex font and enabling the dark token set are follow-up polish tasks.
- Compact 4dp card/control geometry from the existing web shape tokens, clear section hierarchy, and a five-destination native navigation.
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
- Accounts: active and archived account balances.
- Activity: transaction history with all / income / spending filters, plus local income and spending entry flows.
- Goals: progress cards, percentage bars and local goal creation.
- Import & sync: OmniPocket JSON backup selection, CSV statement selection, and explicit local-first sync status.
- Backup persistence: the selected JSON is copied byte-for-byte into app-private storage on initial import and reloaded on next launch; subsequent native entries update only this app-private working copy, never the user's source file.
- Statement CSV staging: common date, description/narration, amount, currency, debit/credit and category headers are recognized. Rows are counted and staged for review; they are not silently posted to the ledger.
- Tests cover CSV parsing of quoted descriptions, debit/credit signs, default currency and invalid headers.

## Important boundaries

- A backup import currently creates an app-private working copy and renders its wealth snapshot. It is not yet a full Room database migration.
- Statement rows are not yet committed to the ledger. Duplicate detection, account mapping, column mapping and a review/confirm step are still required.
- Native cloud sync is not connected in this slice. The UI says so plainly; no background upload occurs.
- Native income and spending creation plus goal creation are implemented against the local JSON working copy. Transaction edit/delete, account management, goal edit/delete and broader parity-tested write operations remain outstanding.
- The overview trend line is illustrative only and must be replaced with real balance history before release.
- DadPay USSD remains a user-mediated handoff. Dialer launch is not payment confirmation.

## Next implementation gates

1. Add a versioned Room-backed ledger and import the validated backup transactionally with rollback.
2. Build create/edit/delete transaction flows and account/goal management against the Kotlin financial engine.
3. Implement CSV review, duplicate matching, account mapping and confirmed import.
4. Define a sync provider contract and implement authenticated sync against the existing OmniPocket backend only after auth, conflict resolution, idempotency and encryption decisions are reviewed.
5. Add fixtures shared with the web ledger and parity tests for all money-moving calculations.
6. Replace illustrative chart content with actual historical balance series and complete TalkBack, font-scale, dark-theme and device-size testing.
