/* Omni AI action policy: local permissions, spending caps and minimal audit trail. */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const state = () => window.omnipocketState || {};
  const defaults = () => ({paused:false,transactionDrafts:true,maxAmount:0,audit:[]});
  function policy() {
    const s=state(); s.settings ||= {};
    s.settings.omniAIActions ||= defaults();
    const p=s.settings.omniAIActions;
    if(typeof p.paused!=="boolean") p.paused=false;
    if(typeof p.transactionDrafts!=="boolean") p.transactionDrafts=true;
    if(!Number.isFinite(Number(p.maxAmount))||Number(p.maxAmount)<0) p.maxAmount=0;
    if(!Array.isArray(p.audit)) p.audit=[];
    return p;
  }
  function persist() { if(typeof window.saveState==="function") window.saveState(); render(); }
  function audit(type,details={}) {
    const p=policy();
    p.audit.unshift({id:crypto.randomUUID?.()||String(Date.now())+"-"+Math.random().toString(36).slice(2),type,at:new Date().toISOString(),...details});
    p.audit=p.audit.slice(0,60);
  }
  function assertEnabled() {
    const p=policy();
    if(p.paused) throw new Error("Omni AI actions are paused. Turn off the emergency pause to create a draft.");
    if(!p.transactionDrafts) throw new Error("Permission denied: transaction-draft creation is disabled in Omni AI permissions.");
  }
  function authorizeDraft(draft) {
    assertEnabled();
    const p=policy();
    const amount=Number(draft?.amount);
    if(!Number.isFinite(amount)||amount<=0) throw new Error("Invalid draft amount.");
    if(Number(p.maxAmount)>0&&amount>Number(p.maxAmount)) throw new Error("This draft exceeds your Omni AI per-transaction limit. Increase the limit or enter it manually.");
    return true;
  }
  function recordDraft(draft) {
    authorizeDraft(draft);
    audit("transaction_draft_created",{currency:String(draft.currency||"").slice(0,3),amount:Number(draft.amount),status:"awaiting_user_review"});
    persist();
  }
  function recordReviewed(draft) {
    audit("transaction_draft_opened_in_form",{currency:String(draft.currency||"").slice(0,3),amount:Number(draft.amount),status:"awaiting_user_save"});
    persist();
  }
  function setPaused(value) {
    const p=policy(); p.paused=Boolean(value); audit(p.paused?"emergency_pause_enabled":"emergency_pause_disabled"); persist();
  }
  function setDraftPermission(value) {
    const p=policy(); p.transactionDrafts=Boolean(value); audit(p.transactionDrafts?"transaction_draft_permission_enabled":"transaction_draft_permission_disabled"); persist();
  }
  function setMaxAmount(value) {
    const amount=Number(value);
    if(!Number.isFinite(amount)||amount<0) throw new Error("Enter zero or a positive limit.");
    policy().maxAmount=amount; audit("transaction_limit_updated",{maxAmount:amount}); persist();
  }
  function render() {
    const p=policy();
    const pause=$("omniAiEmergencyPause"),permission=$("omniAiDraftPermission"),limit=$("omniAiActionLimit"),log=$("omniAiAuditLog"),status=$("omniAiActionStatus");
    if(pause) pause.checked=p.paused;
    if(permission) permission.checked=p.transactionDrafts;
    if(limit&&document.activeElement!==limit) limit.value=String(p.maxAmount||0);
    if(status) {status.textContent=p.paused?"Emergency pause is ON · AI cannot create action drafts.":p.transactionDrafts?"Draft permission is ON · every draft still requires your review and normal Save action.":"Transaction-draft permission is OFF.";}
    if(log) {
      log.replaceChildren();
      if(!p.audit.length){const empty=document.createElement("p");empty.className="muted";empty.textContent="No AI action activity yet.";log.append(empty);}
      for(const item of p.audit.slice(0,12)){
        const row=document.createElement("div");row.className="omni-ai-audit-row";
        const title=document.createElement("strong");title.textContent=String(item.type||"AI action").replaceAll("_"," ");
        const meta=document.createElement("small");meta.textContent=[new Date(item.at).toLocaleString(),item.currency||"",item.amount?Number(item.amount).toLocaleString():"",item.status||""].filter(Boolean).join(" · ");
        row.append(title,meta);log.append(row);
      }
    }
  }
  $("omniAiEmergencyPause")?.addEventListener("change",e=>setPaused(e.target.checked));
  $("omniAiDraftPermission")?.addEventListener("change",e=>setDraftPermission(e.target.checked));
  $("omniAiActionLimit")?.addEventListener("change",e=>{try{setMaxAmount(e.target.value);}catch(error){e.target.value=String(policy().maxAmount);if($("omniAiActionStatus"))$("omniAiActionStatus").textContent=error.message;}});
  render();
  window.OmniPocketActions={assertEnabled,authorizeDraft,recordDraft,recordReviewed,setPaused,setDraftPermission,setMaxAmount,get policy(){const p=policy();return {paused:p.paused,transactionDrafts:p.transactionDrafts,maxAmount:p.maxAmount,audit:p.audit.slice()};},render};
})();
