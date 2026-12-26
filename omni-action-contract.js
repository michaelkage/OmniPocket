/* Provider-neutral OmniPocket financial action contract. No provider-specific fields are required by AI models. */
(function(root){
  "use strict";
  const VERSION=1;
  const CURRENCIES=new Set(["NGN","USD","GBP","EUR"]);
  const TYPES=new Set(["payment","transfer"]);
  const PROVIDERS=new Set(["auto","mono","flutterwave","vtpass","custom"]);
  const now=()=>Date.now();
  const id=()=>root.crypto?.randomUUID?.()||("op-"+now()+"-"+Math.random().toString(36).slice(2,12));
  function minorUnits(value,currency="NGN"){
    const raw=String(value??"").trim().replace(/,/g,"");
    if(!/^\d+(?:\.\d{1,2})?$/.test(raw)) throw new Error("Enter a valid amount with no more than two decimal places.");
    const [whole,fraction=""]=raw.split(".");
    const amount=Number(whole)*100+Number((fraction+"00").slice(0,2));
    if(!Number.isSafeInteger(amount)||amount<=0) throw new Error("Amount must be greater than zero and within the supported range.");
    return amount;
  }
  function decimalAmount(minor){if(!Number.isSafeInteger(Number(minor))||Number(minor)<=0)throw new Error("Invalid minor-unit amount.");return Number(minor)/100;}
  function iso(value){const d=new Date(value);if(!Number.isFinite(d.getTime()))throw new Error("Invalid date/time.");return d.toISOString();}
  function normalize(input,{clock=now(),allowPartial=false}={}){
    const source=input||{};
    const type=String(source.type||source.actionType||"").toLowerCase();
    const currency=String(source.currency||"NGN").toUpperCase();
    const amountMinor=source.amountMinor!=null?Number(source.amountMinor):minorUnits(source.amount,currency);
    const recipient={
      name:String(source.recipient?.name??source.recipientName??"").trim().slice(0,100),
      bankName:String(source.recipient?.bankName??source.bankName??"").trim().slice(0,100),
      bankCode:String(source.recipient?.bankCode??source.bankCode??"").trim().slice(0,30),
      accountNumber:String(source.recipient?.accountNumber??source.accountNumber??"").replace(/\s/g,"").slice(0,34),
      phone:String(source.recipient?.phone??source.phone??"").replace(/\s/g,"").slice(0,24),
      reference:String(source.recipient?.reference??source.reference??"").trim().slice(0,100)
    };
    const destination={
      label:String(source.destination?.label??source.destinationLabel??source.destination??"").trim().slice(0,140),
      kind:String(source.destination?.kind??source.destinationKind??(type==="transfer"?"bank_account":"merchant")).trim().slice(0,40)
    };
    const createdAt=iso(source.createdAt||new Date(clock).toISOString());
    const expiresAt=iso(source.expiresAt||new Date(clock+15*60*1000).toISOString());
    const executeAt=source.executeAt?iso(source.executeAt):null;
    const result={
      schema:"omnipocket.action",schemaVersion:VERSION,
      id:String(source.id||id()),idempotencyKey:String(source.idempotencyKey||id()),
      type,currency,amountMinor,provider:String(source.provider||"auto"),
      sourceAccountRef:String(source.sourceAccountRef||"").trim().slice(0,120),
      recipient,destination,
      memo:String(source.memo||"").trim().slice(0,180),
      createdAt,expiresAt,executeAt
    };
    const errors=validate(result,{clock,allowPartial});
    if(errors.length)throw new Error(errors.join(" "));
    return result;
  }
  function validate(a,{clock=now(),allowPartial=false}={}){
    const e=[];
    if(!a||typeof a!=="object")return ["Action must be an object."];
    if(a.schema!=="omnipocket.action"||a.schemaVersion!==VERSION)e.push("Unsupported action schema version.");
    if(!TYPES.has(a.type))e.push("Action type must be payment or transfer.");
    if(!CURRENCIES.has(a.currency))e.push("Unsupported currency.");
    if(!Number.isSafeInteger(a.amountMinor)||a.amountMinor<=0)e.push("Amount must be a positive integer in minor currency units.");
    if(!PROVIDERS.has(a.provider))e.push("Unsupported provider selection.");
    if(!a.sourceAccountRef)e.push("Choose a source account.");
    if(!a.recipient?.name)e.push("Enter the recipient name.");
    if(!a.destination?.label)e.push("Enter the payment or transfer destination.");
    if(a.type==="transfer"){
      if(!/^\d{10}$/.test(a.recipient?.accountNumber||""))e.push("A Nigerian bank transfer requires a 10-digit account number.");
      if(!a.recipient?.bankCode)e.push("Choose the recipient bank.");
    }else if(!a.recipient?.phone&&!a.recipient?.accountNumber&&!a.recipient?.reference){
      e.push("Enter a recipient phone, account number or payment reference.");
    }
    if(!allowPartial){
      const created=Date.parse(a.createdAt),expires=Date.parse(a.expiresAt);
      if(!Number.isFinite(created)||!Number.isFinite(expires)||expires<=clock)e.push("This action is expired or has an invalid expiry.");
      if(expires-created>30*24*60*60*1000)e.push("Action expiry cannot be more than 30 days after creation.");
      if(a.executeAt){
        const execution=Date.parse(a.executeAt);
        if(!Number.isFinite(execution)||execution<=clock)e.push("Scheduled execution must be in the future.");
        if(execution>=expires)e.push("Action expiry must be after its scheduled execution time.");
      }
    }
    if(a.memo&&a.memo.length>180)e.push("Memo is too long.");
    return e;
  }
  function canonical(value){
    if(Array.isArray(value))return "["+value.map(canonical).join(",")+"]";
    if(value&&typeof value==="object")return "{"+Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+canonical(value[k])).join(",")+"}";
    return JSON.stringify(value);
  }
  async function digest(value){
    if(!root.crypto?.subtle)throw new Error("Secure action approval requires Web Crypto (HTTPS).");
    const bytes=new TextEncoder().encode(typeof value==="string"?value:canonical(value));
    const hash=await root.crypto.subtle.digest("SHA-256",bytes);
    return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,"0")).join("");
  }
  function formatMoney(minor,currency="NGN"){
    return new Intl.NumberFormat("en-NG",{style:"currency",currency,minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(minor)/100);
  }
  const api={VERSION,CURRENCIES:Array.from(CURRENCIES),TYPES:Array.from(TYPES),minorUnits,decimalAmount,normalize,validate,canonical,digest,formatMoney};
  root.OmniActionContract=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof globalThis!=="undefined"?globalThis:this);
