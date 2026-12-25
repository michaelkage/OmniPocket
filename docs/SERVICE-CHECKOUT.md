# Direct service checkout

OmniPocket's direct airtime/data checkout uses a server-side Flutterwave + VTpass flow. Provider secret keys never reach the browser.

## Supabase Edge Function secrets

- FLW_SECRET_KEY — Flutterwave test key first; replace with live key only after merchant onboarding and end-to-end test approval.
- FLW_WEBHOOK_SECRET_HASH — same secret hash configured in Flutterwave Dashboard → Settings → Webhooks.
- VTPASS_API_KEY, VTPASS_PUBLIC_KEY, VTPASS_SECRET_KEY — VTpass API credentials.
- VTPASS_ENV=sandbox for sandbox. Change to live only after successful sandbox testing and funding the VTpass wallet.
- OMNIPOCKET_APP_URL — exact deployed app URL including its path, e.g. https://michaelkage.github.io/OmniPocket/.
- ALLOWED_ORIGIN — deployed app origin, e.g. https://michaelkage.github.io.

Deploy supabase/functions/service-checkout with JWT verification disabled because the same function accepts Flutterwave webhooks. The function manually authenticates all normal actions; webhook requests must carry the configured verif-hash. Configure Flutterwave's webhook URL as <SUPABASE_URL>/functions/v1/service-checkout.

## Flow and safety

1. The app requests current data variations from VTpass. Bundle names and prices come from the provider catalogue, not hardcoded client values.
2. The customer chooses a service, recipient phone, bundle/amount and receipt email. The server validates the selection and stores an idempotent awaiting_payment order.
3. Flutterwave hosted checkout collects NGN payment. The browser redirect is never treated as proof of payment.
4. The Edge Function verifies the Flutterwave transaction server-side and checks the exact reference, NGN currency and exact order amount.
5. Only a verified payment can trigger a VTpass purchase. The VTpass request ID is generated in Africa/Lagos time and remains stable for reconciliation.
6. Provider pending/ambiguous outcomes are re-queried with the same reference. A timeout never causes an automatic second vend. Orders requiring manual reconciliation remain marked as such.

## Go-live checklist

- Confirm VTpass merchant KYC and fund the VTpass wallet.
- Confirm Flutterwave merchant onboarding, supported payment methods and webhook secret hash.
- Set sandbox secrets and run successful, failed, pending and timeout scenarios before enabling live mode.
- Verify the exact app return URL and webhook URL.
- Confirm customer-facing processor fees and refund/support policy.
- Set VTPASS_ENV=live and live provider credentials only after all checks pass.

The implementation is not live until these secrets are configured in the actual OmniPocket Supabase project and the sandbox flow is verified. No provider keys belong in GitHub source, the browser bundle or Android app.