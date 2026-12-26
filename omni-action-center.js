/* Omni AI action center. The browser prepares and reviews intents; the server owns all authorization. */
(() => {
  "use strict";
  const $=id=>document.getElementById(id);
  const C=()=>window.OmniActionContract;
  let current=null, permissions=null, busy=false;
  const setStatus=(message,error=false)=>{const el=$("omniActionCenterStatus");if(el){el.textContent=message;el.dataset.tone=error?"warning":"neutral";}};
  const setPermissionStatus=(message,error=false)=>{const el=$("omniActionPermissionStatus");if(el){el.textContent=message;el.dataset.tone=error?"warning":"neutral";}};
  const accounts=()=>((window.omnipocketState||{}).accounts||[]).filter(a=>a&&!a.archived&&a.id);
  function money(minor,currency){return C().formatMoney(Number(minor),currency||"NGN");}
  function accountLabel(id){const a=accounts().find(x=>String(x.id)===String(id));return a?(a.name||a.label||"Account")+" · "+(a.currency||"NGN"):String(id||"Unknown account");}
  function populateAccounts(){
    const select=$("omniActionSourceAccount");if(!select)return;
    const selected=select.value;select.replaceChildren(new Option("Select an account…",""));
    for(const a of accounts()){const option=new Option((a.name||a.label||"Account")+" · "+(a.currency||"NGN"),String(a.id));select.add(option);}
    if(accounts().some(a=>String(a.id)===selected))select.value=selected;
    const host=$("omniActionAllowedSources");if(!host)return;
    host.replaceChildren();
    if(!accounts().length){const p=document.createElement("p");p.className="muted";p.textContent="Add an account in OmniPocket before enabling financial actions.";host.append(p);return;}
    for(const a of accounts()){
      const label=document.createElement("label"),input=document.createElement("input"),span=document.createElement("span");
      input.type="checkbox";input.value=String(a.id);input.dataset.sourceAccount="true";
      input.checked=Boolean(permissions?.allowedSourceAccountRefs?.includes(String(a.id)));
      span.textContent=(a.name||a.label||"Account")+" · "+(a.currency||"NGN");
      label.append(input,span);host.append(label);
    }
  }
  function checkedValues(id){return Array.from($(id)?.querySelectorAll('input[type="checkbox"]:checked')||[]).map(x=>x.value);}
  function setChecks(id,values){const set=new Set(values||[]);$(id)?.querySelectorAll('input[type="checkbox"]').forEach(x=>{x.checked=set.has(x.value);});}
  function minorOrZero(value){const raw=String(value??"").trim();if(!raw)return 0;if(!/^\d+(?:\.\d{1,2})?$/.test(raw))throw new Error("Enter a valid amount with up to two decimal places.");const [w,f=""]=raw.split(".");const n=Number(w)*100+Number((f+"00").slice(0,2));if(!Number.isSafeInteger(n)||n<0)throw new Error("Invalid amount limit.");return n;}
  function renderPermissions(p){
    permissions=p||{};
    $("omniActionEmergencyPause").checked=Boolean(p.emergencyPaused);
    $("omniActionAllowPayments").checked=Boolean(p.paymentsEnabled);
    $("omniActionAllowTransfers").checked=Boolean(p.transfersEnabled);
    $("omniActionMaxPerTx").value=Number(p.maxPerTransactionMinor||0)/100;
    $("omniActionDailyLimit").value=Number(p.dailyLimitMinor||0)/100;
    setChecks("omniActionAllowedProviders",p.allowedProviders||[]);
    setChecks("omniActionAllowedCurrencies",p.allowedCurrencies||["NGN"]);
    populateAccounts();
    setPermissionStatus(p.emergencyPaused?"Emergency pause is ON. All server-side money actions are blocked.":"Permissions loaded from the server. Both payment and transfer permissions default to OFF.");
  }
  async function call(action,payload={}){
    if(typeof window.supabaseFunction!=="function")throw new Error("Supabase is not configured for this deployment.");
    return window.supabaseFunction("omni-actions",{action,...payload});
  }
  async function loadPermissions(){
    try{const result=await call("get_permissions");renderPermissions(result.permissions);}
    catch(error){setPermissionStatus(error.message||"Could not load server permissions.",true);}
  }
  async function savePermissions(){
    if(busy)return;
    try{
      const result=await call("update_permissions",{permissions:{
        emergencyPaused:$("omniActionEmergencyPause").checked,
        paymentsEnabled:$("omniActionAllowPayments").checked,
        transfersEnabled:$("omniActionAllowTransfers").checked,
        maxPerTransactionMinor:minorOrZero($("omniActionMaxPerTx").value),
        dailyLimitMinor:minorOrZero($("omniActionDailyLimit").value),
        allowedCurrencies:checkedValues("omniActionAllowedCurrencies"),
        allowedSourceAccountRefs:checkedValues("omniActionAllowedSources"),
        allowedProviders:checkedValues("omniActionAllowedProviders")
      }});
      renderPermissions(result.permissions);setPermissionStatus("Server permissions saved. The backend will enforce these values on every action.");
    }catch(error){setPermissionStatus(error.message||"Could not save permissions.",true);}
  }
  function formPayload(){
    const type=$("omniActionType").value,currency=$("omniActionCurrency").value;
    const source=accounts().find(a=>String(a.id)===$("omniActionSourceAccount").value);
    if(!source)throw new Error("Select one of your existing OmniPocket accounts as the source.");
    if(String(source.currency||"NGN").toUpperCase()!==currency)throw new Error("The selected source account currency must match the action currency.");
    const minutes=Number($("omniActionExpiry").value),created=Date.now();
    const executeValue=$("omniActionExecuteAt").value;
    const recipient={
      name:$("omniActionRecipient").value.trim(),
      bankName:$("omniActionBankName").value.trim(),
      bankCode:$("omniActionBankCode").value.trim(),
      accountNumber:type==="transfer"?$("omniActionAccountNumber").value.trim():"",
      phone:type==="payment"?$("omniActionRecipientRef").value.trim():"",
      reference:type==="payment"?$("omniActionRecipientRef").value.trim():""
    };
    return C().normalize({
      type,currency,amountMinor:C().minorUnits($("omniActionAmount").value,currency),
      provider:$("omniActionProvider").value,sourceAccountRef:$("omniActionSourceAccount").value,
      recipient,destination:{label:$("omniActionDestination").value.trim(),kind:type==="transfer"?"bank_account":"merchant"},
      memo:$("omniActionMemo").value.trim(),createdAt:new Date(created).toISOString(),
      expiresAt:new Date(created+minutes*60000).toISOString(),
      executeAt:executeValue?new Date(executeValue).toISOString():null
    });
  }
  function addDetail(host,label,value){
    const item=document.createElement("div"),small=document.createElement("small"),strong=document.createElement("strong");
    small.textContent=label;strong.textContent=String(value||"—");item.append(small,strong);host.append(item);
  }
  function renderIntent(intent,localPayload=null){
    current=intent;
    const panel=$("omniActionReview");panel.hidden=false;
    $("omniActionReviewTitle").textContent=intent.type==="transfer"?"Bank transfer review":"Payment review";
    $("omniActionReviewStatus").textContent=String(intent.status||"draft").replaceAll("_"," ");
    const summary=$("omniActionReviewSummary");summary.replaceChildren();
    addDetail(summary,"Recipient",intent.recipientName||localPayload?.recipient?.name);
    addDetail(summary,"Source account",accountLabel(intent.sourceAccountRef));
    addDetail(summary,"Destination",intent.destination);
    addDetail(summary,"Recipient detail",localPayload?.recipient?.accountNumber?("•••• "+localPayload.recipient.accountNumber.slice(-4)):localPayload?.recipient?.phone||localPayload?.recipient?.reference||intent.recipientMasked||"Encrypted on server");
    addDetail(summary,"Provider",intent.provider||"Automatic");
    addDetail(summary,"Expires",intent.expiresAt?new Date(intent.expiresAt).toLocaleString():"—");
    addDetail(summary,"Scheduled for",intent.executeAt?new Date(intent.executeAt).toLocaleString():"Immediately after execution approval");
    $("omniActionReviewAmount").textContent=money(intent.amountMinor,intent.currency);
    $("omniActionReviewFee").textContent=intent.feeMinor==null?"Not quoted":money(intent.feeMinor,intent.currency);
    $("omniActionReviewTotal").textContent=intent.totalMinor==null?"Not quoted":money(intent.totalMinor,intent.currency);
    $("omniActionQuoteStatus").textContent=intent.feeMinor==null?"No verified provider quote is available. Approval is locked until a provider returns an exact fee and total.":"Quote expires "+new Date(intent.quoteExpiresAt).toLocaleString()+". Approval is bound to these exact details.";
    $("omniActionConfirmReview").checked=false;
    const quoteable=["draft","quoted"].includes(intent.status);
    $("omniActionQuote").disabled=!quoteable;
    $("omniActionApprove").disabled=intent.status!=="quoted"||intent.feeMinor==null||!$("omniActionConfirmReview").checked;
    $("omniActionExecute").disabled=intent.status!=="approved";
    $("omniActionCancel").disabled=!["draft","quoted","approved","scheduled"].includes(intent.status);
  }
  async function createIntent(event){
    event.preventDefault();if(busy)return;busy=true;$("omniActionCreate").disabled=true;
    try{
      const payload=formPayload();
      const result=await call("create_intent",{intent:payload});
      renderIntent(result.intent,payload);
      setStatus(result.reused?"Existing intent retrieved using the same idempotency key.":"Secure action intent created. No money has moved.");
      await refreshHistory();
      $("omniActionReview").scrollIntoView({behavior:"smooth",block:"nearest"});
    }catch(error){setStatus(error.message||"Could not create action intent.",true);}
    finally{busy=false;$("omniActionCreate").disabled=false;}
  }
  async function quoteIntent(){
    if(!current||busy)return;busy=true;
    try{const result=await call("quote_intent",{intentId:current.id});renderIntent(result.intent);setStatus("Verified provider fee quote received. Review every field before approval.");}
    catch(error){$("omniActionQuoteStatus").textContent=error.message||"Provider quote unavailable.";setStatus(error.message||"Could not obtain a provider fee quote.",true);}
    finally{busy=false;}
  }
  async function approveIntent(){
    if(!current||busy)return;
    if(!$("omniActionConfirmReview").checked){setStatus("Check the confirmation box after reviewing every detail.",true);return;}
    if(current.feeMinor==null){setStatus("Approval is locked until a verified provider quote is available.",true);return;}
    busy=true;
    try{const result=await call("approve_intent",{intentId:current.id,confirmed:true});renderIntent(result.intent);setStatus(result.intent.status==="scheduled"?"Approved and scheduled. The server will re-check permissions, expiry and provider status before execution.":"Approved. This is authorization only; no money has moved.");await refreshHistory();}
    catch(error){setStatus(error.message||"Approval failed.",true);}
    finally{busy=false;}
  }
  async function cancelIntent(){
    if(!current||busy)return;busy=true;
    try{const result=await call("cancel_intent",{intentId:current.id});renderIntent(result.intent);setStatus("Action cancelled. It cannot be executed.");await refreshHistory();}
    catch(error){setStatus(error.message||"Cancellation failed.",true);}
    finally{busy=false;}
  }
  async function executeIntent(){
    if(!current||busy)return;busy=true;
    try{const result=await call("execute_intent",{intentId:current.id});renderIntent(result.intent);setStatus("Provider returned: "+result.intent.status);await refreshHistory();}
    catch(error){setStatus(error.message||"Execution is unavailable.",true);}
    finally{busy=false;}
  }
  function renderHistory(intents){
    const host=$("omniActionHistory");host.replaceChildren();
    if(!intents?.length){const p=document.createElement("p");p.className="muted";p.textContent="No financial action intents yet.";host.append(p);return;}
    for(const intent of intents){
      const row=document.createElement("button");row.type="button";row.className="omni-action-history-row";row.dataset.intentId=intent.id;
      const left=document.createElement("span"),title=document.createElement("strong"),meta=document.createElement("small"),right=document.createElement("strong");
      title.textContent=(intent.type==="transfer"?"Transfer":"Payment")+" · "+(intent.recipientName||"Recipient");
      meta.textContent=[intent.destination,intent.status.replaceAll("_"," "),new Date(intent.createdAt).toLocaleString()].filter(Boolean).join(" · ");
      right.textContent=money(intent.amountMinor,intent.currency);
      left.append(title,meta);row.append(left,right);host.append(row);
    }
  }
  function renderAudit(events){
    const host=$("omniActionAuditLog");if(!host)return;host.replaceChildren();
    if(!events?.length){const p=document.createElement("p");p.className="muted";p.textContent="No server audit events yet.";host.append(p);return;}
    for(const event of events){
      const row=document.createElement("div");row.className="omni-action-audit-row";
      const title=document.createElement("strong");title.textContent=String(event.event_type||"action").replaceAll("_"," ");
      const meta=document.createElement("small");const details=Object.entries(event.details||{}).map(([k,v])=>k.replaceAll(/[A-Z]/g,c=>" "+c.toLowerCase())+": "+String(v)).join(" · ");
      meta.textContent=[new Date(event.created_at).toLocaleString(),details].filter(Boolean).join(" · ");row.append(title,meta);host.append(row);
    }
  }
  async function refreshHistory(){
    try{const [result,events]=await Promise.all([call("list_intents"),call("list_events")]);renderHistory(result.intents);renderAudit(events.events);}
    catch(error){const host=$("omniActionHistory");host.textContent=error.message||"Could not load action history.";}
  }
  async function loadIntent(id){
    const result=await call("list_intents"),intent=(result.intents||[]).find(x=>x.id===id);
    if(!intent){setStatus("That action intent is no longer available.",true);return;}
    renderIntent(intent);setStatus("Loaded action history. Full recipient details remain encrypted at rest.");
  }
  function fillFromAI(data){
    if(!data||typeof data!=="object")return;
    if(["payment","transfer"].includes(String(data.type||data.actionType||"").toLowerCase()))$("omniActionType").value=String(data.type||data.actionType).toLowerCase();
    if(data.amount!=null)$("omniActionAmount").value=String(data.amount);
    if(data.currency&&C().CURRENCIES.includes(String(data.currency).toUpperCase()))$("omniActionCurrency").value=String(data.currency).toUpperCase();
    if(data.recipientName)$("omniActionRecipient").value=String(data.recipientName).slice(0,100);
    if(data.destinationLabel)$("omniActionDestination").value=String(data.destinationLabel).slice(0,140);
    if(data.bankName)$("omniActionBankName").value=String(data.bankName).slice(0,100);
    if(data.memo)$("omniActionMemo").value=String(data.memo).slice(0,180);
    if(data.sourceAccountRef&&accounts().some(a=>String(a.id)===String(data.sourceAccountRef)))$("omniActionSourceAccount").value=String(data.sourceAccountRef);
    updateTypeFields();setStatus("AI filled suggested fields only. Confirm the source account, bank, account number, destination, amount and timing yourself.");
    $("omniActionForm").scrollIntoView({behavior:"smooth",block:"nearest"});
  }
  function updateTypeFields(){
    const transfer=$("omniActionType").value==="transfer";
    document.querySelectorAll(".omni-action-bank-field").forEach(x=>x.hidden=!transfer);
    document.querySelectorAll(".omni-action-payment-field").forEach(x=>x.hidden=transfer);
    $("omniActionBankName").required=transfer;$("omniActionAccountNumber").required=transfer;$("omniActionBankCode").required=transfer;
    $("omniActionRecipientRef").required=!transfer;
  }
  async function fillWithAI(){
    const prompt=$("omniActionAiPrompt").value.trim();
    if(!prompt){setStatus("Describe the payment or transfer first.",true);return;}
    if(!window.OmniPocketAI?.connected){setStatus("Connect your BYOK provider first to use AI form filling.",true);return;}
    $("omniActionAiFill").disabled=true;
    try{const parsed=await window.OmniPocketAI.extractAction(prompt);fillFromAI(parsed);}
    catch(error){setStatus(error.message||"AI could not parse the action.",true);}
    finally{$("omniActionAiFill").disabled=false;}
  }
  document.addEventListener("DOMContentLoaded",()=>{
    populateAccounts();loadPermissions();refreshHistory();
    $("omniActionForm")?.addEventListener("submit",createIntent);
    $("omniActionType")?.addEventListener("change",updateTypeFields);
    $("omniActionAiFill")?.addEventListener("click",fillWithAI);
    $("omniActionSavePermissions")?.addEventListener("click",savePermissions);
    $("omniActionQuote")?.addEventListener("click",quoteIntent);
    $("omniActionApprove")?.addEventListener("click",approveIntent);
    $("omniActionCancel")?.addEventListener("click",cancelIntent);
    $("omniActionExecute")?.addEventListener("click",executeIntent);
    $("omniActionRefresh")?.addEventListener("click",refreshHistory);
    $("omniActionHistory")?.addEventListener("click",event=>{const row=event.target.closest("[data-intent-id]");if(row)loadIntent(row.dataset.intentId).catch(error=>setStatus(error.message,true));});
    $("omniActionConfirmReview")?.addEventListener("change",event=>{$("omniActionApprove").disabled=!event.target.checked||current?.status!=="quoted"||current?.feeMinor==null;});
    updateTypeFields();
  });
  window.OmniPocketActionsCenter={fillFromAI,refresh:refreshHistory,get current(){return current;}};
})();
