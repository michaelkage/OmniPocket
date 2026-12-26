import { createClient } from "npm:@supabase/supabase-js@2";

type ActionType = "payment" | "transfer";
type IntentRow = Record<string, any>;
type Policy = {
  emergency_paused: boolean; payments_enabled: boolean; transfers_enabled: boolean;
  max_per_transaction_minor: number; daily_limit_minor: number;
  allowed_currencies: string[]; allowed_source_account_refs: string[]; allowed_providers: string[];
};
type Quote = { feeMinor: number; currency: string; provider: string; reference: string; expiresAt: string };
type ExecutionResult = { status: "completed" | "failed" | "needs_reconciliation"; providerReference?: string; message?: string };
type ProviderAdapter = {
  quote: (payload: Record<string, unknown>) => Promise<Quote>;
  execute: (payload: Record<string, unknown>, idempotencyKey: string) => Promise<ExecutionResult>;
};

/*
 * Money-moving adapters are deliberately not registered until a provider has
 * been contracted, credentials installed, fee semantics verified and sandbox
 * tests completed. The API is provider-neutral; an empty registry fails closed.
 */
const providerAdapters: Record<string, ProviderAdapter> = Object.create(null);
const ORIGIN = Deno.env.get("ALLOWED_ORIGIN") || "https://michaelkage.github.io";
const cors = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-omni-worker-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
class ActionError extends Error { constructor(message: string, public status = 400) { super(message); } }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const now = () => new Date();
const iso = (value: unknown) => {
  const date = new Date(String(value || ""));
  if (!Number.isFinite(date.getTime())) throw new ActionError("A valid ISO date/time is required.");
  return date.toISOString();
};
const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
const canonical = (value: any): string => {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.keys(value).sort().map(k => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}";
  return JSON.stringify(value);
};
async function digest(value: unknown) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(typeof value === "string" ? value : canonical(value)))));
}
function keyFromJsonEnv(name: string): string | undefined {
  const raw = Deno.env.get(name);
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      if (typeof parsed.default === "string" && parsed.default) return parsed.default;
      const first = Object.values(parsed).find(value => typeof value === "string" && value);
      if (typeof first === "string") return first;
    }
  } catch { /* Fall back to legacy injected key variables. */ }
  return undefined;
}
function admin() {
  const url = Deno.env.get("SUPABASE_URL");
  const key = keyFromJsonEnv("SUPABASE_SECRET_KEYS") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new ActionError("Omni action backend credentials are not configured.", 503);
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
async function requireUser(req: Request) {
  const authorization = req.headers.get("Authorization") || "";
  const token = authorization.replace(/^Bearer\s+/i, "");
  if (!token || token === authorization) throw new ActionError("Sign in to manage financial actions.", 401);
  const url = Deno.env.get("SUPABASE_URL");
  const key = keyFromJsonEnv("SUPABASE_PUBLISHABLE_KEYS") || Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  if (!url || !key) throw new ActionError("Supabase authentication is not configured.", 503);
  const authClient = createClient(url, key, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user }, error } = await authClient.auth.getUser(token);
  if (error || !user) throw new ActionError("Your session is invalid. Sign in again.", 401);
  return user;
}
function defaultPolicy(): Policy {
  return { emergency_paused: false, payments_enabled: false, transfers_enabled: false,
    max_per_transaction_minor: 0, daily_limit_minor: 0, allowed_currencies: ["NGN"],
    allowed_source_account_refs: [], allowed_providers: [] };
}
async function getPolicy(db: any, userId: string): Promise<Policy> {
  const { data, error } = await db.from("omni_action_permissions").select("*").eq("user_id", userId).maybeSingle();
  if (error) throw new ActionError("Could not load action permissions.", 500);
  return data || defaultPolicy();
}
function validatePolicyInput(body: any) {
  const max = Number(body.maxPerTransactionMinor), daily = Number(body.dailyLimitMinor);
  const currencies = Array.isArray(body.allowedCurrencies) ? body.allowedCurrencies : [];
  const sources = Array.isArray(body.allowedSourceAccountRefs) ? body.allowedSourceAccountRefs : [];
  const providers = Array.isArray(body.allowedProviders) ? body.allowedProviders : [];
  if (!Number.isSafeInteger(max) || max < 0 || !Number.isSafeInteger(daily) || daily < 0) throw new ActionError("Limits must be non-negative integer minor-unit amounts.");
  if (!currencies.length || currencies.some((v: unknown) => !["NGN", "USD", "GBP", "EUR"].includes(String(v)))) throw new ActionError("Choose at least one supported currency.");
  if (sources.some((v: unknown) => typeof v !== "string" || !v.trim() || v.length > 120)) throw new ActionError("Source account allowlist contains an invalid entry.");
  if (providers.some((v: unknown) => !["auto", "mono", "flutterwave", "vtpass", "custom"].includes(String(v)))) throw new ActionError("Provider allowlist contains an unsupported provider.");
  return { emergency_paused: Boolean(body.emergencyPaused), payments_enabled: Boolean(body.paymentsEnabled),
    transfers_enabled: Boolean(body.transfersEnabled), max_per_transaction_minor: max, daily_limit_minor: daily,
    allowed_currencies: [...new Set(currencies.map((v: string) => String(v)))],
    allowed_source_account_refs: [...new Set(sources.map((v: string) => String(v.trim())))],
    allowed_providers: [...new Set(providers.map((v: string) => String(v)))] };
}
function validateIntent(input: any) {
  if (!input || input.schema !== "omnipocket.action" || input.schemaVersion !== 1) throw new ActionError("Unsupported Omni action schema.");
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(String(input.id || ""))) throw new ActionError("Invalid action ID.");
  if (!uuid.test(String(input.idempotencyKey || ""))) throw new ActionError("Invalid idempotency key.");
  const type = String(input.type || "").toLowerCase() as ActionType;
  const currency = String(input.currency || "").toUpperCase();
  const provider = String(input.provider || "auto");
  const amountMinor = Number(input.amountMinor);
  if (!["payment", "transfer"].includes(type)) throw new ActionError("Action type must be payment or transfer.");
  if (!["NGN", "USD", "GBP", "EUR"].includes(currency)) throw new ActionError("Unsupported action currency.");
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new ActionError("Amount must be a positive integer in minor currency units.");
  if (!["auto", "mono", "flutterwave", "vtpass", "custom"].includes(provider)) throw new ActionError("Unsupported provider selection.");
  const sourceAccountRef = String(input.sourceAccountRef || "").trim();
  if (!sourceAccountRef || sourceAccountRef.length > 120) throw new ActionError("Choose a valid source account.");
  const rawRecipient = input.recipient || {};
  const recipient = {
    name: String(rawRecipient.name || "").trim().slice(0, 100),
    bankName: String(rawRecipient.bankName || "").trim().slice(0, 100),
    bankCode: String(rawRecipient.bankCode || "").trim().slice(0, 30),
    accountNumber: String(rawRecipient.accountNumber || "").replace(/\s/g, "").slice(0, 34),
    phone: String(rawRecipient.phone || "").replace(/\s/g, "").slice(0, 24),
    reference: String(rawRecipient.reference || "").trim().slice(0, 100)
  };
  if (!recipient.name) throw new ActionError("Enter the recipient name.");
  if (type === "transfer" && (!/^\d{10}$/.test(recipient.accountNumber) || !recipient.bankCode || !recipient.bankName)) {
    throw new ActionError("Transfers require a bank name, bank code and valid 10-digit account number.");
  }
  if (type === "payment" && ![recipient.phone, recipient.accountNumber, recipient.reference].some(v => v.trim())) {
    throw new ActionError("Payment requires a recipient phone, account number or reference.");
  }
  const rawDestination = input.destination || {};
  const destination = {
    label: String(rawDestination.label || "").trim().slice(0, 140),
    kind: String(rawDestination.kind || (type === "transfer" ? "bank_account" : "merchant")).trim().slice(0, 40)
  };
  if (!destination.label) throw new ActionError("Enter the payment or transfer destination.");
  if (/\d{8,}/.test(destination.label)) throw new ActionError("Do not put account numbers or phone numbers in the destination label; those details are encrypted separately.");
  const createdAt = iso(input.createdAt), expiresAt = iso(input.expiresAt);
  const created = Date.parse(createdAt), expires = Date.parse(expiresAt);
  if (created > Date.now() + 60000) throw new ActionError("Action creation time cannot be in the future.");
  if (expires <= Date.now() || expires <= created || expires - Date.now() > 30 * 86400000) {
    throw new ActionError("Action expiry must be in the future and within 30 days.");
  }
  const executeAt = input.executeAt ? iso(input.executeAt) : null;
  if (executeAt && (Date.parse(executeAt) <= Date.now() || Date.parse(executeAt) >= expires)) {
    throw new ActionError("Scheduled time must be in the future and before action expiry.");
  }
  return {
    schema: "omnipocket.action", schemaVersion: 1, id: String(input.id),
    idempotencyKey: String(input.idempotencyKey), type, currency, amountMinor, provider,
    sourceAccountRef, recipient, destination, memo: String(input.memo || "").trim().slice(0, 180),
    createdAt, expiresAt, executeAt
  };
}
function authorize(policy: Policy, intent: any) {
  if (policy.emergency_paused) throw new ActionError("Omni AI emergency pause is enabled.", 403);
  if (intent.type === "payment" && !policy.payments_enabled) throw new ActionError("Payment permission is disabled.", 403);
  if (intent.type === "transfer" && !policy.transfers_enabled) throw new ActionError("Transfer permission is disabled.", 403);
  if (!policy.allowed_currencies.includes(intent.currency)) throw new ActionError("This currency is not allowed by your Omni AI permissions.", 403);
  if (!policy.allowed_source_account_refs.includes(intent.sourceAccountRef)) throw new ActionError("This source account is not on your Omni AI allowlist.", 403);
  if (!policy.allowed_providers.includes(intent.provider)) throw new ActionError("This provider is not allowed by your Omni AI permissions.", 403);
  if (!policy.max_per_transaction_minor || intent.amountMinor > policy.max_per_transaction_minor) throw new ActionError("Action exceeds your per-transaction limit or no limit has been configured.", 403);
  if (!policy.daily_limit_minor) throw new ActionError("Set a daily limit before authorizing financial actions.", 403);
}
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}
function encryptionKey() {
  const raw = Deno.env.get("OMNI_ACTION_ENCRYPTION_KEY") || "";
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(raw), c => c.charCodeAt(0)); }
  catch { throw new ActionError("Action encryption key is not configured correctly.", 503); }
  if (bytes.length !== 32) throw new ActionError("Action encryption key must be a 32-byte base64 value.", 503);
  return crypto.subtle.importKey("raw", toArrayBuffer(bytes), "AES-GCM", false, ["encrypt", "decrypt"]);
}
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
async function encryptPayload(payload: unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv) }, await encryptionKey(), toArrayBuffer(new TextEncoder().encode(JSON.stringify(payload)))
  );
  return { ciphertext: b64(new Uint8Array(encrypted)), iv: b64(iv) };
}
async function decryptPayload(row: IntentRow) {
  try {
    const iv = Uint8Array.from(atob(row.recipient_iv), c => c.charCodeAt(0));
    const cipher = Uint8Array.from(atob(row.recipient_ciphertext), c => c.charCodeAt(0));
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: toArrayBuffer(iv) }, await encryptionKey(), toArrayBuffer(cipher));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    throw new ActionError("Stored action details could not be authenticated. This action is blocked.", 409);
  }
}
function maskRecipient(intent: any) {
  const recipient=intent.recipient||{};
  const value=String(recipient.accountNumber||recipient.phone||recipient.reference||"");
  if(!value)return "Details encrypted";
  if(value.length<=4)return "••••";
  return "•••• "+value.slice(-4);
}
function publicIntent(row: IntentRow) {
  return { id: row.id, type: row.action_type, provider: row.provider, status: row.status,
    sourceAccountRef: row.source_account_ref, recipientName: row.recipient_label,
    destination: row.destination_label, currency: row.currency, amountMinor: Number(row.amount_minor),
    feeMinor: row.fee_minor == null ? null : Number(row.fee_minor),
    totalMinor: row.total_minor == null ? null : Number(row.total_minor),
    quoteExpiresAt: row.quote_expires_at, executeAt: row.execute_at, expiresAt: row.expires_at,
    createdAt: row.created_at, approvedAt: row.approved_at, cancelledAt: row.cancelled_at,
    executedAt: row.executed_at, providerReference: row.provider_reference, lastError: row.last_error };
}
async function audit(db: any, userId: string, intentId: string | null, eventType: string, details: Record<string, unknown> = {}) {
  const safe = Object.fromEntries(Object.entries(details).filter(([key, value]) =>
    !/account.?number|phone|recipient|cipher|token|secret|prompt|payload/i.test(key) && ["string","number","boolean"].includes(typeof value)));
  const { error } = await db.from("omni_action_events").insert({ user_id: userId, intent_id: intentId, event_type: eventType, details: safe });
  if (error) throw new ActionError("Could not record the action audit event.", 500);
}
async function ownedIntent(db: any, userId: string, id: string) {
  const { data, error } = await db.from("omni_action_intents").select("*").eq("id", id).eq("user_id", userId).maybeSingle();
  if (error) throw new ActionError("Could not load action intent.", 500);
  if (!data) throw new ActionError("Action intent not found.", 404);
  return data as IntentRow;
}
function resolveAdapter(provider: string): ProviderAdapter | null {
  return providerAdapters[provider] || null;
}
async function verifyStoredPayload(row: IntentRow) {
  const payload = await decryptPayload(row);
  if (await digest(payload) !== row.payload_hash) throw new ActionError("Action details changed after they were created. Create a new intent.", 409);
  return payload;
}
async function quoteIntent(db: any, userId: string, row: IntentRow) {
  if (row.status !== "draft" && row.status !== "quoted") throw new ActionError("Only a draft can be quoted.", 409);
  if (Date.parse(row.expires_at) <= Date.now()) throw new ActionError("This action has expired.", 410);
  const payload = await verifyStoredPayload(row);
  const policy = await getPolicy(db, userId); authorize(policy, payload);
  const adapter = resolveAdapter(row.provider);
  if (!adapter) throw new ActionError("No live fee-quoting provider is configured. This intent is saved as a draft; approval is locked until a verified provider is connected.", 503);
  const quote = await adapter.quote(payload);
  if (!policy.allowed_providers.includes(quote.provider)) throw new ActionError("The selected execution provider is not on your allowlist.", 403);
  if (!["mono","flutterwave","vtpass","custom"].includes(quote.provider) || !String(quote.reference || "").trim() || String(quote.reference).length > 120) throw new ActionError("Provider returned an invalid quote reference or provider.", 502);
  if (!Number.isFinite(Date.parse(quote.expiresAt)) || Date.parse(quote.expiresAt) <= Date.now()) throw new ActionError("Provider returned an expired fee quote.", 502);
  if (row.execute_at && Date.parse(quote.expiresAt) < Date.parse(row.execute_at)) throw new ActionError("Provider fee quote expires before the scheduled execution time. Choose a sooner time or request a longer-lived quote.", 409);
  if (!Number.isSafeInteger(quote.feeMinor) || quote.feeMinor < 0 || quote.currency !== row.currency) throw new ActionError("Provider returned an invalid fee quote.", 502);
  const total = Number(row.amount_minor) + quote.feeMinor;
  if (!Number.isSafeInteger(total)) throw new ActionError("Quoted total is outside the supported range.", 400);
  const { data, error } = await db.from("omni_action_intents").update({
    status: "quoted", provider: quote.provider, fee_minor: quote.feeMinor, total_minor: total,
    quote_reference: quote.reference, quote_expires_at: quote.expiresAt, last_error: null, updated_at: now().toISOString(),
  }).eq("id", row.id).eq("user_id", userId).in("status", ["draft","quoted"]).select().maybeSingle();
  if (error || !data) throw new ActionError("Action changed while the quote was being requested. Refresh and try again.", 409);
  await audit(db,userId,row.id,"fee_quote_received",{feeMinor:quote.feeMinor,currency:quote.currency,provider:quote.provider});
  return data;
}
async function approveIntent(db: any, userId: string, row: IntentRow) {
  if (row.status !== "quoted") throw new ActionError("A current provider fee quote is required before approval.", 409);
  if (!row.quote_expires_at || Date.parse(row.quote_expires_at) <= Date.now()) throw new ActionError("The provider fee quote has expired. Request a new quote.", 409);
  if (row.execute_at && Date.parse(row.execute_at) >= Date.parse(row.quote_expires_at)) throw new ActionError("The provider fee quote expires before this scheduled time. Choose a sooner time or a provider with a longer-lived quote.",409);
  if (Date.parse(row.expires_at) <= Date.now()) throw new ActionError("This action has expired.", 410);
  const payload = await verifyStoredPayload(row);
  const policy = await getPolicy(db,userId); authorize(policy,payload);
  if (!policy.allowed_providers.includes(row.provider)) throw new ActionError("This provider is no longer allowed.",403);
  const total = Number(row.amount_minor) + Number(row.fee_minor);
  const approvalHash = await digest({ payloadHash: row.payload_hash, feeMinor: Number(row.fee_minor),
    totalMinor: total, quoteReference: row.quote_reference, quoteExpiresAt: row.quote_expires_at });
  const nextStatus = row.execute_at ? "scheduled" : "approved";
  const { data, error } = await db.rpc("omni_action_approve_intent", {
    p_intent_id: row.id, p_user_id: userId, p_approval_hash: approvalHash
  });
  const updated = Array.isArray(data) ? data[0] : data;
  if (error || !updated) throw new ActionError(error?.message || "Action changed before approval. Refresh and review it again.",409);
  await audit(db,userId,row.id,nextStatus==="scheduled"?"action_approved_and_scheduled":"action_approved",
    {amountMinor:Number(row.amount_minor),feeMinor:Number(row.fee_minor),totalMinor:total,executeAt:row.execute_at||""});
  return updated;
}
async function cancelIntent(db: any,userId: string,row: IntentRow) {
  if (!["draft","quoted","approved","scheduled"].includes(row.status)) throw new ActionError("This action can no longer be cancelled.",409);
  const {data,error}=await db.from("omni_action_intents").update({status:"cancelled",cancelled_at:now().toISOString(),updated_at:now().toISOString()})
    .eq("id",row.id).eq("user_id",userId).in("status",["draft","quoted","approved","scheduled"]).select().maybeSingle();
  if(error||!data)throw new ActionError("Action is already being processed or has changed.",409);
  await audit(db,userId,row.id,"action_cancelled",{previousStatus:row.status});
  return data;
}
async function executeIntent(db: any,userId: string,row: IntentRow) {
  if (!["approved","scheduled"].includes(row.status)) throw new ActionError("Only an approved action can execute.",409);
  if (Date.parse(row.expires_at) <= Date.now()) {
    await db.from("omni_action_intents").update({status:"expired",updated_at:now().toISOString()}).eq("id",row.id).eq("status",row.status);
    throw new ActionError("This action has expired.",410);
  }
  if (row.execute_at && Date.parse(row.execute_at) > Date.now()) throw new ActionError("This action is scheduled for a later time.",409);
  if (!row.quote_expires_at || Date.parse(row.quote_expires_at) <= Date.now()) {
    await db.from("omni_action_intents").update({status:"expired",last_error:"Provider fee quote expired before execution. Create a new intent and review a fresh quote.",updated_at:now().toISOString()}).eq("id",row.id).eq("status",row.status);
    await audit(db,userId,row.id,"quote_expired_before_execution");
    throw new ActionError("The provider fee quote expired. This action was not executed; create a new intent and review a fresh quote.",410);
  }
  const payload=await verifyStoredPayload(row);
  const policy=await getPolicy(db,userId);authorize(policy,payload);
  if(!policy.allowed_providers.includes(row.provider))throw new ActionError("This provider is no longer allowed.",403);
  const adapter=resolveAdapter(row.provider);
  if(!adapter)throw new ActionError("No live execution adapter is configured for this provider. No money was moved; the approved intent remains available.",503);
  const expectedApproval=await digest({payloadHash:row.payload_hash,feeMinor:Number(row.fee_minor),
    totalMinor:Number(row.total_minor),quoteReference:row.quote_reference,quoteExpiresAt:row.quote_expires_at});
  if(!row.approval_hash||expectedApproval!==row.approval_hash)throw new ActionError("Approval no longer matches this action's details or quote.",409);
  const {data:claimData,error:claimError}=await db.rpc("omni_action_claim_execution",{
    p_intent_id:row.id,p_user_id:userId
  });
  const claimed=Array.isArray(claimData)?claimData[0]:claimData;
  if(claimError||!claimed)throw new ActionError(claimError?.message||"This action is already being processed or has changed.",409);
  let providerInvoked=false;
  try{
    await audit(db,userId,row.id,"execution_started",{provider:row.provider});
    providerInvoked=true;
    const result=await adapter.execute(payload,String(row.idempotency_key));
    const finalStatus=result.status;
    if(!["completed","failed","needs_reconciliation"].includes(finalStatus))throw new Error("Provider returned an unsupported execution status.");
    const update={status:finalStatus,provider_reference:result.providerReference||null,
      last_error:finalStatus==="completed"?null:String(result.message||"Provider did not confirm final success.").slice(0,240),
      executed_at:finalStatus==="completed"?now().toISOString():null,updated_at:now().toISOString()};
    const {data,error}=await db.from("omni_action_intents").update(update).eq("id",row.id).eq("status","executing").select().single();
    if(error)throw error;
    await audit(db,userId,row.id,"execution_"+finalStatus,{provider:row.provider}).catch(()=>{});
    return data;
  }catch(error){
    if(!providerInvoked){
      await db.from("omni_action_intents").update({status:row.status,execution_attempts:Number(row.execution_attempts||0),last_error:"Execution was not sent because the start audit could not be recorded.",updated_at:now().toISOString()})
        .eq("id",row.id).eq("status","executing");
      throw new ActionError("Could not record the execution audit event. No payment was sent; refresh and retry.",500);
    }
    await db.from("omni_action_intents").update({status:"needs_reconciliation",last_error:"Provider outcome is uncertain. Do not submit this payment again; reconcile the original reference.",updated_at:now().toISOString()})
      .eq("id",row.id).eq("status","executing");
    await audit(db,userId,row.id,"execution_needs_reconciliation",{provider:row.provider}).catch(()=>{});
    throw new ActionError("Provider outcome is uncertain. This action is locked for reconciliation to prevent duplicate payment.",409);
  }
}
async function workerAuthorized(req: Request) {
  const expected=Deno.env.get("OMNI_ACTION_WORKER_TOKEN")||"",provided=req.headers.get("x-omni-worker-token")||"";
  if(!expected||!provided)return false;
  const a=new TextEncoder().encode(expected),b=new TextEncoder().encode(provided);
  if(a.length!==b.length)return false;
  let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];
  return diff===0;
}
Deno.serve(async(req:Request)=>{
  if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
  const requestOrigin=req.headers.get("Origin");
  if(requestOrigin&&requestOrigin!==ORIGIN)return json({error:"Origin is not allowed."},403);
  if(req.method!=="POST")return json({error:"POST required."},405);
  let operation="unknown";
  try{
    const body=await req.json().catch(()=>({}));operation=String(body?.action||"");
    const db=admin();
    if(operation==="execute_due"){
      if(!await workerAuthorized(req))throw new ActionError("Worker authorization failed.",401);
      const {data:expired,error:expiredError}=await db.from("omni_action_intents").update({status:"expired",updated_at:now().toISOString()})
        .eq("status","scheduled").lte("expires_at",now().toISOString()).select("id,user_id");
      if(expiredError)throw new ActionError("Could not expire stale scheduled actions.",500);
      const {data:due,error:dueError}=await db.from("omni_action_intents").select("*").eq("status","scheduled")
        .lte("execute_at",now().toISOString()).gt("expires_at",now().toISOString()).order("execute_at",{ascending:true}).limit(25);
      if(dueError)throw new ActionError("Could not load due scheduled actions.",500);
      const results=[];
      for(const row of due||[]){
        try{const result=await executeIntent(db,row.user_id,row);results.push({id:row.id,status:result.status});}
        catch(error){results.push({id:row.id,status:"blocked",reason:error instanceof Error?error.message:"Execution blocked"});}
      }
      return json({processed:results.length,expired:(expired||[]).length,results});
    }
    const user=await requireUser(req),userId=user.id;
    if(operation==="get_permissions"){
      const policy=await getPolicy(db,userId);
      return json({permissions:{emergencyPaused:policy.emergency_paused,paymentsEnabled:policy.payments_enabled,
        transfersEnabled:policy.transfers_enabled,maxPerTransactionMinor:policy.max_per_transaction_minor,
        dailyLimitMinor:policy.daily_limit_minor,allowedCurrencies:policy.allowed_currencies,
        allowedSourceAccountRefs:policy.allowed_source_account_refs,allowedProviders:policy.allowed_providers}});
    }
    if(operation==="update_permissions"){
      const policy=validatePolicyInput(body.permissions||{});
      const {data,error}=await db.from("omni_action_permissions").upsert({user_id:userId,...policy,updated_at:now().toISOString()},{onConflict:"user_id"}).select().single();
      if(error)throw new ActionError("Could not save Omni AI permissions.",500);
      await audit(db,userId,null,"permissions_updated",{paymentsEnabled:policy.payments_enabled,transfersEnabled:policy.transfers_enabled,
        emergencyPaused:policy.emergency_paused,maxPerTransactionMinor:policy.max_per_transaction_minor,dailyLimitMinor:policy.daily_limit_minor});
      return json({permissions:{emergencyPaused:data.emergency_paused,paymentsEnabled:data.payments_enabled,transfersEnabled:data.transfers_enabled,
        maxPerTransactionMinor:data.max_per_transaction_minor,dailyLimitMinor:data.daily_limit_minor,allowedCurrencies:data.allowed_currencies,
        allowedSourceAccountRefs:data.allowed_source_account_refs,allowedProviders:data.allowed_providers}});
    }
    if(operation==="list_intents"){
      const {data,error}=await db.from("omni_action_intents").select("*").eq("user_id",userId).order("created_at",{ascending:false}).limit(30);
      if(error)throw new ActionError("Could not load action history.",500);
      return json({intents:(data||[]).map(publicIntent)});
    }
    if(operation==="list_events"){
      const {data,error}=await db.from("omni_action_events").select("id,intent_id,event_type,details,created_at").eq("user_id",userId).order("created_at",{ascending:false}).limit(50);
      if(error)throw new ActionError("Could not load the action audit trail.",500);
      return json({events:data||[]});
    }
    if(operation==="create_intent"){
      const intent=validateIntent(body.intent),policy=await getPolicy(db,userId);
      authorize(policy,intent);
      const existing=await db.from("omni_action_intents").select("*").eq("user_id",userId).eq("idempotency_key",intent.idempotencyKey).maybeSingle();
      if(existing.error)throw new ActionError("Could not check action idempotency.",500);
      if(existing.data){
        if(existing.data.payload_hash!==await digest(intent))throw new ActionError("This idempotency key was already used for different action details.",409);
        return json({intent:publicIntent(existing.data),reused:true});
      }
      const encrypted=await encryptPayload(intent),payloadHash=await digest(intent);
      const {data,error}=await db.from("omni_action_intents").insert({
        id:intent.id,user_id:userId,schema_version:1,idempotency_key:intent.idempotencyKey,action_type:intent.type,
        provider:intent.provider,status:"draft",source_account_ref:intent.sourceAccountRef,
        recipient_label:intent.recipient.name,recipient_masked:maskRecipient(intent),destination_label:intent.destination.label,currency:intent.currency,
        amount_minor:intent.amountMinor,recipient_ciphertext:encrypted.ciphertext,recipient_iv:encrypted.iv,
        payload_hash:payloadHash,memo:"",execute_at:intent.executeAt,expires_at:intent.expiresAt
      }).select().single();
      if(error)throw new ActionError(error.code==="23505"?"This action was already submitted. Refresh your action history.":"Could not save the action intent.",error.code==="23505"?409:500);
      await audit(db,userId,intent.id,"intent_created",{type:intent.type,amountMinor:intent.amountMinor,currency:intent.currency});
      return json({intent:publicIntent(data)});
    }
    const intentId=String(body.intentId||"");
    if(!/^[0-9a-f-]{36}$/i.test(intentId))throw new ActionError("A valid intent ID is required.");
    const row=await ownedIntent(db,userId,intentId);
    if(operation==="quote_intent"){
      const updated=await quoteIntent(db,userId,row);return json({intent:publicIntent(updated)});
    }
    if(operation==="approve_intent"){
      if(body.confirmed!==true)throw new ActionError("Explicit confirmation is required before approval.",403);
      const updated=await approveIntent(db,userId,row);return json({intent:publicIntent(updated)});
    }
    if(operation==="cancel_intent"){
      const updated=await cancelIntent(db,userId,row);return json({intent:publicIntent(updated)});
    }
    if(operation==="execute_intent"){
      const updated=await executeIntent(db,userId,row);return json({intent:publicIntent(updated)});
    }
    throw new ActionError("Unknown Omni action operation.");
  }catch(error){
    const status=error instanceof ActionError?error.status:500;
    if(!(error instanceof ActionError))console.error("Omni action engine error",operation,error instanceof Error?error.name:"unknown");
    return json({error:error instanceof Error?error.message:"Omni action failed."},status);
  }
});
