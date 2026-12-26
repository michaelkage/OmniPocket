# Omni AI Action Engine

## What it does

The Action Engine is the provider-neutral boundary between an AI model and financial execution. OpenAI, Anthropic, Gemini, custom OpenAI-compatible models, and a future hosted Omni model all produce the same \`omnipocket.action\` v1 contract. Model output is untrusted input: the browser validates it, the server validates it again, and no model can approve or execute an action.

The first supported intent types are:

- \`payment\`: bill, merchant or service payment.
- \`transfer\`: bank-to-bank transfer.

Amounts are integer minor units (for NGN, 100 kobo = ₦1). Floating-point amounts are never used for approval, fee or limit arithmetic.

## Lifecycle

\`draft → quoted → approved → executing → completed\`

Scheduled actions use:

\`draft → quoted → scheduled → executing → completed\`

Other terminal or guarded states are \`cancelled\`, \`expired\`, \`failed\` and \`needs_reconciliation\`. A scheduled action is approved only after its exact schedule, expiry, recipient, source, amount and provider quote are reviewed. Users can cancel draft, quoted, approved and scheduled intents. An action already claimed for execution cannot be cancelled.

The approval hash binds the immutable action payload to the exact fee, total, quote reference and quote expiry. The database trigger rejects changes to approved destination, source, amount, currency, schedule, expiry, encrypted recipient details or approval hash. To change any of those values, create a new intent and approve it again.

## Server boundary

The browser calls \`supabase/functions/omni-actions\`. User operations authenticate the bearer token with Supabase Auth and then use a server-only service-role client for writes. The service-role key is never shipped to the browser. Direct authenticated table writes are revoked; RLS permits users to read only their own permission, intent and audit rows.

Recipient details (bank account number, phone and payment reference), plus the memo, are encrypted with AES-256-GCM before they are written to Postgres. The plaintext memo column is intentionally left empty. The encryption key is a 32-byte base64 secret held only by the Edge Function. The database stores masked display details, ciphertext, IV and a SHA-256 payload hash. The UI exposes a server-side audit trail. Audit events deliberately exclude recipient and secret fields.

The server re-checks action permissions, emergency pause, source-account allowlist, provider allowlist, currency, per-transaction limit, daily limit, approval hash and expiry before quote, approval and execution. Approval and execution claims take a per-user/UTC-day Postgres advisory lock and reserve the fee-inclusive total in the same transaction, preventing concurrent requests from overspending the daily cap. Execution uses a conditional status update as an atomic claim and sends the stable intent idempotency key to the provider adapter. Uncertain provider outcomes are locked as \`needs_reconciliation\`; the engine must not blindly submit them again.

## Provider adapters and current live status

Adapters implement two server-only methods:

- \`quote(payload)\` returns a provider-sourced fee, currency, quote reference and quote expiry.
- \`execute(payload, idempotencyKey)\` returns a definitive completed/failed result or an uncertain result that requires reconciliation.

The adapter registry is intentionally empty at this stage. Daily caps are reserved atomically using a per-user/day Postgres advisory lock; limits include the provider fee, not only the principal amount, and are calculated independently per currency so NGN, USD, GBP and EUR are never added together. The OmniPocket Supabase project (`cgdfrmdghosgtvvprmix`, `eu-west-1`) has now been identified and the Action Engine migration and `omni-actions` Edge Function are deployed. The function's encryption/worker secrets and trusted scheduler still require configuration, and no transfer/bill-payment provider credentials or adapter are installed. Consequently:

- Intent contract, database schema and RLS, permission enforcement, encryption code, approval integrity, cancellation and scheduled execution orchestration are deployed to the selected project.
- The Edge Function is ACTIVE, but intent creation remains unavailable until its required secrets are configured.
- Fee quoting, approval and money movement remain locked until a real adapter is installed and verified in that project's sandbox.
- No test or simulation is represented as a real transfer.

VTpass/Flutterwave service checkout is a separate existing integration; its credentials and product semantics do not automatically authorize general bank transfers.

## Setup

1. Select the OmniPocket Supabase project `cgdfrmdghosgtvvprmix`. Do not deploy this migration to an unrelated project.
2. Apply migrations with `supabase db push`.
3. Deploy the `omni-actions` Edge Function.
4. In **Authentication → Sign In / Providers**, enable **Anonymous sign-ins**. OmniPocket's existing Supabase client creates an anonymous authenticated session before calling Edge Functions. Anonymous users can lose access if they clear browser data or switch devices, so permanent account linking is required before relying on cloud-stored action history in production. Add CAPTCHA and suitable rate limits before opening anonymous sign-in to the public.
5. Configure the two application-specific Edge Function secrets. Supabase injects the project URL and API keys automatically; the function supports both modern key dictionaries and legacy injected variables:
   - `OMNI_ACTION_ENCRYPTION_KEY` (32 random bytes, base64 encoded)
   - `OMNI_ACTION_WORKER_TOKEN` (long random secret for scheduled worker calls)
   - `ALLOWED_ORIGIN` is optional; it defaults to `https://michaelkage.github.io`.

   From the repository root, run `bash scripts/configure-omni-action-secrets.sh` after installing and authenticating the Supabase CLI. The script generates both secrets locally, sends them directly to project `cgdfrmdghosgtvvprmix`, and deletes its temporary file. It never prints or commits secret values. You can also add the two values manually under **Project → Edge Functions → Secrets** in the Supabase Dashboard.
6. Add and test a provider adapter. It must quote fees before approval and support idempotent execution/reconciliation.
7. Configure a trusted scheduler to POST `{"action":"execute_due"}` to the function with `x-omni-worker-token`. Do not expose this token in the browser. Until a provider adapter is configured, due actions remain blocked rather than being falsely marked successful.

The function sets `verify_jwt = false` because the same endpoint accepts user-JWT calls and a separately authenticated worker call. Every user operation manually validates the Supabase bearer token with `auth.getUser`; worker operations require a constant-time comparison of the dedicated worker secret. Never remove either check.

## Tests

Run:

\`\`\`sh
npm test
npm run test:e2e
\`\`\`

The action contract tests cover amount conversion, schema validation, expiry, schedule constraints and canonical hashing. Static contract tests cover server auth, encryption, permission checks, approval integrity, RLS, direct-write revocation and the worker gate.
