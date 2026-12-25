
(function(){
  const $ = id => document.getElementById(id);
  const state = { kind: "data", catalog: null, currentOrder: null, lastPayment: null, loading: false };
  const statusLabels = {
    awaiting_payment: "Awaiting payment",
    paid: "Payment verified · preparing your top-up",
    processing: "Sending request to the network",
    pending: "Provider is processing the top-up",
    completed: "Top-up delivered",
    failed: "Top-up failed",
    needs_reconciliation: "Checking provider status · do not pay again",
  };
  function say(message, tone) {
    const host = $("servicePurchaseStatus");
    if (!host) return;
    host.textContent = message;
    host.dataset.tone = tone || "neutral";
  }
  function quote(message) { const host=$("servicePurchaseQuote"); if(host)host.textContent=message; }
  function updateAirtimeQuote() { const amount=Number($("servicePurchaseAmount")?.value); if(Number.isSafeInteger(amount)&&amount>=50&&amount<=100000){ quote("You will pay "+new Intl.NumberFormat("en-NG",{style:"currency",currency:"NGN"}).format(amount)+" for this airtime top-up. Confirm the recipient before checkout."); } else quote("Enter an airtime amount between ₦50 and ₦100,000."); }
  function busy(value) {
    state.loading = value;
    const submit=$("servicePurchaseSubmit"),load=$("serviceLoadBundles");
    if(submit){submit.disabled=value||!validSelection();submit.textContent=value?"Please wait…":"Continue to secure payment";}
    if(load)load.disabled=value;
  }
  function validSelection() {
    const kind=$("servicePurchaseKind")?.value||"data";
    if(kind==="airtime")return Number($("servicePurchaseAmount")?.value)>=50&&Number($("servicePurchaseAmount")?.value)<=100000;
    return Boolean($("servicePurchaseBundle")?.value);
  }
  function setKind(kind) {
    state.kind=kind==="airtime"?"airtime":"data";
    const airtime=state.kind==="airtime";
    $("servicePurchaseAmountWrap").hidden=!airtime;
    $("servicePurchaseBundleWrap").hidden=airtime;
    $("servicePurchaseBundle").required=!airtime;
    $("servicePurchaseAmount").required=airtime;
    state.catalog=null;
    quote(airtime?"Enter the airtime amount.":"Load the current data bundles for the selected network.");
    busy(false);
  }
  async function loadCatalog() {
    if(typeof window.supabaseFunction!=="function"){say("Secure checkout is not connected to the OmniPocket service backend yet.","warning");return;}
    const kind=$("servicePurchaseKind").value,network=$("servicePurchaseNetwork").value;
    busy(true);say("Loading live products and prices…");
    try{
      const catalog=await window.supabaseFunction("service-checkout",{action:"catalog",kind,network});
      state.catalog=catalog;
      const select=$("servicePurchaseBundle");
      select.replaceChildren();
      for(const v of catalog.variations||[]){
        const option=document.createElement("option");
        option.value=v.code;option.textContent=v.name+" · "+new Intl.NumberFormat("en-NG",{style:"currency",currency:"NGN",maximumFractionDigits:2}).format(v.amount);
        option.dataset.amount=String(v.amount);select.append(option);
      }
      if(kind==="data"&&select.options.length){
        select.disabled=false;select.selectedIndex=0;
        const v=select.selectedOptions[0];
        quote("Current provider price: "+new Intl.NumberFormat("en-NG",{style:"currency",currency:"NGN"}).format(Number(v.dataset.amount))+". Price is checked again before checkout.");
        say("Live bundle list loaded. Confirm the recipient and selected bundle before continuing.","success");
      }else if(kind==="data"){
        select.disabled=true;select.add(new Option("No bundles currently available",""));
        say("The provider returned no available bundles for this network.","warning");
      }else{
        quote("Airtime amount will be checked against the provider before checkout.");
        say("Network selected. Enter an amount between ₦50 and ₦100,000.","success");
      }
    }catch(error){state.catalog=null;say(error?.message||"Could not load provider catalogue. USSD remains available as a fallback.","warning");}
    finally{busy(false);}
  }
  async function createCheckout(event) {
    event.preventDefault();
    const form=$("serviceCheckoutForm");
    if(!form.reportValidity())return;
    const kind=$("servicePurchaseKind").value;
    if(kind==="data"&&!$("servicePurchaseBundle").value){say("Load and select a current data bundle first.","warning");return;}
    if(kind==="airtime"&&(!Number.isSafeInteger(Number($("servicePurchaseAmount").value))||!validSelection())){say("Enter a valid airtime amount.","warning");return;}
    busy(true);say("Preparing your order and secure payment…");
    try{
      const payload={
        action:"create",kind,network:$("servicePurchaseNetwork").value,
        phone:$("servicePurchasePhone").value.replace(/\s/g,""),
        email:$("servicePurchaseEmail").value.trim(),
        amount:Number($("servicePurchaseAmount").value)||undefined,
        variationCode:$("servicePurchaseBundle").value||undefined,
        idempotencyKey:crypto.randomUUID()
      };
      const result=await window.supabaseFunction("service-checkout",payload);
      state.currentOrder=result.order;
      if(!result.checkoutUrl)throw new Error("Secure payment link was not returned. No top-up was submitted.");
      say("Order created. Opening secure payment for "+result.order.product_name+" to "+result.order.recipient_phone+".","success");
      window.location.assign(result.checkoutUrl);
    }catch(error){say(error?.message||"Could not start secure checkout. No top-up was submitted.","warning");busy(false);}
  }
  function renderOrder(order) {
    state.currentOrder=order;
    const amount=new Intl.NumberFormat("en-NG",{style:"currency",currency:order.currency||"NGN"}).format((Number(order.amountMinor)||0)/100);
    const message=(statusLabels[order.status]||order.status)+" · "+(order.productName||"Service")+" · "+order.phone+" · "+amount+" · Ref "+order.txRef;
    say(message,order.status==="completed"?"success":order.status==="failed"?"warning":"neutral");
  }
  async function checkLastPayment() {
    if(!state.lastPayment)return;
    const button=$("serviceCheckStatus");
    if(button)button.disabled=true;
    say("Checking payment and provider delivery status…");
    try{
      const result=await window.supabaseFunction("service-checkout",{action:"verify",txRef:state.lastPayment.txRef,transactionId:state.lastPayment.txId});
      renderOrder(result.order);
      if(["completed","failed"].includes(result.order.status)){
        if(button)button.hidden=true;
        history.replaceState({},document.title,location.pathname+location.hash);
      }else if(button){button.hidden=false;button.disabled=false;}
    }catch(error){
      say(error?.message||"Status check did not finish. Do not pay again; retry the status check.","warning");
      if(button){button.hidden=false;button.disabled=false;}
    }
  }
  async function verifyReturn() {
    const params=new URLSearchParams(location.search),txRef=params.get("service_tx_ref"),txId=params.get("transaction_id"),paymentStatus=params.get("status");
    if(!txRef)return;
    navigateServices();
    if(paymentStatus!=="successful"||!txId){history.replaceState({},document.title,location.pathname+location.hash);say("Payment was not completed. No top-up was submitted. You can start again when ready.","warning");return;}
    state.lastPayment={txRef,txId};
    const button=$("serviceCheckStatus");
    if(button)button.hidden=false;
    await checkLastPayment();
  }
  function navigateServices(){document.querySelectorAll(".page-view").forEach(v=>v.hidden=v.id!=="pageServices");document.querySelectorAll(".nav-item[data-page]").forEach(b=>b.classList.toggle("active",b.dataset.page==="Services"));}
  window.openServiceCheckout=function(kind){if(!$("serviceCheckoutForm"))return;setKind(kind);if(kind==="data")loadCatalog();$("serviceCheckoutSection")?.scrollIntoView({behavior:"smooth",block:"start"});};
  document.addEventListener("DOMContentLoaded",()=>{
    $("servicePurchaseKind")?.addEventListener("change",e=>{setKind(e.target.value);if(e.target.value==="data")loadCatalog();});
    $("servicePurchaseNetwork")?.addEventListener("change",()=>{if($("servicePurchaseKind").value==="data")loadCatalog();else{state.catalog=null;quote("Airtime amount will be checked against the provider before checkout.");}});
    $("serviceLoadBundles")?.addEventListener("click",loadCatalog);
    $("serviceCheckStatus")?.addEventListener("click",checkLastPayment);
    $("servicePurchaseBundle")?.addEventListener("change",()=>{const option=$("servicePurchaseBundle").selectedOptions[0];if(option?.dataset.amount)quote("Current provider price: "+new Intl.NumberFormat("en-NG",{style:"currency",currency:"NGN"}).format(Number(option.dataset.amount))+". Price is checked again before checkout.");busy(false);});
    $("servicePurchaseAmount")?.addEventListener("input",()=>{updateAirtimeQuote();busy(false);});
    $("serviceCheckoutForm")?.addEventListener("submit",createCheckout);
    setKind("data");
    verifyReturn();
  });
})();
