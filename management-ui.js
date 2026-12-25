/* OmniPocket — budget and recurring-payment management.
 * Every completed schedule is deliberately posted through the canonical ledger.
 * Schedules never initiate an external payment.
 */
(() => {
  const $=id=>document.getElementById(id),state=()=>window.omnipocketState,engine=()=>window.OmniPocketEngine;
  const uid=()=>crypto.randomUUID?crypto.randomUUID():"op-"+Date.now()+"-"+Math.random().toString(36).slice(2);
  const today=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");};
  const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const money=(v,c)=>{try{return new Intl.NumberFormat(undefined,{style:"currency",currency:c,maximumFractionDigits:2}).format(Number(v)||0);}catch{return c+" "+(Number(v)||0).toLocaleString();}};
  const privacy=v=>state().settings.privacyHidden?"••••••":v,accounts=()=>state().accounts.filter(a=>!a.archived),base=()=>state().settings.baseCurrency;
  const toBase=(v,c)=>engine().convert(state(),v,c,base());
  const accountOptions=selected=>'<option value="">Choose account…</option>'+accounts().map(a=>'<option value="'+esc(a.id)+'" '+(a.id===selected?"selected":"")+'>'+esc(a.name)+' · '+esc(a.currency)+'</option>').join("");
  const stat=(label,value,detail="")=>'<article class="management-stat"><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong>'+(detail?'<small>'+esc(detail)+'</small>':'')+'</article>';

  function renderBudgets(){
    const s=state(),list=$("budgetList"),summary=$("budgetSummary");if(!list||!summary)return;
    const active=s.budgets.filter(b=>b.active!==false),usages=active.map(b=>engine().budgetUsage(s,b)),over=usages.filter(u=>u.over).length;
    const limits=active.reduce((n,b)=>n+toBase(b.amount,b.currency),0);
    summary.innerHTML=stat("Active budgets",String(active.length))+stat("Combined limits",privacy(money(limits,base())),base())+stat("Over limit",String(over),over?"Needs attention":"Within limits");
    list.innerHTML=s.budgets.length?s.budgets.slice().sort((a,b)=>Number(b.active===false)-Number(a.active===false)||a.category.localeCompare(b.category)).map(b=>{
      const u=engine().budgetUsage(s,b),pct=Math.min(100,u.percent),acc=accounts().find(a=>a.id===b.accountId),period=({weekly:"This week",monthly:"This month",quarterly:"This quarter",yearly:"This year"})[b.period]||"This month";
      return '<article class="management-row '+(b.active===false?"is-paused":"")+'"><div class="management-row-main"><div class="management-row-title"><strong>'+esc(b.category)+'</strong>'+(b.active===false?'<span class="status-chip">Paused</span>':u.over?'<span class="status-chip" data-tone="error">Over budget</span>':'')+'</div><small>'+period+' · '+esc(acc?.name||"All accounts")+' · '+esc(b.currency)+'</small><div class="management-progress"><i class="'+(u.over?"over":"")+'" style="width:'+pct.toFixed(1)+'%"></i></div><div class="management-row-foot"><strong>'+esc(privacy(money(u.spent,b.currency)))+' <span class="muted">of '+esc(privacy(money(b.amount,b.currency)))+'</span></strong><small>'+Math.round(u.percent)+'% used · '+esc(privacy(money(u.over?u.spent-b.amount:u.remaining,b.currency)))+(u.over?" over":" left")+'</small></div></div><div class="management-row-actions"><button type="button" class="secondary" data-budget-edit="'+esc(b.id)+'">Edit</button><button type="button" class="text-button" data-budget-toggle="'+esc(b.id)+'">'+(b.active===false?"Resume":"Pause")+'</button><button type="button" class="text-button danger" data-budget-delete="'+esc(b.id)+'">Delete</button></div></article>';
    }).join(""):'<div class="management-empty"><strong>No budgets set up.</strong><p>Create category limits for groceries, transport, rent, subscriptions or anything else you spend on.</p><button type="button" class="primary" data-create-budget>Create first budget</button></div>';
  }

  function renderRecurring(){
    const s=state(),list=$("recurringList"),summary=$("recurringSummary");if(!list||!summary)return;
    const rows=s.recurringPayments.slice(),active=rows.filter(p=>p.active!==false),upcoming=active.filter(p=>p.nextDate>=today()).sort((a,b)=>a.nextDate.localeCompare(b.nextDate))[0];
    summary.innerHTML=stat("Active schedules",String(active.length))+stat("Income schedules",String(active.filter(p=>p.type==="income").length))+stat("Expense schedules",String(active.filter(p=>p.type==="expense").length),upcoming?"Next · "+upcoming.nextDate:"No upcoming dates");
    list.innerHTML=rows.length?rows.slice().sort((a,b)=>Number(a.active===false)-Number(b.active===false)||a.nextDate.localeCompare(b.nextDate)).map(p=>{
      const acc=accounts().find(a=>a.id===p.accountId),overdue=p.active!==false&&p.nextDate<today(),canRecord=p.active!==false&&Boolean(acc);
      return '<article class="management-row '+(p.active===false?"is-paused":"")+'"><div class="management-row-main"><div class="management-row-title"><strong>'+esc(p.name)+'</strong>'+(p.active===false?'<span class="status-chip">Paused</span>':overdue?'<span class="status-chip" data-tone="warning">Overdue</span>':'')+'</div><small>'+esc(p.type)+' · '+esc(p.cadence)+' · '+esc(acc?.name||"No account selected")+' · Next '+esc(p.nextDate)+'</small><small>'+esc(privacy(money(p.amount,p.currency)))+' · '+esc(p.category||p.name)+(p.note?' · '+esc(p.note):'')+'</small>'+(p.lastRecordedDate?'<small class="management-last-paid">Last recorded '+esc(p.lastRecordedDate)+'</small>':'')+'</div><div class="management-row-actions">'+(p.active!==false?'<button type="button" class="primary" data-recurring-paid="'+esc(p.id)+'" '+(canRecord?'':'disabled title="Choose an account before recording this item"')+'>Record as paid</button>':'')+'<button type="button" class="secondary" data-recurring-edit="'+esc(p.id)+'">Edit</button><button type="button" class="text-button" data-recurring-toggle="'+esc(p.id)+'">'+(p.active===false?"Resume":"Pause")+'</button><button type="button" class="text-button danger" data-recurring-delete="'+esc(p.id)+'">Delete</button></div></article>';
    }).join(""):'<div class="management-empty"><strong>No recurring schedules yet.</strong><p>Add salary, rent, subscriptions, school fees and bills. They appear on your calendar but never trigger an automatic payment.</p><button type="button" class="primary" data-create-recurring>Add first schedule</button></div>';
  }

  function dialogForm(kind,item={}){
    const recurring=kind==="recurring",editing=Boolean(item.id),acc=accounts().find(a=>a.id===item.accountId),currency=item.currency||acc?.currency||base();
    const cats=[...new Set(state().transactions.map(t=>String(t.category||"").trim()).filter(Boolean))].sort();
    const d=document.createElement("dialog");d.className="management-dialog";
    d.innerHTML='<div class="dialog-head"><div><span class="eyebrow">OMNIPOCKET · '+(recurring?"SCHEDULE":"BUDGET")+'</span><h2>'+(recurring?(editing?"Edit recurring item":"Add recurring item"):(editing?"Edit budget":"Create budget"))+'</h2><p class="muted">'+(recurring?"Expected activity only. Nothing is paid automatically.":"Compare effective recorded spending against a category limit.")+'</p></div><button type="button" class="icon-button" data-close>close</button></div><form class="management-form"><label>'+(recurring?"Name":"Category")+'<input name="name" maxlength="100" required value="'+esc(recurring?item.name||"":item.category||"")+'" placeholder="'+(recurring?"e.g. Salary, Rent, Netflix":"e.g. Groceries, Transport")+'"></label>'+(recurring?'<label>Type<select name="type"><option value="expense" '+(item.type!=="income"?"selected":"")+'>Expense</option><option value="income" '+(item.type==="income"?"selected":"")+'>Income</option></select></label><label>Ledger category<input name="category" list="managementCategories" maxlength="80" value="'+esc(item.category||item.name||"")+'" placeholder="e.g. Rent, Salary"></label><datalist id="managementCategories">'+cats.map(c=>'<option value="'+esc(c)+'"></option>').join("")+'</datalist>':'<label>Budget period<select name="period">'+[["weekly","Weekly"],["monthly","Monthly"],["quarterly","Quarterly"],["yearly","Yearly"]].map(([v,l])=>'<option value="'+v+'" '+((item.period||"monthly")===v?"selected":"")+'>'+l+'</option>').join("")+'</select></label>')+'<label>Amount<input name="amount" type="number" min="0.01" step="0.01" required value="'+esc(item.amount??"")+'" placeholder="0.00"></label><label>Currency<select name="currency">'+["NGN","USD","GBP","EUR"].map(c=>'<option value="'+c+'" '+(currency===c?"selected":"")+'>'+c+'</option>').join("")+'</select></label><label>Account<select name="accountId">'+accountOptions(item.accountId)+'</select></label>'+(recurring?'<label>Frequency<select name="cadence">'+[["weekly","Weekly"],["biweekly","Every 2 weeks"],["monthly","Monthly"],["quarterly","Quarterly"],["yearly","Yearly"]].map(([v,l])=>'<option value="'+v+'" '+((item.cadence||"monthly")===v?"selected":"")+'>'+l+'</option>').join("")+'</select></label><label>Next expected date<input type="date" name="nextDate" required value="'+esc(item.nextDate||today())+'"></label><label>Note (optional)<input name="note" maxlength="500" value="'+esc(item.note||"")+'" placeholder="Reference or reminder"></label>':'')+'<div class="form-actions"><button type="button" class="secondary" data-close>Cancel</button><button type="submit" class="primary">'+(editing?"Save changes":recurring?"Add schedule":"Create budget")+'</button></div></form>';
    d.querySelectorAll("[data-close]").forEach(b=>b.addEventListener("click",()=>d.close()));
    d.querySelector("form").addEventListener("submit",e=>{
      e.preventDefault();const data=Object.fromEntries(new FormData(e.currentTarget).entries()),amount=Number(data.amount);if(!data.name.trim()||!Number.isFinite(amount)||amount<=0)return;
      if(recurring){const value={...item,id:item.id||uid(),name:data.name.trim(),type:data.type,category:(data.category||data.name).trim(),amount,currency:data.currency,accountId:data.accountId||null,cadence:data.cadence,nextDate:data.nextDate,active:item.active!==false,note:data.note||"",createdAt:item.createdAt||Date.now(),lastRecordedDate:item.lastRecordedDate||null,lastTransactionId:item.lastTransactionId||null,anchorDay:item.nextDate===data.nextDate?(Number(item.anchorDay)||Number(data.nextDate.slice(-2))):Number(data.nextDate.slice(-2))};const i=state().recurringPayments.findIndex(x=>x.id===value.id);if(i>=0)state().recurringPayments[i]=value;else state().recurringPayments.push(value);}
      else{const value={...item,id:item.id||uid(),category:data.name.trim(),amount,currency:data.currency,period:data.period,accountId:data.accountId||null,active:item.active!==false,createdAt:item.createdAt||Date.now()};const i=state().budgets.findIndex(x=>x.id===value.id);if(i>=0)state().budgets[i]=value;else state().budgets.push(value);}
      window.saveState();d.close();renderAll();
    });
    document.body.appendChild(d);d.addEventListener("close",()=>d.remove(),{once:true});d.showModal();
  }

  function recordAsPaid(id){
    const p=state().recurringPayments.find(x=>x.id===id),acc=accounts().find(a=>a.id===p?.accountId);if(!p||p.active===false||!acc)return;
    const occurrence=p.nextDate;
    if(state().transactions.some(tx=>tx.recurringPaymentId===p.id&&tx.recurringOccurrenceDate===occurrence)){alert("This scheduled occurrence has already been recorded. Review the schedule before recording another.");return;}
    if(!confirm("Record "+p.name+" as "+(p.type==="income"?"received":"paid")+"? This creates a ledger transaction and updates the account balance."))return;
    const amount=engine().convert(state(),p.amount,p.currency,acc.currency);
    if(!(amount>0)||!Number.isFinite(amount)){alert("The scheduled amount could not be converted into the account currency.");return;}
    try{const tx=window.addTransaction({type:p.type,sourceAccountId:acc.id,amount,currency:acc.currency,category:p.category||p.name,note:[p.note,"Recurring schedule: "+p.name].filter(Boolean).join(" · "),date:today(),recurringPaymentId:p.id,recurringOccurrenceDate:occurrence});if(!tx)throw new Error("Could not create ledger transaction.");
      const next=engine().nextRecurringDate(occurrence,p.cadence,p.anchorDay);if(!next)throw new Error("Could not calculate the next occurrence.");
      p.lastRecordedDate=today();p.lastTransactionId=tx.id;p.nextDate=next;window.rebuildBalances();window.saveState();renderAll();
    }catch(error){alert(error.message||"Could not record this scheduled item.");}
  }

  function bind(){
    $("addBudgetButton")?.addEventListener("click",()=>dialogForm("budget"));
    $("addRecurringButton")?.addEventListener("click",()=>dialogForm("recurring"));
    document.addEventListener("click",e=>{
      const createB=e.target.closest("[data-create-budget]");if(createB){dialogForm("budget");return;}
      const createR=e.target.closest("[data-create-recurring]");if(createR){dialogForm("recurring");return;}
      const editB=e.target.closest("[data-budget-edit]");if(editB){const item=state().budgets.find(x=>x.id===editB.dataset.budgetEdit);if(item)dialogForm("budget",item);return;}
      const toggleB=e.target.closest("[data-budget-toggle]");if(toggleB){const item=state().budgets.find(x=>x.id===toggleB.dataset.budgetToggle);if(item){item.active=item.active===false;window.saveState();renderBudgets();}return;}
      const delB=e.target.closest("[data-budget-delete]");if(delB&&confirm("Delete this budget?")){state().budgets=state().budgets.filter(x=>x.id!==delB.dataset.budgetDelete);window.saveState();renderBudgets();return;}
      const editR=e.target.closest("[data-recurring-edit]");if(editR){const item=state().recurringPayments.find(x=>x.id===editR.dataset.recurringEdit);if(item)dialogForm("recurring",item);return;}
      const toggleR=e.target.closest("[data-recurring-toggle]");if(toggleR){const item=state().recurringPayments.find(x=>x.id===toggleR.dataset.recurringToggle);if(item){item.active=item.active===false;window.saveState();renderRecurring();}return;}
      const paid=e.target.closest("[data-recurring-paid]");if(paid){recordAsPaid(paid.dataset.recurringPaid);return;}
      const delR=e.target.closest("[data-recurring-delete]");if(delR&&confirm("Delete this schedule? Existing ledger transactions will remain.")){state().recurringPayments=state().recurringPayments.filter(x=>x.id!==delR.dataset.recurringDelete);window.saveState();renderRecurring();}
    });
  }
  function renderAll(){renderBudgets();renderRecurring();}
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",bind,{once:true});else bind();
  window.OmniPocketManagement={renderAll,renderBudgets,renderRecurring,recordAsPaid};
})();
