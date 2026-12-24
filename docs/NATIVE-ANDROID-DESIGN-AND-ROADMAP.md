# OmniPocket native Android: design and delivery plan

## Visual direction

The native client uses a restrained, editorial wealth interface rather than a generic expense-tracker template:

- Deep evergreen for primary actions and the balance surface.
- Warm off-white canvas with clean white account and activity surfaces.
- A small warm-orange accent reserved for spending and secondary emphasis.
- Large, high-contrast financial figures; compact labels; consistent 8dp spacing rhythm.
- Rounded but not pill-shaped surfaces, clear section hierarchy, and a compact five-destination navigation.
- Income and spending use consistent semantic colour and directional cues.
- No decorative chart pretending to represent account history. The current trend stroke is a visual placeholder until dated balance history is implemented.

The implementation follows Google's Material 3 / Material 3 Expressive guidance for Compose theming, typography, shapes, motion and component hierarchy:
- https://developer.android.com/develop/ui/compose/designsystems/material3
- https://developer.android.com/develop/ui/compose/designsystems/material3

Navigation glyphs are local Android vector drawables in a Material-style visual language. Google identifies Material Symbols as the current icon family and recommends downloading vector drawable XML for Android rather than depending on the older Compose Material Icons bundle:
- https://fonts.google.com/icons
- https://github.com/google/material-design-icons

The design references inform the visual system; the app's palette, layout, and screen composition remain OmniPocket-owned. Do not copy third-party app branding or proprietary screens.

## Native wealth workspace delivered in this slice

- Overview: net-worth snapshot, account count, income and spending totals, recent activity, goals, and a separate banking-tools entry.
- Accounts: active and archived account balances.
- Activity: imported transaction history with all / income / spending filters.
- Goals: progress cards and percentage bars.
- Import & sync: OmniPocket JSON backup selection, CSV statement selection, and explicit local-first sync status.
- Backup persistence: imported JSON is saved byte-for-byte in app-private storage and reloaded on next launch.
- Statement CSV staging: common date, description/narration, amount, currency, debit/credit and category headers are recognized. Rows are counted and staged for review; they are not silently posted to the ledger.
- Tests cover CSV parsing of quoted descriptions, debit/credit signs, default currency and invalid headers.

## Important boundaries

- A backup import currently persists the source JSON and renders its wealth snapshot. It is not yet a full editable Room database migration.
- Statement rows are not yet committed to the ledger. Duplicate detection, account mapping, column mapping and a review/confirm step are still required.
- Native cloud sync is not connected in this slice. The UI says so plainly; no background upload occurs.
- The wealth transaction list is currently a read/filter experience. Add/edit/delete workflows and parity-tested write operations remain to be implemented.
- The overview trend line is illustrative only and must be replaced with real balance history before release.
- DadPay USSD remains a user-mediated handoff. Dialer launch is not payment confirmation.

## Next implementation gates

1. Add a versioned Room-backed ledger and import the validated backup transactionally with rollback.
2. Build create/edit/delete transaction flows and account/goal management against the Kotlin financial engine.
3. Implement CSV review, duplicate matching, account mapping and confirmed import.
4. Define a sync provider contract and implement authenticated sync against the existing OmniPocket backend only after auth, conflict resolution, idempotency and encryption decisions are reviewed.
5. Add fixtures shared with the web ledger and parity tests for all money-moving calculations.
6. Replace illustrative chart content with actual historical balance series and complete TalkBack, font-scale, dark-theme and device-size testing.
