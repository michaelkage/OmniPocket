# OmniPocket native Android migration

## Direction

OmniPocket is becoming a native Android product while its web/PWA remains a supported first-class client. The native app is additive, not a replacement for the current web deployment. The financial engine must not be rewritten casually.

## What this foundation contains

- Standalone Gradle Android application using Kotlin, Jetpack Compose Material 3, Java 17 and API 26+.
- DadPay native banking workflow and supporting source imported into this repository:
  - USSD command validation and construction
  - explicit transfer review screens
  - local beneficiary and preferred-SIM storage with Preferences DataStore
  - Android SIM discovery and safe PhoneAccountHandle mapping
  - carrier balance shortcuts and network diagnostics
  - DadPay unit tests for USSD and SIM routing policy
- App identity is OmniPocket (com.omnipocket.android). The original DadPay package is retained internally for this first migration slice to minimize risky changes to proven telephony code.

## Preserve the existing product

The root web app, JavaScript domain engine, IndexedDB persistence, Supabase provider boundary, PWA manifest/service worker, GitHub Pages workflow and existing test suite remain untouched. The Android module is additive.

## Target architecture

1. Native presentation: Compose navigation and native Android capabilities.
2. Financial domain: preserve existing semantics for accounts, transactions, balances, goals, FX and reconciliation. Port operations incrementally with parity tests; do not create a second accounting truth.
3. Persistence: define a versioned repository contract and explicit import/export/migration path before switching any user's source of truth. Keep web IndexedDB data intact.
4. Banking handoff: DadPay remains a user-mediated USSD launcher. The native app never collects PIN/OTP, automates a bank session, or marks a payment successful because a dialer intent launched.
5. Provider sync: keep production credentials and bank provider data behind the existing server-side Supabase boundary.
6. Web/PWA: continue shipping the current web client. Native-only functions are capability-gated; unsupported browsers retain existing behavior.

## Phased delivery

- [x] Establish Android Gradle application module and Compose baseline.
- [x] Import DadPay USSD, SIM routing, local beneficiary, diagnostics and UI foundations with its unit tests.
- [x] Add a read-only native preview for existing OmniPocket JSON backups, with parser tests and calculated net worth, account balances and goal progress.
- [x] Port the first Kotlin ledger parity slice: effective transaction filtering, historical account balances, transfers, FX conversion, net worth and goal progress.
- [ ] Build a unified OmniPocket native shell and navigation across Wealth, Activity, Accounts, Goals, Import and Pay.
- [ ] Turn the read-only backup preview into a verified, transactional import after the Kotlin domain and persistence layers are ready.
- [x] Start the Kotlin financial-domain parity layer for account balances, effective transactions, transfers, FX conversion, net worth and goal progress, with unit tests.
- [ ] Complete parity for remaining domain functions and run shared fixture comparisons against the JavaScript engine.
- [ ] Add explicit, tested data migration and backup/restore between web and Android.
- [ ] Connect native sync to the existing Supabase provider boundary.
- [ ] Add Android CI, debug APK artifacts, release signing through secrets and physical-device SIM/USSD validation.
- [ ] Keep the web/PWA release and test workflows green throughout.

## Safety and verification notes

DadPay's Kuda biller code and all carrier/bank USSD shortcodes must be re-verified with the provider before production promotion. Android emulator CI cannot prove dual-SIM routing, carrier USSD availability or bank transaction completion; physical-device tests are mandatory. A handoff is recorded as initiated/pending until the user reconciles it against bank activity.
