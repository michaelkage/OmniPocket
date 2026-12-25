
import assert from "node:assert/strict";
import fs from "node:fs";
const fn = fs.readFileSync("supabase/functions/service-checkout/index.ts", "utf8");
const migration = fs.readFileSync("supabase/migrations/20261225190000_service_checkout.sql", "utf8");
for (const marker of [
  "FLW_SECRET_KEY", "VTPASS_API_KEY", "VTPASS_PUBLIC_KEY", "VTPASS_SECRET_KEY",
  "FLW_WEBHOOK_SECRET_HASH", "OMNIPOCKET_APP_URL", "Africa/Lagos",
  "service-variations?serviceID=", "/transactions/", "/requery", "/pay",
  "verif-hash", "idempotencyKey", "needs_reconciliation",
  "No duplicate purchase was submitted", "Never resend a vend automatically",
]) assert(fn.includes(marker), "service checkout security/flow marker missing: " + marker);
assert(fn.includes('Number(tx.amount) !== order.amount_minor / 100'), "verified payment amount must match order exactly");
assert(fn.includes('tx.currency !== "NGN"'), "only NGN payment can fulfil Nigerian service order");
assert(fn.includes('tx.status !== "successful"'), "unverified payment must not fulfil order");
assert(fn.includes('.eq("status", "paid")'), "provider fulfilment must claim a paid order atomically");
assert(migration.includes("unique (user_id, idempotency_key)"), "order creation must be idempotent per user");
assert(migration.includes("for select to authenticated using ((select auth.uid()) = user_id)"), "users may only read their own orders");
assert(migration.includes("revoke all on public.service_orders from anon, authenticated"), "clients must not write service order status");
console.log("OmniPocket service checkout contract tests passed");
