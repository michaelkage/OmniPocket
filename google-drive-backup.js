/* OmniPocket Google Drive backup — appDataFolder only; tokens are memory-only. */
(() => {
  "use strict";
  const CLIENT_SCRIPT="https://accounts.google.com/gsi/client";
  const DRIVE="https://www.googleapis.com/drive/v3";
  const UPLOAD="https://www.googleapis.com/upload/drive/v3";
  const SCOPE="https://www.googleapis.com/auth/drive.appdata";
  const KEEP=10,MAX_BACKUP_BYTES=100*1024*1024;
  let token="",tokenExpiresAt=0,tokenClient=null,busy=false,scriptPromise=null,pendingRestore=null;
  const $=id=>document.getElementById(id);
  const integration=()=>{state.settings.integrations=state.settings.integrations||{};return state.settings.integrations;};
  const status=(message,error=false)=>{const el=$("googleDriveBackupStatus");if(el){el.textContent=message;el.dataset.tone=error?"warning":"neutral";}};
  const connected=()=>localStorage.getItem("omnipocket.drive.connected")==="1";
  const lastAt=()=>Number(localStorage.getItem("omnipocket.drive.lastBackupAt")||0);
  const dateLabel=value=>value?new Date(value).toLocaleString():"Never";
  const PASSPHRASE_MIN=12, PBKDF2_ITERATIONS=310000;
  const bytesToBase64=bytes=>{const data=new Uint8Array(bytes);let binary="";for(let offset=0;offset<data.length;offset+=0x8000)binary+=String.fromCharCode(...data.subarray(offset,Math.min(offset+0x8000,data.length)));return btoa(binary);};
  const base64ToBytes=value=>Uint8Array.from(atob(value),char=>char.charCodeAt(0));
  function backupPassphrase(){
    const value=String($("googleDriveBackupPassphrase")?.value||"");
    if(value.length<PASSPHRASE_MIN)throw new Error("Set a backup passphrase of at least 12 characters. It is never saved by OmniPocket.");
    return value;
  }
  async function encryptBackup(envelope,passphrase){
    if(!crypto?.subtle)throw new Error("This browser does not support secure backup encryption.");
    const plaintext=new TextEncoder().encode(JSON.stringify(envelope));
    if(plaintext.length+16>100*1024*1024)throw new Error("Backup exceeds the safe 100 MiB encryption limit.");
    const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
    const material=await crypto.subtle.importKey("raw",new TextEncoder().encode(passphrase),"PBKDF2",false,["deriveKey"]);
    const key=await crypto.subtle.deriveKey({name:"PBKDF2",hash:"SHA-256",salt,iterations:PBKDF2_ITERATIONS},material,{name:"AES-GCM",length:256},false,["encrypt"]);
    const ciphertext=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,plaintext);
    return {format:"omnipocket.drive-backup-encrypted",version:1,kdf:"PBKDF2-SHA-256",iterations:PBKDF2_ITERATIONS,cipher:"AES-256-GCM",salt:bytesToBase64(salt),iv:bytesToBase64(iv),ciphertext:bytesToBase64(ciphertext),createdAt:envelope.createdAt};
  }
  async function decryptBackup(envelope,passphrase){
    if(envelope?.format!=="omnipocket.drive-backup-encrypted")return envelope;
    if(envelope.version!==1||envelope.kdf!=="PBKDF2-SHA-256"||envelope.cipher!=="AES-256-GCM"||!Number.isInteger(envelope.iterations)||envelope.iterations<200000||envelope.iterations>1000000)throw new Error("This encrypted backup uses an unsupported or unsafe format.");
    let salt,iv,ciphertext;
    try{salt=base64ToBytes(envelope.salt);iv=base64ToBytes(envelope.iv);ciphertext=base64ToBytes(envelope.ciphertext);}catch{throw new Error("This encrypted backup is damaged or incomplete.");}
    if(typeof envelope.createdAt!=="string"||!envelope.createdAt.trim()||salt.length!==16||iv.length!==12||ciphertext.length<16||ciphertext.length>100*1024*1024)throw new Error("This encrypted backup is damaged or exceeds the safe restore limit.");
    try{
      const material=await crypto.subtle.importKey("raw",new TextEncoder().encode(passphrase),"PBKDF2",false,["deriveKey"]);
      const key=await crypto.subtle.deriveKey({name:"PBKDF2",hash:"SHA-256",salt,iterations:envelope.iterations},material,{name:"AES-GCM",length:256},false,["decrypt"]);
      const plaintext=await crypto.subtle.decrypt({name:"AES-GCM",iv},key,ciphertext);
      return JSON.parse(new TextDecoder().decode(plaintext));
    }catch(error){throw new Error("Could not decrypt this backup. Check the passphrase; OmniPocket cannot recover a forgotten passphrase.");}
  }
  const counts=data=>({accounts:data.accounts.length,transactions:data.transactions.length,goals:data.goals.length,recurringPayments:data.recurringPayments.length,budgets:data.budgets.length,snapshots:data.snapshots.length});
  function updateUi(){
    const input=$("googleDriveClientId");if(input&&!input.value)input.value=integration().googleDriveClientId||"";
    const label=$("googleDriveConnectionState");if(label)label.textContent=token&&tokenExpiresAt>Date.now()?"Connected · session active":connected()?"Drive linked · reconnect to authorize this session":"Not connected";
    const last=$("googleDriveLastBackup");if(last)last.textContent="Last backup: "+dateLabel(lastAt());
    const schedule=$("googleDriveSchedule");if(schedule)schedule.value=integration().googleDriveAutoBackup||"daily";
  }
  function loadScript(){
    if(window.google?.accounts?.oauth2)return Promise.resolve();
    if(scriptPromise)return scriptPromise;
    scriptPromise=new Promise((resolve,reject)=>{
      const s=document.createElement("script");s.src=CLIENT_SCRIPT;s.async=true;s.defer=true;
      s.onload=()=>window.google?.accounts?.oauth2?resolve():reject(new Error("Google sign-in library did not initialize."));
      s.onerror=()=>reject(new Error("Could not load Google sign-in. Check your connection."));
      document.head.append(s);
    });
    return scriptPromise;
  }
  function clientId(){
    const value=String($("googleDriveClientId")?.value||integration().googleDriveClientId||"").trim();
    if(!/^[0-9]+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(value))throw new Error("Enter a valid Google OAuth Web client ID first.");
    integration().googleDriveClientId=value;saveState();return value;
  }
  async function authorize({silent=false}={}){
    await loadScript();
    const id=clientId();
    return new Promise((resolve,reject)=>{
      try{
        if(!tokenClient||tokenClient.__clientId!==id){
          tokenClient=window.google.accounts.oauth2.initTokenClient({client_id:id,scope:SCOPE,include_granted_scopes:true,callback:response=>{
            if(response.error){reject(new Error(response.error_description||response.error));return;}
            token=response.access_token||"";tokenExpiresAt=Date.now()+(Number(response.expires_in)||3600)*1000;
            if(!token){reject(new Error("Google did not return an access token."));return;}
            localStorage.setItem("omnipocket.drive.connected","1");updateUi();resolve(token);
          },error_callback:error=>reject(new Error(error?.message||"Google authorization was closed or blocked."))});
          tokenClient.__clientId=id;
        }
        tokenClient.requestAccessToken({prompt:silent?"":"consent"});
      }catch(error){reject(error);}
    });
  }
  async function drive(path,options={}){
    if(!token||tokenExpiresAt<=Date.now())throw new Error("Google Drive authorization expired. Reconnect Google Drive to continue.");
    const response=await fetch(DRIVE+path,{...options,headers:{Authorization:"Bearer "+token,...(options.headers||{})}});
    if(!response.ok){let message="Google Drive request failed ("+response.status+").";try{const body=await response.json();message=body.error?.message||message;}catch{}if(response.status===401){token="";tokenExpiresAt=0;}throw new Error(message);}
    return response.status===204?null:response.json();
  }
  async function listBackups(){
    const q=encodeURIComponent("trashed=false");
    const result=await drive("/files?spaces=appDataFolder&q="+q+"&pageSize=100&orderBy=modifiedTime%20desc&fields=files(id,name,mimeType,modifiedTime,size)");
    return (result.files||[]).filter(file=>file.name?.startsWith("OmniPocket backup ")&&file.name.endsWith(".json"));
  }
  async function uploadBackup(snapshot=state,options={}){
    if(busy)throw new Error("A Drive operation is already running.");
    busy=true;
    try{
      const data=structuredClone(snapshot);
      const envelope={format:"omnipocket.drive-backup",version:1,createdAt:new Date().toISOString(),data};
      const encrypted=await encryptBackup(envelope,backupPassphrase());
      const content=JSON.stringify(encrypted);
      const metadata={name:"OmniPocket backup "+new Date().toISOString().replace(/[:.]/g,"-")+".json",mimeType:"application/json",parents:["appDataFolder"],description:"Private OmniPocket financial-data backup. Created by OmniPocket."};
      const init=await fetch(UPLOAD+"/files?uploadType=resumable&fields=id,name,modifiedTime",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json","X-Upload-Content-Type":"application/json","X-Upload-Content-Length":String(new Blob([content]).size)},body:JSON.stringify(metadata)});
      if(!init.ok){const e=await init.json().catch(()=>({}));throw new Error(e.error?.message||"Could not start the Drive backup upload ("+init.status+").");}
      const uploadUrl=init.headers.get("Location");
      if(!uploadUrl)throw new Error("Google Drive did not return a resumable upload URL.");
      const response=await fetch(uploadUrl,{method:"PUT",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:content});
      if(!response.ok){const e=await response.json().catch(()=>({}));throw new Error(e.error?.message||"Could not upload the OmniPocket backup ("+response.status+").");}
      const created=await response.json();
      localStorage.setItem("omnipocket.drive.lastBackupAt",String(Date.now()));
      const backups=await listBackups();
      for(const old of backups.slice(KEEP)){if(old.id===options.preserveId)continue;await drive("/files/"+encodeURIComponent(old.id),{method:"DELETE"});}
      updateUi();status("Backup saved to your Google Drive. "+data.transactions.length+" transactions and "+data.accounts.length+" accounts included.");
      return created;
    }finally{busy=false;}
  }
  async function connect(){
    try{status("Connecting to Google Drive…");await authorize();await uploadBackup();await renderBackups();}
    catch(error){status(error.message,true);}
  }
  async function backupNow(){
    try{if(!token||tokenExpiresAt<=Date.now())await authorize();status("Preparing your private backup…");await uploadBackup();await renderBackups();}
    catch(error){status(error.message,true);}
  }
  async function downloadBackup(fileId){
    const metadata=await drive("/files/"+encodeURIComponent(fileId)+"?fields=id,name,mimeType,size,modifiedTime");
    if(!metadata.name?.startsWith("OmniPocket backup ")||!metadata.name.endsWith(".json"))throw new Error("This file is not an OmniPocket backup.");
    if(metadata.size&&Number(metadata.size)>MAX_BACKUP_BYTES)throw new Error("This backup exceeds the safe 100 MiB download limit.");
    if(metadata.mimeType&&metadata.mimeType!=="application/json")throw new Error("This backup has an unexpected file type.");
    const response=await fetch(DRIVE+"/files/"+encodeURIComponent(fileId)+"?alt=media",{headers:{Authorization:"Bearer "+token}});
    if(!response.ok)throw new Error("Could not download this backup ("+response.status+").");
    const contentLength=Number(response.headers.get("Content-Length")||0);
    if(contentLength>MAX_BACKUP_BYTES)throw new Error("This backup exceeds the safe 100 MiB download limit.");
    const raw=await response.text();
    if(new TextEncoder().encode(raw).length>MAX_BACKUP_BYTES)throw new Error("This backup exceeds the safe 100 MiB download limit.");
    try{return JSON.parse(raw);}catch{throw new Error("This backup is not valid JSON or is damaged.");}
  }
  function validateEnvelope(envelope){
    const data=envelope?.format==="omnipocket.drive-backup"?envelope.data:envelope;
    const arrays=["accounts","transactions","deletedExternalTransactions","goals","recurringPayments","budgets","snapshots"];
    if(!data||typeof data!=="object"||!data.settings||typeof data.settings!=="object")throw new Error("This file is not a valid OmniPocket backup.");
    for(const key of arrays)if(!Array.isArray(data[key]))throw new Error("Backup is missing the "+key+" data collection.");
    if(data.accounts.length>10000||data.transactions.length>1000000)throw new Error("Backup exceeds safe restore limits.");
    return data;
  }
  function renderRecoveryHealth(files){
    const stateEl=$("googleDriveHealthStatus"),metaEl=$("googleDriveHealthMeta");
    if(!stateEl||!metaEl)return;
    if(!files.length){
      stateEl.textContent="No cloud restore points found. Create your first encrypted backup.";
      stateEl.dataset.tone="warning";
      metaEl.replaceChildren(Object.assign(document.createElement("span"),{textContent:"Cloud snapshots: 0"}),Object.assign(document.createElement("span"),{textContent:"Newest backup: —"}));
      return;
    }
    const newest=files.reduce((best,file)=>Date.parse(file.modifiedTime||"")>Date.parse(best.modifiedTime||"")?file:best,files[0]);
    const timestamp=Date.parse(newest.modifiedTime||"");
    const ageMs=Number.isFinite(timestamp)?Math.max(0,Date.now()-timestamp):Infinity;
    const schedule=integration().googleDriveAutoBackup||"daily";
    const staleAfter=schedule==="weekly"?8*86400000:36*3600000;
    const ageLabel=Number.isFinite(ageMs)?ageMs<3600000?Math.max(1,Math.round(ageMs/60000))+" min ago":ageMs<86400000?Math.floor(ageMs/3600000)+" hours ago":Math.floor(ageMs/86400000)+" days ago":"Unknown";
    stateEl.textContent=ageMs<=staleAfter?"Cloud backup available · latest snapshot "+ageLabel:"Backup may be stale · latest snapshot "+ageLabel+". Run a backup before relying on recovery.";
    stateEl.dataset.tone=ageMs<=staleAfter?"good":"warning";
    const snapshot=document.createElement("span");snapshot.textContent="Cloud snapshots: "+files.length+" (newest 10 retained)";
    const latest=document.createElement("span");latest.textContent="Newest backup: "+dateLabel(newest.modifiedTime);
    metaEl.replaceChildren(snapshot,latest);
  }
  async function renderBackups(){
    const select=$("googleDriveRestorePoint");if(!select)return;
    try{
      const files=await listBackups();select.replaceChildren(new Option(files.length?"Choose a restore point…":"No Drive backups found",""));
      for(const file of files)select.add(new Option(file.name+" · "+dateLabel(file.modifiedTime),file.id));
      renderRecoveryHealth(files);
      status(files.length?files.length+" Drive backup(s) available. The newest 10 are retained.":"No OmniPocket backups found in this Google Drive app folder.");
    }catch(error){status(error.message,true);const health=$("googleDriveHealthStatus");if(health){health.textContent="Could not inspect Google Drive backup health: "+error.message;health.dataset.tone="warning";}}
  }
  async function verifySelectedBackup(){
    const id=$("googleDriveRestorePoint")?.value;
    if(!id){status("Choose a restore point to verify.",true);return;}
    if(busy)return;busy=true;
    try{
      if(!token||tokenExpiresAt<=Date.now())await authorize();
      status("Downloading and checking the selected backup…");
      const downloaded=await downloadBackup(id);
      const envelope=downloaded?.format==="omnipocket.drive-backup-encrypted"?await decryptBackup(downloaded,backupPassphrase()):downloaded;
      const data=validateEnvelope(envelope),c=counts(data);
      const health=$("googleDriveHealthStatus");
      if(health){health.textContent="Integrity check passed · "+c.accounts+" accounts · "+c.transactions+" transactions. This backup decrypted and passed OmniPocket structure validation.";health.dataset.tone="good";}
      status("Selected backup verified. No local data was changed.");
    }catch(error){
      const health=$("googleDriveHealthStatus");if(health){health.textContent="Verification failed · "+(error.message||"Backup could not be verified.");health.dataset.tone="warning";}
      status(error.message||"Backup verification failed.",true);
    }finally{busy=false;}
  }
  const recoveryCollections=["accounts","transactions","goals","recurringPayments","budgets","snapshots"];
  function restoreInventory(data){
    const c=counts(data);
    return recoveryCollections.map(key=>({key,label:key==="recurringPayments"?"Recurring schedules":key==="snapshots"?"Wealth snapshots":key[0].toUpperCase()+key.slice(1),count:c[key]||0}));
  }
  function localHasFinancialData(data){
    const c=counts(data);
    return c.accounts+c.transactions+c.goals+c.recurringPayments+c.budgets+c.snapshots>0;
  }
  function newestTransactionDate(data){
    return Math.max(0,...(data.transactions||[]).map(item=>Date.parse(item.date||item.createdAt||item.timestamp||"")).filter(Number.isFinite));
  }
  function renderRestoreComparison(localData,cloudData,createdAt){
    const panel=$("googleDriveRestoreComparison"),summary=$("googleDriveRestoreComparisonSummary");
    if(!panel||!summary)return;
    const local=restoreInventory(localData),cloud=restoreInventory(cloudData);
    const changed=local.filter((item,index)=>item.count!==cloud[index].count);
    const rows=local.map((item,index)=>{
      const target=cloud[index].count,delta=target-item.count;
      const detail=delta===0?"same count":(delta>0?"+":"")+delta+" on cloud";
      return item.label+": this device "+item.count+" · Drive "+target+" ("+detail+")";
    });
    const localIds=new Set((localData.transactions||[]).map(item=>String(item.id)).filter(Boolean));
    const cloudIds=new Set((cloudData.transactions||[]).map(item=>String(item.id)).filter(Boolean));
    const localOnly=[...localIds].filter(id=>!cloudIds.has(id)).length;
    const cloudOnly=[...cloudIds].filter(id=>!localIds.has(id)).length;
    const localNewest=newestTransactionDate(localData),cloudNewest=newestTransactionDate(cloudData);
    const localIsNewer=localNewest>cloudNewest;
    const created=createdAt?"Cloud snapshot created "+dateLabel(createdAt)+". ":"";
    const transactionDiff="Transactions unique to this device: "+localOnly+"; unique to Drive: "+cloudOnly+". ";
    const freshness=localNewest||cloudNewest?"Latest transaction: this device "+(localNewest?dateLabel(localNewest):"—")+" · Drive "+(cloudNewest?dateLabel(cloudNewest):"—")+". ":"";
    const warning=localIsNewer||localOnly?"Warning: this device contains transaction history that is newer or absent in the selected cloud snapshot. Protect this device before restoring.":"No newer local transaction date was detected; differing records can still exist.";
    summary.textContent=created+(changed.length?changed.length+" collection count(s) differ. ":"Collection counts match. ")+transactionDiff+freshness+warning+" "+rows.join("; ");
    panel.hidden=false;
    panel.dataset.different=changed.length||localOnly||cloudOnly?"true":"false";
    panel.dataset.localNewer=localIsNewer?"true":"false";
  }
  async function reviewSelectedRestore(){
    const id=$("googleDriveRestorePoint")?.value;
    if(!id){status("Choose a backup to review.",true);return;}
    if(busy)return;busy=true;pendingRestore=null;
    const panel=$("googleDriveRestoreComparison");if(panel)panel.hidden=true;
    try{
      if(!token||tokenExpiresAt<=Date.now())await authorize();
      status("Preparing a restore comparison…");
      const downloaded=await downloadBackup(id);
      const envelope=downloaded?.format==="omnipocket.drive-backup-encrypted"?await decryptBackup(downloaded,backupPassphrase()):downloaded;
      const data=validateEnvelope(envelope),localSnapshot=structuredClone(state);
      pendingRestore={id,data,localSnapshot,localFingerprint:JSON.stringify(localSnapshot),createdAt:envelope?.createdAt||downloaded?.createdAt||""};
      renderRestoreComparison(localSnapshot,data,pendingRestore.createdAt);
      status("Review the differences. Nothing has been changed yet.");
    }catch(error){status(error.message||"Could not prepare restore preview.",true);}
    finally{busy=false;}
  }
  // Pending provider/outbox jobs are deliberately not restored, to prevent accidental duplicate financial actions.
  async function restoreSelected(){
    if(!pendingRestore){status("Review a restore point before confirming it.",true);return;}
    if(busy)return;busy=true;
    try{
      if(!token||tokenExpiresAt<=Date.now())await authorize();
      if(JSON.stringify(state)!==pendingRestore.localFingerprint){
        pendingRestore=null;
        const panel=$("googleDriveRestoreComparison");if(panel)panel.hidden=true;
        throw new Error("Your local ledger changed after the preview. Review the restore again so the comparison includes your latest data.");
      }
      const localSnapshot=pendingRestore.localSnapshot;
      const targetData=pendingRestore.data;
      const targetId=pendingRestore.id;
      if(localHasFinancialData(localSnapshot)){
        status("Saving an encrypted recovery point for this device before replacing anything…");
        await uploadBackup(localSnapshot,{preserveId:targetId});
        if(JSON.stringify(state)!==pendingRestore.localFingerprint){
          pendingRestore=null;
          throw new Error("New local activity was detected while the recovery point was uploading. Nothing was restored; review again.");
        }
      }
      const latest=await downloadBackup(targetId);
      const envelope=latest?.format==="omnipocket.drive-backup-encrypted"?await decryptBackup(latest,backupPassphrase()):latest;
      const verified=validateEnvelope(envelope);
      if(JSON.stringify(verified)!==JSON.stringify(targetData))throw new Error("The selected cloud snapshot changed after preview. Review it again before restoring.");
      const migrated=migrateState(verified);
      await storage.save(migrated);
      state=migrated;pendingRestore=null;
      const panel=$("googleDriveRestoreComparison");if(panel)panel.hidden=true;
      render();status("Restore complete. Your previous device data was saved as an encrypted Drive recovery point. Reloading…");
      setTimeout(()=>location.reload(),400);
    }catch(error){status(error.message||"Restore failed.",true);}
    finally{busy=false;}
  }
  async function maybeAutomaticBackup(){
    if(busy||!connected()||String($("googleDriveBackupPassphrase")?.value||"").length<PASSPHRASE_MIN)return;
    if(!token||tokenExpiresAt<=Date.now()){try{await authorize({silent:true});}catch{status("Google Drive authorization expired. Reconnect to resume automatic backups.",true);return;}}
    const schedule=integration().googleDriveAutoBackup||"daily";
    if(schedule==="off")return;
    const interval=schedule==="weekly"?7*86400000:86400000;
    if(Date.now()-lastAt()<interval)return;
    try{status("Automatic backup due…");await uploadBackup();}catch(error){status("Automatic backup needs attention: "+error.message,true);}
  }
  async function autoAuthorize(){
    if(!connected()||!integration().googleDriveClientId)return;
    try{await authorize({silent:true});await maybeAutomaticBackup();}
    catch{updateUi();status("Google Drive is linked, but this session needs your authorization. Select Reconnect to resume automatic backups.",true);}
  }
  function install(){
    const section=$("googleDriveBackupPanel");if(!section)return;
    $("googleDriveConnect")?.addEventListener("click",connect);
    $("googleDriveReconnect")?.addEventListener("click",async()=>{try{await authorize();status("Google Drive reconnected.");await renderBackups();await maybeAutomaticBackup();}catch(e){status(e.message,true);}});
    $("googleDriveBackupNow")?.addEventListener("click",backupNow);
    $("googleDriveRefresh")?.addEventListener("click",renderBackups);
    $("googleDriveRestore")?.addEventListener("click",reviewSelectedRestore);
    $("googleDriveRestoreConfirm")?.addEventListener("click",restoreSelected);
    $("googleDriveRestoreCancel")?.addEventListener("click",()=>{pendingRestore=null;const panel=$("googleDriveRestoreComparison");if(panel)panel.hidden=true;status("Restore cancelled. Your local data is unchanged.");});
    $("googleDriveRestorePoint")?.addEventListener("change",()=>{pendingRestore=null;const panel=$("googleDriveRestoreComparison");if(panel)panel.hidden=true;});
    $("googleDriveVerify")?.addEventListener("click",verifySelectedBackup);
    $("googleDriveClientId")?.addEventListener("change",()=>{integration().googleDriveClientId=$("googleDriveClientId").value.trim();saveState();token="";tokenClient=null;});
    $("googleDriveSchedule")?.addEventListener("change",()=>{integration().googleDriveAutoBackup=$("googleDriveSchedule").value;saveState();status("Automatic backup schedule saved.");});
    $("googleDriveDisconnect")?.addEventListener("click",()=>{
      if(token)window.google?.accounts?.oauth2?.revoke(token,()=>{});
      token="";tokenExpiresAt=0;tokenClient=null;localStorage.removeItem("omnipocket.drive.connected");status("Google Drive disconnected from this browser. Existing Drive backups were not deleted.");updateUi();
    });
    updateUi();
    window.addEventListener("omnipocket:state-persisted",maybeAutomaticBackup);
    setInterval(maybeAutomaticBackup,60000);
    if(connected())autoAuthorize();
  }
  window.OmniPocketDriveBackup={connect,backupNow,renderBackups,reviewSelectedRestore,restoreSelected,verifySelectedBackup,renderRecoveryHealth,validateEnvelope,encryptBackup,decryptBackup};
  window.addEventListener("omnipocket:ready",()=>setTimeout(install,0),{once:true});
})();