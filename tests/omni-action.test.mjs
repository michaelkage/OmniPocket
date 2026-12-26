import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";

const contractSource=fs.readFileSync("omni-action-contract.js","utf8");
const context={crypto:webcrypto,TextEncoder,Intl,Date,Math,Number,String,Array,Object,Set,JSON,module:{exports:{}}};
vm.runInNewContext(contractSource,context);
const C=context.module.exports;
assert.equal(C.VERSION,1);
assert.equal(C.minorUnits("15000.50","NGN"),1500050);
assert.equal(C.minorUnits("0.01","USD"),1);
assert.throws(()=>C.minorUnits("12.345"),/two decimal places/);
assert.throws(()=>C.minorUnits("0"),/greater than zero/);

const clock=Date.parse("2026-12-26T10:00:00.000Z");
const intent=C.normalize({
  id:"7a1b2c3d-4e5f-4678-9123-123456789abc",
  idempotencyKey:"8a1b2c3d-4e5f-4678-9123-123456789abc",
  type:"transfer",amount:"15000.50",currency:"NGN",provider:"auto",
  sourceAccountRef:"account-local-123",
  recipient:{name:"Ada",bankName:"Example Bank",bankCode:"001",accountNumber:"0123456789"},
  destination:{label:"Example Bank · Ada",kind:"bank_account"},
  memo:"Rent contribution",
  createdAt:new Date(clock).toISOString(),
  executeAt:new Date(clock+2*60*60*1000).toISOString(),
  expiresAt:new Date(clock+24*60*60*1000).toISOString()
},{clock});
assert.equal(intent.amountMinor,1500050);
assert.equal(intent.recipient.accountNumber,"0123456789");
assert.equal(C.validate(intent,{clock}).length,0);
assert.equal(intent.schema,"omnipocket.action");
assert.equal(intent.schemaVersion,1);

const reordered={...intent,recipient:{...intent.recipient},destination:{...intent.destination}};
assert.equal(C.canonical(intent),C.canonical(reordered));
assert.equal(await C.digest(intent),await C.digest(reordered));
assert.match(await C.digest(intent),/^[0-9a-f]{64}$/);
assert.equal(C.formatMoney(1500050,"NGN").includes("15,000.50"),true);

assert.throws(()=>C.normalize({...intent,recipient:{...intent.recipient,accountNumber:"1234"}},{clock}),/10-digit account number/);
assert.throws(()=>C.normalize({...intent,executeAt:new Date(clock+25*60*60*1000).toISOString(),expiresAt:new Date(clock+24*60*60*1000).toISOString()},{clock}),/expiry must be after/);
assert.throws(()=>C.normalize({...intent,expiresAt:new Date(clock-1000).toISOString()},{clock}),/expired/);
assert.throws(()=>C.normalize({...intent,amountMinor:1.5},{clock}),/positive integer/);
const payment=C.normalize({
  type:"payment",amount:"500",currency:"NGN",provider:"auto",sourceAccountRef:"account-local-123",
  recipient:{name:"Power Company",reference:"INV-1001"},destination:{label:"Electricity bill"},
  createdAt:new Date(clock).toISOString(),expiresAt:new Date(clock+60*60*1000).toISOString()
},{clock});
assert.equal(payment.type,"payment");
assert.equal(C.validate(payment,{clock}).length,0);

const html=fs.readFileSync("index.html","utf8");
const center=fs.readFileSync("omni-action-center.js","utf8");
const ai=fs.readFileSync("omni-ai.js","utf8");
const edge=fs.readFileSync("supabase/functions/omni-actions/index.ts","utf8");
const migration=fs.readFileSync("supabase/migrations/20261226110000_omni_ai_action_engine.sql","utf8");
const config=fs.readFileSync("supabase/config.toml","utf8");
const schema=JSON.parse(fs.readFileSync("schemas/omnipocket.action.v1.schema.json","utf8"));
assert.equal(schema.properties.schema.const,"omnipocket.action");
assert.equal(schema.properties.schemaVersion.const,1);
assert.deepEqual(schema.properties.type.enum,["payment","transfer"]);
assert.equal(schema.properties.amountMinor.type,"integer");
assert.deepEqual(schema.allOf[0].then.properties.recipient.properties.accountNumber.pattern,"^[0-9]{10}$");
assert.match(html,/id="omniActionForm"/);
assert.match(html,/id="omniActionReview"/);
assert.match(html,/id="omniActionApprove"/);
assert.match(html,/id="omniActionExecute"/);
assert.match(html,/id="omniActionEmergencyPause"/);
assert.match(html,/src="omni-action-contract.js"/);
assert.match(html,/src="omni-action-center.js"/);
assert.match(center,/create_intent/);
assert.match(center,/quote_intent/);
assert.match(center,/approve_intent/);
assert.match(center,/cancel_intent/);
assert.match(center,/execute_intent/);
assert.match(center,/get_permissions/);
assert.match(center,/update_permissions/);
assert.match(center,/list_events/);
assert.match(center,/function renderAudit/);
assert.match(html,/id="omniActionAuditLog"/);
assert.match(ai,/async function extractAction/);
assert.match(ai,/safePrompt/);
assert.match(ai,/redacted number/);
assert.match(ai,/window\.OmniPocketAI=.*extractAction/);
assert.doesNotMatch(html+center+ai,/SUPABASE_SERVICE_ROLE_KEY|OMNI_ACTION_ENCRYPTION_KEY|OMNI_ACTION_WORKER_TOKEN/);

assert.match(edge,/SUPABASE_SECRET_KEYS/);
assert.match(edge,/SUPABASE_PUBLISHABLE_KEYS/);
for(const feature of ["requireUser","getUser(token)","encryptPayload","decryptPayload","AES-GCM","approval_hash","workerAuthorized","execute_due","list_events","needs_reconciliation","resolveAdapter","omni_action_approve_intent","omni_action_claim_execution"])assert.ok(edge.includes(feature),`Missing server safety contract: ${feature}`);
assert.match(edge,/No live fee-quoting provider is configured/);
assert.match(edge,/No live execution adapter is configured/);
assert.match(edge,/idempotency_key/);
assert.match(edge,/status","executing"/);
assert.match(migration,/enable row level security/i);
assert.match(migration,/revoke all on public\.omni_action_intents from anon, authenticated/i);
assert.match(migration,/grant select on public\.omni_action_intents to authenticated/i);
assert.match(migration,/grant all on public\.omni_action_intents to service_role/i);
assert.match(migration,/omni_action_protect_approved_payload/);
assert.match(migration,/pg_advisory_xact_lock/);
assert.ok(migration.includes("currency = v_intent.currency"));
assert.doesNotMatch(migration,/security definer/i);
assert.ok(migration.includes("grant execute on function public.omni_action_claim_execution"));
assert.match(migration,/omni_action_approve_intent/);
assert.match(migration,/omni_action_claim_execution/);
assert.ok(migration.includes("grant execute on function public.omni_action_approve_intent"));
assert.match(migration,/recipient_ciphertext/);
assert.match(config,/\[functions\.omni-actions\]\s+verify_jwt = false/);

const triggerSecurityMigration=fs.readFileSync("supabase/migrations/20261226130000_restrict_rls_auto_enable.sql","utf8");
assert.match(triggerSecurityMigration,/revoke execute on function public\\.rls_auto_enable\\(\\) from public, anon, authenticated/i);
console.log("Omni AI action contract, server authorization, encryption and approval tests passed");
