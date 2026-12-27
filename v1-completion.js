/* OmniPocket v1 completion layer — phases 1-15 */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? "").replace(/[&<>"']/g, m => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[m]));
  const base = () => state?.settings?.baseCurrency || "NGN";
  const currencies = ["NGN","USD","GBP","EUR"];

  function persist() { try { saveState(); } catch {} }

  function toast(message) {
    let el=$("opToast");
    if(!el){el=document.createElement("div");el.id="opToast";el.className="op-toast";document.body.appendChild(el);}
    el.textContent=message; el.classList.add("show"); clearTimeout(el._t); el._t=setTimeout(()=>el.classList.remove("show"),2600);
  }

  function installOnboarding() {
    if(localStorage.getItem("omnipocket.onboarding.v1") || state.accounts.length || state.goals.length) return;
    const d=document.createElement("dialog"); d.id="opOnboarding"; d.className="app-dialog";
    d.innerHTML='<div class="dialog-head"><div><span class="eyebrow">WELCOME TO OMNIPOCKET</span><h2>Your wealth command center</h2><div class="muted">Set the basics now. You can change them later.</div></div></div><form class="form-grid" id="opOnboardingForm"><label>Base currency<select id="opBaseCurrency">'+currencies.map(c=>'<option>'+c+'</option>').join("")+'</select></label><label>Dashboard style<select id="opLayout"><option value="balanced">Balanced</option><option value="wealth">Wealth first</option><option value="quick">Quick actions first</option></select></label><label>Primary target <span class="muted">(optional)</span><input id="opTarget" type="number" min="0" step="0.01" placeholder="100000"></label><label>Target deadline <span class="muted">(optional)</span><input id="opDeadline" type="date"></label><div class="detail-callout">You can add bank accounts, cash and wallets after setup. Bank credentials stay with the connected provider.</div><div class="dialog-actions"><button type="submit" class="primary">Build my workspace</button></div></form>';
    document.body.appendChild(d);
    d.querySelector("form").addEventListener("submit",e=>{
      e.preventDefault();
      const c=$("opBaseCurrency").value; state.settings.baseCurrency=c;
      state.settings.fx=state.settings.fx||{}; state.settings.fx.base=c;
      const layout=$("opLayout").value;
      const orders={balanced:["networth","trend","goals","accounts","activity","quick","fx","relations","insights","spending"],wealth:["networth","trend","accounts","goals","activity","spending","quick","fx","relations","insights"],quick:["quick","networth","accounts","activity","goals","trend","fx","insights","spending"]};
      state.settings.dashboard={...(state.settings.dashboard||{}),order:orders[layout]};
      const target=Number($("opTarget").value);
      if(target>0){state.goals.push({id:uid(),name:"Primary target",target,currency:c,deadline:$("opDeadline").value||"",createdAt:Date.now(),archived:false,accountIds:[]});}
      persist(); localStorage.setItem("omnipocket.onboarding.v1","1"); d.close(); render();
    });
    d.showModal();
  }

  function installSettings() {
    const settings=$("pageMore")?.querySelector(".settings-list"); if(!settings) return;
    if(!$("fxSettingsButton")){
      const b=document.createElement("button"); b.id="fxSettingsButton"; b.textContent="Currency & FX"; b.onclick=openFxSettings; settings.appendChild(b);
    }
    if(!$("exportCsvButton")){
      const b=document.createElement("button"); b.id="exportCsvButton"; b.textContent="Export transactions CSV"; b.onclick=exportCsv; settings.appendChild(b);
    }
    if(!$("exportJsonButton")){ const b=document.createElement("button");b.id="exportJsonButton";b.textContent="Export full JSON backup";b.onclick=exportJson;settings.appendChild(b); }
    if(!$("googleDriveBackupPanel")){
      const panel=document.createElement("section");panel.id="googleDriveBackupPanel";panel.className="surface google-drive-backup-panel";
      panel.innerHTML='<div class="google-drive-head"><div><span class="eyebrow">PRIVATE CLOUD BACKUP</span><h2>Google Drive</h2><p class="muted">Keep an end-to-end encrypted copy of your OmniPocket ledger in your own Google account.</p></div><span class="material-symbols-outlined google-drive-icon" aria-hidden="true">cloud_done</span></div><div id="googleDriveConnectionState" class="google-drive-state">Not connected</div><label>Backup encryption passphrase<input id="googleDriveBackupPassphrase" type="password" autocomplete="new-password" minlength="12" placeholder="At least 12 characters" /></label><p class="muted">This passphrase encrypts backups on this device before upload. It is never stored or sent to Google. You must remember it: OmniPocket cannot recover it. Keep it available while this tab is open for scheduled backups.</p><label>Google OAuth Web client ID<input id="googleDriveClientId" type="text" autocomplete="off" spellcheck="false" placeholder="123…apps.googleusercontent.com"></label><p class="muted">Create a Web OAuth client in Google Cloud Console and add this site as an authorized JavaScript origin. OmniPocket requests access only to its private appDataFolder.</p><div class="google-drive-actions"><button type="button" class="primary" id="googleDriveConnect">Connect Google Drive</button><button type="button" id="googleDriveReconnect">Reconnect</button><button type="button" id="googleDriveBackupNow">Back up now</button><button type="button" id="googleDriveDisconnect">Disconnect</button></div><div class="google-drive-meta"><span id="googleDriveLastBackup">Last backup: Never</span><label>Automatic backup<select id="googleDriveSchedule"><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="off">Off</option></select></label></div><div class="google-drive-restore"><div><strong>Restore a backup</strong><p class="muted">Preview a restore point before replacing this device’s local ledger.</p></div><div class="google-drive-actions"><select id="googleDriveRestorePoint" aria-label="Google Drive restore point"><option value="">Connect and refresh backups</option></select><button type="button" id="googleDriveRefresh">Refresh</button><button type="button" id="googleDriveRestore">Review & restore</button></div></div><section class="google-drive-recovery" aria-labelledby="googleDriveRecoveryTitle"><div><span class="eyebrow">RECOVERY READINESS</span><h3 id="googleDriveRecoveryTitle">Backup health</h3><p class="muted">Check cloud snapshot freshness and verify a selected backup before you need it.</p></div><div id="googleDriveHealthStatus" class="google-drive-health-state" role="status" aria-live="polite">Connect Google Drive to inspect recovery readiness.</div><div id="googleDriveHealthMeta" class="google-drive-health-meta"><span>Cloud snapshots: —</span><span>Newest backup: —</span></div><div class="google-drive-actions"><button type="button" id="googleDriveVerify">Verify selected backup</button></div></section><section id="googleDriveRestoreComparison" class="google-drive-recovery" aria-labelledby="googleDriveRestoreComparisonTitle" hidden><div><span class="eyebrow">CROSS-DEVICE RESTORE REVIEW</span><h3 id="googleDriveRestoreComparisonTitle">Compare this device with Drive</h3><p class="muted">Counts are a quick inventory, not a transaction-by-transaction merge. Restoring replaces this device’s ledger.</p></div><p id="googleDriveRestoreComparisonSummary" class="google-drive-health-state" role="status" aria-live="polite"></p><div class="google-drive-actions"><button type="button" id="googleDriveRestoreCancel">Cancel</button><button type="button" class="primary" id="googleDriveRestoreConfirm">Protect this device & restore</button></div><p class="muted">Before replacing non-empty local data, OmniPocket uploads an encrypted recovery snapshot to your Drive. If that protection upload fails or local data changes during the process, restore is stopped. Pending provider/outbox jobs are never restored.</p></section><p id="googleDriveBackupStatus" class="google-drive-status" role="status" aria-live="polite">Your data stays local until you connect Drive. The newest 10 backups are retained.</p></section>';
      settings.parentElement.insertBefore(panel,settings);
      const client=state.settings.integrations?.googleDriveClientId||"";
      panel.querySelector("#googleDriveClientId").value=client;
    }
    if(!$("omniCloudSyncPanel")){
      const panel=document.createElement("section");panel.id="omniCloudSyncPanel";panel.className="surface omni-cloud-sync-panel";
      panel.innerHTML='<div class="google-drive-head"><div><span class="eyebrow">PRIVATE MULTI-DEVICE WORKSPACE</span><h2>OmniPocket Cloud Sync</h2><p class="muted">Keep your ledger consistent across devices with encrypted, incremental updates. Your sync passphrase is never stored.</p></div><span class="material-symbols-outlined google-drive-icon" aria-hidden="true">sync</span></div><div id="omniCloudSyncIdentity" class="google-drive-state">Checking account…</div><label>Email address<input id="omniCloudSyncEmail" type="email" autocomplete="email" placeholder="you@example.com"></label><div class="google-drive-actions"><button type="button" id="omniCloudSyncSignIn" class="primary">Link / sign in with email</button></div><p class="muted">Use the same email on every device. On an anonymous first device, OmniPocket links that existing local session so your current bank connections remain attached. On another device, sign in to the same email account.</p><label>Sync encryption passphrase<input id="omniCloudSyncPassphrase" type="password" autocomplete="new-password" minlength="12" placeholder="At least 12 characters"></label><p class="muted">Choose a strong passphrase and enter the same one on every device. Ledger changes are encrypted on-device with AES-256-GCM before they reach Supabase. Losing this passphrase means synced records cannot be decrypted.</p><div class="google-drive-actions"><button type="button" id="omniCloudSyncEnable" class="primary">Enable / unlock encrypted sync</button><button type="button" id="omniCloudSyncPause">Pause on this device</button></div><div id="omniCloudSyncStatus" class="google-drive-health-state" role="status" aria-live="polite">Sync is off. Your local ledger is unchanged.</div><div id="omniCloudSyncMeta" class="google-drive-health-meta"><span>Device: this device</span><span>Last sync: —</span></div></section>';
      settings.parentElement.insertBefore(panel,settings);
      window.OmniPocketSync?.mount();
    }
    if(!$("accountSecurityButton")){
      const b=document.createElement("button"); b.id="accountSecurityButton"; b.textContent="Account & session"; b.onclick=openSecuritySettings; settings.appendChild(b);
    }
  }

  function openFxSettings(){
    const current=state.settings.fx?.rates?.[base()]||{};
    const parts=currencies.filter(c=>c!==base()).map(c=>base()+" → "+c+": "+(Number(current[c])||0).toFixed(6)).join("\n");
    const raw=prompt("Manual FX overrides (one per line: USD=0.001):\n"+parts+"\n\nThese override the cached matrix for conversions.", "");
    if(raw===null)return;
    state.settings.fx=state.settings.fx||{}; state.settings.fx.rates=state.settings.fx.rates||{};
    state.settings.fx.rates[base()]=state.settings.fx.rates[base()]||{};
    raw.split(/\n|,/).forEach(line=>{const m=line.trim().match(/^([A-Z]{3})\s*=\s*([0-9.]+)$/i);if(m&&Number(m[2])>0)state.settings.fx.rates[base()][m[1].toUpperCase()]=Number(m[2]);});
    state.settings.fx.provider="manual_override";state.settings.fx.manualOverrideAt=Date.now();state.settings.fx.history=state.settings.fx.history||[]; if(window.OmniPocketEngine?.recordFxSnapshot) OmniPocketEngine.recordFxSnapshot(state,state.settings.fx.rates,{source:"manual_override"});persist();render();toast("FX overrides saved locally.");
  }

  function exportJson(){ const payload=structuredClone(state); const blob=new Blob([JSON.stringify(payload,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a"); a.href=url;a.download="omnipocket-backup-"+new Date().toISOString().slice(0,10)+".json";a.click();URL.revokeObjectURL(url);toast("JSON backup exported."); }

  function exportCsv(){
    const rows=[["Date","Type","Account","Amount","Currency","Category","Status","Bank status","Note"]];
    for(const t of (state.transactions||[])){
      const a=state.accounts.find(x=>x.id===t.sourceAccountId);
      rows.push([t.date,t.type,a?.name||"",t.amount,t.currency,t.category||"",t.status||"",t.bankStatus||"",t.note||""]);
    }
    const csv=rows.map(r=>r.map(v=>'"'+String(v??"").replace(/"/g,'""')+'"').join(",")).join("\n");
    const blob=new Blob(["\ufeff"+csv],{type:"text/csv;charset=utf-8"}),url=URL.createObjectURL(blob),a=document.createElement("a");
    a.href=url;a.download="omnipocket-transactions-"+new Date().toISOString().slice(0,10)+".csv";a.click();URL.revokeObjectURL(url);toast("CSV exported.");
  }

  function openSecuritySettings(){
    const client=window.supabase?.createClient?getSupabaseClient():null;
    if(!client){toast("Secure session service is unavailable.");return;}
    client.auth.getUser().then(({data,error})=>{
      if(error){toast(error.message);return;}
      const email=prompt("Optional email for a magic-link sign-in/backup session:", "");
      if(!email)return;
      client.auth.signInWithOtp({email,options:{emailRedirectTo:location.href}}).then(({error:e})=>{
        toast(e?"Could not send sign-in link: "+e.message:"Sign-in link sent. Check your email.");
      });
    });
  }

  function improvePaymentDetail(){
    document.addEventListener("click",async e=>{
      const b=e.target.closest("[data-payment-reconcile]");
      if(!b)return;
      b.disabled=true;
      try{
        const id=b.dataset.paymentReconcile;
        const result=await supabaseFunction("omnipocket-payment-initiate",{action:"reconcile",paymentId:id});
        toast(result?.matchedTransaction?"Payment reconciled.":result?.alreadyCompleted?"Payment already completed.":"No matching bank transaction yet.");
        if(typeof refreshPaymentCenter==="function")await refreshPaymentCenter();
      }catch(err){toast(err.message||"Reconciliation failed.");}finally{b.disabled=false;}
    });
  }

  function addPaymentReconcileAction(){
    const detail=$("paymentDetailDialog"); if(!detail||$("paymentDetailReconcile"))return;
    const actions=detail.querySelector(".dialog-actions"); if(!actions)return;
    const b=document.createElement("button");b.id="paymentDetailReconcile";b.type="button";b.textContent="Reconcile now";b.hidden=true;
    actions.insertBefore(b,actions.firstChild);
    b.addEventListener("click",async()=>{const id=b.dataset.paymentId;if(!id)return;b.disabled=true;try{const r=await supabaseFunction("omnipocket-payment-initiate",{action:"reconcile",paymentId:id});toast(r?.matchedTransaction?"Payment matched.":"No matching bank transaction yet.");await refreshPaymentCenter();}catch(e){toast(e.message||"Reconciliation failed.");}finally{b.disabled=false;}});
  }

  function installQuickActions(){
    if(!("setAppBadge" in navigator)) return;
    try { const count=(state.transactions||[]).filter(t=>t.status==="needs_review").length; if(count) navigator.setAppBadge(count); else navigator.clearAppBadge?.(); } catch {}
  }

  function installReceiptCapture(){
    const input=$("smartReceiptInput"), status=$("receiptStatus"); if(!input||!status)return;
    input.addEventListener("change",()=>{ const file=input.files?.[0]; if(!file)return; if(!file.type.startsWith("image/")){status.textContent="Choose an image file.";return;} const size=(file.size/1024/1024).toFixed(1); status.textContent=`Receipt loaded (${size} MB). Image remains on this device. Review the parsed fields before logging.`; const reader=new FileReader(); reader.onload=()=>{ input.dataset.preview=String(reader.result||""); }; reader.readAsDataURL(file); });
  }

  function installStatementShortcuts(){
    document.addEventListener("keydown",e=>{ if(e.target.matches("input,textarea,select"))return; if(e.key.toLowerCase()==="e"){e.preventDefault(); if(typeof openQuick==="function")openQuick("expense");} if(e.key.toLowerCase()==="i"){e.preventDefault(); if(typeof openQuick==="function")openQuick("income");} });
  }

  function installPwaHealth(){
    if("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(()=>{});
    window.addEventListener("online",()=>toast("Back online — sync is available."));
    window.addEventListener("offline",()=>toast("Offline mode — local data remains available."));
  }

  function installAccessibility(){
    document.querySelectorAll("button").forEach(b=>{if(!b.getAttribute("aria-label")&&b.textContent.trim()==="✕")b.setAttribute("aria-label","Close");});
  }

  window.OmniPocketV1={toast,openFxSettings,exportCsv,exportJson,openSecuritySettings};
  window.addEventListener("load",()=>{
    installOnboarding();installSettings();improvePaymentDetail();addPaymentReconcileAction();installPwaHealth();installAccessibility();installQuickActions();installReceiptCapture();installStatementShortcuts();
    setTimeout(()=>{installSettings();addPaymentReconcileAction();},500);
  });
})();