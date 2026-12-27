/* OmniPocket — encrypted, append-only multi-device ledger sync.
 * Financial records are encrypted before leaving the browser. Provider credentials,
 * bank connection tokens and the payment/outbox queues are never synchronized.
 */
(() => {
  "use strict";
  const META_KEY="omniCloudSync", PBKDF2_ITERATIONS=310000, PAGE_SIZE=500;
  const ENTITY_TYPES={accounts:"accounts",transactions:"transactions",goals:"goals",recurringPayments:"recurring_payments",budgets:"budgets",snapshots:"snapshots",deletedExternalTransactions:"deleted_external_transactions",settings:"settings"};
  const OMIT_KEYS=/^(connection|.*token.*|.*secret.*|password|pin|.*credential.*|authorization|.*api.?key.*|serviceRoleKey)$/i;
  let client=null,user=null,deviceId=null,key=null,channel=null,callbacks=null,meta=null,baseline=null;
  let running=false,busy=false,paused=false,capturing=false,captureRequested=false,authListenerInstalled=false,pending=[],revisions={},cursor=0,conflict=null,lastSyncAt=null,lastStatus=null;
  const uid=()=>crypto.randomUUID();
  const clone=value=>JSON.parse(JSON.stringify(value));
  const enc=value=>new TextEncoder().encode(value);
  const toBase64=bytes=>{let binary="";for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));return btoa(binary);};
  const fromBase64=value=>Uint8Array.from(atob(value),char=>char.charCodeAt(0));
  const emit=(message,tone="normal")=>{
    lastStatus={message,tone,identity:user?.email||"",lastSyncAt,deviceId,paused,conflict};
    window.dispatchEvent(new CustomEvent("omnipocket:sync-status",{detail:lastStatus}));
  };
  const hasData=s=>["accounts","transactions","goals","recurringPayments","budgets","snapshots","deletedExternalTransactions"].some(k=>Array.isArray(s?.[k])&&s[k].length>0);
  function clean(value){
    if(Array.isArray(value))return value.map(clean);
    if(!value||typeof value!=="object")return value;
    const out={};
    for(const [k,v] of Object.entries(value)){if(OMIT_KEYS.test(k)||k==="connection")continue;out[k]=clean(v);}
    return out;
  }
  function snapshot(state){
    const out={};
    for(const property of Object.keys(ENTITY_TYPES)){
      if(property==="settings"){
        const settings=clean(state?.settings||{});
        delete settings.integrations;
        out.settings=settings;
      }else{
        out[property]=(Array.isArray(state?.[property])?state[property]:[]).map(row=>{
          const copy=clean(row);
          if(property==="accounts")delete copy.balance;
          return copy;
        });
      }
    }
    return out;
  }
  function entityKey(type,id){return type+"::"+String(id);}
  function localMetaKey(){if(!user?.id)throw new Error("Cloud sync metadata requires a signed-in user.");return META_KEY+":"+user.id;}
  function rowId(type,row){
    if(type==="settings")return "preferences";
    if(type==="deletedExternalTransactions")return JSON.stringify([row.provider||"",row.providerAccountId||"",row.providerTransactionId||""]);
    return String(row.id||"");
  }
  function rowsFor(state,property){return property==="settings"?[state.settings||{}]:(state[property]||[]);}
  function mapsFor(state,property){return new Map(rowsFor(state,property).map(row=>[rowId(property,row),JSON.stringify(row)]));}
  function makeDiff(previous,current,revisionMap,queued){
    const events=[];
    for(const property of Object.keys(ENTITY_TYPES)){
      const type=ENTITY_TYPES[property],before=mapsFor(previous||{},property),after=mapsFor(current||{},property);
      for(const id of new Set([...before.keys(),...after.keys()])){
        const oldValue=before.get(id),newValue=after.get(id);
        if(oldValue===newValue)continue;
        const queuedCount=queued.filter(event=>event.entity_type===type&&event.entity_id===id).length;
        const revision=(Number(revisionMap[entityKey(type,id)])||0)+queuedCount+1;
        events.push({id:uid(),entity_type:type,entity_id:id,revision,operation:newValue===undefined?"delete":"upsert",plain:newValue===undefined?null:JSON.parse(newValue)});
      }
    }
    return events;
  }
  async function deriveKey(passphrase,salt){
    const material=await crypto.subtle.importKey("raw",enc(passphrase),"PBKDF2",false,["deriveKey"]);
    return crypto.subtle.deriveKey({name:"PBKDF2",salt,iterations:PBKDF2_ITERATIONS,hash:"SHA-256"},material,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
  }
  function eventAad(event){return JSON.stringify([user?.id||"",event.entity_type,event.entity_id,Number(event.revision),event.operation]);}
  async function encryptWithKey(value,cryptoKey,aad=""){
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const ciphertext=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:enc(aad)},cryptoKey,enc(JSON.stringify(value)));
    return {v:2,iv:toBase64(iv),ciphertext:toBase64(new Uint8Array(ciphertext))};
  }
  async function decryptWithKey(envelope,cryptoKey,aad=""){
    if(!envelope||envelope.v!==2||!envelope.iv||!envelope.ciphertext)throw new Error("Cloud sync record has an unsupported encrypted format.");
    try{
      const plaintext=await crypto.subtle.decrypt({name:"AES-GCM",iv:fromBase64(envelope.iv),additionalData:enc(aad)},cryptoKey,fromBase64(envelope.ciphertext));
      return JSON.parse(new TextDecoder().decode(plaintext));
    }catch{throw new Error("Could not decrypt cloud data. Check that every device uses the same sync passphrase.");}
  }
  async function encrypt(value,event){return encryptWithKey(value,key,event?eventAad(event):"");}
  async function decrypt(envelope,event){return decryptWithKey(envelope,key,event?eventAad(event):"");}
  async function loadMeta(){
    meta=await storage.getMeta(localMetaKey())||{};
    pending=Array.isArray(meta.pending)?meta.pending:[];
    revisions=meta.revisions||{};
    cursor=Number(meta.cursor)||0;
    conflict=meta.conflict||null;
    lastSyncAt=meta.lastSyncAt||null;
    deviceId=meta.deviceId||localStorage.getItem("omnipocket.sync.device")||uid();
    localStorage.setItem("omnipocket.sync.device",deviceId);
    baseline=meta.baseline||null;
  }
  async function saveMeta(){
    meta={...(meta||{}),deviceId,pending,revisions,cursor,conflict,lastSyncAt,baseline,enabled:true};
    await storage.setMeta(localMetaKey(),meta);
  }
  async function getSessionUser(){
    client=getSupabaseClient();
    await client.auth.refreshSession();
    const result=await client.auth.getUser();
    if(result.error)throw result.error;
    if(!result.data.user)throw new Error("Sign in with your email before enabling cloud sync.");
    if(result.data.user.is_anonymous)throw new Error("Link this device to a confirmed email account before enabling cross-device sync.");
    user=result.data.user;
    return user;
  }
  async function getProfile(){
    const found=await client.from("omni_sync_profiles").select("key_salt").eq("user_id",user.id).maybeSingle();
    if(found.error)throw found.error;
    if(found.data?.key_salt)return found.data.key_salt;
    const encoded=toBase64(crypto.getRandomValues(new Uint8Array(16)));
    const inserted=await client.from("omni_sync_profiles").insert({user_id:user.id,key_salt:encoded});
    if(!inserted.error)return encoded;
    if(inserted.error.code==="23505"){
      const retry=await client.from("omni_sync_profiles").select("key_salt").eq("user_id",user.id).single();
      if(!retry.error&&retry.data?.key_salt)return retry.data.key_salt;
    }
    throw inserted.error;
  }
  async function ensureProfileAndKey(passphrase){key=await deriveKey(passphrase,fromBase64(await getProfile()));}
  function applyEventToState(state,event,payload){
    const next=clone(state);
    if(event.entity_type==="settings"){
      next.settings={...(next.settings||{}),...payload,integrations:next.settings?.integrations||{}};
      return next;
    }
    const property=Object.keys(ENTITY_TYPES).find(name=>ENTITY_TYPES[name]===event.entity_type);
    if(!property)throw new Error("Unknown synchronized record type.");
    const list=Array.isArray(next[property])?next[property].slice():[];
    const index=list.findIndex(row=>rowId(property,row)===event.entity_id);
    if(event.operation==="delete"){if(index>=0)list.splice(index,1);}
    else{
      const value=payload;
      if(property==="accounts"&&index>=0&&state[property][index]?.connection)value.connection=state[property][index].connection;
      if(index>=0)list[index]=value;else list.push(value);
    }
    next[property]=list;
    return next;
  }
  async function pullRemote(){
    if(!running||paused||busy||!key)return;
    busy=true;
    try{
      let nextState=callbacks.getState(),changed=false,applied=0;
      while(true){
        const result=await client.from("omni_sync_changes").select("id,seq,entity_type,entity_id,revision,operation,payload,device_id,created_at").gt("seq",cursor).order("seq",{ascending:true}).limit(PAGE_SIZE);
        if(result.error)throw result.error;
        const events=result.data||[];
        if(!events.length)break;
        for(const event of events){
          const ownIndex=pending.findIndex(item=>item.id===event.id);
          if(ownIndex>=0){
            pending.splice(ownIndex,1);
            const ownKey=entityKey(event.entity_type,event.entity_id);
            revisions[ownKey]=Math.max(Number(revisions[ownKey])||0,Number(event.revision)||0);
            cursor=Math.max(cursor,Number(event.seq)||0);
            changed=true;
            continue;
          }
          const keyName=entityKey(event.entity_type,event.entity_id),known=Number(revisions[keyName])||0;
          if(Number(event.revision)<=known){cursor=Math.max(cursor,Number(event.seq)||0);continue;}
          const localPending=pending.find(item=>item.entity_type===event.entity_type&&item.entity_id===event.entity_id);
          if(localPending||Number(event.revision)!==known+1){
            if(applied){
              await callbacks.applyState(nextState);
              baseline=snapshot(callbacks.getState());
              lastSyncAt=new Date().toISOString();
            }
            conflict={entity_type:event.entity_type,entity_id:event.entity_id,local_event_id:localPending?.id||null,remote_event_id:event.id,remote_revision:event.revision,reason:localPending?"Concurrent edits to the same record":"A revision gap was detected"};
            paused=true;
            emit("Sync paused: conflicting edits were detected. Both copies remain preserved on this device and in the cloud.","warning");
            await saveMeta();
            return;
          }
          const payload=event.operation==="upsert"?await decrypt(event.payload,event):null;
          nextState=applyEventToState(nextState,event,payload);
          revisions[keyName]=Number(event.revision);
          cursor=Math.max(cursor,Number(event.seq)||0);
          changed=true;applied++;
        }
        if(events.length<PAGE_SIZE)break;
      }
      if(changed){
        if(applied)await callbacks.applyState(nextState);
        baseline=snapshot(callbacks.getState());
        lastSyncAt=new Date().toISOString();
        await saveMeta();
      }
      if(applied)emit("Cloud changes received. Your ledger is up to date.","good");
    }catch(error){
      await loadMeta();
      emit(error.message||"Could not receive cloud changes. Local data is safe.","warning");
    }finally{
      busy=false;
      if(captureRequested){captureRequested=false;captureLocalChanges();}
    }
  }
  async function pushPending(){
    if(!running||paused||busy||!key||!navigator.onLine)return;
    busy=true;
    try{
      while(pending.length){
        const event=pending[0],row={id:event.id,user_id:user.id,device_id:deviceId,entity_type:event.entity_type,entity_id:event.entity_id,revision:event.revision,operation:event.operation,payload:event.payload};
        const inserted=await client.from("omni_sync_changes").insert(row).select("id,seq").single();
        let sequence=inserted.data?.seq;
        if(inserted.error){
          if(inserted.error.code==="23505"){
            const existing=await client.from("omni_sync_changes").select("id,seq,entity_type,entity_id,revision").eq("id",event.id).maybeSingle();
            if(existing.error||!existing.data){
              conflict={entity_type:event.entity_type,entity_id:event.entity_id,local_event_id:event.id,reason:"Another device committed a different revision first"};
              paused=true;await saveMeta();
              emit("Sync paused: another device edited the same record. Neither copy was overwritten.","warning");
              return;
            }
            sequence=existing.data.seq;
          }else throw inserted.error;
        }
        revisions[entityKey(event.entity_type,event.entity_id)]=Number(event.revision);
        pending.shift();
        await saveMeta();
      }
      lastSyncAt=new Date().toISOString();
      await saveMeta();
      emit("All local changes are safely synchronized.","good");
    }catch(error){emit(error.message||"Cloud sync is temporarily unavailable. Changes remain queued on this device.","warning");}
    finally{
      busy=false;
      if(captureRequested){captureRequested=false;captureLocalChanges();}
    }
  }
  async function captureLocalChanges(shouldPush=true){
    if(!running||paused||!baseline||!key)return;
    if(busy||capturing){captureRequested=true;return;}
    capturing=true;
    try{
      const current=snapshot(callbacks.getState()),events=makeDiff(baseline,current,revisions,pending);
      if(!events.length)return;
      for(const event of events){event.payload=event.operation==="upsert"?await encrypt(event.plain,event):null;delete event.plain;pending.push(event);}
      baseline=current;
      await saveMeta();
      emit(pending.length+" encrypted change(s) queued.",navigator.onLine?"normal":"warning");
      if(shouldPush)pushPending();
    }catch(error){emit(error.message||"Could not queue local changes. Your ledger remains saved on this device.","warning");}
    finally{
      capturing=false;
      if(captureRequested&&!busy){captureRequested=false;captureLocalChanges();}
    }
  }
  async function fetchInitialPage(){
    const result=await client.from("omni_sync_changes").select("id,seq,entity_type,entity_id,revision,operation,payload,device_id,created_at").order("seq",{ascending:true}).limit(PAGE_SIZE);
    if(result.error)throw result.error;
    return result.data||[];
  }
  async function initialSync(){
    const local=callbacks.getState(),localExists=hasData(snapshot(local)),first=await fetchInitialPage();
    if(localExists&&first.length){
      paused=true;conflict={kind:"initial",reason:"Both this device and the cloud already contain data"};
      emit("Initial sync paused: both locations contain financial data. Automatic merging is deliberately disabled; keep both copies intact until a dedicated merge/recovery flow is available.","warning");
      await saveMeta();return;
    }
    if(first.length&&!localExists){
      baseline=snapshot(local);
      await saveMeta();
      await pullRemote();
      if(!paused){meta.initialized=true;baseline=snapshot(callbacks.getState());await saveMeta();}
      return;
    }
    baseline=snapshot({});
    if(localExists){
      const events=makeDiff(baseline,snapshot(local),revisions,pending);
      for(const event of events){event.payload=event.operation==="upsert"?await encrypt(event.plain,event):null;delete event.plain;pending.push(event);}
    }
    baseline=snapshot(local);
    meta.initialized=true;
    await saveMeta();
    await pushPending();
  }
  async function subscribe(){
    if(channel)await client.removeChannel(channel);
    channel=client.channel("omni-sync-"+user.id)
      .on("postgres_changes",{event:"INSERT",schema:"public",table:"omni_sync_changes",filter:"user_id=eq."+user.id},()=>pullRemote())
      .subscribe(status=>{
        if(status==="SUBSCRIBED"){emit("Live connection established. Listening for changes from your other devices.","good");pullRemote();}
        else if(["CHANNEL_ERROR","TIMED_OUT","CLOSED"].includes(status))emit("Live connection interrupted. Automatic catch-up will run when the connection returns.","warning");
      });
  }
  async function enable(passphrase){
    if(typeof passphrase!=="string"||passphrase.length<12)throw new Error("Choose a sync passphrase with at least 12 characters.");
    if(!navigator.onLine)throw new Error("Connect to the internet once to enable encrypted sync.");
    await getSessionUser();
    await ensureProfileAndKey(passphrase);
    await loadMeta();
    paused=false;conflict=null;running=true;
    if(!meta.initialized)await initialSync();
    else{
      if(!baseline)baseline=snapshot(callbacks.getState());
      await captureLocalChanges(false);
      await pullRemote();
      await pushPending();
    }
    if(!paused){await subscribe();await pullRemote();}
    emit(paused?"Sync needs conflict review.":"Encrypted multi-device sync is active.",paused?"warning":"good");
  }
  async function start(options){
    callbacks=options;
    try{
      client=getSupabaseClient();
      if(!authListenerInstalled){
        authListenerInstalled=true;
        client.auth.onAuthStateChange((event,session)=>{
          const nextUser=session?.user||null;
          if(event==="SIGNED_OUT"||(!nextUser&&user)){
            running=false;paused=true;key=null;user=null;
            const oldChannel=channel;channel=null;
            if(oldChannel)setTimeout(()=>client.removeChannel(oldChannel),0);
            emit("Signed out. Cloud sync has stopped on this device.","warning");
          }else if(nextUser&&user&&nextUser.id!==user.id){
            running=false;paused=true;key=null;user=nextUser;
            const oldChannel=channel;channel=null;
            if(oldChannel)setTimeout(()=>client.removeChannel(oldChannel),0);
            emit("Account changed. Unlock sync with the matching account and passphrase.","warning");
          }
        });
      }
      const {data:{user:current},error}=await client.auth.getUser();
      if(error)throw error;
      if(!current){emit("Sign in with your email to enable multi-device sync.");return;}
      user=current;
      await loadMeta();
      if(user.is_anonymous)emit("Link this device to a confirmed email account before enabling multi-device sync.");
      else if(meta.enabled)emit("Account connected. Enter your sync passphrase to unlock this device.");
      else emit("Signed in. Choose a sync passphrase to enable encrypted multi-device sync.");
    }catch(error){emit(error.message||"Cloud sync is not available yet.","warning");}
  }
  async function signIn(email){
    const address=String(email||"").trim();
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address))throw new Error("Enter a valid email address.");
    client=getSupabaseClient();
    const {data:{session}}=await client.auth.getSession();
    if(session?.user?.is_anonymous){
      const linked=await client.auth.updateUser({email:address});
      if(!linked.error){emit("Confirmation email sent. Confirm it to link this device, then refresh the page.");return;}
      if(!/already|registered|exists/i.test(linked.error.message||""))throw linked.error;
      if(!window.confirm("That email is already linked to another OmniPocket account. Signing in will switch this device to that account; bank connections attached to the current anonymous account may need to be reconnected. Continue?")){
        emit("Kept the current anonymous account. No account switch was made.","warning");return;
      }
    }else if(session?.user&&!session.user.is_anonymous){
      emit("This device is already signed in as "+(session.user.email||address)+".");return;
    }
    const result=await client.auth.signInWithOtp({email:address,options:{emailRedirectTo:location.origin+location.pathname,shouldCreateUser:true}});
    if(result.error)throw result.error;
    emit("Sign-in link sent. Open it on this device, then return here.");
  }
  async function pause(){
    running=false;paused=true;key=null;
    if(channel){await client.removeChannel(channel);channel=null;}
    emit("Sync paused on this device. Your local ledger and encrypted pending changes are retained.","warning");
  }
  function mount(){
    const button=document.getElementById("omniCloudSyncSignIn");
    if(!button||button.dataset.bound)return;
    button.dataset.bound="1";
    button.addEventListener("click",async()=>{
      button.disabled=true;
      try{await signIn(document.getElementById("omniCloudSyncEmail")?.value);}
      catch(error){emit(error.message||"Could not start email sign-in.","warning");}
      finally{button.disabled=false;}
    });
    document.getElementById("omniCloudSyncEnable")?.addEventListener("click",async event=>{
      const target=event.currentTarget;target.disabled=true;
      try{await enable(document.getElementById("omniCloudSyncPassphrase")?.value||"");document.getElementById("omniCloudSyncPassphrase").value="";}
      catch(error){emit(error.message||"Could not enable cloud sync.","warning");}
      finally{target.disabled=false;}
    });
    document.getElementById("omniCloudSyncPause")?.addEventListener("click",pause);
    window.addEventListener("omnipocket:sync-status",event=>{
      const detail=event.detail||{},status=document.getElementById("omniCloudSyncStatus"),identity=document.getElementById("omniCloudSyncIdentity"),metaNode=document.getElementById("omniCloudSyncMeta");
      if(status){status.textContent=detail.message||"";status.dataset.tone=detail.tone||"normal";}
      if(identity)identity.textContent=detail.identity?"Signed in · "+detail.identity:"Account status · "+(user?.is_anonymous?"Anonymous device":"Not linked");
      if(metaNode)metaNode.textContent="Device: "+(detail.deviceId?"Connected":"This device")+" · Last sync: "+(detail.lastSyncAt?new Date(detail.lastSyncAt).toLocaleString():"—");
    });
    if(lastStatus)window.dispatchEvent(new CustomEvent("omnipocket:sync-status",{detail:lastStatus}));
  }
  window.addEventListener("omnipocket:state-persisted",captureLocalChanges);
  window.addEventListener("online",async()=>{if(running){await pullRemote();await pushPending();}});
  window.addEventListener("focus",()=>{if(running)pullRemote();});
  document.addEventListener("visibilitychange",()=>{if(running&&!document.hidden)pullRemote();});
  window.addEventListener("offline",()=>{if(running)emit("Offline. Local edits are saved and will sync when you reconnect.","warning");});
  window.OmniPocketSync={start,enable,signIn,pause,mount,encrypt,decrypt,encryptWithKey,decryptWithKey,snapshot,makeDiff,deriveKey};
})();
