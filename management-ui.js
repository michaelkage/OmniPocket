/* OmniPocket — dedicated budgets and recurring schedules.
 * Uses the existing local-first ledger state and save pipeline; schedules never
 * execute payments and budgets only measure recorded, financially effective expenses.
 */
(() => {
  const $ = id => document.getElementById(id);
  const state = () => window.omnipocketState;
  const uid = () => crypto.randomUUID ? crypto.randomUUID() : "op-" + Date.now() + "-" + Math.random().toString(36).slice(2);
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const money = (value, currency) => {
    try { return new Intl.NumberFormat(undefined,{style:"currency",currency,maximumFractionDigits:2}).format(Number(value)||0); }
    catch { return currency+" "+(Number(value)||0).toLocaleString(); }
  };
  const accounts = () => state().accounts.filter(a => !a.archived);
  const accountOptions = selected => '<option value="">All accounts / choose later</option>' + accounts().map(a=>'<option value="'+esc(a.id)+'" '+(a.id===selected?'selected':'')+'>'+esc(a.name)+' · '+esc(a.currency)+'</option>').join("");
  const activeTransactions = () => state().transactions.filter(t => t.status!=="needs_review" && t.status!=="superseded" && t.bankStatus!=="failed" && t.bankStatus!=="reversed");
  const periodStart = (period, now = new Date()) => {
    const d = new Date(now); d.setHours(0,0,0,0);
    if(period==="weekly"){const day=(d.getDay()+6)%7;d.setDate(d.getDate()-day);}
    else d.setDate(1);
    return d.toISOString().slice(0,10);
  };
  const budgetSpend = budget => {
    const start=periodStart(budget.period), currency=budget.currency;
    return activeTransactions().filter(t=>t.type==="expense" && t.category.toLowerCase()===budget.category.toLowerCase() && t.currency===currency && t.date>=start && (!budget.accountId || t.sourceAccountId===budget.accountId)).reduce((sum,t)=>sum+Math.abs(Number(t.amount)||0),0);
  };
  const stat = (label,value) => '<div class="management-stat"><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong></div>';
  function renderBudgets(){
    const s=state(), list=$("budgetList"), summary=$("budgetSummary"); if(!list||!summary)return;
    const rows=s.budgets.filter(b=>b.active!==false), over=rows.filter(b=>budgetSpend(b)>b.amount).length;
    summary.innerHTML=stat("Active budgets",String(rows.length))+stat("Categories covered",String(new Set(rows.map(b=>b.category.toLowerCase())).size))+stat("Over limit",String(over));
    summary.innerHTML=stat("Active budgets",String(rows.length))+stat("Combined limits",money(limit,s.settings.baseCurrency))+stat("Over limit",String(over));
    list.innerHTML=rows.length?rows.map(b=>{
      const used=budgetSpend(b),pct=b.amount?Math.min(100,used/b.amount*100):0,account=accounts().find(a=>a.id===b.accountId);
      return '<article class="management-row"><div class="management-row-main"><strong>'+esc(b.category)+'</strong><small>'+esc(b.period==="weekly"?"This week":"This month")+' · '+esc(account?.name||"All accounts")+' · '+esc(money(used,b.currency))+' of '+esc(money(b.amount,b.currency))+'</small><div class="management-progress"><i class="'+(used>b.amount?'over':'')+'" style="width:'+pct+'%"></i></div><small>'+Math.round(pct)+'% used'+(used>b.amount?' · '+esc(money(used-b.amount,b.currency))+' over limit':' · '+esc(money(Math.max(0,b.amount-used),b.currency))+' remaining')+'</small></div><div class="management-row-actions"><button type="button" class="secondary" data-budget-edit="'+esc(b.id)+'">Edit</button><button type="button" class="text-button" data-budget-delete="'+esc(b.id)+'">Delete</button></div></article>';
    }).join(""):'<div class="management-empty">No budgets yet. Create a category limit to start tracking your spending.</div>';
  }
  function renderRecurring(){
    const s=state(), list=$("recurringList"), summary=$("recurringSummary");if(!list||!summary)return;
    const rows=s.recurringPayments.slice(), active=rows.filter(p=>p.active!==false);
    summary.innerHTML=stat("Active schedules",String(active.length))+stat("Income schedules",String(active.filter(p=>p.type==="income").length))+stat("Expense schedules",String(active.filter(p=>p.type==="expense").length));
    summary.innerHTML=stat("Active schedules",String(rows.length))+stat("Expected income",money(income,s.settings.baseCurrency))+stat("Expected expenses",money(expenses,s.settings.baseCurrency));
    list.innerHTML=rows.length?rows.slice().sort((a,b)=>Number(a.active===false)-Number(b.active===false)||a.nextDate.localeCompare(b.nextDate)).map(p=>{
      const account=accounts().find(a=>a.id===p.accountId),kind=p.type==="income"?"Income":"Expense";
      return '<article class="management-row"><div class="management-row-main"><strong>'+esc(p.name)+(p.active===false?' · Paused':'')+'</strong><small>'+kind+' · '+esc(p.cadence)+' · '+esc(account?.name||"Account not selected")+' · Next '+esc(p.nextDate)+'</small><small>'+esc(money(p.amount,p.currency))+(p.note?' · '+esc(p.note):'')+'</small></div><div class="management-row-actions"><button type="button" class="secondary" data-recurring-edit="'+esc(p.id)+'">Edit</button><button type="button" class="text-button" data-recurring-toggle="'+esc(p.id)+'">'+(p.active===false?"Resume":"Pause")+'</button><button type="button" class="text-button" data-recurring-delete="'+esc(p.id)+'">Delete</button></div></article>';
    }).join(""):'<div class="management-empty">No scheduled payments yet. Add salary, rent, subscriptions or bills to plan ahead.</div>';
  }
  function dialogForm(kind,item={}){
    const recurring=kind==="recurring", editing=Boolean(item.id), title=recurring?(editing?"Edit schedule":"Add recurring schedule"):(editing?"Edit budget":"Create budget");
    const d=document.createElement("dialog");d.className="management-dialog";d.innerHTML='<div class="dialog-head"><div><span class="eyebrow">OMNIPOCKET · '+(recurring?"SCHEDULE":"BUDGET")+'</span><h2>'+title+'</h2></div><button type="button" class="icon-button" data-close aria-label="Close">close</button></div><form class="management-form"><label>'+(recurring?'Name':'Category')+'<input name="name" maxlength="100" required value="'+esc(recurring?item.name||"":item.category||"")+'" placeholder="'+(recurring?"e.g. Salary, Rent, Netflix":"e.g. Groceries, Transport")+'"></label>'+(recurring?'<label>Type<select name="type"><option value="expense" '+(item.type!=="income"?"selected":"")+'>Expense</option><option value="income" '+(item.type==="income"?"selected":"")+'>Income</option></select></label>':'<label>Period<select name="period"><option value="monthly" '+(item.period!=="weekly"?"selected":"")+'>Monthly</option><option value="weekly" '+(item.period==="weekly"?"selected":"")+'>Weekly</option></select></label>')+'<label>Amount<input name="amount" type="number" min="0.01" step="0.01" required value="'+esc(item.amount??"")+'" placeholder="0.00"></label><label>Currency<select name="currency">'+["NGN","USD","GBP","EUR"].map(c=>'<option value="'+c+'" '+(item.currency===(c)?"selected":(!item.currency&&c===state().settings.baseCurrency?"selected":""))+'>'+c+'</option>').join("")+'</select></label><label>Account<select name="accountId">'+accountOptions(item.accountId)+'</select></label>'+(recurring?'<label>Cadence<select name="cadence">'+[["weekly","Weekly"],["biweekly","Every 2 weeks"],["monthly","Monthly"],["quarterly","Quarterly"],["yearly","Yearly"]].map(([v,l])=>'<option value="'+v+'" '+((item.cadence||"monthly")===v?"selected":"")+'>'+l+'</option>').join("")+'</select></label><label>Next expected date<input type="date" name="nextDate" required value="'+esc(item.nextDate||new Date().toISOString().slice(0,10))+'"></label><label>Note (optional)<input name="note" maxlength="500" value="'+esc(item.note||"")+'" placeholder="Reference or reminder"></label>':'')+'<div class="form-actions"><button type="button" class="secondary" data-close>Cancel</button><button type="submit" class="primary">'+(editing?"Save changes":recurring?"Add schedule":"Create budget")+'</button></div></form>';
    d.querySelectorAll("[data-close]").forEach(b=>b.addEventListener("click",()=>d.close()));
    d.querySelector("form").addEventListener("submit",e=>{
      e.preventDefault();const data=Object.fromEntries(new FormData(e.currentTarget).entries()),amount=Number(data.amount);
      if(!Number.isFinite(amount)||amount<=0)return;
      if(recurring){const value={id:item.id||uid(),name:data.name.trim(),type:data.type,amount,currency:data.currency,accountId:data.accountId||null,cadence:data.cadence,nextDate:data.nextDate,active:item.active!==false,note:data.note||"",createdAt:item.createdAt||Date.now()};const i=state().recurringPayments.findIndex(x=>x.id===value.id);if(i>=0)state().recurringPayments[i]=value;else state().recurringPayments.push(value);}
      else{const value={id:item.id||uid(),category:data.name.trim(),amount,currency:data.currency,period:data.period,accountId:data.accountId||null,active:true,createdAt:item.createdAt||Date.now()};const i=state().budgets.findIndex(x=>x.id===value.id);if(i>=0)state().budgets[i]=value;else state().budgets.push(value);}
      window.saveState();d.close();renderAll();
    });
    document.body.appendChild(d);d.addEventListener("close",()=>d.remove(),{once:true});d.showModal();
  }
  function bind(){
    $("addBudgetButton")?.addEventListener("click",()=>dialogForm("budget"));
    $("addRecurringButton")?.addEventListener("click",()=>dialogForm("recurring"));
    document.addEventListener("click",e=>{
      const editBudget=e.target.closest("[data-budget-edit]");if(editBudget){const item=state().budgets.find(x=>x.id===editBudget.dataset.budgetEdit);if(item)dialogForm("budget",item);return;}
      const delBudget=e.target.closest("[data-budget-delete]");if(delBudget&&confirm("Delete this budget?")){state().budgets=state().budgets.filter(x=>x.id!==delBudget.dataset.budgetDelete);window.saveState();renderBudgets();return;}
      const edit=e.target.closest("[data-recurring-edit]");if(edit){const item=state().recurringPayments.find(x=>x.id===edit.dataset.recurringEdit);if(item)dialogForm("recurring",item);return;}
      const toggle=e.target.closest("[data-recurring-toggle]");if(toggle){const item=state().recurringPayments.find(x=>x.id===toggle.dataset.recurringToggle);if(item){item.active=item.active===false;window.saveState();renderRecurring();}return;}
      const del=e.target.closest("[data-recurring-delete]");if(del&&confirm("Delete this schedule?")){state().recurringPayments=state().recurringPayments.filter(x=>x.id!==del.dataset.recurringDelete);window.saveState();renderRecurring();}
    });
  }
  function renderAll(){renderBudgets();renderRecurring();}
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",bind,{once:true});else bind();
  window.OmniPocketManagement={renderAll,renderBudgets,renderRecurring};
})();
