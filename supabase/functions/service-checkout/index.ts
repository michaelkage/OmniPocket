
import { createClient } from "npm:@supabase/supabase-js@2";

const ORIGIN = Deno.env.get("ALLOWED_ORIGIN") || "https://michaelkage.github.io";
const cors = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

function admin() {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("Service checkout database credentials are not configured.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
async function requireUser(req: Request) {
  const auth = req.headers.get("Authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "");
  if (!token || token === auth) throw new Error("Sign in to use service checkout.");
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  if (!url || !key) throw new Error("Supabase authentication is not configured.");
  const client = createClient(url, key, { global: { headers: { Authorization: auth } } });
  const { data: { user }, error } = await client.auth.getUser(token);
  if (error || !user) throw new Error("Your session is invalid. Sign in again.");
  return user;
}
function providerBase() {
  return Deno.env.get("VTPASS_ENV") === "sandbox" ? "https://sandbox.vtpass.com/api" : "https://vtpass.com/api";
}
async function vtpass(path: string, method: "GET" | "POST" = "GET", payload?: unknown) {
  const apiKey = Deno.env.get("VTPASS_API_KEY");
  const publicKey = Deno.env.get("VTPASS_PUBLIC_KEY");
  const secretKey = Deno.env.get("VTPASS_SECRET_KEY");
  if (!apiKey || (method === "GET" ? !publicKey : !secretKey)) throw new Error("VTpass API credentials are not configured in Supabase secrets.");
  const headers: Record<string,string> = { Accept: "application/json" };
  headers["api-key"] = apiKey;
  if (method === "GET") headers["public-key"] = publicKey!;
  else { headers["secret-key"] = secretKey!; headers["Content-Type"] = "application/json"; }
  const response = await fetch(providerBase() + path, { method, headers, body: payload ? JSON.stringify(payload) : undefined });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error("VTpass request failed (" + response.status + ").");
  return body;
}
async function flutterwave(path: string, method: "GET" | "POST", payload?: unknown) {
  const secret = Deno.env.get("FLW_SECRET_KEY");
  if (!secret) throw new Error("Flutterwave checkout is not configured in Supabase secrets.");
  const response = await fetch("https://api.flutterwave.com/v3" + path, {
    method,
    headers: { Authorization: "Bearer " + secret, Accept: "application/json", "Content-Type": "application/json" },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body?.status === "error") throw new Error(body?.message || "Flutterwave request failed.");
  return body;
}
const dataServices: Record<string,string> = { mtn: "mtn-data", airtel: "airtel-data", glo: "glo-data", "9mobile": "etisalat-data" };
const airtimeServices: Record<string,string> = { mtn: "mtn", airtel: "airtel", glo: "glo", "9mobile": "etisalat" };
function lagosRequestId() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date());
  const get = (type: string) => parts.find(p => p.type === type)?.value || "";
  return get("year") + get("month") + get("day") + get("hour") + get("minute") + crypto.randomUUID().replaceAll("-", "").slice(0, 16);
}
async function getCatalog(kind: string, network: string) {
  if (kind === "airtime") return { serviceId: airtimeServices[network] || null, variations: [] };
  const serviceId = dataServices[network];
  if (!serviceId) throw new Error("Choose a supported Nigerian mobile network.");
  const result = await vtpass("/service-variations?serviceID=" + encodeURIComponent(serviceId));
  const content = result?.content || {};
  if (!Array.isArray(content.variations)) throw new Error("The provider did not return a valid data bundle list.");
  return {
    serviceId,
    serviceName: content.ServiceName || network.toUpperCase() + " Data",
    convenienceFee: content.convinience_fee || "0",
    variations: content.variations.map((v: any) => ({
      code: String(v.variation_code || ""),
      name: String(v.name || ""),
      amount: Number(v.variation_amount),
      fixedPrice: String(v.fixedPrice || ""),
    })).filter((v: any) => v.code && v.name && Number.isFinite(v.amount) && v.amount > 0),
  };
}
async function processPaidOrder(db: any, order: any) {
  if (order.status === "completed" || order.status === "failed") return order;
  if (["processing","pending","needs_reconciliation"].includes(order.status)) {
    try {
      const lookup = await vtpass("/requery", "POST", { request_id: order.provider_request_id });
      const tx = lookup?.content?.transactions || {};
      const providerStatus = String(tx.status || lookup?.response_description || "unknown").toLowerCase();
      const delivered = providerStatus === "delivered" || providerStatus === "completed" || lookup?.code === "000" && providerStatus.includes("success");
      const failed = ["failed","failure","reversed"].includes(providerStatus);
      const nextStatus = delivered ? "completed" : failed ? "failed" : "needs_reconciliation";
      const update = {
        status: nextStatus, provider_status: providerStatus,
        provider_transaction_id: tx.transactionId ? String(tx.transactionId) : order.provider_transaction_id,
        provider_response: lookup, last_error: delivered || failed ? null : "Provider status is not final. No duplicate purchase was submitted.",
        completed_at: delivered ? new Date().toISOString() : null, updated_at: new Date().toISOString(),
      };
      const { data, error } = await db.from("service_orders").update(update).eq("id", order.id).select().single();
      if (error) throw error;
      return data;
    } catch (error) {
      await db.from("service_orders").update({
        status: "needs_reconciliation", last_error: error instanceof Error ? error.message : "Provider status could not be checked.",
        updated_at: new Date().toISOString(),
      }).eq("id", order.id);
      return { ...order, status: "needs_reconciliation" };
    }
  }
  const { data: claimed, error: claimError } = await db.from("service_orders")
    .update({ status: "processing", updated_at: new Date().toISOString() })
    .eq("id", order.id).eq("status", "paid").select().maybeSingle();
  if (claimError) throw claimError;
  if (!claimed) return order;
  const payload: Record<string,unknown> = {
    request_id: claimed.provider_request_id,
    serviceID: claimed.service_id,
    amount: claimed.amount_minor / 100,
    phone: claimed.recipient_phone,
  };
  if (claimed.service_type === "data") {
    payload.billersCode = claimed.recipient_phone;
    payload.variation_code = claimed.variation_code;
  }
  try {
    const result = await vtpass("/pay", "POST", payload);
    const tx = result?.content?.transactions || {};
    const providerStatus = String(tx.status || result?.response_description || "unknown").toLowerCase();
    const delivered = providerStatus === "delivered" || providerStatus === "completed" || result?.code === "000" && providerStatus.includes("success");
    const failed = ["failed","failure","reversed"].includes(providerStatus);
    const nextStatus = delivered ? "completed" : failed ? "failed" : "pending";
    const { data, error } = await db.from("service_orders").update({
      status: nextStatus, provider_status: providerStatus,
      provider_transaction_id: tx.transactionId ? String(tx.transactionId) : null,
      provider_response: result, last_error: delivered || failed ? null : "Provider has not confirmed final delivery.",
      completed_at: delivered ? new Date().toISOString() : null, updated_at: new Date().toISOString(),
    }).eq("id", claimed.id).select().single();
    if (error) throw error;
    return data;
  } catch (error) {
    // The provider may have accepted the request before a timeout. Never resend a vend automatically.
    await db.from("service_orders").update({
      status: "needs_reconciliation", last_error: error instanceof Error ? error.message : "Provider response was uncertain.",
      updated_at: new Date().toISOString(),
    }).eq("id", claimed.id);
    return { ...claimed, status: "needs_reconciliation" };
  }
}
async function verifyAndFulfil(db: any, txId: string, expectedRef?: string) {
  if (!/^\d{1,24}$/.test(txId)) throw new Error("Invalid payment transaction reference.");
  const verified = await flutterwave("/transactions/" + encodeURIComponent(txId) + "/verify", "GET");
  const tx = verified?.data || {};
  if (tx.status !== "successful" || tx.currency !== "NGN") throw new Error("Payment has not been verified as successful.");
  const ref = String(tx.tx_ref || "");
  if (!ref || expectedRef && ref !== expectedRef) throw new Error("Payment reference does not match this order.");
  const { data: order, error } = await db.from("service_orders").select("*").eq("tx_ref", ref).maybeSingle();
  if (error || !order) throw new Error("No matching OmniPocket service order was found.");
  if (Number(tx.amount) !== order.amount_minor / 100) throw new Error("The verified payment amount does not match the order.");
  if (order.status === "awaiting_payment") {
    const { data: paid, error: paidError } = await db.from("service_orders").update({
      status: "paid", flutterwave_transaction_id: String(tx.id), paid_at: new Date().toISOString(),
      last_error: null, updated_at: new Date().toISOString(),
    }).eq("id", order.id).eq("status", "awaiting_payment").select().maybeSingle();
    if (paidError) throw paidError;
    if (paid) return await processPaidOrder(db, paid);
  }
  const { data: fresh, error: freshError } = await db.from("service_orders").select("*").eq("id", order.id).single();
  if (freshError) throw freshError;
  return await processPaidOrder(db, fresh);
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST required." }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    const db = admin();
    if (req.headers.has("verif-hash")) {
      const secret = Deno.env.get("FLW_WEBHOOK_SECRET_HASH") || "";
      const supplied = req.headers.get("verif-hash") || "";
      if (!secret || !supplied || supplied.length !== secret.length || !crypto.subtle) return json({ error: "Invalid webhook signature." }, 401);
      const a = new TextEncoder().encode(secret), b = new TextEncoder().encode(supplied);
      let diff = 0; for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
      if (diff !== 0) return json({ error: "Invalid webhook signature." }, 401);
      const id = String(body?.data?.id || "");
      const order = await verifyAndFulfil(db, id, String(body?.data?.tx_ref || ""));
      return json({ received: true, order: { id: order.id, status: order.status } });
    }
    const user = await requireUser(req);
    if (body?.action === "catalog") {
      const kind = body.kind === "airtime" ? "airtime" : "data";
      const network = String(body.network || "").toLowerCase();
      const catalog = await getCatalog(kind, network);
      return json(catalog);
    }
    if (body?.action === "create") {
      const kind = body.kind === "airtime" ? "airtime" : "data";
      const network = String(body.network || "").toLowerCase();
      const phone = String(body.phone || "").replace(/\D/g, "");
      const email = String(body.email || user.email || "").trim().toLowerCase();
      if (!/^0[789][01]\d{8}$/.test(phone)) return json({ error: "Enter a valid 11-digit Nigerian mobile number." }, 400);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "Enter an email address for your payment receipt." }, 400);
      const catalog = await getCatalog(kind, network);
      if (!catalog.serviceId) return json({ error: "Unsupported mobile network." }, 400);
      let amount = 0, variationCode: string | null = null, productName = kind === "airtime" ? network.toUpperCase() + " Airtime" : "";
      if (kind === "airtime") {
        amount = Number(body.amount);
        if (!Number.isSafeInteger(amount) || amount < 50 || amount > 100000) return json({ error: "Airtime amount must be between ₦50 and ₦100,000." }, 400);
      } else {
        variationCode = String(body.variationCode || "");
        const variation = catalog.variations.find((v: any) => v.code === variationCode);
        if (!variation) return json({ error: "Choose a current data bundle from the provider catalogue." }, 400);
        amount = variation.amount;
        productName = variation.name;
      }
      const idem = String(body.idempotencyKey || "");
      if (!/^[\w-]{16,100}$/.test(idem)) return json({ error: "Invalid checkout idempotency key." }, 400);
      const { data: existing } = await db.from("service_orders").select("*").eq("user_id", user.id).eq("idempotency_key", idem).maybeSingle();
      if (existing) return json({ order: existing, checkoutUrl: existing.checkout_url, reused: true });
      const txRef = "op_" + crypto.randomUUID().replaceAll("-", "");
      const requestId = lagosRequestId();
      const appUrl = Deno.env.get("OMNIPOCKET_APP_URL");
      if (!appUrl) throw new Error("OMNIPOCKET_APP_URL is not configured in Supabase secrets.");
      const redirect = new URL(appUrl);
      redirect.searchParams.set("service_tx_ref", txRef);
      const { data: order, error: insertError } = await db.from("service_orders").insert({
        user_id: user.id, provider: "vtpass", service_type: kind, service_id: catalog.serviceId,
        variation_code: variationCode, product_name: productName, recipient_phone: phone,
        customer_email: email, amount_minor: Math.round(amount * 100), currency: "NGN",
        idempotency_key: idem, tx_ref: txRef, provider_request_id: requestId, status: "awaiting_payment",
      }).select().single();
      if (insertError) {
        if (insertError.code === "23505") {
          const { data: duplicate } = await db.from("service_orders").select("*").eq("user_id", user.id).eq("idempotency_key", idem).single();
          if (duplicate) return json({ order: duplicate, checkoutUrl: duplicate.checkout_url, reused: true });
        }
        throw insertError;
      }
      try {
        const payment = await flutterwave("/payments", "POST", {
          tx_ref: txRef, amount: amount.toFixed(2), currency: "NGN", redirect_url: redirect.toString(),
          customer: { email }, customizations: { title: "OmniPocket", description: productName + " for " + phone },
          meta: { service_order_id: order.id, service: kind, network },
        });
        const checkoutUrl = String(payment?.data?.link || "");
        if (!/^https:\/\/checkout\.flutterwave\.com\//.test(checkoutUrl)) throw new Error("Flutterwave did not return a valid hosted checkout link.");
        const { data: updated, error: updateError } = await db.from("service_orders").update({
          checkout_url: checkoutUrl, updated_at: new Date().toISOString(),
        }).eq("id", order.id).select().single();
        if (updateError) throw updateError;
        return json({ order: updated, checkoutUrl });
      } catch (error) {
        await db.from("service_orders").update({
          status: "failed", last_error: error instanceof Error ? error.message : "Could not start checkout.",
          updated_at: new Date().toISOString(),
        }).eq("id", order.id);
        throw error;
      }
    }
    if (body?.action === "verify") {
      const txRef = String(body.txRef || "");
      const { data: owned, error } = await db.from("service_orders").select("id,tx_ref").eq("user_id", user.id).eq("tx_ref", txRef).maybeSingle();
      if (error || !owned) return json({ error: "Service order not found." }, 404);
      const order = await verifyAndFulfil(db, String(body.transactionId || ""), txRef);
      return json({ order: { id: order.id, status: order.status, productName: order.product_name, phone: order.recipient_phone, amountMinor: order.amount_minor, currency: order.currency, providerStatus: order.provider_status, lastError: order.last_error, txRef: order.tx_ref } });
    }
    return json({ error: "Unknown service checkout action." }, 400);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Service checkout failed." }, 400);
  }
});
