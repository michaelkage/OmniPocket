import fs from "node:fs";
import assert from "node:assert/strict";
import vm from "node:vm";
const html=fs.readFileSync("index.html","utf8");
const ai=fs.readFileSync("omni-ai.js","utf8");
const css=fs.readFileSync("styles.css","utf8");
assert.match(html,/id="pageAI"/);
assert.match(html,/data-page="AI"/);
assert.match(html,/src="omni-ai.js"/);
for(const provider of ["openai","anthropic","gemini","custom"]) assert.match(html,new RegExp('value="'+provider+'"'));
assert.match(html,/id="omniAiContextConsent"/);
assert.match(html,/id="omniAiChatForm"/);
assert.match(html,/id="omniAiChatMic"/);
assert.match(html,/id="omniAiTransactionMic"/);
assert.match(ai,/sessionKey = ""/);
assert.match(ai,/x-api-key/);
assert.match(ai,/x-goog-api-key/);
assert.match(ai,/chat\/completions/);
assert.match(ai,/buildFinancialContext/);
assert.match(ai,/window\.SpeechRecognition\|\|window\.webkitSpeechRecognition/);
assert.match(ai,/if\(!\$\("omniAiContextConsent"\)\.checked\)/);
assert.match(ai,/window\.openQuick\(d\.type\)/);
assert.doesNotMatch(ai,/localStorage|sessionStorage/);
assert.match(css,/\.omni-ai-chat-log/);
console.log("Omni AI provider, consent and chat contract tests passed");

const actions=fs.readFileSync("omni-ai-actions.js","utf8");
assert.match(html,/id="omniAiEmergencyPause"/);
assert.match(html,/id="omniAiDraftPermission"/);
assert.match(html,/id="omniAiActionLimit"/);
assert.match(html,/src="omni-ai-actions.js"/);
assert.match(actions,/function assertEnabled/);
assert.match(actions,/function authorizeDraft/);
assert.match(actions,/if\(p\.paused\)/);
assert.match(actions,/p\.transactionDrafts/);
assert.match(actions,/Number\(p\.maxAmount\)>0/);
assert.match(actions,/emergency_pause_enabled/);
assert.match(actions,/transaction_draft_created/);
assert.match(ai,/OmniPocketActions\?\.assertEnabled/);
assert.match(ai,/OmniPocketActions\?\.authorizeDraft/);
assert.match(ai,/OmniPocketActions\?\.recordReviewed/);
assert.doesNotMatch(actions,/fetch\(|XMLHttpRequest|sendBeacon/);
console.log("Omni AI action permissions, limits, emergency pause and audit tests passed");

const actionElements=new Map();
const element=id=>{
  if(!actionElements.has(id)) actionElements.set(id,{id,checked:false,value:"",textContent:"",children:[],addEventListener(){},replaceChildren(){this.children=[];},append(child){this.children.push(child);}});
  return actionElements.get(id);
};
const actionState={settings:{}};
const actionWindow={omnipocketState:actionState,saveState(){this.saved=(this.saved||0)+1;}};
const actionContext={
  window:actionWindow,
  document:{activeElement:null,getElementById:element,createElement:()=>({className:"",textContent:"",append(){}})},
  crypto:{randomUUID:()=>"audit-test-id"},
  Date,Math,Number,String,Boolean,Array,Object,Error
};
vm.runInNewContext(actions,actionContext);
const engine=actionWindow.OmniPocketActions;
assert.equal(engine.policy.paused,false);
assert.equal(engine.policy.transactionDrafts,true);
assert.equal(engine.authorizeDraft({amount:1200}),true);
engine.setMaxAmount(1000);
assert.throws(()=>engine.authorizeDraft({amount:1001}),/exceeds your Omni AI per-transaction limit/);
engine.setPaused(true);
assert.throws(()=>engine.authorizeDraft({amount:100}),/actions are paused/);
engine.setPaused(false);
engine.setDraftPermission(false);
assert.throws(()=>engine.authorizeDraft({amount:100}),/Permission denied/);
engine.setDraftPermission(true);
engine.setMaxAmount(0);
engine.recordDraft({amount:250,currency:"NGN"});
engine.recordReviewed({amount:250,currency:"NGN"});
assert.equal(engine.policy.audit[0].type,"transaction_draft_opened_in_form");
assert.equal(engine.policy.audit[1].type,"transaction_draft_created");
assert.ok(actionWindow.saved>=7);
console.log("Omni AI action policy runtime tests passed");
