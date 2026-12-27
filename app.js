/* OmniPocket — V1 financial domain + UI engine */
const STORAGE_KEY = "omnipocket.v1";
const storage = new OmniPocketStorage({ dbName: "omnipocket", storeName: "state", legacyKey: STORAGE_KEY });
const SCHEMA_VERSION = 11;
const CURRENCIES = ["NGN", "USD", "GBP", "EUR"];
const ACCOUNT_TYPES = ["bank", "cash", "wallet", "locked"];
const TX_TYPES = ["income", "expense", "transfer", "withdrawal", "adjustment"];
const DEFAULT_RATES = {
  NGN: { NGN: 1, USD: 1 / 1500, GBP: 1 / 2020, EUR: 1 / 1750 },
  USD: { NGN: 1500, USD: 1, GBP: 2020 / 1500, EUR: 1750 / 1500 },
  GBP: { NGN: 2020, USD: 1500 / 2020, GBP: 1, EUR: 1750 / 2020 },
  EUR: { NGN: 1750, USD: 1500 / 1750, GBP: 2020 / 1750, EUR: 1 }
};

const $ = id => document.getElementById(id);
const uid = () => crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const localDateString = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const today = () => localDateString();
const clone = value => JSON.parse(JSON.stringify(value));

const DEFAULT_STATE = {
  schemaVersion: SCHEMA_VERSION,
  settings: {
    baseCurrency: "NGN",
    theme: "dark",
    privacyHidden: false,
    mode: "hybrid",
    fx: { provider: "cached", updatedAt: null, rates: clone(DEFAULT_RATES), source: "bundled", base: "NGN" },
    dashboard: { layout: ["networth","trend","goals","accounts","activity","quick","fx","relations"], hidden: [], order: ["networth","trend","goals","accounts","activity","quick","fx","relations"] },
    integrations: { supabaseUrl: "", monoPublicKey: (window.OMNIPOCKET_CONFIG || {}).monoPublicKey || "" }
  },
  accounts: [],
  transactions: [],
  deletedExternalTransactions: [],
  goals: [],
  recurringPayments: [],
  budgets: [],
  snapshots: []
};

let state = clone(DEFAULT_STATE);
Object.defineProperty(window, "omnipocketState", { configurable:true, get:()=>state });
let persistTimer = null;
let persistenceReady = false;
let persistenceConflict = false;
let quickType = "expense";
const ACTIVITY_PAGE_SIZE = 50;
let activityFilterSignature = "";
let activityCursor = null;
let activityCursorRows = [];
let activityCursorHasMore = false;
let activityCursorLoading = false;
let activityRequestSequence = 0;

function showStorageConflict(message) {
  persistenceConflict = true;
  persistenceReady = false;
  const notify = window.OmniPocketV1?.toast;
  if (notify) notify(message);
  else console.warn(message);
}
window.addEventListener("omnipocket:external-state-change", event => {
  if (event.detail?.dbName === "omnipocket") {
    showStorageConflict("This ledger changed in another tab. Reload before continuing so you do not overwrite newer entries.");
  }
});

function emitStateEvent(event, detail = {}) { if (window.OmniPocketBus) OmniPocketBus.emit(event, { state, ...detail }); }
function bindOmniPocketBus() { if (!window.OmniPocketBus || window.__omnipocketBusBound) return; window.__omnipocketBusBound = true; OmniPocketBus.on("account:updated", () => { renderAccounts(); renderFullViews(); renderGoal(); renderDashboard(); }); OmniPocketBus.on("transaction:updated", () => { rebuildBalances(); renderActivity(); renderGoal(); renderDashboard(); renderFullViews(); }); OmniPocketBus.on("goal:updated", () => { renderGoal(); renderFullViews(); renderDashboard(); }); OmniPocketBus.on("fx:updated", () => render()); OmniPocketBus.on("privacy:updated", () => render()); OmniPocketBus.on("dashboard:updated", () => renderDashboard()); OmniPocketBus.on("context:changed", payload => { renderContextBar(payload.context); renderAccounts(); renderGoal(); renderActivity(); renderDashboardContextWidgets(payload.context); }); OmniPocketBus.on("context:cleared", payload => { renderContextBar(payload.context); renderAccounts(); renderGoal(); renderActivity(); renderDashboardContextWidgets(payload.context); }); }

function loadState() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    return migrateState(raw);
  } catch {
    return clone(DEFAULT_STATE);
  }
}

async function bootstrapStorage() {
  let domainStateLoaded = false;
  try {
    const loaded = await storage.load();
    state = migrateState(loaded || loadState());
    domainStateLoaded = true;
    persistenceReady = true;
    rebuildBalances();
    bindOmniPocketBus();
    OmniPocketEngine.recordDailySnapshot(state);
    // Always persist the normalized domain shape, including one-time migration
    // from the prior monolithic IndexedDB snapshot.
    await storage.save(state);
  } catch (error) {
    if (error?.code === "OMNI_CONFLICT") {
      showStorageConflict("Another tab saved a newer ledger. Reload this tab to load the latest data.");
    } else {
      console.warn("IndexedDB unavailable; using local fallback.", error);
      persistenceReady = false;
      // Preserve a successfully loaded IndexedDB snapshot if normalization
      // failed; never replace it with an empty localStorage fallback.
      if (!domainStateLoaded) state = loadState();
    }
  }
  render();
  window.dispatchEvent(new Event("omnipocket:ready"));
}

function migrateState(raw) {
  if (!raw || typeof raw !== "object") return clone(DEFAULT_STATE);

  const next = clone(DEFAULT_STATE);
  const finiteOrZero = value => Number.isFinite(Number(value)) ? Number(value) : 0;
  next.settings = { ...next.settings, ...(raw.settings || {}) };
  // Keep persisted preferences inside the currencies the ledger can actually format and convert.
  if (!CURRENCIES.includes(next.settings.baseCurrency)) next.settings.baseCurrency = "NGN";
  next.settings.fx = {
    ...clone(DEFAULT_STATE.settings.fx),
    ...(raw.settings?.fx || {})
  };
  next.settings.dashboard = {
    ...clone(DEFAULT_STATE.settings.dashboard),
    ...(raw.settings?.dashboard || {})
  };
  next.settings.integrations = {
    ...clone(DEFAULT_STATE.settings.integrations),
    ...(raw.settings?.integrations || {})
  };
  next.accounts = Array.isArray(raw.accounts) ? raw.accounts.map(a => ({
    id: a.id || uid(),
    name: String(a.name || "Unnamed account"),
    institution: String(a.institution || ""),
    type: ACCOUNT_TYPES.includes(a.type) ? a.type : "bank",
    currency: CURRENCIES.includes(a.currency) ? a.currency : "NGN",
    openingBalance: Number.isFinite(Number(a.openingBalance))
      ? Number(a.openingBalance)
      : finiteOrZero(a.balance),
    balance: finiteOrZero(a.balance),
    archived: Boolean(a.archived),
    createdAt: Number(a.createdAt) || Date.now(),
    connection: a.connection && typeof a.connection === "object" ? {
      provider: a.connection.provider || null,
      providerAccountId: a.connection.providerAccountId || null,
      status: a.connection.status || "disconnected",
      lastSyncedAt: a.connection.lastSyncedAt || null,
      syncStatus: a.connection.syncStatus === "syncing" ? "error" : (a.connection.syncStatus || null),
      lastSyncError: a.connection.syncStatus === "syncing" ? "The previous sync was interrupted before it completed. Try syncing again." : (a.connection.lastSyncError || ""), lastSyncStartedAt: a.connection.lastSyncStartedAt || null,
      lastSyncCompletedAt: a.connection.syncStatus === "syncing" ? new Date().toISOString() : (a.connection.lastSyncCompletedAt || a.connection.lastSyncedAt || null),
      lastSyncDurationMs: a.connection.syncStatus === "syncing" && a.connection.lastSyncStartedAt ? Math.max(0, Date.now() - new Date(a.connection.lastSyncStartedAt).getTime()) : (Number.isFinite(Number(a.connection.lastSyncDurationMs)) ? Number(a.connection.lastSyncDurationMs) : null),
      providerBalance: Number.isFinite(Number(a.connection.providerBalance)) ? Number(a.connection.providerBalance) : null,
      providerBalanceAt: a.connection.providerBalanceAt || null,
      importedTransactionCount: Number.isFinite(Number(a.connection.importedTransactionCount)) ? Number(a.connection.importedTransactionCount) : 0,
      totalImportedTransactionCount: Number.isFinite(Number(a.connection.totalImportedTransactionCount)) ? Number(a.connection.totalImportedTransactionCount) : 0,
      syncHistory: Array.isArray(a.connection.syncHistory) ? a.connection.syncHistory.slice(0,20) : [], serverConnectionId: a.connection.serverConnectionId || null
    } : null
  })) : [];

  next.transactions = Array.isArray(raw.transactions) ? raw.transactions.map(t => ({
    id: t.id || uid(),
    type: TX_TYPES.includes(t.type) ? t.type : "adjustment",
    status: t.status === "needs_review" ? "needs_review" : (t.status === "superseded" ? "superseded" : "recorded"),
    bankStatus: ["pending","posted","reversed","failed"].includes(t.bankStatus) ? t.bankStatus : null,
    adjustmentSign: t.adjustmentSign === -1 ? -1 : (t.adjustmentSign === 1 ? 1 : (String(t.category || "").toLowerCase().includes("decrease") ? -1 : 1)),
    date: t.date || today(),
    createdAt: Number(t.createdAt) || Date.now(),
    sourceAccountId: t.sourceAccountId || t.accountId || null,
    destinationAccountId: t.destinationAccountId || null,
    amount: Math.abs(finiteOrZero(t.amount)),
    currency: CURRENCIES.includes(t.currency) ? t.currency : "NGN",
    receivedAmount: t.receivedAmount == null ? null : Math.abs(finiteOrZero(t.receivedAmount)),
    receivedCurrency: t.receivedCurrency && CURRENCIES.includes(t.receivedCurrency) ? t.receivedCurrency : null,
    fxRate: t.fxRate == null ? null : (Number.isFinite(Number(t.fxRate)) && Number(t.fxRate) > 0 ? Number(t.fxRate) : null),
    fxSource: t.fxSource || null,
    category: String(t.category || ""),
    description: String(t.description || t.note || ""),
    categorySource: t.categorySource === "user" ? "user" : null,
    suggestedCategory: String(t.suggestedCategory || "") || null,
    categoryConfidence: Number.isFinite(Number(t.categoryConfidence)) ? Number(t.categoryConfidence) : null,
    categoryReason: String(t.categoryReason || ""),
    potentialDuplicateOf: t.potentialDuplicateOf ? String(t.potentialDuplicateOf) : null,
    potentialDuplicateStatus: t.potentialDuplicateStatus === "needs_review" ? "needs_review" : null,
    auditTrail: Array.isArray(t.auditTrail) ? t.auditTrail.filter(item => item && item.at && item.action).slice(-40).map(item => ({ id: String(item.id || uid()), at: String(item.at), action: String(item.action), actor: item.actor === "system" ? "system" : "user", source: String(item.source || "manual"), summary: String(item.summary || item.action), changes: Array.isArray(item.changes) ? item.changes.slice(0, 12).map(change => ({ field: String(change.field || ""), before: String(change.before ?? "").slice(0, 120), after: String(change.after ?? "").slice(0, 120) })) : [] })) : [],
    suggestedType: ["income","expense","transfer","withdrawal","adjustment"].includes(t.suggestedType) ? t.suggestedType : null,
    suggestedSourceAccountId: t.suggestedSourceAccountId || null,
    suggestedPairTransactionId: t.suggestedPairTransactionId || null,
    suggestedPairCandidates: Array.isArray(t.suggestedPairCandidates) ? t.suggestedPairCandidates.filter(id => typeof id === "string") : [],
    suggestedPairCandidateMeta: t.suggestedPairCandidateMeta && typeof t.suggestedPairCandidateMeta === "object" ? t.suggestedPairCandidateMeta : {},
    suggestedPairConfidence: Number.isFinite(Number(t.suggestedPairConfidence)) ? Number(t.suggestedPairConfidence) : null,
    suggestedPairReason: String(t.suggestedPairReason || ""),
    pairedTransactionId: t.pairedTransactionId || null,
    suggestedDestinationAccountId: t.suggestedDestinationAccountId || null,
    handlingConfidence: Number.isFinite(Number(t.handlingConfidence)) ? Number(t.handlingConfidence) : null,
    handlingReason: String(t.handlingReason || ""),
    note: String(t.note || ""),
    linkedGoalIds: Array.isArray(t.linkedGoalIds) ? t.linkedGoalIds : [],
    provenance: t.provenance && typeof t.provenance === "object" ? t.provenance : null,
    recurringPaymentId: t.recurringPaymentId ? String(t.recurringPaymentId) : null,
    recurringOccurrenceDate: /^\d{4}-\d{2}-\d{2}$/.test(String(t.recurringOccurrenceDate || "")) ? String(t.recurringOccurrenceDate) : null,
    external: t.external && typeof t.external === "object" ? {
      provider: t.external.provider || null,
      providerTransactionId: t.external.providerTransactionId || null,
      providerReference: String(t.external.providerReference || "").slice(0, 180) || null,
      providerUpdatedAt: t.external.providerUpdatedAt || null,
      providerTransactionAt: t.external.providerTransactionAt || null,
      providerReversalReference: String(t.external.providerReversalReference || "").slice(0, 180) || null,
      providerStatus: ["pending", "posted", "reversed", "failed"].includes(String(t.external.providerStatus || "").toLowerCase()) ? String(t.external.providerStatus).toLowerCase() : null,
      providerAccountId: t.external.providerAccountId || null,
      merchantName: String(t.external.merchantName || "").trim().slice(0, 160) || null,
      importedAt: t.external.importedAt || null,
      lastSeenAt: t.external.lastSeenAt || null,
      manualEdits: Array.isArray(t.external.manualEdits) ? [...new Set(t.external.manualEdits.filter(field => ["type", "amount", "currency", "date"].includes(field)))] : []
    } : null
  })) : [];

  next.deletedExternalTransactions = Array.isArray(raw.deletedExternalTransactions) ? raw.deletedExternalTransactions.filter(item => item && item.provider && item.providerTransactionId).map(item => ({ provider: String(item.provider), providerAccountId: item.providerAccountId ? String(item.providerAccountId) : null, providerTransactionId: String(item.providerTransactionId), localAccountId: item.localAccountId ? String(item.localAccountId) : null, deletedAt: item.deletedAt || new Date().toISOString() })) : [];

  next.goals = Array.isArray(raw.goals) ? raw.goals.map(g => ({
    id: g.id || uid(),
    name: String(g.name || "Untitled goal"),
    target: Math.max(0, Number(g.target) || 0),
    currency: CURRENCIES.includes(g.currency) ? g.currency : next.settings.baseCurrency,
    accountIds: Array.isArray(g.accountIds) ? g.accountIds : [],
    deadline: g.deadline || "",
    status: g.status === "completed" ? "completed" : "active",
    createdAt: Number(g.createdAt) || Date.now()
  })) : [];

  next.recurringPayments = Array.isArray(raw.recurringPayments) ? raw.recurringPayments.map(item => ({
    id: String(item.id || uid()),
    name: String(item.name || "Scheduled payment").trim().slice(0, 100),
    type: item.type === "income" ? "income" : "expense",
    amount: Math.max(0, finiteOrZero(item.amount)),
    currency: CURRENCIES.includes(item.currency) ? item.currency : next.settings.baseCurrency,
    accountId: item.accountId && next.accounts.some(account => account.id === item.accountId) ? item.accountId : null,
    cadence: ["weekly","biweekly","monthly","quarterly","yearly"].includes(item.cadence) ? item.cadence : "monthly",
    category: String(item.category || item.name || "Recurring").trim().slice(0, 80),
    anchorDay: Math.min(31, Math.max(1, Number(item.anchorDay) || Number(String(item.nextDate || "").slice(-2)) || 1)),
    lastRecordedDate: /^\d{4}-\d{2}-\d{2}$/.test(String(item.lastRecordedDate || "")) ? String(item.lastRecordedDate) : null,
    lastTransactionId: item.lastTransactionId ? String(item.lastTransactionId) : null,
    nextDate: /^\d{4}-\d{2}-\d{2}$/.test(String(item.nextDate || "")) ? String(item.nextDate) : today(),
    active: item.active !== false,
    note: String(item.note || "").slice(0, 500),
    createdAt: Number(item.createdAt) || Date.now()
  })) : [];
  next.budgets = Array.isArray(raw.budgets) ? raw.budgets.map(item => ({
    id: String(item.id || uid()),
    category: String(item.category || "Uncategorised").trim().slice(0, 80),
    amount: Math.max(0, finiteOrZero(item.amount)),
    currency: CURRENCIES.includes(item.currency) ? item.currency : next.settings.baseCurrency,
    period: item.period === "weekly" ? "weekly" : "monthly",
    accountId: item.accountId && next.accounts.some(account => account.id === item.accountId) ? item.accountId : null,
    active: item.active !== false,
    createdAt: Number(item.createdAt) || Date.now()
  })) : [];

  next.snapshots = Array.isArray(raw.snapshots) ? raw.snapshots.filter(s => s && s.date).map(s => ({ id: String(s.id || `${s.date}:${s.baseCurrency || next.settings.baseCurrency}`), date: String(s.date), capturedAt: Number(s.capturedAt) || Date.now(), baseCurrency: CURRENCIES.includes(s.baseCurrency) ? s.baseCurrency : next.settings.baseCurrency, value: finiteOrZero(s.value), balances: Array.isArray(s.balances) ? s.balances.map(b => ({ accountId: b.accountId, balance: finiteOrZero(b.balance), currency: CURRENCIES.includes(b.currency) ? b.currency : "NGN" })) : [], rates: s.rates && typeof s.rates === "object" ? s.rates : clone(DEFAULT_RATES) })).slice(-730) : [];

  // Reconcile persisted relationships only after all account, transaction and goal IDs are known.
  const accountIds = new Set(next.accounts.map(account => account.id));
  const transactionIds = new Set(next.transactions.map(transaction => transaction.id));
  const goalIds = new Set(next.goals.map(goal => goal.id));
  for (const transaction of next.transactions) {
    if (transaction.sourceAccountId && !accountIds.has(transaction.sourceAccountId)) transaction.sourceAccountId = null;
    if (transaction.destinationAccountId && !accountIds.has(transaction.destinationAccountId)) transaction.destinationAccountId = null;
    if (transaction.suggestedSourceAccountId && !accountIds.has(transaction.suggestedSourceAccountId)) transaction.suggestedSourceAccountId = null;
    if (transaction.suggestedDestinationAccountId && !accountIds.has(transaction.suggestedDestinationAccountId)) transaction.suggestedDestinationAccountId = null;
    if (transaction.pairedTransactionId && (transaction.pairedTransactionId === transaction.id || !transactionIds.has(transaction.pairedTransactionId))) transaction.pairedTransactionId = null;
    if (transaction.potentialDuplicateOf && (transaction.potentialDuplicateOf === transaction.id || !transactionIds.has(transaction.potentialDuplicateOf))) {
      transaction.potentialDuplicateOf = null;
      transaction.potentialDuplicateStatus = null;
    }
    if (transaction.suggestedPairTransactionId && !transactionIds.has(transaction.suggestedPairTransactionId)) transaction.suggestedPairTransactionId = null;
    transaction.suggestedPairCandidates = transaction.suggestedPairCandidates.filter(id => id !== transaction.id && transactionIds.has(id));
    transaction.suggestedPairCandidateMeta = Object.fromEntries(Object.entries(transaction.suggestedPairCandidateMeta).filter(([id]) =>
      id !== transaction.id && transactionIds.has(id)
    ));
    transaction.linkedGoalIds = [...new Set(transaction.linkedGoalIds.filter(id => typeof id === "string" && goalIds.has(id)))];
  }
  for (const goal of next.goals) {
    goal.accountIds = [...new Set(goal.accountIds.filter(id => typeof id === "string" && accountIds.has(id)))];
  }

  next.schemaVersion = SCHEMA_VERSION;
  return next;
}

function saveState() {
  if (window.OmniPocketEngine) OmniPocketEngine.recordDailySnapshot(state);
  render();
  clearTimeout(persistTimer);
  persistTimer = setTimeout(flushPersistence, 50);
}

let persistenceRevision = 0;
let persistenceInFlight = false;
let persistenceQueue = Promise.resolve();

function flushPersistence() {
  persistTimer = null;
  const revision = ++persistenceRevision;
  const snapshot = structuredClone(state);
  persistenceInFlight = true;
  // IndexedDB writes can take longer than the debounce window. Serialize them
  // so an older snapshot can never finish after, and overwrite, a newer one.
  persistenceQueue = persistenceQueue.catch(() => {}).then(async () => {
    if (persistenceConflict) return;
    // IndexedDB is the primary store. Do not mirror every full-ledger snapshot
    // into synchronous localStorage: that duplicates serialization on the UI
    // thread and reintroduces the browser's small per-origin quota ceiling.
    if (persistenceReady) {
      try {
        await storage.save(snapshot);
        window.dispatchEvent(new CustomEvent("omnipocket:state-persisted", { detail: { revision } }));
        return;
      } catch (error) {
        if (error?.code === "OMNI_CONFLICT") {
          showStorageConflict("Another tab saved a newer ledger. Reload this tab to load the latest data.");
          return;
        }
        persistenceReady = false;
        console.warn("IndexedDB save failed; switching to local fallback.", error);
      }
    }

    // localStorage is a compatibility/recovery path only when IndexedDB is
    // unavailable. It is never written during healthy IndexedDB operation.
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...snapshot, __omnipocketFallback: true }));
      window.dispatchEvent(new CustomEvent("omnipocket:state-persisted", { detail: { revision, fallback: true } }));
    } catch (error) {
      console.warn("Could not persist OmniPocket state to local storage.", error);
    }
  }).finally(() => {
    persistenceInFlight = false;
    if (revision !== persistenceRevision) {
      clearTimeout(persistTimer);
      persistTimer = setTimeout(flushPersistence, 0);
    }
  });
  return persistenceQueue;
}
function account(id) {
  return state.accounts.find(a => a.id === id) || null;
}

function rate(from, to) { return OmniPocketEngine.rate(state, from, to); }

function convert(value, from, to, overrideRate = null) { return OmniPocketEngine.convert(state, value, from, to, overrideRate); }

function money(value, currency = state.settings.baseCurrency) {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      maximumFractionDigits: 2
    }).format(Number(value) || 0);
  } catch {
    return `${currency} ${(Number(value) || 0).toLocaleString()}`;
  }
}

function netWorth() { return OmniPocketEngine.netWorth(state); }

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
  }[char]));
}

function transactionLabel(t) {
  if (t.type === "income") return t.category || "Money added";
  if (t.type === "expense") return t.category || "Expense";
  if (t.type === "transfer") return "Transfer";
  if (t.type === "withdrawal") return "Cash withdrawal";
  if (t.type === "adjustment") return "Balance adjustment";
  return t.type;
}

function transactionDirection(t) {
  if (t.type === "income") return "in";
  if (t.type === "expense" || t.type === "withdrawal") return "out";
  return "neutral";
}

/* Local, deterministic transaction categorization. Suggestions never change
 * accounting semantics and imported rows remain in the review queue. */
function suggestTransactionCategory(input = {}) {
  const text = String([input.description, input.note, input.reference, input.providerCategory]
    .filter(Boolean).join(" ")).replace(/\s+/g, " ").trim();
  if (!text) return null;
  const rules = [
    { pattern: /\b(SALARY|PAYROLL|WAGES?|MONTHLY PAY|CREDIT SALARY)\b/i, category: "Salary / income", confidence: 0.98 },
    { pattern: /\b(UBER|BOLT|INDRIVE|INDRIVER|TAXIFY)\b/i, category: "Transport", confidence: 0.98 },
    { pattern: /\b(MTN|AIRTEL|GLO|9MOBILE|ETISALAT)\b.*\b(AIRTIME|DATA|BUNDLE|RECHARGE|TOP.?UP)\b|\b(AIRTIME|DATA|BUNDLE|RECHARGE|TOP.?UP)\b.*\b(MTN|AIRTEL|GLO|9MOBILE|ETISALAT)\b/i, category: "Mobile & telecom", confidence: 0.97 },
    { pattern: /\b(MTN|AIRTEL|GLO|9MOBILE|ETISALAT)\b/i, category: "Mobile & telecom", confidence: 0.90 },
    { pattern: /\b(PHED|PHCN|AEDC|EKEDC|IKEDC|EKO ELECTRIC|EEDC|JEDC|KEDCO)\b/i, category: "Utilities", confidence: 0.97 },
    { pattern: /\b(NETFLIX|SPOTIFY|YOUTUBE PREMIUM|YOUTUBE MUSIC|APPLE MUSIC|SHOWMAX|DSTV|GOtv|AMAZON PRIME)\b/i, category: "Subscriptions", confidence: 0.97 },
    { pattern: /\b(OPAY|PALMPAY)\b/i, category: "Digital wallet", confidence: 0.96 },
    { pattern: /\b(SHOPRITE|SPAR|JUSTRITE|PICK N PAY|GAME STORE|MARKET SQUARE)\b/i, category: "Groceries", confidence: 0.96 },
    { pattern: /\b(JUMIA|KONGA)\b/i, category: "Shopping", confidence: 0.96 },
    { pattern: /\b(PAYSTACK|FLUTTERWAVE|MONIEPOINT)\b/i, category: "Payments", confidence: 0.93 },
    { pattern: /\b(SCHOOL|SCHOOL FEES|TUITION|UNIVERSITY|COLLEGE|WAEC|NECO|JAMB)\b/i, category: "Education", confidence: 0.94 },
    { pattern: /\b(TRANSFER TO|TRANSFER FROM|NIP|NIP TRANSFER|INWARD TRANSFER|OUTWARD TRANSFER|TRF TO|TRF FROM)\b/i, category: "Bank transfer", confidence: 0.92 },
    { pattern: /\b(GTBANK|GTB|ACCESS BANK|ZENITH|UBA|FIRSTBANK|FIRST BANK|STERLING BANK|FCMB|KUDA)\b/i, category: "Banking / transfer", confidence: 0.88 },
    { pattern: /\b(TOTAL|OANDO|MRS|ARDOVA|CONOIL|FUEL|PETROL|DIESEL|FILLING STATION)\b/i, category: "Fuel", confidence: 0.95 },
    { pattern: /\b(RESTAURANT|FOOD|CHICKEN|PIZZA|BURGER|CAFE|EATERY|KFC|DOMINO)\b/i, category: "Food & dining", confidence: 0.93 },
    { pattern: /\b(ATM|CASH WITHDRAWAL|CASH ADVANCE)\b/i, category: "Cash withdrawal", confidence: 0.98 },
    { pattern: /\b(PHARMACY|HOSPITAL|CLINIC|MEDICAL|HEALTH)\b/i, category: "Health", confidence: 0.94 },
    { pattern: /\b(RENT|LANDLORD|PROPERTY|ESTATE)\b/i, category: "Housing", confidence: 0.91 },
    { pattern: /\b(BET9JA|SPORTYBET|BETKING|BETWAY)\b/i, category: "Gambling", confidence: 0.99 }
  ];
  const learned = window.OmniPocketEngine?.learnedCategorySuggestion(state.transactions, input);
  if (learned) return learned;
  const match = rules.find(rule => rule.pattern.test(text));
  if (!match) return null;
  const matched = text.match(match.pattern)?.[0] || "transaction narration";
  return { category: match.category, confidence: match.confidence, reason: "Matched " + matched };
}

function suggestTransactionHandling(input = {}) {
  const text = String([input.description, input.note, input.reference, input.providerCategory]
    .filter(Boolean).join(" ")).replace(/\s+/g, " ").trim();
  if (!text || !input.accountId) return null;
  const amount = Math.abs(Number(input.signedAmount ?? input.amount) || 0);
  if (!amount) return null;
  const source = account(input.accountId);
  const accounts = state.accounts.filter(a => !a.archived && a.id !== input.accountId);
  const normalized = value => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const haystack = normalized(text);
  const direction = Number(input.signedAmount ?? 0) >= 0 ? "in" : "out";
  const transferIn = /\b(TRANSFER FROM|TRF FROM|FROM\s+(?:MY\s+)?ACCOUNT|INWARD TRANSFER|CREDIT TRANSFER|NIP CREDIT|NIP INWARD)\b/i.test(text);
  const transferOut = /\b(TRANSFER TO|TRF TO|TO\s+(?:MY\s+)?ACCOUNT|OUTWARD TRANSFER|DEBIT TRANSFER|NIP DEBIT|NIP OUTWARD)\b/i.test(text);
  const genericTransfer = /\b(TRANSFER|TRF|NIP)\b/i.test(text);
  if (!(transferIn || transferOut || genericTransfer)) return null;
  let best = null;
  for (const candidate of accounts) {
    const aliases = [candidate.name, candidate.institution].flatMap(v => {
      const n = normalized(v);
      return n ? [n, ...n.split(" ").filter(part => part.length >= 4)] : [];
    }).filter(Boolean);
    let score = 0, matched = "";
    for (const alias of aliases) {
      if (alias.length >= 4 && haystack.includes(alias)) {
        const points = alias.includes(" ") ? 0.96 : 0.9;
        if (points > score) { score = points; matched = alias; }
      }
    }
    if (score > (best?.score || 0)) best = { account: candidate, score, matched };
  }
  if (best && best.score >= 0.9) {
    const incoming = transferIn || (genericTransfer && direction === "in");
    return {
      type: "transfer",
      destinationAccountId: incoming ? source.id : best.account.id,
      suggestedSourceAccountId: incoming ? best.account.id : source.id,
      confidence: Math.min(0.99, best.score + (transferIn || transferOut ? 0.02 : 0)),
      reason: "Matched local account " + best.account.name
    };
  }
  if (transferIn || transferOut) {
    return { type:"transfer", destinationAccountId: transferIn ? source.id : null, suggestedSourceAccountId: transferIn ? null : source.id, confidence:0.84, reason:"Transfer language detected, but the other account could not be matched locally" };
  }
  return { type:"transfer", destinationAccountId:null, suggestedSourceAccountId:direction === "out" ? source.id : null, confidence:0.72, reason:"Possible transfer detected from the transaction narration" };
}



function adjustmentDelta(t) {
  const label = (t.category || "").toLowerCase();
  return label.includes("decrease") ? -Math.abs(t.amount) : Math.abs(t.amount);
}

function rebuildBalances() { const balances = OmniPocketEngine.balancesAt(state); const byId = new Map(balances.map(a => [a.id, a.balance])); state.accounts.forEach(a => { a.balance = byId.has(a.id) ? byId.get(a.id) : (Number(a.openingBalance) || 0); }); }

function pairCandidateConfidence(t, id) {
  const index = (t.suggestedPairCandidates || []).indexOf(id);
  if (index === -1) return Number(t.suggestedPairConfidence) || 0;
  if (t.suggestedPairCandidateMeta?.[id]?.confidence != null) return Number(t.suggestedPairCandidateMeta[id].confidence) || 0;
  return id === t.suggestedPairTransactionId ? Number(t.suggestedPairConfidence) || 0 : 0;
}

function pairCandidateReason(t, id) {
  return t.suggestedPairCandidateMeta?.[id]?.reason || (id === t.suggestedPairTransactionId ? t.suggestedPairReason : "Possible transfer match");
}


function transactionReceiptRows(t) {
  const source = account(t.sourceAccountId), destination = account(t.destinationAccountId);
  const reference = t.reference || t.provenance?.reference || t.external?.providerTransactionId || "";
  const rows = [["Transaction",transactionLabel(t)],["Type",({income:"Money in",expense:"Money out",transfer:"Transfer",withdrawal:"Cash withdrawal",adjustment:"Balance adjustment"})[t.type]||t.type],["Date",t.date||"—"],["Status",t.bankStatus|| (t.status==="needs_review"?"Needs review":t.status==="superseded"?"Paired transfer leg":"Recorded")],["Account",source?.name||destination?.name||"Unknown account"]];
  if(t.type==="transfer"||t.type==="withdrawal"){rows.push(["Destination",destination?.name||"Unknown account"]);if(t.receivedAmount!=null)rows.push(["Received",money(t.receivedAmount,t.receivedCurrency||destination?.currency||t.currency)]);if(t.fxRate!=null&&Number.isFinite(Number(t.fxRate)))rows.push(["Exchange rate",Number(t.fxRate).toLocaleString(undefined,{maximumFractionDigits:8})+" "+(t.receivedCurrency||destination?.currency||"")+" / "+t.currency]);}
  if(t.category)rows.push(["Category",t.category]);if(t.description)rows.push(["Description",t.description]);if(t.note)rows.push(["Note",t.note]);if(reference)rows.push(["Reference",reference]);if(t.external?.provider)rows.push(["Source",String(t.external.provider).toUpperCase()+" import"]);
  return rows;
}
function transactionReceiptCode(t) {
  const raw=String(t.id||"").replace(/[^a-z0-9]/gi,"").toUpperCase();
  return "OP-"+(raw.slice(-8)||"LOCAL");
}
function transactionReceiptText(t) {
  const hidden=Boolean(state.settings.privacyHidden);
  const rows=transactionReceiptRows(t).map(([label,value])=>{
    if(hidden && (label==="Received" || label==="Exchange rate")) return [label,"Hidden · Privacy mode"];
    return [label,value];
  });
  const amount=hidden?"Hidden · Privacy mode":money(t.amount,t.currency);
  return ["OMNIPOCKET · TRANSACTION RECORD","Record ID: "+transactionReceiptCode(t),"Amount: "+amount,...rows.map(([label,value])=>label+": "+value),"","Locally generated record. Not bank-issued proof of payment."].join("\n");
}
function copyReceiptText(value) {
  if(navigator.clipboard?.writeText) return navigator.clipboard.writeText(value);
  const field=document.createElement("textarea");
  field.value=value;field.setAttribute("readonly","");field.style.position="fixed";field.style.opacity="0";
  document.body.appendChild(field);field.select();
  try { if(!document.execCommand("copy")) throw new Error("Copy unavailable"); }
  finally { field.remove(); }
  return Promise.resolve();
}
function openTransactionReceipt(id) {
  const t=state.transactions.find(item=>item.id===id);if(!t)return;
  let dialog=$("transactionReceiptDialog");
  if(!dialog){dialog=document.createElement("dialog");dialog.id="transactionReceiptDialog";dialog.className="app-dialog transaction-receipt-dialog";document.body.appendChild(dialog);}
  const hidden=Boolean(state.settings.privacyHidden);
  const amount=money(t.amount,t.currency);
  const receiptCode=transactionReceiptCode(t);
  const rows=transactionReceiptRows(t).map(([label,value])=>hidden&&(label==="Received"||label==="Exchange rate")?[label,"Hidden · Privacy mode"]:[label,value]);
  dialog.innerHTML='<div class="dialog-head receipt-screen-controls"><div><span class="eyebrow">OMNIPOCKET · TRANSACTION RECEIPT</span><h2>Transaction record</h2><div class="muted">Generated locally · '+escapeHtml(new Date().toLocaleString())+'</div></div><button type="button" class="icon-button" data-receipt-close aria-label="Close receipt">✕</button></div><div class="receipt-paper"><div class="receipt-brand"><span class="eyebrow">OMNIPOCKET</span><strong>TRANSACTION RECEIPT</strong></div><div class="receipt-amount"><strong>'+escapeHtml(hidden?"••••••":amount)+'</strong><span>'+escapeHtml(t.type==="income"?"CREDIT":t.type==="expense"||t.type==="withdrawal"?"DEBIT":"MOVEMENT")+'</span></div><div class="receipt-reference">'+escapeHtml(t.date||"Date unavailable")+' · '+escapeHtml(receiptCode)+'</div><div class="receipt-fields">'+rows.map(([label,value])=>'<div class="receipt-field"><span>'+escapeHtml(label)+'</span><strong>'+escapeHtml(value)+'</strong></div>').join("")+'</div><div class="receipt-footnote">This is a locally generated record, not a bank-issued proof of payment. '+(hidden?"Amounts are masked because Privacy mode is on.":"Only details stored in this transaction are shown.")+'</div></div><div class="dialog-actions receipt-screen-controls"><button type="button" data-receipt-close>Back</button><button type="button" data-receipt-copy>Copy details</button><button type="button" data-receipt-share>Share</button><button type="button" class="primary" data-receipt-print>Print / Save PDF</button></div>';
  dialog.querySelectorAll("[data-receipt-close]").forEach(button=>button.addEventListener("click",()=>dialog.close()));
  dialog.querySelector("[data-receipt-print]")?.addEventListener("click",()=>window.print());
  const receiptText=transactionReceiptText(t);
  dialog.querySelector("[data-receipt-copy]")?.addEventListener("click",async()=>{
    try{await copyReceiptText(receiptText);alert("Receipt details copied.");}
    catch(error){alert("Could not copy receipt details in this browser.");}
  });
  dialog.querySelector("[data-receipt-share]")?.addEventListener("click",async()=>{
    if(navigator.share){
      try{await navigator.share({title:"OmniPocket transaction "+receiptCode,text:receiptText});}
      catch(error){if(error?.name!=="AbortError")alert("Sharing was unavailable. Use Copy details instead.");}
    } else {
      try{await copyReceiptText(receiptText);alert("Sharing is unavailable here. Receipt details copied instead.");}
      catch(error){alert("Sharing and copying are unavailable in this browser.");}
    }
  });
  if(!dialog.open)dialog.showModal();
}

function openTransactionDetail(id) {
  const t = state.transactions.find(x => x.id === id);
  if (!t) return;
  const source = account(t.sourceAccountId);
  const dest = account(t.destinationAccountId);
  const incoming = t.type !== "income" && dest && !source ? dest : null;
  const displayAmount = t.receivedAmount != null && t.type !== "expense" && dest ? t.receivedAmount : t.amount;
  const displayCurrency = t.receivedAmount != null && t.type !== "expense" && dest ? (t.receivedCurrency || t.currency) : t.currency;
  $("transactionDetailTitle").textContent = transactionLabel(t);
  $("transactionDetailMeta").textContent = t.date + " · " + t.type + (t.external?.provider ? " · Imported from " + t.external.provider : "") + (t.external?.providerReference ? " · Bank ref " + t.external.providerReference : "") + (t.external?.providerTransactionId ? " · Provider ID " + t.external.providerTransactionId : "") + (t.external?.providerReversalReference ? " · Reversal ref " + t.external.providerReversalReference : "");
  $("transactionDetailAmount").textContent = state.settings.privacyHidden ? "••••••" : money(displayAmount, displayCurrency);
  $("transactionDetailContext").textContent = t.type === "transfer" || t.type === "withdrawal"
    ? (source?.name || "Unknown") + " → " + (dest?.name || "Unknown")
    : source?.name || incoming?.name || "Unknown account";
  const bankStatus = String(t.bankStatus || "").trim().toLowerCase();
  const transactionStatus = String(t.status || "").trim().toLowerCase();
  $("transactionDetailStatus").textContent = bankStatus === "pending" ? "Pending at provider — not included in available balance" : bankStatus === "failed" ? "Failed at provider — no balance movement" : bankStatus === "reversed" ? "Reversed by provider — excluded from financial totals" : transactionStatus === "needs_review" ? "Needs review — handle later" : transactionStatus === "superseded" ? "Paired transfer leg — excluded from ledger" : "Posted / recorded";
  const categoryCorrection = $("transactionCategoryCorrectionSection");
  const categoryCorrectionInput = $("transactionCategoryCorrectionInput");
  const categoryCorrectionButton = $("transactionCategoryCorrectionSave");
  if (categoryCorrection && categoryCorrectionInput && categoryCorrectionButton) {
    categoryCorrection.hidden = !t.external?.provider;
    categoryCorrectionInput.value = t.category || "";
    categoryCorrectionInput.placeholder = t.suggestedCategory || "Enter the correct category";
    categoryCorrectionButton.disabled = !t.external?.provider;
  }
  const duplicateWrap = $("transactionDuplicateSection");
  const duplicateInfo = $("transactionDuplicateInfo");
  const duplicateKeepButton = $("transactionDuplicateKeepBoth");
  if (duplicateWrap && duplicateInfo && duplicateKeepButton) {
    const possibleMatch = state.transactions.find(item => item.id === t.potentialDuplicateOf);
    duplicateWrap.hidden = t.potentialDuplicateStatus !== "needs_review" || !possibleMatch;
    duplicateInfo.textContent = possibleMatch
      ? "Possible match: " + transactionLabel(possibleMatch) + " · " + possibleMatch.date + " · " + money(possibleMatch.amount, possibleMatch.currency) + ". Compare both entries before deciding."
      : "A possible matching transaction needs review.";
  }
  const suggestionWrap = $("transactionSuggestionSection");
  const suggestionBox = $("transactionSuggestion");
  const suggestionButton = $("transactionAcceptSuggestion");
  if (suggestionWrap && suggestionBox && suggestionButton) {
    if (t.suggestedCategory) {
      suggestionWrap.hidden = false;
      suggestionBox.innerHTML = "<strong>" + escapeHtml(t.suggestedCategory) + "</strong> · " +
        Math.round((Number(t.categoryConfidence) || 0) * 100) + "% confidence" +
        (t.categoryReason ? "<div class=\"muted\" style=\"margin-top:4px\">" + escapeHtml(t.categoryReason) + "</div>" : "");
      suggestionButton.hidden = t.category === t.suggestedCategory;
    } else {
      suggestionWrap.hidden = true;
      suggestionBox.textContent = "";
      suggestionButton.hidden = true;
    }
  }
  const handlingWrap = $("transactionHandlingSection");
  const handlingBox = $("transactionHandling");
  const handlingButton = $("transactionAcceptHandling");
  if (handlingWrap && handlingBox && handlingButton) {
    if (t.suggestedType === "transfer") {
      const suggestedSource = account(t.suggestedSourceAccountId);
      const suggestedDestination = account(t.suggestedDestinationAccountId);
      const label = suggestedSource && suggestedDestination
        ? suggestedSource.name + " → " + suggestedDestination.name
        : suggestedDestination
          ? "Matched destination: " + suggestedDestination.name
          : "Transfer detected, destination not matched locally";
      handlingWrap.hidden = false;
      handlingBox.innerHTML = "<strong>Likely transfer</strong> · " +
        Math.round((Number(t.handlingConfidence) || 0) * 100) + "% confidence" +
        "<div style=\"margin-top:4px\">" + escapeHtml(label) + "</div>" +
        (t.handlingReason ? "<div class=\"muted\" style=\"margin-top:4px\">" + escapeHtml(t.handlingReason) + "</div>" : "");
      handlingButton.disabled = !(suggestedSource && suggestedDestination && suggestedSource.id !== suggestedDestination.id);
      handlingButton.textContent = handlingButton.disabled ? "Choose destination in Edit" : "Accept transfer";
    } else {
      handlingWrap.hidden = true;
      handlingBox.textContent = "";
    }
  }
  const pairCandidates = Array.isArray(t.suggestedPairCandidates)
    ? t.suggestedPairCandidates.map(id => state.transactions.find(x => x.id === id)).filter(Boolean)
    : [];
  const pair = t.suggestedPairTransactionId
    ? state.transactions.find(x => x.id === t.suggestedPairTransactionId)
    : null;
  const pairWrap = $("transactionPairSection");
  const pairBox = $("transactionPair");
  const pairButton = $("transactionAcceptPair");
  if (pairWrap && pairBox && pairButton) {
    if (pairCandidates.length) {
      pairWrap.hidden = false;
      const selected = pair ? pair.id : "";
      const selectedSourceTx = pair ? (t.type === "expense" ? t : pair) : null;
      const selectedDestinationTx = pair ? (t.type === "income" ? t : pair) : null;
      const selectedSource = selectedSourceTx ? account(selectedSourceTx.sourceAccountId) : null;
      const selectedDestination = selectedDestinationTx ? account(selectedDestinationTx.sourceAccountId) : null;
      const selectedRate = selectedSourceTx && selectedDestinationTx && Number(selectedSourceTx.amount) > 0
        ? Number(selectedDestinationTx.amount) / Number(selectedSourceTx.amount)
        : null;
      const selectedDateGap = pair ? Math.abs(new Date(String(t.date) + "T00:00:00") - new Date(String(pair.date) + "T00:00:00")) / 86400000 : null;
      const selectedCandidateMeta = pair ? (t.suggestedPairCandidateMeta?.[pair.id] || null) : null;
      const reconciliation = selectedCandidateMeta?.reconciliation || null;
      const differenceNote = reconciliation?.feeLikeDifference && Math.abs(Number(reconciliation.differenceAmount) || 0) > 0.000001
        ? '<div class="transfer-reconciliation-difference">' + escapeHtml((Number(reconciliation.differenceAmount) < 0 ? "Possible fee / spread: " : "FX difference: ") + money(Math.abs(Number(reconciliation.differenceAmount)), reconciliation.destinationCurrency) + " (" + Math.abs(Number(reconciliation.differencePercent || 0) * 100).toFixed(2) + "%)") + '</div>'
        : "";
      const reconciliationSummary = pair && selectedSource && selectedDestination
        ? '<div class="transfer-reconciliation-summary">' +
          '<div><span>FROM</span><strong>' + escapeHtml(selectedSource.name) + '</strong><b>' + escapeHtml(money(selectedSourceTx.amount, selectedSourceTx.currency)) + '</b></div>' +
          '<div class="transfer-reconciliation-arrow">→</div>' +
          '<div><span>TO</span><strong>' + escapeHtml(selectedDestination.name) + '</strong><b>' + escapeHtml(money(selectedDestinationTx.amount, selectedDestinationTx.currency)) + '</b></div>' +
          '<div class="transfer-reconciliation-meta"><span>' + escapeHtml(selectedSource.currency === selectedDestination.currency ? "Same-currency transfer" : "Implied FX rate: " + (selectedRate || 0).toFixed(6) + " " + selectedDestination.currency + "/" + selectedSource.currency) + '</span><span>' + escapeHtml((selectedDateGap === 0 ? "Same-day legs" : (selectedDateGap.toFixed(1) + " day gap")) + " · Review before merging") + '</span></div>' +
          '</div>' + differenceNote
        : "";
      pairBox.innerHTML = "<strong>" + (pair ? "Selected transfer match" : "Possible transfer matches") + "</strong>" +
        (pair ? " · " + Math.round((Number(t.suggestedPairConfidence) || 0) * 100) + "% confidence" : "") +
        reconciliationSummary +
        '<div class="transfer-candidate-list">' +
        pairCandidates.map(candidate => {
          const candidateAccount = account(candidate.sourceAccountId);
          const isSelected = candidate.id === selected;
          return '<button type="button" class="review-queue-item transfer-candidate' + (isSelected ? ' is-selected' : '') + '" data-transfer-candidate="' + escapeHtml(candidate.id) + '">' +
            '<span><strong>' + escapeHtml(candidateAccount?.name || "Another account") + '</strong><small>' +
            escapeHtml(money(candidate.amount, candidate.currency)) + ' · ' + escapeHtml(candidate.date) + ' · ' +
            escapeHtml(pairCandidateReason(t, candidate.id)) + '</small></span><strong>' +
            Math.round(pairCandidateConfidence(t, candidate.id) * 100) + '%</strong></button>';
        }).join("") + '</div>' +
        (pair ? '<div class="muted" style="margin-top:6px">Choose a different match above if this one is not correct.</div>' : '<div class="muted" style="margin-top:6px">No match is merged automatically. Choose a candidate, then confirm.</div>');
      pairButton.textContent = pair ? "Merge selected transfer" : "Choose a match";
      pairButton.disabled = !pair;
    } else {
      pairWrap.hidden = true;
      pairBox.textContent = "";
      pairButton.disabled = true;
    }
  }
  const linkedGoals = state.goals.filter(g => (t.linkedGoalIds || []).includes(g.id));
  $("transactionDetailGoals").innerHTML = linkedGoals.length
    ? linkedGoals.map(g => '<button class="link-row" data-goal-from-transaction="' + escapeHtml(g.id) + '"><strong>' + escapeHtml(g.name) + '</strong><span><span class="context-link-badge">Linked</span> ' + escapeHtml(money(goalProgress(g).current, g.currency)) + '</span></button>').join("")
    : '<div class="empty-state">No goals explicitly linked to this transaction.</div>';
  $("transactionDetailNote").textContent = t.note || "No note.";
  const auditHost = $("transactionAuditTrail");
  if (auditHost) {
    const auditRows = Array.isArray(t.auditTrail) ? t.auditTrail.slice().reverse() : [];
    auditHost.innerHTML = auditRows.length ? auditRows.map(entry => {
      const changes = (entry.changes || []).map(change => '<div class="audit-change"><span>' + escapeHtml(change.field) + '</span><small>' + escapeHtml(change.before) + ' <b>→</b> ' + escapeHtml(change.after) + '</small></div>').join("");
      return '<article class="audit-entry"><div class="audit-entry-head"><strong>' + escapeHtml(entry.summary || entry.action) + '</strong><time>' + escapeHtml(new Date(entry.at).toLocaleString()) + '</time></div><div class="audit-entry-meta">' + escapeHtml(entry.actor === "system" ? "System" : "You") + ' · ' + escapeHtml(entry.source || "manual") + '</div>' + changes + '</article>';
    }).join("") : '<div class="muted">Earlier activity has no audit history. New changes will appear here.</div>';
  }
  $("transactionReviewButton").textContent = t.status === "needs_review" ? "Mark recorded" : "Mark for review";
  $("transactionDialog").dataset.transactionId = id;
  const reviewQueue = reviewDeskTransactions();
  const reviewIndex = reviewQueue.findIndex(item => item.id === id);
  const reviewNav = $("transactionReviewNavigation");
  if (reviewNav) {
    reviewNav.hidden = reviewIndex < 0;
    $("transactionReviewPosition").textContent = reviewIndex < 0 ? "" : (reviewIndex + 1) + " of " + reviewQueue.length + " to review";
    $("transactionReviewPrevious").disabled = reviewIndex <= 0;
    $("transactionReviewNext").disabled = reviewIndex < 0 || reviewIndex >= reviewQueue.length - 1;
  }
  $("transactionDialog").showModal();
}

function populateEditTransactionAccounts(t) {
  const active = state.accounts.filter(a => !a.archived);
  $("editTxSource").innerHTML = active.map(a => '<option value="' + escapeHtml(a.id) + '">' + escapeHtml(a.name) + " · " + escapeHtml(a.currency) + "</option>").join("");
  $("editTxDestination").innerHTML = active.map(a => '<option value="' + escapeHtml(a.id) + '">' + escapeHtml(a.name) + " · " + escapeHtml(a.currency) + "</option>").join("");
  $("editTxSource").value = t.sourceAccountId || "";
  $("editTxDestination").value = t.destinationAccountId || "";
}

function syncEditTransactionFields() {
  const type = $("editTxType").value;
  const movement = type === "transfer" || type === "withdrawal";
  $("editTxDestinationWrap").style.display = movement ? "grid" : "none";
  $("editTxReceivedWrap").style.display = movement ? "grid" : "none";
  $("editTxFxWrap").style.display = movement ? "grid" : "none";
}

function editTransaction(id) {
  const t = state.transactions.find(x => x.id === id);
  if (!t) return;
  $("editTxType").value = t.type;
  populateEditTransactionAccounts(t);
  $("editTxAmount").value = t.amount;
  $("editTxReceived").value = t.receivedAmount ?? "";
  $("editTxFxRate").value = t.fxRate ?? "";
  $("editTxDate").value = t.date;
  $("editTxCategory").value = t.category;
  $("editTxNote").value = t.note;
  $("editTxStatus").value = t.status;
  populateTransactionGoals("editTxGoals", t.linkedGoalIds || []);
  $("editTransactionDialog").dataset.transactionId = id;
  $("editTransactionDialog").dataset.originalCategory = t.category || "";
  syncEditTransactionFields();
  $("transactionDialog").close();
  $("editTransactionDialog").showModal();
}


function deleteTransaction(id) {
  const index = state.transactions.findIndex(x => x.id === id);
  if (index < 0) return;
  const t = state.transactions[index];
  if (!confirm("Delete this transaction? The account balance will be recalculated.")) return;
  if (t.external?.provider && t.external?.providerTransactionId) {
    const providerAccountId = t.external.providerAccountId || account(t.sourceAccountId)?.connection?.providerAccountId || null;
    state.deletedExternalTransactions = Array.isArray(state.deletedExternalTransactions) ? state.deletedExternalTransactions : [];
    const tombstone = { provider: t.external.provider, providerAccountId, providerTransactionId: String(t.external.providerTransactionId), localAccountId: t.sourceAccountId || null, deletedAt: new Date().toISOString() };
    const duplicate = state.deletedExternalTransactions.some(item => item.provider === tombstone.provider && item.providerAccountId === tombstone.providerAccountId && item.providerTransactionId === tombstone.providerTransactionId);
    if (!duplicate) state.deletedExternalTransactions.push(tombstone);
  }
  state.transactions.splice(index, 1);
  rebuildBalances();
  emitStateEvent("transaction:updated", { action: "deleted", transactionId: id });
  saveState();
  $("transactionDialog")?.close();
}

function parseStatementCsv(text) {
  const input = String(text || "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i], next = input[i + 1];
    if (ch === '"') {
      if (quoted && next === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (ch === "," && !quoted) {
      row.push(cell.trim()); cell = "";
    } else if ((ch === "\n" || ch === "\r") && !quoted) {
      if (ch === "\r" && next === "\n") i++;
      row.push(cell.trim()); cell = "";
      if (row.some(value => value !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell.trim());
    if (row.some(value => value !== "")) rows.push(row);
  }
  if (rows.length < 2) return { headers: [], rows: [] };
  const headers = rows[0].map((h, i) => String(h || "Column " + (i + 1)).trim());
  return { headers, rows: rows.slice(1).map(values => Object.fromEntries(headers.map((h, i) => [h, values[i] ?? ""]))) };
}

function statementColumn(headers, patterns) {
  return headers.find(h => patterns.some(pattern => pattern.test(String(h)))) || "";
}

function normalizeStatementDate(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const iso = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (iso) {
    const year=Number(iso[1]),month=Number(iso[2]),day=Number(iso[3]);
    const d=new Date(year,month-1,day);
    if(d.getFullYear()!==year||d.getMonth()!==month-1||d.getDate()!==day) return "";
    return year+"-"+String(month).padStart(2,"0")+"-"+String(day).padStart(2,"0");
  }
  const dmy = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (dmy) {
    let year = Number(dmy[3]); if (year < 100) year += 2000;
    const month=Number(dmy[2]),day=Number(dmy[1]);
    const d = new Date(year,month-1,day);
    if(d.getFullYear()!==year||d.getMonth()!==month-1||d.getDate()!==day) return "";
    return year+"-"+String(month).padStart(2,"0")+"-"+String(day).padStart(2,"0");
  }
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString().slice(0,10);
}

function parseStatementAmount(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const negative = /^-/.test(raw) || /^\(.*\)$/.test(raw);
  const cleaned = raw.replace(/[₦$£€NGNUSDGBP,\s]/gi, "").replace(/[()]/g, "");
  const number = Number(cleaned);
  return Number.isFinite(number) && number !== 0 ? Math.abs(number) * (negative ? -1 : 1) : null;
}

function statementHeaderOptions(headers, selected, emptyLabel) {
  return '<option value="">' + escapeHtml(emptyLabel) + '</option>' +
    headers.map(h => '<option value="' + escapeHtml(h) + '" ' + (h === selected ? "selected" : "") + '>' + escapeHtml(h) + '</option>').join("");
}

function previewStatementImport(text, accountId, mapping = {}) {
  const parsed = parseStatementCsv(text);
  if (!parsed.rows.length) throw new Error("The CSV needs a header row and at least one transaction.");
  const headers = parsed.headers;
  const dateCol = mapping.date || statementColumn(headers, [/^date$/i, /transaction.*date/i, /posting.*date/i, /value.*date/i]);
  const descCol = mapping.description || statementColumn(headers, [/description/i, /narration/i, /details/i, /memo/i, /particular/i]);
  const refCol = mapping.reference || statementColumn(headers, [/reference/i, /ref\.?\s*(no|number)?$/i, /transaction.*id/i]);
  const amountCol = mapping.amount || statementColumn(headers, [/^amount$/i, /transaction.*amount/i, /value/i]);
  const debitCol = mapping.debit || statementColumn(headers, [/debit/i, /withdrawal/i, /paid.*out/i]);
  const creditCol = mapping.credit || statementColumn(headers, [/credit/i, /deposit/i, /paid.*in/i]);
  if (!dateCol || (!amountCol && !debitCol && !creditCol)) throw new Error("Map a Date and either Amount or Debit/Credit before previewing.");
  if (amountCol && (debitCol || creditCol)) {
    // A signed Amount column takes precedence; Debit/Credit are ignored.
  }
  const accountTarget = account(accountId);
  if (!accountTarget) throw new Error("Choose an account for this statement first.");
  const rows = parsed.rows.map((row, index) => {
    const rawAmount = amountCol ? parseStatementAmount(row[amountCol]) : null;
    const debit = debitCol ? parseStatementAmount(row[debitCol]) : null;
    const credit = creditCol ? parseStatementAmount(row[creditCol]) : null;
    let signed = rawAmount;
    if (signed == null) {
      const out = debit == null ? 0 : Math.abs(debit);
      const incoming = credit == null ? 0 : Math.abs(credit);
      signed = incoming - out;
    }
    const date = normalizeStatementDate(row[dateCol]);
    const description = descCol ? String(row[descCol] || "").trim() : "";
    const reference = refCol ? String(row[refCol] || "").trim() : "";
    if (!date && !signed) return { rowNumber:index+2, invalid:true, reason:"Missing date and amount", description };
    if (!date) return { rowNumber:index+2, invalid:true, reason:"Invalid date", description };
    if (!signed) return { rowNumber:index+2, invalid:true, reason:"Missing or zero amount", description };
    const suggestion = suggestTransactionCategory({ description, reference });
    return {
      rowNumber: index + 2,
      date,
      description,
      reference,
      signedAmount: signed,
      type: signed > 0 ? "income" : "expense",
      currency: accountTarget.currency,
      accountId: accountTarget.id,
      suggestedCategory: suggestion?.category || null,
      categoryConfidence: suggestion?.confidence ?? null,
      categoryReason: suggestion?.reason || ""
    };
  });
  return { headers, rows, account: accountTarget, mapping: { date:dateCol, description:descCol, reference:refCol, amount:amountCol, debit:debitCol, credit:creditCol } };
}

function previewStatementImportObjects(parsed, accountId, mapping = {}) {
  const headers = parsed.headers;
  const dateCol = mapping.date || statementColumn(headers, [/^date$/i, /transaction.*date/i, /posting.*date/i, /value.*date/i]);
  const descCol = mapping.description || statementColumn(headers, [/description/i, /narration/i, /details/i, /memo/i, /particular/i]);
  const refCol = mapping.reference || statementColumn(headers, [/reference/i, /ref\\.?\s*(no|number)?$/i, /transaction.*id/i]);
  const amountCol = mapping.amount || statementColumn(headers, [/^amount$/i, /transaction.*amount/i, /value/i]);
  const debitCol = mapping.debit || statementColumn(headers, [/debit/i, /withdrawal/i, /paid.*out/i]);
  const creditCol = mapping.credit || statementColumn(headers, [/credit/i, /deposit/i, /paid.*in/i]);
  if (!dateCol || (!amountCol && !debitCol && !creditCol)) throw new Error("Map a Date and either Amount or Debit/Credit before previewing.");
  const accountTarget = account(accountId);
  if (!accountTarget) throw new Error("Choose an account for this statement first.");
  const rows = parsed.rows.map((row, index) => {
    const rawAmount = amountCol ? parseStatementAmount(row[amountCol]) : null;
    const debit = debitCol ? parseStatementAmount(row[debitCol]) : null;
    const credit = creditCol ? parseStatementAmount(row[creditCol]) : null;
    let signed = rawAmount;
    if (signed == null) signed = (credit == null ? 0 : Math.abs(credit)) - (debit == null ? 0 : Math.abs(debit));
    const date = normalizeStatementDate(row[dateCol]);
    const description = descCol ? String(row[descCol] || "").trim() : "";
    const reference = refCol ? String(row[refCol] || "").trim() : "";
    if (!date) return {rowNumber:index+2, invalid:true, reason:"Invalid date", description};
    if (!signed) return {rowNumber:index+2, invalid:true, reason:"Missing or zero amount", description};
    const suggestion = suggestTransactionCategory({ description, reference });
    const handling = suggestTransactionHandling({ accountId: accountTarget.id, description, reference, signedAmount: signed });
    const pair = findTransferCounterpart({ id: "preview-" + index, type: signed > 0 ? "income" : "expense", sourceAccountId: accountTarget.id, amount: Math.abs(signed), currency: accountTarget.currency, date, description, reference, external: { provider: "statement_import" } });
    return {rowNumber:index+2,date,description,reference,signedAmount:signed,type:signed>0?"income":"expense",currency:accountTarget.currency,accountId:accountTarget.id,suggestedCategory:suggestion?.category||null,categoryConfidence:suggestion?.confidence??null,categoryReason:suggestion?.reason||"",suggestedType:handling?.type||null,suggestedSourceAccountId:handling?.suggestedSourceAccountId||null,suggestedDestinationAccountId:handling?.destinationAccountId||null,handlingConfidence:handling?.confidence??null,handlingReason:handling?.reason||"",suggestedPairTransactionId:pair?.transactionId||null,suggestedPairCandidates:pair?.candidates?.map(candidate=>candidate.transactionId)||[],suggestedPairCandidateMeta:Object.fromEntries((pair?.candidates||[]).map(candidate=>[candidate.transactionId,{confidence:candidate.confidence,reason:candidate.reason}])),suggestedPairConfidence:pair?.confidence??null,suggestedPairReason:pair?.reason||""};
  });
  const analyzedRows = rows.filter(row => !row.invalid);
  const previewFingerprint = row => [row.accountId,row.date,row.signedAmount.toFixed(2),row.description.toLowerCase().replace(/\s+/g," ").trim(),row.reference.toLowerCase().trim()].join("|");
  const duplicateRows = analyzedRows.filter(row => state.transactions.some(t => (t.external?.provider === "statement_import" || t.external?.provider === "statement_csv") && t.external.providerTransactionId === previewFingerprint(row)));
  const duplicateFingerprints = new Set(duplicateRows.map(previewFingerprint));
  analyzedRows.forEach(row => { row.isDuplicate = duplicateFingerprints.has(previewFingerprint(row)); });
  const transferRows = analyzedRows.filter(row => row.suggestedType === "transfer");
  const ambiguousTransferRows = transferRows.filter(row => (row.suggestedPairCandidates?.length > 1) || (!row.suggestedPairTransactionId && row.suggestedType === "transfer"));
  return {headers,rows,account:accountTarget,mapping:{date:dateCol,description:descCol,reference:refCol,amount:amountCol,debit:debitCol,credit:creditCol},stats:{valid:analyzedRows.length,invalid:rows.length-analyzedRows.length,duplicates:duplicateRows.length,likelyTransfers:transferRows.length,ambiguousTransfers:ambiguousTransferRows.length}};
}

function refreshTransferPairSuggestions() {
  const reviewRows = state.transactions.filter(tx =>
    tx.status === "needs_review" &&
    (tx.type === "income" || tx.type === "expense") &&
    !tx.pairedTransactionId
  );
  let changed = 0;
  for (const tx of reviewRows) {
    const pair = findTransferCounterpart({
      id: tx.id,
      type: tx.type,
      sourceAccountId: tx.sourceAccountId,
      amount: Math.abs(Number(tx.amount) || 0),
      currency: tx.currency,
      date: tx.date,
      description: tx.description,
      note: tx.note,
      reference: tx.reference,
      external: tx.external
    });
    const nextId = pair?.transactionId || null;
    const nextCandidates = pair?.candidates?.map(candidate => candidate.transactionId) || [];
    const nextMeta = Object.fromEntries((pair?.candidates || []).map(candidate => [
      candidate.transactionId,
      { confidence: candidate.confidence, reason: candidate.reason, reconciliation: candidate.reconciliation || null }
    ]));
    const nextConfidence = pair?.confidence ?? null;
    const nextReason = pair?.reason || "";
    if (
      tx.suggestedPairTransactionId !== nextId ||
      JSON.stringify(tx.suggestedPairCandidates || []) !== JSON.stringify(nextCandidates) ||
      JSON.stringify(tx.suggestedPairCandidateMeta || {}) !== JSON.stringify(nextMeta) ||
      tx.suggestedPairConfidence !== nextConfidence ||
      tx.suggestedPairReason !== nextReason
    ) {
      tx.suggestedPairTransactionId = nextId;
      tx.suggestedPairCandidates = nextCandidates;
      tx.suggestedPairCandidateMeta = nextMeta;
      tx.suggestedPairConfidence = nextConfidence;
      tx.suggestedPairReason = nextReason;
      changed++;
    }
  }
  return changed;
}

function normalizeStatementFingerprintText(value) {
  return String(value || "").normalize("NFKC").toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function findPossibleStatementDuplicate(row) {
  const description = normalizeStatementFingerprintText(row.description);
  if (description.length < 8) return null;
  return state.transactions.find(t => {
    if (t.status === "superseded" || t.type !== row.type || t.date !== row.date || t.sourceAccountId !== row.accountId) return false;
    if (t.currency !== row.currency || Math.abs(Number(t.amount) - Math.abs(row.signedAmount)) > 0.009) return false;
    const existingDescription = normalizeStatementFingerprintText(t.description || t.note);
    return existingDescription.length >= 8 &&
      (existingDescription === description ||
       (Math.min(existingDescription.length, description.length) >= 12 &&
        (existingDescription.includes(description) || description.includes(existingDescription))));
  }) || null;
}

function importStatementRows(rows) {
  let imported = 0, duplicates = 0, invalid = 0;
  for (const row of rows) {
    if (row.invalid) { invalid++; continue; }
    const legacyFingerprint = [row.accountId, row.date, row.signedAmount.toFixed(2), row.description.toLowerCase().replace(/\s+/g," ").trim(), row.reference.toLowerCase().trim()].join("|");
    const fingerprint = [row.accountId, row.date, row.signedAmount.toFixed(2), normalizeStatementFingerprintText(row.description), normalizeStatementFingerprintText(row.reference)].join("|");
    const existing = state.transactions.find(t =>
      (t.external?.provider === "statement_import" || t.external?.provider === "statement_csv") &&
      (t.external.providerTransactionId === fingerprint || t.external.providerTransactionId === legacyFingerprint)
    );
    if (existing) {
      existing.external.lastSeenAt = new Date().toISOString();
      duplicates++;
      continue;
    }
    const possibleDuplicate = findPossibleStatementDuplicate(row);
    const importResult = importTransaction({
      type: row.type,
      sourceAccountId: row.accountId,
      amount: Math.abs(row.signedAmount),
      signedAmount: row.signedAmount,
      currency: row.currency,
      suggestedType: row.suggestedType,
      suggestedSourceAccountId: row.suggestedSourceAccountId,
      suggestedDestinationAccountId: row.suggestedDestinationAccountId,
      suggestedPairTransactionId: row.suggestedPairTransactionId,
      suggestedPairCandidates: row.suggestedPairCandidates,
      suggestedPairCandidateMeta: row.suggestedPairCandidateMeta,
      suggestedPairConfidence: row.suggestedPairConfidence,
      suggestedPairReason: row.suggestedPairReason,
      handlingConfidence: row.handlingConfidence,
      handlingReason: row.handlingReason,
      category: row.type === "income" ? "Imported income" : "Other",
      description: row.description,
      reference: row.reference,
      note: row.description || "Imported from bank statement",
      date: row.date,
      external: { provider: "statement_import", providerTransactionId: fingerprint }
    });
    if (possibleDuplicate && importResult.transaction) {
      importResult.transaction.potentialDuplicateOf = possibleDuplicate.id;
      importResult.transaction.potentialDuplicateStatus = "needs_review";
    }
    imported++;
  }
  refreshTransferPairSuggestions();
  rebuildBalances();
  saveState();
  return { imported, duplicates, invalid };
}

function parseMoneyText(text) {
  const raw = String(text || "").replace(/\s+/g, " ").trim();
  const currencyMatch = raw.match(/(?:NGN|N|₦|USD|US\$|\$|GBP|£|EUR|€)\s*([0-9][0-9,]*(?:\.[0-9]+)?)/i)
    || raw.match(/([0-9][0-9,]*(?:\.[0-9]+)?)\s*(?:NGN|Naira|USD|GBP|EUR)/i);
  if (!currencyMatch) return null;
  const amount = Number(String(currencyMatch[1]).replace(/,/g, ""));
  if (!(amount > 0)) return null;
  const upper = raw.toUpperCase();
  let currency = "NGN";
  if (/USD|US\$|\$/.test(upper)) currency = "USD";
  else if (/GBP|£/.test(upper)) currency = "GBP";
  else if (/EUR|€/.test(upper)) currency = "EUR";
  let type = /SALARY|PAYROLL|WAGE|CREDITED|CR\b/i.test(raw) ? "income" : "expense";
  let category = "Other";
  const categories = [
    ["TRANSFER", "Transfer"], ["AIRTIME|DATA|MTN|GLO|AIRTEL|9MOBILE", "Bills & telecom"],
    ["FUEL|PETROL|DIESEL|TOTAL|OANDO", "Transport"], ["UBER|BOLT|RIDE", "Transport"],
    ["SHOP|STORE|MART|SUPERMARKET|GROCERY", "Shopping"], ["RESTAURANT|FOOD|CHICKEN|PIZZA|EAT", "Food"],
    ["SALARY|PAYROLL|WAGE", "Income"], ["ATM|CASH WITHDRAWAL", "Cash withdrawal"]
  ];
  for (const [pattern, label] of categories) if (new RegExp(pattern, "i").test(raw)) { category = label; break; }
  if (category === "Transfer") type = "transfer";
  if (category === "Income") type = "income";
  const dateMatch = raw.match(/\b(20\d{2}[-/]\d{1,2}[-/]\d{1,2})\b/);
  return { amount, currency, category, type, date: dateMatch ? dateMatch[1].replace(/\//g, "-") : today(), raw };
}

function parseClipboardText() {
  const text = $("smartTextInput")?.value || "";
  const parsed = parseMoneyText(text);
  if (!parsed) return alert("I couldn't find a clear amount in that text.");
  $("smartAmount").textContent = money(parsed.amount, parsed.currency);
  $("smartCategory").textContent = parsed.category;
  $("smartDate").textContent = parsed.date;
  $("smartApprove").textContent = parsed.type === "income" ? "Approve & add" : parsed.type === "transfer" ? "Review transfer" : "Approve & log expense";
  $("smartResult").hidden = false;
  $("smartApprove").dataset.amount = parsed.amount;
  $("smartApprove").dataset.currency = parsed.currency;
  $("smartApprove").dataset.category = parsed.category;
  $("smartApprove").dataset.type = parsed.type;
  $("smartApprove").dataset.date = parsed.date;
}

function contextScopedAccountIds(context=getAppContext()) {
  return new Set(contextAccountIds(context));
}

function contextTransactions(context=getAppContext()) {
  const engine=window.OmniPocketEngine;
  return engine?.relatedTransactions ? engine.relatedTransactions(state,context) : state.transactions;
}

function renderNetWorthTrend() {
  const el=$("netWorthTrend"); if(!el) return;
  const context=getAppContext();
  const scoped=contextTransactions(context);
  const relevantIds=contextScopedAccountIds(context);
  const snapshots=OmniPocketEngine.historicalNetWorth(state,90);
  let rows=snapshots;
  if(context.scope==="account"&&context.accountId){
    const a=account(context.accountId);
    if(a){
      let running=Number(a.openingBalance)||0;
      const tx=state.transactions.filter(t=>t.sourceAccountId===a.id||t.destinationAccountId===a.id).sort((x,y)=>String(x.date).localeCompare(String(y.date)));
      const byDate=new Map();
      for(const t of tx){
        if(t.type==="income" || (t.type==="transfer"&&t.destinationAccountId===a.id)) running+=Number(t.receivedAmount??t.amount)||0;
        else if(t.type==="expense" || t.type==="withdrawal" || (t.type==="transfer"&&t.sourceAccountId===a.id)) running-=Number(t.amount)||0;
        else if(t.type==="adjustment") running+=adjustmentDelta(t);
        byDate.set(t.date,running);
      }
      rows=[...byDate.entries()].map(([date,value])=>({date,value}));
    }
  } else if(context.scope==="goal"&&context.goalId){
    const g=state.goals.find(x=>x.id===context.goalId);
    if(g) rows=OmniPocketEngine.goalContributionHistory(state,g).map(x=>({date:x.date,value:x.value}));
  } else if(context.scope==="transaction"&&context.transactionId){
    const t=state.transactions.find(x=>x.id===context.transactionId);
    rows=t?[{date:t.date,value:convert(t.receivedAmount??t.amount,t.receivedCurrency||t.currency,state.settings.baseCurrency)}]:[];
  }
  if(rows.length<2){el.innerHTML='<div class="empty-state">'+escapeHtml(context.scope==="global"?"Log transactions across different days to build your wealth trend.":"Not enough history in this context to draw a trend yet.")+'</div>';return;}
  const fxNeutralTrend=context.scope==="global"&&rows.every(row=>row.valuationBasis==="current_rates");
  const unique=rows.reduce((acc,p)=>{const last=acc[acc.length-1];if(last&&last.date===p.date)last.value=p.value;else acc.push({date:p.date,value:p.value});return acc;},[]).slice(-30);
  const width=720,height=240,pad=28,values=unique.map(p=>p.value),min=Math.min(...values,0),max=Math.max(...values,1),range=max-min||1;
  const coords=unique.map((p,i)=>[unique.length===1?width/2:pad+i*(width-pad*2)/(unique.length-1),height-pad-(p.value-min)/range*(height-pad*2)]);
  const path=coords.map((p,i)=>(i?"L":"M")+p[0].toFixed(1)+" "+p[1].toFixed(1)).join(" ");
  const scopeLabel=context.scope==="global"?"Global wealth":context.scope==="account"?(account(context.accountId)?.name||"Account")+" balance":context.scope==="goal"?(state.goals.find(g=>g.id===context.goalId)?.name||"Goal")+" contributions":transactionLabel(state.transactions.find(t=>t.id===context.transactionId)||{type:"activity"});
  const movement=context.scope==="global"?OmniPocketEngine.wealthMovementBreakdown(state,unique[0].date,unique[unique.length-1].date):null;
  const movementMoney=value=>state.settings.privacyHidden?"••••••":money(value);
  const movementHtml=movement?'<div class="trend-attribution"><div class="muted context-value-label">Movement breakdown · '+escapeHtml(unique[0].date)+' to '+escapeHtml(unique[unique.length-1].date)+'</div><div class="trend-meta"><span>Income '+escapeHtml(movementMoney(movement.income))+'</span><span>Expenses '+escapeHtml(movementMoney(movement.expenses))+'</span><span>Withdrawals '+escapeHtml(movementMoney(movement.withdrawals))+'</span><span>Net cash flow '+escapeHtml(movementMoney(movement.netCashFlow))+'</span></div><div class="trend-meta"><span>Adjustments '+escapeHtml(movementMoney(movement.adjustments))+'</span><span>Internal transfer valuation difference '+escapeHtml(movementMoney(movement.internalTransferDifference))+'</span></div></div>':'';
  el.innerHTML='<div class="muted context-value-label">'+escapeHtml(scopeLabel)+'</div>'+(fxNeutralTrend?'<div class="muted context-value-label">Historical balances revalued at current FX rates · isolates balance changes from FX movements</div>':'')+'<svg viewBox="0 '+width+" "+height+'" role="img" aria-label="'+escapeHtml(scopeLabel)+' trend"><path class="trend-line" d="'+path+'"></path>'+coords.map(p=>'<circle class="trend-dot" cx="'+p[0]+'" cy="'+p[1]+'" r="3"></circle>').join("")+'</svg><div class="trend-meta"><span>'+escapeHtml(unique[0].date)+'</span><strong>'+escapeHtml(state.settings.privacyHidden?"••••••":money(unique[unique.length-1].value))+'</strong><span>'+escapeHtml(unique[unique.length-1].date)+'</span></div>'+movementHtml;
}

function spendingSummary(days=30,context=getAppContext()) {
  const base=OmniPocketEngine.spendingSummary(state,days);
  if(context.scope==="global") return base;
  const cutoff=new Date(); cutoff.setDate(cutoff.getDate()-days);
  const tx=contextTransactions(context).filter(t=>t.status!=="needs_review" && new Date(t.date+"T23:59:59")>=cutoff);
  const totals={}; let total=0, income=0;
  for(const t of tx){
    const value=convert(t.receivedAmount??t.amount,t.receivedCurrency||t.currency,state.settings.baseCurrency,t.fxRate);
    if(t.type==="expense" || t.type==="withdrawal"){ total+=value; const key=t.category||"Other"; totals[key]=(totals[key]||0)+value; }
    if(t.type==="income") income+=value;
  }
  return {total,totals,income};
}

function financialInsights() {
  const summary = spendingSummary(30, getAppContext());
  const insights = [];
  const reviewCount = state.transactions.filter(t => t.status === "needs_review").length;
  if (!state.accounts.some(a => !a.archived)) insights.push("Add your first account to start building your wealth graph.");
  if (reviewCount) insights.push(reviewCount + " item" + (reviewCount === 1 ? "" : "s") + " still need review.");
  if (summary.total > 0) insights.push(money(summary.total) + " spent across recorded expenses in the last 30 days.");
  if (summary.income > 0 && summary.total > summary.income) insights.push("Recorded spending is above recorded income for the last 30 days.");
  else if (summary.income > 0) insights.push("Recorded income is above recorded spending for the last 30 days.");
  for (const g of state.goals.filter(g => g.status === "active")) {
    const p = goalProgress(g);
    if (g.deadline && p.current < g.target) {
      const days = Math.max(0, Math.ceil((new Date(g.deadline) - new Date(today())) / 86400000));
      if (days > 0) insights.push(g.name + " needs about " + money((g.target - p.current) / days, g.currency) + " per day to reach its target.");
    }
  }
  if (!insights.length) insights.push("Your financial graph is ready. Add activity to unlock more local insights.");
  return insights.slice(0, 4);
}

function renderIntelligence() {
  const insightsEl = $("insightContent");
  if (insightsEl) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const signals = [];
    if (window.OmniPocketEngine?.unusualSpending) {
      OmniPocketEngine.unusualSpending(state, today).forEach(alert => {
        const amount = state.settings.privacyHidden ? "••••" : money(alert.amount, alert.currency);
        signals.push({
          priority: 0,
          type: "REVIEW",
          title: alert.note || alert.category,
          detail: amount + " · " + alert.multiple.toFixed(1) + "× your typical " + alert.category + " expense",
          action: "Check the transaction details and confirm the amount and category."
        });
      });
    }
    if (window.OmniPocketEngine?.recurringExpenses) {
      OmniPocketEngine.recurringExpenses(state, today).forEach(pattern => {
        const next = new Date(pattern.nextDate + "T12:00:00");
        const days = Math.round((next - today) / OmniPocketEngine.DAY);
        const amount = state.settings.privacyHidden ? "••••" : money(pattern.averageAmount, pattern.currency);
        signals.push({
          priority: days <= 7 ? 1 : 2,
          days,
          type: "UPCOMING",
          title: pattern.label,
          detail: amount + " · " + pattern.cadence + " · estimated " + next.toLocaleDateString(undefined, { day: "numeric", month: "short" }),
          action: "Check whether this payment is still expected; this is a pattern, not a scheduled bill."
        });
      });
    }
    signals.sort((a, b) => a.priority - b.priority || (a.days ?? 0) - (b.days ?? 0));
    const generated = signals.slice(0, 4).map(signal =>
      '<div class="financial-signal"><div class="financial-signal-top"><span class="financial-signal-type">' + escapeHtml(signal.type) + '</span><strong>' + escapeHtml(signal.title) + '</strong></div><div class="financial-signal-detail">' + escapeHtml(signal.detail) + '</div><p>' + escapeHtml(signal.action) + '</p></div>'
    );
    const baseline = financialInsights().slice(0, Math.max(0, 4 - generated.length)).map(value =>
      '<div class="insight-row"><span class="node">✦</span><div>' + escapeHtml(value) + '</div></div>'
    );
    insightsEl.innerHTML = generated.concat(baseline).join("") || '<div class="empty-state">Your financial signals will appear as OmniPocket learns from recorded activity.</div>';
  }
  const spendingEl = $("spendingContent");
  if (spendingEl) {
    const summary = spendingSummary(30, getAppContext());
    const rows = Object.entries(summary.totals).sort((a, b) => b[1] - a[1]).slice(0, 5);
    spendingEl.innerHTML = rows.length ? rows.map(([label, value]) => {
      const pct = summary.total ? Math.round(value / summary.total * 100) : 0;
      return '<div class="metric-row"><div class="metric-row-head"><strong>' + escapeHtml(label) + '</strong><span>' + escapeHtml(money(value)) + '</span></div><div class="metric-track"><div class="metric-fill" style="width:' + pct + '%"></div></div></div>';
    }).join("") : '<div class="empty-state">Record expenses to see your spending mix.</div>';
  }

  const forecastEl = $("cashFlowForecastContent");
  if (forecastEl && window.OmniPocketEngine?.monthEndForecast) {
    const forecast = OmniPocketEngine.monthEndForecast(state, new Date());
    const hidden = state.settings.privacyHidden;
    const display = value => hidden ? "••••" : money(value, forecast.currency);
    forecastEl.innerHTML =
      '<div class="forecast-primary"><span class="muted">Estimated balance · ' + escapeHtml(new Date(forecast.monthEndDate + "T12:00:00").toLocaleDateString(undefined, { day: "numeric", month: "long" })) + '</span><strong>' + escapeHtml(display(forecast.projectedBalance)) + '</strong><small>' + escapeHtml((forecast.projectedNet >= 0 ? "+" : "−") + display(Math.abs(forecast.projectedNet)) + " projected net change") + '</small></div>' +
      '<div class="forecast-breakdown"><div><span>Current balance</span><strong>' + escapeHtml(display(forecast.currentBalance)) + '</strong></div><div><span>Income left to month-end</span><strong>' + escapeHtml(display(forecast.projectedIncome)) + '</strong></div><div><span>Spending left to month-end</span><strong>' + escapeHtml(display(forecast.projectedExpenses)) + '</strong></div></div>' +
      '<div class="forecast-confidence"><span>Confidence: ' + escapeHtml(forecast.confidence) + '</span><small>' + escapeHtml(forecast.sampleTransactions + " transactions across " + forecast.activeDays + " active days · " + forecast.daysElapsed + " days observed") + '</small></div>';
  }

  const runwayEl = $("financialRunwayContent");
  if (runwayEl && window.OmniPocketEngine?.financialRunway) {
    const runway = OmniPocketEngine.financialRunway(state, new Date(), 90);
    const hidden = state.settings.privacyHidden;
    const display = value => hidden ? "••••" : money(value, runway.currency);
    const days = value => value == null ? "—" : Math.floor(value).toLocaleString() + " days";
    runwayEl.innerHTML =
      '<div class="runway-primary"><span>Estimated spending runway</span><strong>' + escapeHtml(days(runway.totalRunwayDays)) + '</strong><small>' + escapeHtml(display(runway.availableBalance)) + ' available · ' + escapeHtml(runway.confidence + " confidence") + '</small></div>' +
      '<div class="runway-breakdown"><div><span>Essential pace</span><strong>' + escapeHtml(display(runway.dailyEssential)) + '<small>/ day</small></strong></div><div><span>Other spending</span><strong>' + escapeHtml(display(runway.dailyDiscretionary + runway.dailyUnclassified)) + '<small>/ day</small></strong></div><div><span>Essentials only</span><strong>' + escapeHtml(days(runway.essentialOnlyRunwayDays)) + '</strong></div></div>' +
      '<p class="runway-meta">' + escapeHtml(runway.sampleTransactions + " expenses across " + runway.activeDays + " active days · " + runway.lookbackDays + "-day history") + '</p>';
  }

  const unusualEl = $("unusualSpendingContent");
  if (unusualEl && window.OmniPocketEngine?.unusualSpending) {
    const alerts = OmniPocketEngine.unusualSpending(state, new Date()).slice(0, 5);
    unusualEl.innerHTML = alerts.length ? alerts.map(alert => {
      const accountName = account(alert.accountId)?.name || "Account unavailable";
      const amount = state.settings.privacyHidden ? "••••" : money(alert.amount, alert.currency);
      const typical = state.settings.privacyHidden ? "••••" : money(alert.typicalAmount, alert.currency);
      return '<div class="unusual-spending-row"><div class="unusual-spending-main"><strong>' + escapeHtml(alert.note || alert.category) + '</strong><small>' + escapeHtml(alert.category + " · " + accountName + " · " + alert.baselineCount + " previous expenses") + '</small></div><div class="unusual-spending-side"><strong>' + escapeHtml(amount) + '</strong><small>' + escapeHtml(alert.multiple.toFixed(1) + "× usual · typical " + typical) + '</small></div></div>';
    }).join("") : '<div class="empty-state">Nothing stands out. OmniPocket needs at least four comparable past expenses before flagging an unusually large one.</div>';
  }

  const recurringEl = $("upcomingPaymentsContent");
  if (recurringEl && window.OmniPocketEngine?.recurringExpenses) {
    const patterns = OmniPocketEngine.recurringExpenses(state, new Date()).slice(0, 6);
    recurringEl.innerHTML = patterns.length ? patterns.map(pattern => {
      const accountName = account(pattern.accountId)?.name || "Account unavailable";
      const amount = state.settings.privacyHidden ? "••••" : money(pattern.averageAmount, pattern.currency);
      const dateLabel = new Date(pattern.nextDate + "T12:00:00").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
      return '<div class="upcoming-payment-row"><div class="upcoming-payment-main"><strong>' + escapeHtml(pattern.label) + '</strong><small>' + escapeHtml(pattern.cadence + " · " + accountName + " · " + pattern.occurrences + " observations") + '</small></div><div class="upcoming-payment-side"><strong>' + escapeHtml(amount) + '</strong><small>Est. ' + escapeHtml(dateLabel) + '</small></div></div>';
    }).join("") : '<div class="empty-state">No reliable recurring patterns yet. OmniPocket needs at least three consistent payments before estimating one.</div>';
  }
}

function renderDashboard() {
  const root=$("dashboardGalaxy");
  if(!root) return;
  const widgets={
    networth:$("widgetNetWorth"), trend:$("widgetTrend"), goals:$("widgetGoals"), accounts:$("widgetAccounts"),
    activity:$("widgetActivity"), quick:$("widgetQuick"), fx:$("widgetFx"), relations:$("widgetRelations"), insights:$("widgetInsights"), spending:$("widgetSpending"), upcoming:$("widgetUpcomingPayments"), unusual:$("widgetUnusualSpending"), forecast:$("widgetCashFlowForecast"), runway:$("widgetFinancialRunway")
  };
  const defaultOrder=["networth","trend","goals","accounts","activity","quick","fx","relations","insights","spending","upcoming","unusual","forecast","runway"];
  const order=[...(state.settings.dashboard.order || [])];
  defaultOrder.forEach(id=>{ if(!order.includes(id)) order.push(id); });
  root.innerHTML="";
  order.filter(id=>widgets[id] && !(state.settings.dashboard.hidden||[]).includes(id)).forEach(id=>{ const widget=widgets[id]; widget.draggable=true; widget.dataset.widgetId=id; root.appendChild(widget); });
  const galaxyNetWorth=$("galaxyNetWorth"); if(galaxyNetWorth) galaxyNetWorth.textContent=state.settings.privacyHidden ? "•••••••" : money(netWorth());
  renderNetWorthTrend();
  renderIntelligence();
  renderContextBar();
  renderDashboardContextWidgets();
  const count=$("reviewCount"); if(count) count.textContent=state.transactions.filter(t=>t.status==="needs_review").length+" review";
  const fxStatus=$("fxCacheStatus");
  if(fxStatus) {
    const freshness = OmniPocketEngine.fxFreshness(state);
    const coverage = OmniPocketEngine.valuationCoverage(state);
    const updated = freshness.updatedAt ? new Date(freshness.updatedAt).toLocaleString() : null;
    const labels = {
      current: "Live rates · Updated "+updated,
      aging: "Cached rates · Last updated "+updated,
      stale: "Stale rates · Last updated "+updated,
      bundled: "Bundled estimates · Not live",
      clock_skew: "Rate timestamp is ahead of this device clock",
      unknown: "Rate update time unavailable"
    };
    let status = labels[freshness.status] || labels.unknown;
    if(!coverage.complete) status += " · "+coverage.unvaluedCount+" account currency "+(coverage.unvaluedCount===1?"is":"are")+" not valued";
    fxStatus.textContent = status;
  }
}

function integrationSettings() {
  const settings = state.settings.integrations || {};
  return {
    supabaseUrl: OMNIPOCKET_SUPABASE_URL,
    monoPublicKey: String(settings.monoPublicKey || localStorage.getItem("omnipocket.monoPublicKey") || "")
  };
}

function configureBankIntegration() {
  const current = integrationSettings();
  const supabaseUrl = OMNIPOCKET_SUPABASE_URL;
  const monoPublicKey = prompt("Mono public key (test_pk_... for sandbox or live_pk_... for production):", current.monoPublicKey);
  if (!monoPublicKey) return null;
  state.settings.integrations = { supabaseUrl: supabaseUrl.trim().replace(/\/$/, ""), monoPublicKey: monoPublicKey.trim() };
  localStorage.setItem("omnipocket.supabaseUrl", state.settings.integrations.supabaseUrl);
  localStorage.setItem("omnipocket.monoPublicKey", state.settings.integrations.monoPublicKey);
  saveState();
  return integrationSettings();
}


async function handleMonoLinkReturn(){
  const reference=localStorage.getItem("omnipocket.monoPendingRef");
  if(!reference)return false;

  const accountName=localStorage.getItem("omnipocket.monoPendingAccountName")||"Connected bank";
  const pendingAccountId=localStorage.getItem("omnipocket.monoPendingAccountId")||null;
  const maxAttempts=15;
  let lastSession=null;

  try{
    for(let attempt=0;attempt<maxAttempts;attempt++){
      const result=await supabaseFunction("mono-connect-link",{action:"status",reference});
      lastSession=result?.session||null;

      if(result?.connection?.mono_account_id){
        const connection=result.connection;
        const monoAccountId=String(connection.mono_account_id);
        const clientAccountId=connection.client_account_id||pendingAccountId||null;
        const local=clientAccountId?account(clientAccountId):null;
        if(local){
          local.connection={...(local.connection||{}),provider:"mono",providerAccountId:monoAccountId,serverConnectionId:connection.id,status:"connected",syncStatus:"syncing",lastSyncError:""};
          saveState();
        }
        await syncMonoAccount(monoAccountId,accountName,clientAccountId);
        localStorage.removeItem("omnipocket.monoPendingRef");
        localStorage.removeItem("omnipocket.monoPendingAccountName");
        localStorage.removeItem("omnipocket.monoPendingAccountId");
        const cleanUrl=location.origin+location.pathname;
        window.history.replaceState({},document.title,cleanUrl);
        alert("Bank connected. Balance and transactions have been imported.");
        return true;
      }

      if(lastSession?.status==="failed"||lastSession?.status==="expired"){
        throw new Error(lastSession.error_message||"Mono could not complete the bank connection.");
      }

      await new Promise(resolve=>setTimeout(resolve,2000));
    }

    throw new Error("The bank link is still being processed. OmniPocket will finish the connection when Mono sends the account confirmation.");
  }catch(error){
    console.error("Mono Connect Link return handling failed",error);
    const local=pendingAccountId?account(pendingAccountId):null;
    if(local?.connection?.provider==="mono"){
      local.connection.status="disconnected";
      local.connection.syncStatus="error";
      local.connection.lastSyncError=error.message||"Bank reconnection failed";
      saveState();
    }
    if(lastSession?.status==="failed"||lastSession?.status==="expired"){
      localStorage.removeItem("omnipocket.monoPendingRef");
      localStorage.removeItem("omnipocket.monoPendingAccountName");
      localStorage.removeItem("omnipocket.monoPendingAccountId");
    }
    alert(error.message||"Bank connection is still processing.");
    return false;
  }
}

async function refreshFxRates() {
  if (state.settings.mode === "offline") return alert("Offline mode keeps the last cached FX matrix.");
  const base=state.settings.baseCurrency;
  try {
    const integration = integrationSettings();
    const fxUrl = integration.supabaseUrl
      ? integration.supabaseUrl + "/functions/v1/fx-rates?base=" + encodeURIComponent(base)
      : "https://open.er-api.com/v6/latest/" + encodeURIComponent(base);
    const response=await fetch(fxUrl, {cache:"no-store"});
    if(!response.ok) throw new Error("FX service unavailable");
    const data=await response.json();
    if(!data.rates) throw new Error("No FX matrix returned");
    const rates={};
    for(const from of CURRENCIES){
      rates[from]={};
      for(const to of CURRENCIES){
        if(from===to) rates[from][to]=1;
        else if(from===base && data.rates[to]) rates[from][to]=Number(data.rates[to]);
        else if(to===base && data.rates[from]) rates[from][to]=1/Number(data.rates[from]);
        else if(data.rates[from] && data.rates[to] && Number(data.rates[from]) > 0 && Number(data.rates[to]) > 0) rates[from][to]=Number(data.rates[to])/Number(data.rates[from]);
        // Do not silently fill missing live pairs with bundled estimates.
        // The domain engine can resolve valid cross-rates through the base currency.
      }
    }
    state.settings.fx={...(state.settings.fx||{}),provider:"live",updatedAt:Date.now(),rates,source:"open.er-api.com",base}; if(window.OmniPocketEngine?.recordFxSnapshot) OmniPocketEngine.recordFxSnapshot(state,rates,{source:"open.er-api.com",updatedAt:Date.now()});
    emitStateEvent("fx:updated", { baseCurrency: base });
    saveState();
  } catch(error) {
    alert("Live FX refresh failed. OmniPocket will keep using its cached rates.");
  }
}

function openSmartParser() {
  $("smartTextInput").value="";
  $("smartResult").hidden=true;
  $("smartParserDialog").showModal();
}

function approveSmartParse() {
  const button=$("smartApprove"), amount=Number(button.dataset.amount), currency=button.dataset.currency;
  if(!(amount>0)) return;
  const source=state.accounts.find(a=>!a.archived && a.currency===currency) || state.accounts.find(a=>!a.archived);
  if(!source) return alert("Add an account first.");
  const type = button.dataset.type || "expense";
  if(type === "transfer") {
    $("smartParserDialog").close();
    openQuick("transfer");
    $("quickAccount").value = source.id;
    syncTransferFields();
    $("quickAmount").value = amount;
    $("quickNote").value = "Imported from pasted alert — review destination before recording.";
    $("quickStatus").value = "needs_review";
    return;
  }
  addTransaction({
    type:type==="income"?"income":"expense",
    sourceAccountId:source.id,
    amount,
    currency:source.currency,
    category:button.dataset.category||"Other",
    date:button.dataset.date||today(),
    note:"Imported from pasted alert",
    status:"recorded"
  });
  saveState();
  $("smartParserDialog").close();
}

function getAppContext() { return window.OmniPocketBus?.getContext?.() || { scope: "global", accountId: null, goalId: null, transactionId: null }; }
function selectAccountContext(id) { if (window.OmniPocketBus) OmniPocketBus.selectAccount(id); }

function selectTransactionContext(id) { const t=state.transactions.find(x=>x.id===id); if(window.OmniPocketBus) OmniPocketBus.selectTransaction(id,t?.sourceAccountId||null); }

function contextNodeLabel(item) { if (!item) return "Global"; if (item.scope === "account") return account(item.accountId)?.name || "Account"; if (item.scope === "goal") return state.goals.find(g => g.id === item.goalId)?.name || "Goal"; if (item.scope === "transaction") return transactionLabel(state.transactions.find(t => t.id === item.transactionId) || { type: "activity" }); return "Global"; }
function renderContextTrail(context = getAppContext()) { const host = $("dashboardContextTrail"); if (!host) return; const history = window.OmniPocketBus?.getHistory?.() || []; const crumbs = [{ scope: "global" }, ...history]; const seen = new Set(); const unique = crumbs.filter(x => { const key = [x.scope,x.accountId||"",x.goalId||"",x.transactionId||""].join(":"); if (seen.has(key)) return false; seen.add(key); return true; }); host.innerHTML = unique.map((item,i) => { const label=escapeHtml(contextNodeLabel(item)); return i < unique.length-1 ? '<button class="context-crumb" data-context-index="'+i+'">'+label+'</button><span class="context-separator">›</span>' : '<strong class="context-current">'+label+'</strong>'; }).join("") + (context.scope !== "global" ? '<button class="context-back" id="contextBackButton">Back</button>' : ""); }

function renderContextBar(context=getAppContext()) { const bar=$("dashboardContext"),label=$("dashboardContextLabel"); if(!bar||!label)return; let text="Viewing · Global"; if(context.scope==="account"&&context.accountId)text="Viewing · Account: "+(account(context.accountId)?.name||"Unknown"); if(context.scope==="goal"&&context.goalId)text="Viewing · Goal: "+(state.goals.find(g=>g.id===context.goalId)?.name||"Unknown"); if(context.scope==="transaction"&&context.transactionId)text="Viewing · Activity: "+transactionLabel(state.transactions.find(t=>t.id===context.transactionId)||{type:"activity"}); label.textContent=text; bar.hidden=context.scope==="global"; renderContextTrail(context); }
function contextConnectionLabel(context=getAppContext()) {
  if (context.scope === "account" && context.accountId) return "Connected to this account";
  if (context.scope === "goal" && context.goalId) return "Connected to this goal";
  if (context.scope === "transaction" && context.transactionId) return "Connected to this activity";
  return "";
}
function contextBadge(context=getAppContext()) {
  const label = contextConnectionLabel(context);
  return label ? '<span class="context-link-badge">↳ '+escapeHtml(label)+'</span>' : "";
}

function contextAccountIds(context=getAppContext()) { if(context.scope==="account"&&context.accountId)return [context.accountId]; if(context.scope==="goal"&&context.goalId)return state.goals.find(g=>g.id===context.goalId)?.accountIds||[]; if(context.scope==="transaction"&&context.transactionId){const t=state.transactions.find(x=>x.id===context.transactionId);return [t?.sourceAccountId,t?.destinationAccountId].filter(Boolean);} return state.accounts.filter(a=>!a.archived).map(a=>a.id); }
function renderDashboardContextWidgets(context=getAppContext()) {
  const el=$("galaxyNetWorth");
  const relationEl=$("relationshipContent");
  const relationTitle=$("relationshipTitle");
  const relationScope=$("relationshipScope");
  const fxContext=$("fxContextContent");
  if(!el || !relationEl) return;

  let value=netWorth(), label="Your global wealth";
  if(context.scope==="account"&&context.accountId){
    const acc=account(context.accountId);
    value=acc?convert(acc.balance,acc.currency,state.settings.baseCurrency):0;
    label=(acc?.name||"Account")+" balance";
  } else if(context.scope==="goal"&&context.goalId){
    const g=state.goals.find(x=>x.id===context.goalId);
    const p=g?goalProgress(g):{current:0};
    value=g?convert(p.current,g.currency,state.settings.baseCurrency):0;
    label=(g?.name||"Goal")+" observed progress";
  } else if(context.scope==="transaction"&&context.transactionId){
    const t=state.transactions.find(x=>x.id===context.transactionId);
    value=t?convert(t.amount,t.currency,state.settings.baseCurrency):0;
    label=t?transactionLabel(t):"Activity";
  }
  el.innerHTML=(state.settings.privacyHidden?"•••••••":escapeHtml(money(value)))+'<div class="muted context-value-label">'+escapeHtml(label)+'</div>';

  const engine=window.OmniPocketEngine;
  const accounts=engine.relatedAccounts(state,context);
  const goals=engine.relatedGoals(state,context);
  const transactions=engine.relatedTransactions(state,context);
  const scopeLabel=context.scope==="account"?"ACCOUNT":context.scope==="goal"?"GOAL":context.scope==="transaction"?"ACTIVITY":"GLOBAL";
  if(relationTitle) relationTitle.textContent=context.scope==="global"?"Financial network":contextNodeLabel(context);
  if(relationScope) relationScope.textContent=scopeLabel;

  const accountButtons=accounts.slice(0,6).map(a=>{
    const valueText=state.settings.privacyHidden?"••••":money(a.balance,a.currency);
    const exposure=context.scope==="account"&&context.accountId===a.id&&!state.settings.privacyHidden?engine.accountExposure(state,a.id).selectedShare.toFixed(1)+"% of wealth":"";
    return '<button class="relationship-node" data-related-account="'+escapeHtml(a.id)+'"><span class="relationship-node-main"><span class="node">◉</span><div><strong>'+escapeHtml(a.name)+'</strong><small>'+escapeHtml(a.currency)+" · "+escapeHtml(a.type)+'</small></div></span><span class="relationship-value">'+escapeHtml(valueText)+(exposure?" · "+escapeHtml(exposure):"")+'</span></button>';
  }).join("");
  const goalButtons=goals.slice(0,6).map(g=>{
    const p=goalProgress(g);
    return '<button class="relationship-node" data-related-goal="'+escapeHtml(g.id)+'"><span class="relationship-node-main"><span class="node">◎</span><div><strong>'+escapeHtml(g.name)+'</strong><small>'+escapeHtml((g.accountIds||[]).length+" account"+((g.accountIds||[]).length===1?"":"s"))+'</small></div></span><span class="relationship-value">'+escapeHtml(state.settings.privacyHidden?"••••":money(p.current,g.currency))+'</span></button>';
  }).join("");
  const txButtons=transactions.slice(0,6).map(t=>{
    const source=account(t.sourceAccountId), dest=account(t.destinationAccountId);
    const detail=t.type==="transfer"?((source?.name||"Unknown")+" → "+(dest?.name||"Unknown")):(source?.name||"Unknown account");
    const linked=context.scope==="goal"&&context.goalId&&(t.linkedGoalIds||[]).includes(context.goalId);
    const relationshipBadge=linked?'<span class="context-link-badge">Linked</span>':'<span class="relationship-inferred-badge">Connected</span>';
    return '<button class="relationship-node" data-related-transaction="'+escapeHtml(t.id)+'"><span class="relationship-node-main"><span class="node">≋</span><div><strong>'+escapeHtml(transactionLabel(t))+'</strong><small>'+escapeHtml(t.date+" · "+detail)+'</small><div class="relationship-mini">'+relationshipBadge+'</div></div></span><span class="relationship-value">'+escapeHtml(state.settings.privacyHidden?"••••":money(t.amount,t.currency))+'</span></button>';
  }).join("");
  const exposure=context.scope==="account"&&context.accountId?engine.accountExposure(state,context.accountId):engine.accountExposure(state);
  const exposureChips=exposure.currencies.slice(0,4).map(row=>{
    const pct=exposure.totalBase?Math.round(row.baseValue/exposure.totalBase*100):0;
    return '<span class="relationship-chip">'+escapeHtml(row.currency)+(state.settings.privacyHidden?"":" · "+pct+"%")+'</span>';
  }).join("");

  const groups=[];
  groups.push('<div class="relationship-group"><h3>Accounts</h3>'+(accountButtons||'<div class="relationship-empty">No connected accounts.</div>')+'</div>');
  groups.push('<div class="relationship-group"><h3>Goals</h3>'+(goalButtons||'<div class="relationship-empty">No connected goals.</div>')+'</div>');
  groups.push('<div class="relationship-group"><h3>Activity</h3>'+(txButtons||'<div class="relationship-empty">No connected activity.</div>')+'</div>');
  relationEl.innerHTML='<div class="relationship-summary"><div><strong>'+escapeHtml(scopeLabel==="GLOBAL"?"Your financial network":"Connected financial nodes")+'</strong><span>'+escapeHtml(accounts.length+" account"+(accounts.length===1?"":"s")+" · "+goals.length+" goal"+(goals.length===1?"":"s")+" · "+transactions.length+" transaction"+(transactions.length===1?"":"s"))+'</span></div><div class="relationship-chips">'+exposureChips+'</div></div><div class="relationship-grid">'+groups.join("")+'</div><div class="relationship-foot">Connections are derived from account ownership, goal account selections, transaction source/destination links, and explicit transaction-goal links. Shared accounts can appear in multiple goals and are not double-counted in net worth.</div>';

  const contextTitle=context.scope==="global"?"Net worth trend":context.scope==="account"?(account(context.accountId)?.name||"Account")+" trend":context.scope==="goal"?(state.goals.find(g=>g.id===context.goalId)?.name||"Goal")+" progress":transactionLabel(state.transactions.find(t=>t.id===context.transactionId)||{type:"activity"});
  const trendWidget=$("widgetTrend")?.querySelector("h2"); if(trendWidget) trendWidget.textContent=contextTitle;
  const spendingWidget=$("widgetSpending")?.querySelector("h2"); if(spendingWidget) spendingWidget.textContent=context.scope==="global"?"Last 30 days":context.scope==="account"?(account(context.accountId)?.name||"Account")+" · 30 days":context.scope==="goal"?(state.goals.find(g=>g.id===context.goalId)?.name||"Goal")+" · 30 days":"Related spending";
  const accountsWidget=$("widgetAccounts")?.querySelector("h2"); if(accountsWidget) accountsWidget.textContent=context.scope==="global"?"Accounts":"Connected accounts";
  const goalsWidget=$("widgetGoals")?.querySelector("h2"); if(goalsWidget) goalsWidget.textContent=context.scope==="global"?"Goals":context.scope==="goal"?(state.goals.find(g=>g.id===context.goalId)?.name||"Goal"):context.scope==="account"?"Connected goals":"Related goals";
  const fxWidget=$("widgetFx")?.querySelector("h2"); if(fxWidget) fxWidget.textContent=context.scope==="global"?"FX cache":context.scope==="account"?"Account currency":context.scope==="goal"?"Goal currency":"Transaction FX";
  if(fxContext){
    if(context.scope==="account"&&context.accountId){
      const a=account(context.accountId);
      fxContext.innerHTML='<span class="relationship-chip">'+escapeHtml(a?.currency||state.settings.baseCurrency)+" account · "+escapeHtml(money(a?convert(a.balance,a.currency,state.settings.baseCurrency):0,state.settings.baseCurrency))+'</span>';
    } else if(context.scope==="transaction"&&context.transactionId){
      const t=state.transactions.find(x=>x.id===context.transactionId);
      const cross=t?.receivedCurrency&&t.receivedCurrency!==t.currency;
      fxContext.innerHTML=cross?'<span class="relationship-chip">FX · '+escapeHtml(t.currency)+" → "+escapeHtml(t.receivedCurrency)+" · "+escapeHtml(t.fxRate?"Actual rate saved":"Snapshot rate")+'</span>':"";
    } else if(context.scope==="goal"&&context.goalId){
      const g=state.goals.find(x=>x.id===context.goalId);
      fxContext.innerHTML=g?'<span class="relationship-chip">Goal currency · '+escapeHtml(g.currency)+'</span>':"";
    } else fxContext.innerHTML="";
  }
}

let calendarMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let calendarScheduledMap = new Map();
let calendarSelectedDate = new Date().toISOString().slice(0,10);
function renderCalendarPage() {
  const grid=$("calendarGrid"); if(!grid) return;
  const year=calendarMonth.getFullYear(), month=calendarMonth.getMonth();
  const first=new Date(year,month,1), offset=(first.getDay()+6)%7;
  const days=new Date(year,month+1,0).getDate();
  const key=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
  const start=new Date(year,month,1-offset);
  const monthLabel=calendarMonth.toLocaleDateString(undefined,{month:"long",year:"numeric"});
  $("calendarMonthLabel").textContent=monthLabel;
  const actual=new Map();
  (state.transactions||[]).forEach(t=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(String(t.date||"")))return;const list=actual.get(t.date)||[];list.push(t);actual.set(t.date,list);});
  const scheduled=new Map(),monthStart=key(new Date(year,month,1)),monthEnd=key(new Date(year,month+1,0));
  (state.recurringPayments||[]).filter(p=>p.active!==false).forEach(p=>{let cursor=String(p.nextDate||""),guard=0;while(cursor&&cursor<monthStart&&guard++<600)cursor=OmniPocketEngine.nextRecurringDate(cursor,p.cadence,p.anchorDay);while(cursor&&cursor<=monthEnd&&guard++<650){if(cursor>=monthStart){const items=scheduled.get(cursor)||[];items.push(p);scheduled.set(cursor,items);}cursor=OmniPocketEngine.nextRecurringDate(cursor,p.cadence,p.anchorDay);}});
  calendarScheduledMap=scheduled;
  const estimated=new Map();
  (window.OmniPocketEngine?.recurringExpenses?.(state,new Date(year,month+1,0))||[]).forEach(p=>{
    const next=new Date(p.nextDate+"T12:00:00"); let guard=0;
    while(next.getFullYear()===year&&next.getMonth()===month&&guard++<8){const k=key(next),list=estimated.get(k)||[];list.push(p);estimated.set(k,list);if(p.cadence==="Weekly")next.setDate(next.getDate()+7);else if(p.cadence==="Every 2 weeks")next.setDate(next.getDate()+14);else if(p.cadence==="Monthly")next.setMonth(next.getMonth()+1);else next.setMonth(next.getMonth()+3);}
  });
  const weekdays=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
  grid.innerHTML=weekdays.map(d=>'<div class="calendar-weekday">'+d+'</div>').join("");
  for(let i=0;i<42;i++){const date=new Date(start);date.setDate(start.getDate()+i);const k=key(date),inMonth=date.getMonth()===month,txs=actual.get(k)||[],plans=scheduled.get(k)||[],est=estimated.get(k)||[];grid.insertAdjacentHTML("beforeend",'<button type="button" class="calendar-day '+(!inMonth?"outside ":"")+(k===calendarSelectedDate?"selected ":"")+(k===new Date().toISOString().slice(0,10)?"today":"")+'" data-calendar-date="'+k+'"><span>'+date.getDate()+'</span><small>'+((txs.length||plans.length||est.length)?(txs.length?'<i class="legend-dot actual"></i>':'')+(plans.length?'<i class="legend-dot scheduled"></i>':'')+(est.length?'<i class="legend-dot estimate"></i>':''):'')+'</small></button>');}
  renderCalendarAgenda();
}
function renderCalendarAgenda(){
  const host=$("calendarAgenda");if(!host)return;
  const date=calendarSelectedDate,actual=(state.transactions||[]).filter(t=>t.date===date).sort((a,b)=>(a.createdAt||0)-(b.createdAt||0));
  const plans=calendarScheduledMap.get(date)||[];
  const estimates=(window.OmniPocketEngine?.recurringExpenses?.(state,new Date(date+"T12:00:00"))||[]).filter(p=>p.nextDate===date);
  $("calendarSelectedLabel").textContent=new Date(date+"T12:00:00").toLocaleDateString(undefined,{weekday:"long",day:"numeric",month:"long"});
  const actualHtml=actual.map(t=>'<div class="agenda-row"><span class="agenda-kind recorded">Recorded</span><span class="agenda-copy"><strong>'+escapeHtml(t.note||t.category||t.type)+'</strong><small>'+escapeHtml(t.type+' · '+(account(t.sourceAccountId)?.name||"Account"))+'</small></span><strong>'+escapeHtml(state.settings.privacyHidden?"••••":money(t.amount,t.currency))+'</strong></div>').join("");
  const planHtml=plans.map(p=>'<div class="agenda-row"><span class="agenda-kind scheduled">Scheduled</span><span class="agenda-copy"><strong>'+escapeHtml(p.name)+'</strong><small>'+escapeHtml(p.type+' · '+p.cadence+' · '+(account(p.accountId)?.name||"Account not selected"))+'</small></span><strong>'+escapeHtml(state.settings.privacyHidden?"••••":money(p.amount,p.currency))+'</strong></div>').join("");
  const estimateHtml=estimates.map(p=>'<div class="agenda-row"><span class="agenda-kind estimated">Estimate</span><span class="agenda-copy"><strong>'+escapeHtml(p.label)+'</strong><small>'+escapeHtml(p.cadence+' · based on '+p.occurrences+' past transactions')+'</small></span><strong>'+escapeHtml(state.settings.privacyHidden?"••••":money(p.averageAmount,p.currency))+'</strong></div>').join("");
  host.innerHTML=actualHtml+planHtml+estimateHtml||'<div class="empty-state">Nothing recorded, scheduled or estimated for this day.</div>';
}
function reportRange(period,now=new Date()){
  const end=new Date(now.getFullYear(),now.getMonth()+1,0),start=period==="ytd"?new Date(end.getFullYear(),0,1):new Date(end.getFullYear(),end.getMonth()-Number(period)+1,1);
  const key=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
  return {start:key(start),end:key(end)};
}
function reportData(period){
  const range=reportRange(period),currency=state.settings.baseCurrency,months=[],byCategory=new Map();
  const start=new Date(range.start+"T12:00:00"),end=new Date(range.end+"T12:00:00");
  for(let d=new Date(start.getFullYear(),start.getMonth(),1);d<=end;d.setMonth(d.getMonth()+1)){
    const key=d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0");
    months.push({key,label:d.toLocaleDateString(undefined,{month:"short",year:"2-digit"}),income:0,expenses:0,net:0,count:0});
  }
  const monthMap=new Map(months.map(m=>[m.key,m]));
  const valid=tx=>!["needs_review","superseded"].includes(String(tx.status||"").toLowerCase())&&!["pending","failed","reversed"].includes(String(tx.bankStatus||"").toLowerCase());
  for(const tx of state.transactions||[]){
    const date=String(tx.date||"");if(date<range.start||date>range.end||!valid(tx)||!["income","expense"].includes(tx.type))continue;
    const month=monthMap.get(date.slice(0,7));if(!month)continue;
    const value=OmniPocketEngine.convert(state,Math.abs(Number(tx.amount)||0),tx.currency||currency,currency,tx.fxRate);
    if(tx.type==="income")month.income+=value;else{month.expenses+=value;const cat=String(tx.category||"Uncategorised").trim()||"Uncategorised";byCategory.set(cat,(byCategory.get(cat)||0)+value);}
    month.count++;
  }
  months.forEach(m=>m.net=m.income-m.expenses);
  return {range,months,categories:[...byCategory].sort((a,b)=>b[1]-a[1]),income:months.reduce((s,m)=>s+m.income,0),expenses:months.reduce((s,m)=>s+m.expenses,0),count:months.reduce((s,m)=>s+m.count,0)};
}
function renderFinancialReports(){
  const host=$("reportMonthlyChart");if(!host)return;
  const period=$("reportPeriod")?.value||"12",data=reportData(period),hidden=state.settings.privacyHidden,fmt=v=>hidden?"••••":money(v,state.settings.baseCurrency);
  const net=data.income-data.expenses,rate=data.income?net/data.income*100:null;
  $("reportKpis").innerHTML=[["Total income",fmt(data.income)],["Total expenses",fmt(data.expenses)],["Net cash flow",(net>=0?"+":"−")+fmt(Math.abs(net))],["Savings rate",rate===null?"—":rate.toFixed(1)+"%"]].map(([k,v])=>'<article class="report-kpi"><span>'+k+'</span><strong>'+escapeHtml(v)+'</strong></article>').join("");
  const max=Math.max(1,...data.months.flatMap(m=>[m.income,m.expenses]));
  host.style.gridTemplateColumns="repeat("+Math.max(1,data.months.length)+",minmax(0,1fr))";
  host.innerHTML=data.months.map(m=>'<button type="button" class="report-month" data-report-month="'+m.key+'" aria-label="'+escapeHtml(m.label)+': income '+escapeHtml(fmt(m.income))+', expenses '+escapeHtml(fmt(m.expenses))+'"><span class="report-bars"><i class="report-income" style="height:'+Math.max(m.income?2:0,m.income/max*100).toFixed(1)+'%"></i><i class="report-expense" style="height:'+Math.max(m.expenses?2:0,m.expenses/max*100).toFixed(1)+'%"></i></span><small>'+escapeHtml(m.label)+'</small></button>').join("")||'<div class="empty-state">No recorded activity in this period.</div>';
  $("reportMonthlyTable").innerHTML='<table class="report-table"><thead><tr><th>Month</th><th>Income</th><th>Expenses</th><th>Net</th></tr></thead><tbody>'+data.months.slice().reverse().map(m=>'<tr><td><button type="button" class="report-link" data-report-month="'+m.key+'">'+escapeHtml(m.label)+'</button></td><td>'+escapeHtml(fmt(m.income))+'</td><td>'+escapeHtml(fmt(m.expenses))+'</td><td>'+escapeHtml((m.net>=0?"+":"−")+fmt(Math.abs(m.net)))+'</td></tr>').join("")+'</tbody></table>';
  const maxCategory=Math.max(1,...data.categories.map(x=>x[1]));
  $("reportCategoryBreakdown").innerHTML=data.categories.length?data.categories.slice(0,10).map(([name,value])=>'<button type="button" class="report-category" data-report-category="'+escapeHtml(name)+'"><span><strong>'+escapeHtml(name)+'</strong><b>'+escapeHtml(fmt(value))+'</b></span><i><em style="width:'+(value/maxCategory*100).toFixed(1)+'%"></em></i></button>').join(""):'<div class="empty-state">No recorded expenses in this period.</div>';
  const last=data.months.slice(-1)[0],prev=data.months.slice(-2)[0],comparison=$("reportComparison");
  if(last&&prev){
    const delta=(current,previous)=>previous?((current-previous)/Math.abs(previous))*100:null;
    const incomeDelta=delta(last.income,prev.income),expenseDelta=delta(last.expenses,prev.expenses);
    const label=v=>v===null?"No prior baseline":(v>0?"+":"")+v.toFixed(1)+"%";
    comparison.innerHTML='<div class="report-comparison-row"><span>Income · '+escapeHtml(last.label)+'</span><strong>'+escapeHtml(label(incomeDelta))+'</strong></div><div class="report-comparison-row"><span>Expenses · '+escapeHtml(last.label)+'</span><strong>'+escapeHtml(label(expenseDelta))+'</strong></div><p class="muted report-comparison-note">Compared with '+escapeHtml(prev.label)+'. A rise in expenses is not automatically a negative signal; review the categories and context.</p>';
  }else comparison.innerHTML='<div class="empty-state">More than one month is needed for comparison.</div>';
  host.dataset.period=period;
}
function exportFinancialReport(){
  const data=reportData($("reportPeriod")?.value||"12"),cell=v=>'"'+String(v??"").replace(/"/g,'""')+'"';
  const rows=[["Month","Income","Expenses","Net","Currency"],...data.months.map(m=>[m.key,m.income.toFixed(2),m.expenses.toFixed(2),(m.income-m.expenses).toFixed(2),state.settings.baseCurrency]),[],["Category","Expenses","Currency"],...data.categories.map(([name,value])=>[name,value.toFixed(2),state.settings.baseCurrency])];
  const csv=rows.map(r=>r.map(cell).join(",")).join("\r\n"),blob=new Blob(["\uFEFF",csv],{type:"text/csv;charset=utf-8"}),url=URL.createObjectURL(blob),link=document.createElement("a");
  link.href=url;link.download="omnipocket-financial-report-"+today()+".csv";link.click();URL.revokeObjectURL(url);
}

function renderInsightsPage(){
  const kpis=$("insightsKpis");if(!kpis)return;
  const summary=OmniPocketEngine.spendingSummary(state,30),flow=OmniPocketEngine.flowSummary(state,30),change=OmniPocketEngine.wealthChange(state,30),forecast=OmniPocketEngine.monthEndForecast(state,new Date());
  const hidden=state.settings.privacyHidden,fmt=v=>hidden?"••••":money(v,state.settings.baseCurrency);
  kpis.innerHTML=[["Net worth",fmt(netWorth()),change.change==null?"History building":(change.change>=0?"+":"")+fmt(change.change)+" over 30 days"],["Income · 30 days",fmt(flow.income),flow.count+" recorded movements"],["Spending · 30 days",fmt(summary.total),"Across "+Object.keys(summary.totals).length+" categories"],["Month-end estimate",fmt(forecast.projectedBalance),forecast.confidence+" confidence"]].map(([label,value,detail])=>'<article class="insights-kpi"><span>'+label+'</span><strong>'+escapeHtml(value)+'</strong><small>'+escapeHtml(detail)+'</small></article>').join("");
  const spending=$("insightsSpending"),rows=Object.entries(summary.totals).sort((a,b)=>b[1]-a[1]).slice(0,8),max=Math.max(1,...rows.map(r=>r[1]));
  spending.innerHTML=rows.length?rows.map(([name,value])=>'<div class="metric-row"><div class="metric-row-head"><strong>'+escapeHtml(name)+'</strong><span>'+escapeHtml(fmt(value))+'</span></div><div class="metric-track"><div class="metric-fill" style="width:'+(value/max*100).toFixed(1)+'%"></div></div></div>').join(""):'<div class="empty-state">Record a few expenses to build your spending breakdown.</div>';
  const trend=$("insightsTrend"),history=OmniPocketEngine.historicalNetWorth(state,90)||[];
  if(trend){const points=history.slice(-30);const maxValue=Math.max(1,...points.map(p=>Number(p.value)||0));trend.innerHTML=points.length?'<div class="trend-bars">'+points.map(p=>'<div class="trend-bar-wrap" title="'+escapeHtml(p.date)+' · '+escapeHtml(fmt(p.value))+'"><i style="height:'+Math.max(3,(Number(p.value)||0)/maxValue*100)+'%"></i></div>').join("")+'</div><div class="muted">'+escapeHtml(points[0].date)+' <span>→</span> '+escapeHtml(points[points.length-1].date)+'</div>':'<div class="empty-state">Historical snapshots will appear here as your wealth history builds.</div>';}
  $("insightsForecast").innerHTML='<div class="forecast-primary"><span class="muted">Estimated month-end balance</span><strong>'+escapeHtml(fmt(forecast.projectedBalance))+'</strong><small>'+escapeHtml(forecast.confidence+' confidence · '+forecast.sampleTransactions+' transactions observed')+'</small></div>';
  const signals=financialInsights();$("insightsSignals").innerHTML=signals.length?signals.slice(0,6).map(x=>'<div class="financial-signal">'+escapeHtml(x)+'</div>').join(""):'<div class="empty-state">No new signals. Keep recording activity to build context.</div>';
  renderFinancialReports();
}

function moneyOverviewPeriodRange(period, now = new Date()) {
  const year=now.getFullYear(),month=now.getMonth();
  const start=period==="ytd"?new Date(year,0,1):period==="quarter"?new Date(year,Math.floor(month/3)*3,1):new Date(year,month,1);
  const key=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
  return {start:key(start),end:key(new Date(year,month,now.getDate()))};
}
function renderMoneyOverview() {
  const metrics=$("moneyOverviewMetrics");if(!metrics)return;
  const period=$("moneyOverviewPeriod")?.value||"month",range=moneyOverviewPeriodRange(period),hidden=state.settings.privacyHidden,currency=state.settings.baseCurrency;
  const fmt=v=>hidden?"••••••":money(v,currency),effective=tx=>!["needs_review","superseded"].includes(String(tx.status||"").toLowerCase())&&!["pending","failed","reversed"].includes(String(tx.bankStatus||"").toLowerCase());
  let income=0,expenses=0,count=0;
  for(const tx of state.transactions||[]){
    if(String(tx.date||"")<range.start||String(tx.date||"")>range.end||!effective(tx))continue;
    const amount=OmniPocketEngine.convert(state,Math.abs(Number(tx.amount)||0),tx.currency||currency,currency,tx.fxRate);
    if(tx.type==="income"){income+=amount;count++;}
    else if(tx.type==="expense"){expenses+=amount;count++;}
  }
  const net=income-expenses,rate=income>0?net/income*100:null,activeAccounts=state.accounts.filter(a=>!a.archived),balances=activeAccounts.reduce((sum,a)=>sum+OmniPocketEngine.convert(state,Number(a.balance)||0,a.currency||currency,currency),0);
  const schedules=(state.recurringPayments||[]).filter(p=>p.active!==false),monthlyFactor={weekly:52/12,biweekly:26/12,monthly:1,quarterly:1/3,yearly:1/12};
  const monthlyExpense=schedules.filter(p=>p.type==="expense").reduce((sum,p)=>sum+OmniPocketEngine.convert(state,Number(p.amount)||0,p.currency||currency,currency)*(monthlyFactor[p.cadence]||1),0);
  const monthlyIncome=schedules.filter(p=>p.type==="income").reduce((sum,p)=>sum+OmniPocketEngine.convert(state,Number(p.amount)||0,p.currency||currency,currency)*(monthlyFactor[p.cadence]||1),0);
  metrics.innerHTML=[
    ["Money in",fmt(income),"Recorded income", "income"],
    ["Money out",fmt(expenses),"Recorded spending","expense"],
    ["Net saved",(net>=0?"+":"−")+fmt(Math.abs(net)),rate===null?"No income recorded":(rate>=0?rate.toFixed(1):rate.toFixed(1))+"% savings rate","all"],
    ["Account balances",fmt(balances),activeAccounts.length+" active accounts","accounts"]
  ].map(([label,value,detail,action])=>'<button type="button" class="money-metric-card" data-money-drill="'+action+'"><span>'+label+'</span><strong>'+escapeHtml(value)+'</strong><small>'+escapeHtml(detail)+'</small></button>').join("");
  const budgetHost=$("moneyOverviewBudgets");
  const budgets=(state.budgets||[]).filter(b=>b.active!==false).map(b=>({budget:b,usage:OmniPocketEngine.budgetUsage(state,b)}));
  const over=budgets.filter(x=>x.usage.over).length,spent=budgets.reduce((n,x)=>n+OmniPocketEngine.convert(state,x.usage.spent,x.budget.currency,currency),0),limits=budgets.reduce((n,x)=>n+OmniPocketEngine.convert(state,x.budget.amount,x.budget.currency,currency),0);
  budgetHost.innerHTML=budgets.length?'<div class="money-overview-statline"><strong>'+over+' of '+budgets.length+' budgets over limit</strong><span>'+escapeHtml(fmt(spent))+' / '+escapeHtml(fmt(limits))+'</span></div>'+budgets.slice().sort((a,b)=>b.usage.percent-a.usage.percent).slice(0,4).map(({budget,usage})=>'<button type="button" class="money-overview-row" data-page="Budgets"><span>'+escapeHtml(budget.category)+'</span><span class="money-overview-row-value">'+Math.round(usage.percent)+'% · '+escapeHtml(fmt(OmniPocketEngine.convert(state,usage.remaining,budget.currency,currency)))+' left</span><i><b class="'+(usage.over?"over":"")+'" style="width:'+Math.min(100,Math.max(0,usage.percent)).toFixed(1)+'%"></b></i></button>').join(""):'<div class="money-overview-empty">No active budgets. Set category limits to keep spending accountable.</div>';
  const recurringHost=$("moneyOverviewRecurring");
  recurringHost.innerHTML=schedules.length?'<div class="money-overview-statline"><strong>'+schedules.length+' active schedules</strong><span>Monthly equivalent</span></div><div class="money-overview-row-static"><span>Expected income</span><strong>'+escapeHtml(fmt(monthlyIncome))+'</strong></div><div class="money-overview-row-static"><span>Committed expenses</span><strong>'+escapeHtml(fmt(monthlyExpense))+'</strong></div><div class="money-overview-row-static"><span>Net scheduled</span><strong>'+escapeHtml(fmt(monthlyIncome-monthlyExpense))+'</strong></div>':'<div class="money-overview-empty">No user-managed recurring schedules yet. Add salary, rent and bills to plan ahead.</div>';
  const accountHost=$("moneyOverviewAccounts");
  accountHost.innerHTML=activeAccounts.length?activeAccounts.slice().sort((a,b)=>Math.abs(Number(b.balance)||0)-Math.abs(Number(a.balance)||0)).slice(0,4).map(a=>'<button type="button" class="money-overview-row-static money-account-row" data-page="Accounts"><span><strong>'+escapeHtml(a.name)+'</strong><small>'+escapeHtml(a.currency)+' · '+escapeHtml(a.type||"Account")+'</small></span><strong>'+escapeHtml(hidden?"••••••":money(a.balance,a.currency))+'</strong></button>').join(""):'<div class="money-overview-empty">Add an account to see your available balances here.</div>';
  metrics.dataset.period=period;metrics.dataset.transactionCount=String(count);
}

function render() {
  if (!$("netWorth")) return;
  $("netWorth").textContent = state.settings.privacyHidden ? "•••••••" : money(netWorth());
  $("baseCurrencyButton").textContent = `${state.settings.baseCurrency} · Base currency`;
  $("accountCount").textContent = `${state.accounts.filter(a => !a.archived).length} account${state.accounts.filter(a => !a.archived).length === 1 ? "" : "s"}`;
  $("syncState").textContent = state.settings.mode === "offline" ? "Offline" : "Local-first";
  renderAccounts();
  renderAccountsControlCenter();
  renderMoneyOverview();
  renderActivity();
  renderGoal();
  renderFullViews();
  renderDashboard();
  renderPaymentCenter();
  renderCalendarPage();
  renderInsightsPage();
  window.OmniPocketManagement?.renderAll();
  syncPrivacyControls();
  animateNewLedgerRows();
}

function providerLabel(a){const p=String(a?.connection?.provider||"").toLowerCase();return p==="mono"?"MONO":p==="mock"?"DEMO BANK":"LOCAL";}
function connectionTone(a){const c=a?.connection;if(!c?.provider)return"local";if(a.archived)return"warning";if(c.status!=="connected")return"warning";if(c.syncStatus==="syncing")return"syncing";if(c.syncStatus==="error")return"error";return"connected";}
function relativeSyncTime(v){if(!v)return"Never synced";const t=new Date(v).getTime();if(!Number.isFinite(t))return"Unknown";const m=Math.max(0,Math.round((Date.now()-t)/60000));if(m<1)return"Just now";if(m<60)return m+"m ago";const h=Math.round(m/60);if(h<24)return h+"h ago";return Math.round(h/24)+"d ago";}
function formatSyncDuration(ms){if(!Number.isFinite(Number(ms)))return"—";const s=Math.max(0,Math.round(Number(ms)/1000));return s<1?"<1s":s+"s";}
function renderAccountCard(a){const c=accountConnectionStatus(a),tone=connectionTone(a),x=a.connection||{},sync=x.providerAccountId&&!a.archived?'<button type="button" class="text-button account-inline-sync" data-sync-account="'+escapeHtml(a.id)+'">'+(tone==="syncing"?"Syncing…":"Sync now")+"</button>":"",action=a.archived?'<button type="button" class="text-button" data-restore-account="'+escapeHtml(a.id)+'">Restore</button>':'<button type="button" class="text-button account-open-action" data-open-account="'+escapeHtml(a.id)+'">Manage</button>',imported=Number(x.importedTransactionCount)||0,totalImported=Number(x.totalImportedTransactionCount)||0,err=x.lastSyncError?'<div class="account-sync-error">'+escapeHtml(x.lastSyncError)+"</div>":"";return'<div class="account-control-card '+(a.archived?"is-archived":"")+'"><div class="account-control-main"><div class="account-main"><span class="node">◉</span><div class="truncate"><strong>'+escapeHtml(a.name)+'</strong><div class="muted">'+escapeHtml(a.institution||"Personal")+" · "+escapeHtml(a.currency)+" · "+escapeHtml(a.type)+'</div></div></div><span class="amount">'+(state.settings.privacyHidden?"••••":escapeHtml(money(a.balance,a.currency)))+'</span></div><div class="account-control-meta"><span class="provider-badge">'+providerLabel(a)+'</span><span class="account-status-chip" data-tone="'+tone+'">'+escapeHtml(c.label)+'</span><span class="muted">Last sync · '+relativeSyncTime(x.lastSyncedAt)+'</span><span class="muted">'+(x.provider?"Imported "+imported+" last sync · "+totalImported+" total":"Local only")+'</span>'+sync+action+'</div>'+(x.provider?'<div class="account-health-row"><span>Last run '+relativeSyncTime(x.lastSyncCompletedAt||x.lastSyncedAt)+'</span><span>Duration '+formatSyncDuration(x.lastSyncDurationMs)+'</span><span>'+((x.syncHistory||[]).length)+' recorded runs</span></div>':"")+err+"</div>";}
function accountGalaxyIcon(a){const type=String(a?.type||"bank").toLowerCase();return type==="cash"?"◌":type==="wallet"?"◈":type==="locked"?"◆":"◉";}
function renderAccountGalaxy(){
  const el=$("accountList"),allowed=new Set(contextAccountIds());
  const accounts=state.accounts.filter(a=>!a.archived&&allowed.has(a.id));
  if(!el) return;
  if(!accounts.length){el.innerHTML='<div class="empty-state">No money nodes yet. Add your first account.</div>';return;}
  const total=Math.max(1,accounts.length);
  const nodes=accounts.map((a,i)=>{
    const angle=(i/total)*Math.PI*2-Math.PI/2;
    const x=50+Math.cos(angle)*38;
    const y=50+Math.sin(angle)*34;
    const balance=state.settings.privacyHidden?"••••":money(a.balance,a.currency);
    const provider=a.connection?.provider==="mono"?"MONO":"LOCAL";
    const tone=a.connection?.syncStatus==="error"?"error":a.connection?.syncStatus==="syncing"?"syncing":"connected";
    return '<button type="button" class="galaxy-account-node" data-open-account="'+escapeHtml(a.id)+'" style="--gx:'+x.toFixed(2)+'%;--gy:'+y.toFixed(2)+'%;--ga:'+((angle*180/Math.PI)+90).toFixed(1)+'deg" aria-label="'+escapeHtml(a.name)+'">'+
      '<span class="galaxy-orbit-link" aria-hidden="true"></span>'+
      '<span class="galaxy-account-core" data-tone="'+tone+'">'+accountGalaxyIcon(a)+'</span>'+
      '<span class="galaxy-account-label"><strong>'+escapeHtml(a.name)+'</strong><small>'+escapeHtml(a.institution||"Personal")+' · '+escapeHtml(provider)+'</small><b>'+escapeHtml(balance)+'</b></span></button>';
  }).join("");
  const totalLabel=state.settings.privacyHidden?"••••":money(netWorth());
  el.innerHTML='<div class="account-galaxy"><div class="galaxy-stars" aria-hidden="true"></div><div class="account-galaxy-center"><span class="galaxy-core-ring"></span><span class="galaxy-core-pulse"></span><strong>'+escapeHtml(totalLabel)+'</strong><small>'+total+' active node'+(total===1?"":"s")+'</small></div>'+nodes+'</div>';
}
function renderAccounts(){renderAccountGalaxy();}
function renderAccountsControlCenter(){const overview=$("accountsOverview"),connections=$("bankConnectionsList"),full=$("accountsFullList"),archivedEl=$("accountsArchivedList");if(!overview||!connections||!full)return;const active=state.accounts.filter(a=>!a.archived),archived=state.accounts.filter(a=>a.archived),connected=active.filter(a=>a.connection?.provider&&a.connection.status==="connected"),attention=active.filter(a=>a.connection?.syncStatus==="error"||a.connection?.lastSyncError),imported=active.reduce((sum,a)=>sum+(Number(a.connection?.importedTransactionCount)||0),0),total=active.reduce((sum,a)=>sum+convert(a.balance,a.currency,state.settings.baseCurrency),0);overview.innerHTML='<div class="account-overview-card"><span class="eyebrow">ACTIVE NODES</span><strong>'+active.length+'</strong><small>accounts</small></div><div class="account-overview-card"><span class="eyebrow">CONNECTED BANKS</span><strong>'+connected.length+'</strong><small>live sources</small></div><div class="account-overview-card"><span class="eyebrow">IMPORTED</span><strong>'+imported+'</strong><small>new rows on latest sync</small></div><div class="account-overview-card '+(attention.length?"has-attention":"")+'"><span class="eyebrow">SYNC ATTENTION</span><strong>'+attention.length+'</strong><small>accounts needing review</small></div><div class="account-overview-card"><span class="eyebrow">CONTROLLED WEALTH</span><strong>'+(state.settings.privacyHidden?"••••••":money(total,state.settings.baseCurrency))+'</strong><small>active balances</small></div>';const banks=active.filter(a=>a.connection?.provider);connections.innerHTML=banks.length?banks.map(renderAccountCard).join(""):'<div class="empty-state bank-empty"><strong>No bank connections yet.</strong><span>Use Demo Bank to test the full sync pipeline, or connect a real provider when credentials are available.</span></div>';full.innerHTML=active.length?active.map(renderAccountCard).join(""):'<div class="empty-state"><strong>No money nodes yet.</strong><span>Add an account or connect a bank to start tracking your wealth.</span></div>';if(archivedEl)archivedEl.innerHTML=archived.length?archived.map(renderAccountCard).join(""):'<div class="empty-state">Archived accounts will appear here.</div>';}

function renderActivity() {
  const el = $("activityList");
  const context = getAppContext(); const allowed = new Set(contextAccountIds(context));
  const rows = state.transactions.filter(t => context.scope === "transaction" ? t.id === context.transactionId : (!allowed.size || allowed.has(t.sourceAccountId) || allowed.has(t.destinationAccountId))).slice().sort((a,b)=>b.createdAt-a.createdAt).slice(0,5);
  if (!rows.length) {
    el.innerHTML = '<div class="empty-state">Transactions will appear here.</div>';
    return;
  }
  el.innerHTML = rows.map(t => {
    const source = account(t.sourceAccountId);
    const destination = account(t.destinationAccountId);
    const direction = transactionDirection(t);
    const sign = direction === "out" ? "−" : direction === "in" ? "+" : "";
    const context = t.type === "transfer"
      ? `${source ? escapeHtml(source.name) : "Unknown"} → ${destination ? escapeHtml(destination.name) : "Unknown"}`
      : source ? escapeHtml(source.name) : "";
    return `
      <div class="activity-row interactive-row" data-transaction-id="${escapeHtml(t.id)}" tabindex="0" role="button">
        <div>
          <div class="row-title-with-context"><span>${escapeHtml(transactionLabel(t))}</span>${context.scope==="transaction"&&context.transactionId===t.id?'<span class="context-link-badge">Selected</span>':context.scope!=="global"&&((context.scope==="account"&&contextAccountIds(context).includes(t.sourceAccountId))||(context.scope==="goal"&&contextAccountIds(context).some(id=>id===t.sourceAccountId||id===t.destinationAccountId)))?'<span class="context-link-badge">Connected</span>':""}</div>
          <div class="muted">${escapeHtml(t.date)} · ${context}</div>
        </div>
        <span class="amount" data-financial-value>${sign}${escapeHtml(state.settings.privacyHidden ? "••••••" : money(t.amount, t.currency))}</span>
      </div>
    `;
  }).join("");
}

























function importTransaction(input, options = {}) {
  const handling = input.suggestedType ? { type: input.suggestedType, suggestedSourceAccountId: input.suggestedSourceAccountId || null, destinationAccountId: input.suggestedDestinationAccountId || null, confidence: input.handlingConfidence, reason: input.handlingReason } : suggestTransactionHandling(input);
  const suggestion = input.suggestedCategory
    ? { category: input.suggestedCategory, confidence: input.categoryConfidence, reason: input.categoryReason }
    : suggestTransactionCategory({
        description: input.description,
        note: input.note,
        reference: input.reference,
        providerCategory: input.providerCategory
      });
  const suggestedCategory = suggestion?.category || null;
  const category = input.category && input.category !== "Other" && input.category !== "Imported income"
    ? input.category
    : (suggestedCategory || input.category || "");
  const external = input.external && typeof input.external === 'object' ? {
    provider: input.external.provider || null,
    providerTransactionId: input.external.providerTransactionId || null,
    importedAt: input.external.importedAt || new Date().toISOString(),
    lastSeenAt: new Date().toISOString()
  } : null;
  const existing = findImportedTransaction(external);
  if (existing) {
    existing.external = { ...(existing.external || {}), ...external, lastSeenAt: new Date().toISOString() };
    if (options.updateExisting && input.note) existing.note = input.note;
    return { transaction: existing, duplicate: true };
  }
  const pair = input.suggestedPairTransactionId ? {
    transactionId: input.suggestedPairTransactionId,
    confidence: input.suggestedPairConfidence,
    reason: input.suggestedPairReason
  } : findTransferCounterpart(input);
  const transaction = addTransaction({
    ...input,
    category,
    suggestedCategory,
    categoryConfidence: suggestion?.confidence ?? null,
    categoryReason: suggestion?.reason || "",
    suggestedType: handling?.type || null,
    suggestedDestinationAccountId: handling?.destinationAccountId || null,
    suggestedPairTransactionId: pair?.transactionId || null,
    suggestedPairCandidates: pair?.candidates?.map(candidate => candidate.transactionId) || [],
    suggestedPairCandidateMeta: Object.fromEntries((pair?.candidates || []).map(candidate => [candidate.transactionId, { confidence: candidate.confidence, reason: candidate.reason }])),
    suggestedPairConfidence: pair?.confidence ?? null,
    suggestedPairReason: pair?.reason || "",
    handlingConfidence: handling?.confidence ?? null,
    handlingReason: handling?.reason || "",
    status: input.status || 'needs_review',
    external
  });
  return { transaction, duplicate: false };
}
function appendTransactionAudit(transaction, action, details = {}) {
  if (!transaction) return;
  const entry = {
    id: uid(),
    at: new Date().toISOString(),
    action: String(action || "updated"),
    actor: details.actor || "user",
    source: details.source || "manual",
    summary: String(details.summary || action || "Transaction updated"),
    changes: Array.isArray(details.changes) ? details.changes.slice(0, 12).map(change => ({
      field: String(change.field || ""),
      before: String(change.before ?? "").slice(0, 120),
      after: String(change.after ?? "").slice(0, 120)
    })) : []
  };
  transaction.auditTrail = Array.isArray(transaction.auditTrail) ? transaction.auditTrail : [];
  transaction.auditTrail.push(entry);
  transaction.auditTrail = transaction.auditTrail.slice(-40);
}

function transactionAuditValue(value) {
  if (value == null || value === "") return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function transactionAuditChanges(before, after, fields) {
  return fields.filter(([field]) => transactionAuditValue(before[field]) !== transactionAuditValue(after[field]))
    .map(([field, label]) => ({ field: label, before: transactionAuditValue(before[field]), after: transactionAuditValue(after[field]) }));
}

function addTransaction(input) {
  const tx = {
    id: uid(),
    type: input.type,
    status: input.status || "recorded",
    date: input.date || today(),
    createdAt: Date.now(),
    sourceAccountId: input.sourceAccountId || null,
    destinationAccountId: input.destinationAccountId || null,
    amount: Math.abs(Number(input.amount) || 0),
    currency: input.currency || state.settings.baseCurrency,
    receivedAmount: input.receivedAmount == null ? null : Math.abs(Number(input.receivedAmount) || 0),
    receivedCurrency: input.receivedCurrency || null,
    fxRate: input.fxRate == null ? null : Number(input.fxRate),
    fxSource: input.fxSource || null,
    category: input.category || "",
    description: String(input.description || input.note || ""),
    categorySource: input.categorySource === "user" ? "user" : null,
    suggestedCategory: input.suggestedCategory || null,
    categoryConfidence: Number.isFinite(Number(input.categoryConfidence)) ? Number(input.categoryConfidence) : null,
    categoryReason: input.categoryReason || "",
    potentialDuplicateOf: input.potentialDuplicateOf || null,
    potentialDuplicateStatus: input.potentialDuplicateStatus === "needs_review" ? "needs_review" : null,
    auditTrail: [],
    suggestedType: ["income","expense","transfer","withdrawal","adjustment"].includes(input.suggestedType) ? input.suggestedType : null,
    suggestedSourceAccountId: input.suggestedSourceAccountId || null,
    suggestedPairTransactionId: input.suggestedPairTransactionId || null,
    suggestedPairCandidates: Array.isArray(input.suggestedPairCandidates) ? [...new Set(input.suggestedPairCandidates.filter(Boolean))].slice(0, 4) : [],
    suggestedPairCandidateMeta: input.suggestedPairCandidateMeta && typeof input.suggestedPairCandidateMeta === "object" ? input.suggestedPairCandidateMeta : {},
    suggestedPairConfidence: Number.isFinite(Number(input.suggestedPairConfidence)) ? Number(input.suggestedPairConfidence) : null,
    suggestedPairReason: input.suggestedPairReason || "",
    pairedTransactionId: input.pairedTransactionId || null,
    suggestedDestinationAccountId: input.suggestedDestinationAccountId || null,
    handlingConfidence: Number.isFinite(Number(input.handlingConfidence)) ? Number(input.handlingConfidence) : null,
    handlingReason: input.handlingReason || "",
    note: input.note || "",
    recurringPaymentId: input.recurringPaymentId ? String(input.recurringPaymentId) : null,
    recurringOccurrenceDate: input.recurringOccurrenceDate || null,
    adjustmentSign: input.adjustmentSign === -1 ? -1 : 1,
    linkedGoalIds: Array.isArray(input.linkedGoalIds) ? [...new Set(input.linkedGoalIds)] : [],
    external: input.external && typeof input.external === 'object' ? {
      provider: input.external.provider || null,
      providerTransactionId: input.external.providerTransactionId || null,
      importedAt: input.external.importedAt || new Date().toISOString(),
      lastSeenAt: input.external.lastSeenAt || new Date().toISOString()
    } : null
  };
  appendTransactionAudit(tx, "created", { source: input.external?.provider ? "bank import" : "manual entry", summary: input.external?.provider ? "Imported from " + input.external.provider : "Created manually" });
  state.transactions.push(tx);
  emitStateEvent("transaction:updated", { action: "created", transaction: tx });
  return tx;
}

function applyTransaction(tx) {
  const source = account(tx.sourceAccountId);
  const destination = account(tx.destinationAccountId);

  if (tx.type === "income" && source) source.balance += tx.amount;
  if (tx.type === "expense" && source) source.balance -= tx.amount;
  if (tx.type === "withdrawal" && source) source.balance -= tx.amount;

  if (tx.type === "transfer") {
    if (!source || !destination) throw new Error("Both transfer accounts are required.");
    if (source.id === destination.id) throw new Error("Source and destination must be different.");
    source.balance -= tx.amount;
    const received = tx.receivedAmount ?? convert(tx.amount, tx.currency, destination.currency, tx.fxRate);
    destination.balance += received;
  }

  if (tx.type === "adjustment" && source) {
    source.balance += tx.amount;
  }
}



function reviewDeskTransactions() {
  return state.transactions.filter(t =>
    t.potentialDuplicateStatus === "needs_review" ||
    t.status === "needs_review" ||
    (t.external?.provider && t.suggestedCategory &&
      Number.isFinite(Number(t.categoryConfidence)) && Number(t.categoryConfidence) < 0.8 &&
      t.status !== "superseded")
  ).sort((x,y) => new Date(y.date || 0).getTime() - new Date(x.date || 0).getTime() || y.createdAt - x.createdAt);
}

function moveReviewDesk(offset) {
  const queue = reviewDeskTransactions();
  const currentId = $("transactionDialog")?.dataset.transactionId;
  const index = queue.findIndex(t => t.id === currentId);
  const next = queue[index + offset];
  if (next) openTransactionDetail(next.id);
}

function renderReviewQueue() {
  const host = $("activityReviewQueue");
  if (!host) return;
  const flagged = reviewDeskTransactions();
  const needsReview = state.transactions.filter(t => t.status === "needs_review");
  const possibleDuplicates = state.transactions.filter(t => t.potentialDuplicateStatus === "needs_review");
  const lowConfidence = state.transactions.filter(t =>
    t.external?.provider && t.suggestedCategory &&
    Number.isFinite(Number(t.categoryConfidence)) && Number(t.categoryConfidence) < 0.8 &&
    t.status !== "superseded"
  );
  host.hidden = !flagged.length;
  if (!flagged.length) { host.innerHTML = ""; return; }
  const reviewCount = needsReview.length;
  const categoryCount = lowConfidence.length;
  host.innerHTML =
    '<div class="review-queue-head"><div><span class="eyebrow">LEDGER CHECK</span><strong>' + flagged.length + ' item' + (flagged.length === 1 ? "" : "s") + ' worth checking</strong><span class="muted">' +
    reviewCount + ' awaiting confirmation · ' + categoryCount + ' low-confidence categorisation · ' + possibleDuplicates.length + ' possible duplicates' +
    '</span></div><button id="reviewQueueOpen" type="button">Open review desk</button></div>' +
    '<div class="review-queue-list">' + flagged.slice(0,4).map(t => {
      const source = account(t.sourceAccountId);
      const reason = t.potentialDuplicateStatus === "needs_review" ? "Possible duplicate" : t.status === "needs_review" ? "Needs confirmation" : "Check category · " + Math.round((Number(t.categoryConfidence) || 0) * 100) + "% confidence";
      return '<button class="review-queue-item" data-review-transaction="' + escapeHtml(t.id) + '"><span><strong>' + escapeHtml(transactionLabel(t)) + '</strong><small>' + escapeHtml(t.date) + ' · ' + escapeHtml(source?.name || "Unknown account") + ' · ' + escapeHtml(reason) + '</small></span><strong>' + escapeHtml(state.settings.privacyHidden ? "••••••" : money(t.amount,t.currency)) + '</strong></button>';
    }).join("") + '</div>' +
    (flagged.length > 4 ? '<div class="muted review-queue-more">+' + (flagged.length - 4) + ' more in the review desk</div>' : "");
  host.querySelector("#reviewQueueOpen")?.addEventListener("click", () => {
    $("activitySearch").value = "__review__";
    renderFullViews();
  });
  host.querySelectorAll("[data-review-transaction]").forEach(button => {
    button.addEventListener("click", () => openTransactionDetail(button.dataset.reviewTransaction));
  });
}

async function loadActivityCursorPage({ reset = false } = {}) {
  const el = $("activityFullList");
  if (!el) return;
  if (reset) {
    activityRequestSequence += 1;
    activityCursor = null;
    activityCursorRows = [];
    activityCursorHasMore = false;
    activityCursorLoading = false;
    el.innerHTML = '<div class="empty-state">Loading activity…</div>';
  } else if (activityCursorLoading || !activityCursorHasMore || !activityCursor) return;
  const requestSequence = activityRequestSequence;
  const rawSearch = ($("activitySearch")?.value || "").trim().toLowerCase();
  const reviewOnly = rawSearch === "__review__";
  const context = getAppContext();
  const allowedIds = context.scope === "global" ? [] : contextAccountIds(context);
  const options = {
    limit: ACTIVITY_PAGE_SIZE, cursor: activityCursor,
    fromDate: $("activityFromDate")?.value || "", toDate: $("activityToDate")?.value || "",
    type: $("activityTypeFilter")?.value || "all", status: $("activityStatusFilter")?.value || "all",
    category: $("activityCategoryFilter")?.value || "all", reviewOnly, includeSuperseded: reviewOnly,
    searchTokens: reviewOnly ? [] : rawSearch.split(/\s+/).filter(Boolean),
    accountSearchFields: state.accounts.map(a => ({ id: a.id, name: a.name, institution: a.institution })),
    accountIds: allowedIds, transactionId: context.scope === "transaction" ? context.transactionId : null
  };
  activityCursorLoading = true;
  try {
    const page = await storage.getTransactionPage(options);
    if (requestSequence !== activityRequestSequence) return;
    activityCursorRows = reset ? page.items : activityCursorRows.concat(page.items);
    activityCursor = page.nextCursor;
    activityCursorHasMore = page.hasMore;
    const rowsHtml = activityCursorRows.map(t => {
      const source = account(t.sourceAccountId), dest = account(t.destinationAccountId);
      const direction = transactionDirection(t);
      const sign = direction === "out" ? "−" : direction === "in" ? "+" : "";
      const detail = t.type === "transfer" ? (source?.name || "Unknown") + " → " + (dest?.name || "Unknown") : source?.name || "Unknown";
      const bankStatus = String(t.bankStatus || "").trim().toLowerCase();
      const transactionStatus = String(t.status || "").trim().toLowerCase();
      const lifecycleLabel = t.potentialDuplicateStatus === "needs_review" ? "Possible duplicate · review" : bankStatus === "pending" ? "Pending at bank · excluded" : bankStatus === "failed" ? "Failed · excluded" : bankStatus === "reversed" ? "Reversed · excluded" : transactionStatus === "needs_review" ? "Needs confirmation" : transactionStatus === "superseded" ? "Paired leg · excluded" : (t.external?.provider && t.suggestedCategory && Number.isFinite(Number(t.categoryConfidence)) && Number(t.categoryConfidence) < 0.8) ? "Check suggested category" : "Recorded";
      return '<div class="activity-row interactive-row" data-transaction-id="' + escapeHtml(t.id) + '" tabindex="0" role="button"><div><strong>' + escapeHtml(transactionLabel(t)) + '</strong><div class="muted">' + escapeHtml(t.date) + ' · ' + escapeHtml(detail) + (t.note ? " · " + escapeHtml(t.note) : "") + '</div></div><div class="activity-value"><strong data-financial-value>' + sign + escapeHtml(state.settings.privacyHidden ? "••••••" : money(t.amount,t.currency)) + '</strong><span class="muted">' + escapeHtml(lifecycleLabel) + (t.external?.provider ? " · " + escapeHtml(t.external.provider) : "") + '</span></div></div>';
    }).join("");
    const pagination = activityCursorHasMore ? '<div class="activity-pagination"><span class="muted">Showing ' + activityCursorRows.length.toLocaleString() + ' loaded transactions</span><button type="button" class="secondary" data-activity-load-more>Load ' + ACTIVITY_PAGE_SIZE + ' more</button></div>' : activityCursorRows.length ? '<div class="activity-pagination"><span class="muted">Showing all ' + activityCursorRows.length.toLocaleString() + ' matching transactions</span></div>' : "";
    el.innerHTML = rowsHtml || '<div class="empty-state">No matching activity.</div>';
    if (pagination) el.insertAdjacentHTML("beforeend", pagination);
  } catch (error) {
    if (requestSequence === activityRequestSequence) { console.warn("Indexed Activity query failed.", error); el.innerHTML = '<div class="empty-state">Activity could not be loaded. Change a filter to retry.</div>'; }
  } finally { if (requestSequence === activityRequestSequence) activityCursorLoading = false; }
}


function renderActivitySummary(){
  const host=$("activitySummary");if(!host)return;
  const flow=OmniPocketEngine.flowSummary(state,30),hidden=state.settings.privacyHidden;
  const fmt=value=>hidden?"••••••":money(value,state.settings.baseCurrency),net=flow.income-flow.expenses;
  host.innerHTML=[["Money in",fmt(flow.income),"Last 30 days"],["Money out",fmt(flow.expenses),"Last 30 days"],["Net cash flow",(net>=0?"+":"−")+fmt(Math.abs(net)),flow.count+" effective movements"]].map(([label,value,detail])=>'<article class="activity-summary-card"><span>'+escapeHtml(label)+'</span><strong>'+escapeHtml(value)+'</strong><small>'+escapeHtml(detail)+'</small></article>').join("");
}
function activityFilteredTransactions(){
  const query=String($("activitySearch")?.value||"").trim().toLowerCase(),reviewOnly=query==="__review__";
  const type=$("activityTypeFilter")?.value||"all",status=$("activityStatusFilter")?.value||"all",category=$("activityCategoryFilter")?.value||"all";
  const from=$("activityFromDate")?.value||"",to=$("activityToDate")?.value||"",context=getAppContext(),allowed=context.scope==="global"?null:new Set(contextAccountIds(context));
  return state.transactions.filter(tx=>{
    if(allowed&&!(allowed.has(tx.sourceAccountId)||allowed.has(tx.destinationAccountId)))return false;
    if(reviewOnly&&tx.status!=="needs_review"&&tx.potentialDuplicateStatus!=="needs_review")return false;
    if(type!=="all"&&tx.type!==type)return false;
    if(status==="needs_review"&&tx.status!=="needs_review"&&tx.potentialDuplicateStatus!=="needs_review")return false;
    if(status==="recorded"&&(tx.status!=="recorded"||["pending","failed","reversed"].includes(tx.bankStatus)))return false;
    if(["pending","failed","reversed"].includes(status)&&tx.bankStatus!==status)return false;
    if(category!=="all"&&tx.category!==category)return false;
    if(from&&tx.date<from)return false;if(to&&tx.date>to)return false;
    if(query&&!reviewOnly){const source=account(tx.sourceAccountId),dest=account(tx.destinationAccountId);const haystack=[transactionLabel(tx),tx.type,tx.status,tx.bankStatus,tx.category,tx.note,tx.description,tx.external?.merchantName,tx.external?.providerReference,tx.external?.providerTransactionId,tx.date,tx.amount,tx.currency,source?.name,source?.institution,dest?.name].join(" ").toLowerCase();if(!query.split(/\s+/).every(token=>haystack.includes(token)))return false;}
    return true;
  }).sort((a,b)=>String(b.date).localeCompare(String(a.date))||Number(b.createdAt)-Number(a.createdAt));
}
function exportActivityCsv(){
  const rows=activityFilteredTransactions();if(!rows.length){alert("There are no matching transactions to export.");return;}
  const columns=["date","type","category","description","note","amount","currency","status","bankStatus","sourceAccount","destinationAccount","reference","provider"];
  const cell=value=>'"'+String(value??"").replace(/"/g,'""')+'"';
  const data=[columns.join(","),...rows.map(tx=>{const source=account(tx.sourceAccountId),dest=account(tx.destinationAccountId);return[tx.date,tx.type,tx.category,tx.description,tx.note,tx.amount,tx.currency,tx.status,tx.bankStatus,source?.name,dest?.name,tx.external?.providerReference||tx.provenance?.reference||"",tx.external?.provider||""].map(cell).join(",");})].join("\r\n");
  const blob=new Blob(["\uFEFF",data],{type:"text/csv;charset=utf-8"}),url=URL.createObjectURL(blob),link=document.createElement("a");link.href=url;link.download="omnipocket-transactions-"+today()+".csv";link.click();URL.revokeObjectURL(url);
}
function clearActivityFilters(){
  ["activitySearch","activityFromDate","activityToDate"].forEach(id=>{const el=$(id);if(el)el.value="";});
  ["activityTypeFilter","activityStatusFilter","activityCategoryFilter"].forEach(id=>{const el=$(id);if(el)el.value="all";});
  activityFilterSignature="";renderFullViews();
}
function renderFullViews() {
  renderReviewQueue();
  renderActivitySummary();
  const accountsEl = $("accountsFullList");
  if (accountsEl) accountsEl.innerHTML = state.accounts.filter(a => !a.archived).map(a => `
    <div class="account-row account-full interactive-row" data-account-id="${escapeHtml(a.id)}" tabindex="0" role="button" aria-label="Open account">
      <div class="account-main"><span class="node">◉</span><div><div class="row-title-with-context"><strong>${escapeHtml(a.name)}</strong>${a.connection?.provider === "mono" ? '<span class="context-link-badge">Connected</span>' : ""}</div><div class="muted">${escapeHtml(a.institution || "Personal")} · ${escapeHtml(a.type)} · ${escapeHtml(a.currency)}</div></div></div>
      <div class="account-tools"><strong data-financial-value>${state.settings.privacyHidden ? "••••••" : escapeHtml(money(a.balance,a.currency))}</strong><button type="button" data-reconcile="${escapeHtml(a.id)}">Reconcile</button></div>
    </div>`).join("") || '<div class="empty-state">No accounts yet.</div>';

  const goalsEl = $("goalsFullList");
  if (goalsEl) goalsEl.innerHTML = state.goals.map(g => {
    const p = goalProgress(g);
    return `<div class="goal-row interactive-row" data-goal-id="${escapeHtml(g.id)}" tabindex="0" role="button" aria-label="Open goal"><div><strong>${escapeHtml(g.name)}</strong><div class="muted">${escapeHtml(state.settings.privacyHidden ? "••••••" : money(p.current,g.currency) + " of " + money(g.target,g.currency))} · ${p.pct.toFixed(0)}%${g.deadline ? " · "+escapeHtml(g.deadline) : ""}</div></div><span class="status-chip">${escapeHtml(g.status)}</span></div>`;
  }).join("") || '<div class="empty-state">No goals yet.</div>';

  const rawSearch = ($("activitySearch")?.value || "").trim().toLowerCase();
  const reviewOnly = rawSearch === "__review__";
  const query = reviewOnly ? "" : rawSearch;
  const tokens = query.split(/\s+/).filter(Boolean);
  const typeFilter = $("activityTypeFilter")?.value || "all";
  const statusFilter = $("activityStatusFilter")?.value || "all";
  const categoryFilter = $("activityCategoryFilter")?.value || "all";
  const fromDate = $("activityFromDate")?.value || "";
  const toDate = $("activityToDate")?.value || "";
  const categorySelect = $("activityCategoryFilter");
  if (categorySelect) {
    const selectedCategory = categorySelect.value || "all";
    const categories = [...new Set(state.transactions.map(t => String(t.category || "").trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
    categorySelect.innerHTML = '<option value="all">All categories</option>' + categories.map(category => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join("");
    categorySelect.value = categories.includes(selectedCategory) ? selectedCategory : "all";
  }
  const activityEl = $("activityFullList");
  const filterSignature = JSON.stringify({
    query: rawSearch, typeFilter, statusFilter,
    category: categorySelect?.value || "all", fromDate, toDate,
    context: typeof getAppContext === "function" ? getAppContext() : null
  });
  if (filterSignature !== activityFilterSignature) {
    activityFilterSignature = filterSignature;
    loadActivityCursorPage({ reset: true });
  }

  document.querySelectorAll("[data-reconcile]").forEach(button => {
    button.onclick = event => {
      event.stopPropagation();
      const a = account(button.dataset.reconcile);
      if (!a) return;
      $("reconcileMeta").textContent = a.name + " · " + a.currency + " · Current " + money(a.balance, a.currency);
      $("reconcileAmount").value = a.balance;
      $("reconcileNote").value = "";
      $("reconcileDialog").dataset.accountId = a.id;
      $("reconcileDialog").showModal();
    };
  });
}



let paymentCenterRows = [];
let paymentCenterFilter = "all";
function paymentStatusLabel(status){return String(status||"draft").replace(/_/g," ").replace(/\b\w/g,m=>m.toUpperCase());}
function paymentStatusTone(status){if(status==="completed")return"positive";if(status==="failed"||status==="cancelled")return"error";if(status==="needs_reconciliation")return"warning";if(status==="pending"||status==="initiated")return"syncing";return"local";}
function paymentProgressSteps(p){const s=p.status||"draft";return[["Intent created",true],["Bank route",["initiated","pending","completed"].includes(s)||p.method==="external_handoff"],["Bank transaction",s==="completed"],["Matched",s==="completed"&&p.last_verified_at]].map(([label,done])=>'<span class="'+(done?"is-done":"")+'"><i></i>'+label+"</span>").join("");}
function renderPaymentCenter(){
 const list=$("paymentCenterTimeline"),overview=$("paymentCenterOverview"); if(!list)return;
 const rows=paymentCenterRows.filter(p=>paymentCenterFilter==="all"||p.status===paymentCenterFilter);
 const counts={all:paymentCenterRows.length,awaiting_user:0,pending:0,completed:0,needs_reconciliation:0,failed:0}; paymentCenterRows.forEach(p=>{if(counts[p.status]!=null)counts[p.status]++;});
 if(overview)overview.innerHTML=[["TOTAL",counts.all],["AWAITING",counts.awaiting_user],["PENDING",counts.pending],["COMPLETED",counts.completed],["REVIEW",counts.needs_reconciliation]].map(([l,v])=>'<div class="account-overview-card"><small>'+l+'</small><strong>'+v+"</strong></div>").join("");
 list.innerHTML=rows.length?rows.map(p=>{const source=account(p.source_account_id),amount=money((Number(p.amount_minor)||0)/100,p.currency||"NGN");return'<button type="button" class="payment-card" data-payment-id="'+escapeHtml(p.id)+'"><div class="payment-card-head"><div><strong>'+escapeHtml(p.recipient_name||"Unnamed recipient")+'</strong><small>'+escapeHtml(p.recipient_bank_name||"External bank")+' · '+escapeHtml(p.method==="external_handoff"?"Bank app / USSD":p.provider==="demo"?"Demo bank":paymentStatusLabel(p.method||p.provider))+'</small></div><strong>'+escapeHtml(state.settings.privacyHidden?"••••":amount)+'</strong></div><div class="payment-card-meta"><span class="account-status-chip" data-tone="'+paymentStatusTone(p.status)+'">'+escapeHtml(paymentStatusLabel(p.status))+'</span><span>'+escapeHtml(source?.name||"No source")+'</span><span>'+escapeHtml(new Date(p.created_at).toLocaleString())+'</span></div><div class="payment-progress">'+paymentProgressSteps(p)+"</div></button>";}).join(""):'<div class="empty-state">No payments in this view.</div>';
}
async function refreshPaymentCenter(){const sb=getSupabaseClient();if(!sb){paymentCenterRows=[];renderPaymentCenter();return;}try{const {data,error}=await sb.from("omnipocket_payments").select("*").order("created_at",{ascending:false}).limit(100);if(error)throw error;paymentCenterRows=data||[];renderPaymentCenter();}catch(e){console.warn("Payment history unavailable:",e);renderPaymentCenter();}}
function openPaymentDetail(paymentId){const p=paymentCenterRows.find(x=>x.id===paymentId);if(!p)return;const d=document.createElement("dialog");d.className="app-dialog payment-detail-dialog";d.innerHTML='<div class="dialog-head"><div><span class="eyebrow">PAYMENT INTENT</span><h2>'+escapeHtml(p.recipient_name||"Payment")+'</h2><div class="muted">'+escapeHtml(paymentStatusLabel(p.status))+'</div></div><button type="button" class="icon-button" data-close>✕</button></div><div class="detail-balance"><strong>'+escapeHtml(state.settings.privacyHidden?"••••":money((Number(p.amount_minor)||0)/100,p.currency||"NGN"))+'</strong><span class="muted">'+escapeHtml(p.currency||"NGN")+'</span></div><div class="payment-detail-grid"><div><span>From</span><strong>'+escapeHtml(account(p.source_account_id)?.name||"—")+'</strong></div><div><span>Bank</span><strong>'+escapeHtml(p.recipient_bank_name||"—")+'</strong></div><div><span>Account</span><strong>'+escapeHtml(p.recipient_account_number||"—")+'</strong></div><div><span>Reference</span><strong>'+escapeHtml(p.provider_reference||"—")+'</strong></div></div><div class="detail-section"><div class="eyebrow">RECONCILIATION TIMELINE</div><div class="payment-progress">'+paymentProgressSteps(p)+'</div></div><div class="detail-callout">'+escapeHtml(p.error||(p.status==="awaiting_user"?"Complete the payment in your bank app or dialer. OmniPocket will wait for confirmation.":p.status==="completed"?"Payment confirmed; the completion can be reconciled against bank activity.":"Waiting for the provider or bank transaction to settle."))+'</div><div class="dialog-actions"><button type="button" data-close>Done</button></div>';document.body.appendChild(d);d.showModal();d.querySelectorAll("[data-close]").forEach(b=>b.addEventListener("click",()=>d.close()));d.addEventListener("close",()=>d.remove(),{once:true});}
function bindPaymentCenter(){ $("newPaymentPageButton")?.addEventListener("click",openPaymentFlow); $("refreshPaymentsButton")?.addEventListener("click",refreshPaymentCenter); $("paymentStatusFilters")?.addEventListener("click",e=>{const b=e.target.closest("[data-payment-filter]");if(!b)return;paymentCenterFilter=b.dataset.paymentFilter;document.querySelectorAll("[data-payment-filter]").forEach(x=>x.classList.toggle("is-active",x===b));renderPaymentCenter();}); $("paymentCenterTimeline")?.addEventListener("click",e=>{const b=e.target.closest("[data-payment-id]");if(b)openPaymentDetail(b.dataset.paymentId);});}

bindPaymentCenter();
refreshPaymentCenter();

async function openPaymentFlow() {
  const d=$("paymentDialog"); if(!d)return;
  const source=$("paymentSourceAccount");
  if(source) source.innerHTML=state.accounts.filter(a=>!a.archived).map(a=>'<option value="'+escapeHtml(a.id)+'">'+escapeHtml(a.name)+' · '+escapeHtml(money(a.balance,a.currency))+'</option>').join("");
  if(!state.accounts.some(a=>!a.archived)) { alert("Add an account before creating a payment."); return; }
  d.showModal();
}
function recordDemoPaymentLedger(p) {
  const source=account(p.source_account_id); if(!source || p.status!=="completed") return;
  const amount=(Number(p.amount_minor)||0)/100, txId="payment_"+p.id;
  if(state.transactions.some(t=>t.id===txId)) return;
  state.transactions.push({id:txId,type:"expense",amount,currency:p.currency||source.currency,narration:p.narration||("Payment to "+(p.recipient_name||"recipient")),category:"Transfer",date:today(),accountId:source.id,note:"Demo payment · "+(p.provider_reference||p.id),external:{provider:"demo",providerTransactionId:txId,paymentId:p.id,importedAt:new Date().toISOString(),lastSeenAt:new Date().toISOString()},bankStatus:"posted"});
  rebuildBalances();
}
async function submitOmniPayment() {
  const source=account($("paymentSourceAccount")?.value), amount=Number($("paymentAmount")?.value||0), provider=$("paymentProvider")?.value||"demo";
  if(!source){alert("Choose a source account.");return;} if(!Number.isFinite(amount)||amount<=0){alert("Enter a valid amount.");return;}
  if(amount>Number(source.balance||0)){alert("That amount is greater than the available balance.");return;}
  const recipientAccount=String($("paymentRecipientAccount")?.value||"").replace(/\D/g,"");
  if(recipientAccount.length<8){alert("Enter a valid recipient account number.");return;}
  const reference="omnipocket_"+Date.now()+"_"+crypto.randomUUID().slice(0,8), submit=$("paymentSubmit");
  if(submit){submit.disabled=true;submit.textContent="Creating…";}
  try {
    let payload=await supabaseFunction("omnipocket-payment-initiate",{provider,method:provider==="external_handoff"?"external_handoff":"bank_transfer",amountMinor:Math.round(amount*100),currency:source.currency,sourceAccountId:source.id,monoAccountId:source.connection?.provider==="mono"?source.connection.providerAccountId:null,recipientName:$("paymentRecipientName")?.value.trim(),recipientBankName:$("paymentRecipientBank")?.value.trim(),recipientBankCode:$("paymentRecipientBankCode")?.value.trim(),recipientAccountNumber:recipientAccount,narration:$("paymentNarration")?.value.trim(),reference,metadata:{ussdCode:$("paymentUssd")?.value.trim()||null}});
    let p=payload?.payment; if(!p)throw new Error(payload?.error||"Payment intent was not created.");
    if(provider==="demo"){
      const done=await supabaseFunction("omnipocket-payment-initiate",{action:"complete_demo",paymentId:p.id}); p=done?.payment||p; recordDemoPaymentLedger(p); saveState(); alert("Demo payment completed and matched to OmniPocket's local ledger.");
    } else if(provider==="external_handoff"){
      const ussd=String($("paymentUssd")?.value||"").trim();
      if(/^\*[^#]+#$/.test(ussd)){ window.location.href="tel:"+ussd; }
      else { const textValue="OmniPocket payment\nRecipient: "+$("paymentRecipientName").value+"\nBank: "+$("paymentRecipientBank").value+"\nAccount: "+recipientAccount+"\nAmount: "+money(amount,source.currency)+"\nNarration: "+($("paymentNarration").value||"Payment"); if(navigator.share) await navigator.share({title:"OmniPocket payment",text:textValue}).catch(()=>{}); else if(navigator.clipboard) await navigator.clipboard.writeText(textValue).catch(()=>{}); alert("Payment intent saved. Open your bank app and complete the transfer using the recipient details."); }
    } else alert("Payment intent created. Current provider status: "+paymentStatusLabel(p.status)+".");
    $("paymentDialog")?.close(); $("paymentForm")?.reset(); await refreshPaymentCenter(); render();
  } catch(e){ alert(e?.message||"Payment could not be created."); }
  finally { if(submit){submit.disabled=false;submit.textContent="Continue";} }
}


function renderServicesFx(){
 const amount=Number($("servicesFxAmount")?.value),from=$("servicesFxFrom")?.value||"NGN",to=$("servicesFxTo")?.value||"USD",result=$("servicesFxResult"),label=$("servicesFxRate");
 if(!result||!label)return;if(!Number.isFinite(amount)||amount<0){result.textContent="Enter a valid amount";label.textContent="";return;}
 result.textContent=money(convert(amount,from,to),to);const r=rate(from,to);
 label.textContent=(Number.isFinite(r)?"1 "+from+" ≈ "+Number(r).toLocaleString(undefined,{maximumFractionDigits:6})+" "+to:"Rate unavailable")+" · "+(state.settings.fx?.source||"bundled rates")+(state.settings.fx?.updatedAt?" · Updated "+new Date(state.settings.fx.updatedAt).toLocaleString():"");
}
function launchUssd(code){
 const normalized=String(code||"").trim();if(!/^\*[0-9*]+#$/.test(normalized))return alert("Enter a valid USSD code, starting with * and ending with #.");
 if(!confirm("Open this USSD code in your phone dialer? Your bank or network will handle the transaction; OmniPocket cannot verify the result."))return;
 window.location.href="tel:"+normalized.replace(/#/g,"%23");
}
document.addEventListener("input",e=>{if(e.target.matches("#servicesFxAmount"))renderServicesFx();});
document.addEventListener("change",e=>{if(e.target.matches("#servicesFxFrom,#servicesFxTo"))renderServicesFx();});
document.addEventListener("click",e=>{
 if(e.target.closest("#servicesFxSwap")){const x=$("servicesFxFrom"),y=$("servicesFxTo");if(x&&y){const v=x.value;x.value=y.value;y.value=v;renderServicesFx();}return;}
 if(e.target.closest("#servicesRefreshFx")){refreshFxRates().then(renderServicesFx);return;}
 const action=e.target.closest("[data-service-action]")?.dataset.serviceAction;if(!action)return;
 if(action==="buy-data"){navigate("Services");window.openServiceCheckout?.("data");return;}if(action==="airtime-recharge"){navigate("Services");window.openServiceCheckout?.("airtime");return;}if(action==="buy-data-ussd"){launchUssd("*312#");return;}if(action==="airtime-recharge-ussd"){launchUssd("*311#");return;}if(action==="check-airtime-balance"){launchUssd("*310#");return;}if(action==="check-data-balance"){launchUssd("*323#");return;}if(action==="share-mobile"){launchUssd("*321#");return;}if(action==="gtbank-buy-data"){launchUssd("*737*4#");return;}if(action==="check-balance"){launchUssd("*737*6*1#");return;}
 if(action==="custom-ussd"){const code=prompt("Enter your bank or network USSD code (for example, *123#):");if(code)launchUssd(code);return;}
 if(action==="send-money"||action==="ussd-transfer"||action==="kuda-topup"){
  const kuda=action==="kuda-topup",d=document.createElement("dialog");d.className="app-dialog";
  d.innerHTML=kuda?'<div class="dialog-head"><div><span class="eyebrow">GTBANK · KUDA</span><h2>Top up Kuda</h2><p class="muted">Prepare a GTBank USSD top-up. Confirm details with your bank.</p></div><button type="button" class="icon-button" data-close>✕</button></div><form class="form-grid"><label>Amount (NGN)<input name="amount" inputmode="numeric" pattern="[0-9]+" required></label><div class="dialog-actions"><button type="button" class="secondary" data-close>Cancel</button><button type="submit" class="primary">Open dialer</button></div></form>':'<div class="dialog-head"><div><span class="eyebrow">GTBANK · USSD TRANSFER</span><h2>Transfer with USSD</h2><p class="muted">Generate a code, then complete it with your bank.</p></div><button type="button" class="icon-button" data-close>✕</button></div><form class="form-grid"><label>Destination bank<select name="bank"><option value="gt">GTBank</option><option value="other">Other bank</option></select></label><label>Amount (NGN)<input name="amount" inputmode="numeric" pattern="[0-9]+" required></label><label>10-digit account number<input name="account" inputmode="numeric" maxlength="10" minlength="10" pattern="[0-9]{10}" required></label><div class="dialog-actions"><button type="button" class="secondary" data-close>Cancel</button><button type="submit" class="primary">Open dialer</button></div></form>';
  document.body.appendChild(d);d.showModal();d.querySelectorAll("[data-close]").forEach(b=>b.addEventListener("click",()=>d.close()));d.addEventListener("close",()=>d.remove(),{once:true});
  d.querySelector("form").addEventListener("submit",ev=>{ev.preventDefault();const data=new FormData(ev.currentTarget),amount=String(data.get("amount")||"").trim(),acct=String(data.get("account")||"").trim();if(!/^[0-9]{1,9}$/.test(amount)||Number(amount)<=0)return alert("Enter a valid whole-number amount.");if(!kuda&&!/^[0-9]{10}$/.test(acct))return alert("Account number must contain exactly 10 digits.");const code=kuda?"*737*50*"+String(Number(amount))+"*416#":(data.get("bank")==="gt"?"*737*1*":"*737*2*")+String(Number(amount))+"*"+acct+"#";d.close();launchUssd(code);});
 }
});

function navigate(page) {
  const names = ["Home","Services","Accounts","Goals","Activity","Payments","Calendar","Insights","Budgets","Recurring","AI","More"];
  names.forEach(name => {
    const view = $("page"+name);
    if (view) view.hidden = name !== page;
  });
  document.querySelectorAll(".nav-item[data-page]").forEach(button => button.classList.toggle("active", button.dataset.page === page));
  document.querySelector(".main-content")?.scrollTo({top:0,behavior:"smooth"});
  if(page === "Payments") refreshPaymentCenter();
  if(page === "Services") renderServicesFx();
  if(page === "Calendar") renderCalendarPage();
  if(page === "Insights") renderInsightsPage();
  if(page === "Budgets") window.OmniPocketManagement?.renderBudgets();
  if(page === "Recurring") window.OmniPocketManagement?.renderRecurring();
}

document.addEventListener("change", event => {
  if(event.target.matches("#moneyOverviewPeriod"))renderMoneyOverview();
  if(event.target.matches("#reportPeriod"))renderFinancialReports();
});
document.addEventListener("click", event => {
  const reportMonth=event.target.closest("[data-report-month]");
  const reportCategory=event.target.closest("[data-report-category]");
  if(reportMonth||reportCategory){
    navigate("Activity");
    const range=reportMonth?{start:reportMonth.dataset.reportMonth+"-01",end:reportMonth.dataset.reportMonth+"-"+String(new Date(Number(reportMonth.dataset.reportMonth.slice(0,4)),Number(reportMonth.dataset.reportMonth.slice(5,7)),0).getDate()).padStart(2,"0")}:reportRange($("reportPeriod")?.value||"12");
    $("activityFromDate").value=range.start;$("activityToDate").value=range.end;
    $("activityTypeFilter").value=reportCategory?"expense":"all";
    $("activityCategoryFilter").value=reportCategory?reportCategory.dataset.reportCategory:"all";
    $("activitySearch").value="";loadActivityCursorPage();return;
  }
  const drill=event.target.closest("[data-money-drill]");
  if(drill){
    const kind=drill.dataset.moneyDrill;
    if(kind==="accounts"){navigate("Accounts");return;}
    navigate("Activity");
    const range=moneyOverviewPeriodRange($("moneyOverviewPeriod")?.value||"month");
    $("activityFromDate").value=range.start;$("activityToDate").value=range.end;
    $("activityTypeFilter").value=kind==="all"?"all":kind;
    $("activitySearch").value="";
    loadActivityCursorPage();
    return;
  }
  const pageButton=event.target.closest("[data-page]");
  if(pageButton){event.preventDefault();navigate(pageButton.dataset.page);return;}
  if(event.target.closest("#calendarPrev")){calendarMonth.setMonth(calendarMonth.getMonth()-1);renderCalendarPage();return;}
  if(event.target.closest("#calendarNext")){calendarMonth.setMonth(calendarMonth.getMonth()+1);renderCalendarPage();return;}
  if(event.target.closest("#calendarToday")){calendarMonth=new Date(new Date().getFullYear(),new Date().getMonth(),1);calendarSelectedDate=new Date().toISOString().slice(0,10);renderCalendarPage();return;}
  const calendarDay=event.target.closest("[data-calendar-date]");
  if(calendarDay){calendarSelectedDate=calendarDay.dataset.calendarDate;renderCalendarPage();return;}
});
document.addEventListener("click", event => {
  const loadMoreActivity = event.target.closest("[data-activity-load-more]");
  if (loadMoreActivity) {
    loadActivityCursorPage();
    return;
  }

  const reviewQueueOpen = event.target.closest("#reviewQueueOpen");
  if (reviewQueueOpen) {
    event.preventDefault();
    $("activitySearch").value = "__review__";
    renderFullViews();
    return;
  }
  const contextCrumb = event.target.closest("[data-context-index]");
  if (contextCrumb) {
    event.preventDefault();
    window.OmniPocketBus?.restoreHistory?.(Number(contextCrumb.dataset.contextIndex));
    return;
  }
  if (event.target.closest("#contextBackButton")) {
    event.preventDefault();
    window.OmniPocketBus?.goBack?.();
    return;
  }
  const relatedAccount=event.target.closest("[data-related-account]");
  if(relatedAccount){ event.preventDefault(); selectAccountContext(relatedAccount.dataset.relatedAccount); return; }
  const relatedGoal=event.target.closest("[data-related-goal]");
  if(relatedGoal){ event.preventDefault(); selectGoalContext(relatedGoal.dataset.relatedGoal); return; }
  const relatedTransaction=event.target.closest("[data-related-transaction]");
  if(relatedTransaction){ event.preventDefault(); selectTransactionContext(relatedTransaction.dataset.relatedTransaction); return; }
  const accountRow = event.target.closest("[data-account-id]");
  if (accountRow && !event.target.closest("button")) { selectAccountContext(accountRow.dataset.accountId); openAccountDetail(accountRow.dataset.accountId); }
  const goalRow = event.target.closest("[data-goal-id]");
  if (goalRow && !event.target.closest("button")) { selectGoalContext(goalRow.dataset.goalId); openGoalDetail(goalRow.dataset.goalId); }
  const goalLink = event.target.closest("[data-goal-from-account]");
  if (goalLink) { $("accountDetailDialog")?.close(); selectGoalContext(goalLink.dataset.goalFromAccount); openGoalDetail(goalLink.dataset.goalFromAccount); }
  const accountLink = event.target.closest("[data-account-from-goal]");
  if (accountLink) { $("goalDetailDialog")?.close(); selectAccountContext(accountLink.dataset.accountFromGoal); openAccountDetail(accountLink.dataset.accountFromGoal); }
});

document.addEventListener("keydown", event => {
  if (event.key !== "Enter" && event.key !== " ") return;
  const row = event.target.closest("[data-account-id], [data-goal-id], [data-transaction-id]");
  if (!row || event.target.closest("button, a, input, select, textarea")) return;
  event.preventDefault();
  row.click();
});

document.addEventListener("click", event => {
  const txRow = event.target.closest("[data-transaction-id]");
  if (txRow && !event.target.closest("button")) { selectTransactionContext(txRow.dataset.transactionId); openTransactionDetail(txRow.dataset.transactionId); }
});

$("accountDetailRefresh")?.addEventListener("click", () => refreshLocalAccount($("accountDetailDialog").dataset.accountId));
$("accountDetailDisconnect")?.addEventListener("click", () => disconnectBankAccount($("accountDetailDialog").dataset.accountId));$("accountDetailArchive")?.addEventListener("click",()=>archiveAccount($("accountDetailDialog").dataset.accountId));document.addEventListener("click",event=>{const restore=event.target.closest("[data-restore-account]");if(restore){event.preventDefault();archiveAccount(restore.dataset.restoreAccount);}});
$("syncAllBanksButton")?.addEventListener("click",async()=>{const b=$("syncAllBanksButton");if(b)b.disabled=true;try{await syncConnectedBankAccounts();render();}finally{if(b)b.disabled=false;}});
$("connectBankPageButton")?.addEventListener("click",()=>$("accountDialog")?.showModal());
$("bankConnectionsList")?.addEventListener("click",event=>{const sync=event.target.closest("[data-sync-account]");if(sync){requestBankSync(sync.dataset.syncAccount);return;}const manage=event.target.closest("[data-open-account]");if(manage)openAccountDetail(manage.dataset.openAccount);});
$("accountList")?.addEventListener("click",event=>{const manage=event.target.closest("[data-open-account]");if(manage)openAccountDetail(manage.dataset.openAccount);});
$("accountsFullList")?.addEventListener("click",event=>{const sync=event.target.closest("[data-sync-account]");if(sync){requestBankSync(sync.dataset.syncAccount);return;}const manage=event.target.closest("[data-open-account]");if(manage)openAccountDetail(manage.dataset.openAccount);});
$("accountDetailSync")?.addEventListener("click", () => requestBankSync($("accountDetailDialog").dataset.accountId));
$("accountDetailReconcile")?.addEventListener("click", () => {
  const id = $("accountDetailDialog").dataset.accountId;
  const a = account(id);
  if (!a) return;
  $("accountDetailDialog").close();
  $("reconcileMeta").textContent = a.name + " · " + a.currency + " · Current " + money(a.balance, a.currency);
  $("reconcileAmount").value = a.balance;
  $("reconcileNote").value = "";
  $("reconcileDialog").dataset.accountId = id;
  $("reconcileDialog").showModal();
});
$("transactionReviewPrevious")?.addEventListener("click", () => moveReviewDesk(-1));
$("transactionReviewNext")?.addEventListener("click", () => moveReviewDesk(1));
$("transactionEditButton")?.addEventListener("click", () => editTransaction($("transactionDialog").dataset.transactionId));
$("transactionDeleteButton")?.addEventListener("click", () => deleteTransaction($("transactionDialog").dataset.transactionId));
document.addEventListener("click", event => { const goalLink = event.target.closest("[data-goal-from-transaction]"); if (goalLink) { $("transactionDialog")?.close(); selectGoalContext(goalLink.dataset.goalFromTransaction); openGoalDetail(goalLink.dataset.goalFromTransaction); } });
document.addEventListener("click", event => { const tx = event.target.closest("[data-transaction-from-goal]"); if (tx) { $("goalDetailDialog")?.close(); selectTransactionContext(tx.dataset.transactionFromGoal); openTransactionDetail(tx.dataset.transactionFromGoal); } });
$("clearDashboardContext")?.addEventListener("click", () => window.OmniPocketBus?.clearContext?.());

$("transactionReviewButton")?.addEventListener("click", () => {
  const t = state.transactions.find(x => x.id === $("transactionDialog").dataset.transactionId);
  if (!t) return;
  const wasInReviewDesk = reviewDeskTransactions().some(item => item.id === t.id);
  const priorIndex = reviewDeskTransactions().findIndex(item => item.id === t.id);
  const previousStatus = t.status;
  t.status = t.status === "needs_review" ? "recorded" : "needs_review";
  appendTransactionAudit(t, "status_changed", { summary: t.status === "recorded" ? "Marked as recorded" : "Sent to review", changes: [{ field: "Status", before: previousStatus, after: t.status }] });
  rebuildBalances();
  saveState();
  const refreshedQueue = reviewDeskTransactions();
  if (wasInReviewDesk && t.status === "recorded") {
    const next = refreshedQueue[Math.min(Math.max(priorIndex, 0), refreshedQueue.length - 1)];
    if (next) openTransactionDetail(next.id);
    else $("transactionDialog").close();
  } else {
    openTransactionDetail(t.id);
  }
});

$("transactionCategoryCorrectionSave")?.addEventListener("click", () => {
  const t = state.transactions.find(x => x.id === $("transactionDialog").dataset.transactionId);
  const category = String($("transactionCategoryCorrectionInput")?.value || "").trim();
  if (!t?.external?.provider || !category) return;
  const previousCategory = t.category || "";
  if (category !== String(previousCategory).trim()) {
    t.categorySource = "user";
    appendTransactionAudit(t, "category_corrected", { summary: "Category corrected by you", changes: [{ field: "Category", before: previousCategory, after: category }] });
  }
  t.category = category;
  t.suggestedCategory = null;
  t.categoryConfidence = null;
  t.categoryReason = "";
  saveState();
  openTransactionDetail(t.id);
});
$("transactionDuplicateOpenMatch")?.addEventListener("click", () => {
  const t = state.transactions.find(x => x.id === $("transactionDialog").dataset.transactionId);
  if (t?.potentialDuplicateOf) openTransactionDetail(t.potentialDuplicateOf);
});
$("transactionDuplicateKeepBoth")?.addEventListener("click", () => {
  const t = state.transactions.find(x => x.id === $("transactionDialog").dataset.transactionId);
  if (!t || t.potentialDuplicateStatus !== "needs_review") return;
  appendTransactionAudit(t, "duplicate_kept", { summary: "Possible duplicate reviewed — kept both entries", changes: [{ field: "Duplicate review", before: "Needs review", after: "Keep both" }] });
  t.potentialDuplicateOf = null;
  t.potentialDuplicateStatus = null;
  saveState();
  openTransactionDetail(t.id);
});
$("transactionAcceptSuggestion")?.addEventListener("click", () => {
  const t = state.transactions.find(x => x.id === $("transactionDialog").dataset.transactionId);
  if (!t?.suggestedCategory) return;
  const acceptedCategory = t.suggestedCategory;
  appendTransactionAudit(t, "suggestion_accepted", { summary: "Accepted suggested category", source: "OmniPocket suggestion · confirmed by you", changes: [{ field: "Category", before: t.category || "—", after: acceptedCategory }] });
  t.category = acceptedCategory;
  t.suggestedCategory = null;
  t.categoryConfidence = null;
  t.categoryReason = "";
  saveState();
  openTransactionDetail(t.id);
});

$("transactionPair")?.addEventListener("click", event => {
  const button = event.target.closest("[data-transfer-candidate]");
  if (!button) return;
  const t = state.transactions.find(x => x.id === $("transactionDialog").dataset.transactionId);
  if (!t) return;
  const candidateId = button.dataset.transferCandidate;
  const candidate = state.transactions.find(x => x.id === candidateId);
  if (!candidate || candidate.status !== "needs_review" || candidate.type === t.type) return;
  t.suggestedPairTransactionId = candidate.id;
  t.suggestedPairConfidence = pairCandidateConfidence(t, candidate.id);
  t.suggestedPairReason = pairCandidateReason(t, candidate.id);
  saveState();
  openTransactionDetail(t.id);
});

$("transactionAcceptPair")?.addEventListener("click", () => {
  const t = state.transactions.find(x => x.id === $("transactionDialog").dataset.transactionId);
  const pair = state.transactions.find(x => x.id === t?.suggestedPairTransactionId);
  if (!t || !pair) return;

  // A transfer pair must be one outgoing leg and one incoming leg.
  if (!["income", "expense"].includes(t.type) || !["income", "expense"].includes(pair.type) || t.type === pair.type) {
    t.suggestedPairTransactionId = null;
    t.suggestedPairConfidence = null;
    t.suggestedPairReason = "";
    t.suggestedPairCandidates = [];
    t.suggestedPairCandidateMeta = {};
    saveState();
    openTransactionDetail(t.id);
    return;
  }

  const sourceTx = t.type === "expense" ? t : pair;
  const destinationTx = t.type === "income" ? t : pair;
  const source = account(sourceTx.sourceAccountId);
  const destination = account(destinationTx.sourceAccountId);
  if (!source || !destination || source.id === destination.id) return;

  appendTransactionAudit(t, "transfer_matched", { summary: "Matched statement entries as a transfer", source: "transfer matching · confirmed by you", changes: [{ field: "Type", before: t.type, after: "transfer" }, { field: "Paired entry", before: "Separate transaction", after: pair.id }] });
  t.type = "transfer";
  t.sourceAccountId = source.id;
  t.destinationAccountId = destination.id;
  t.amount = Math.abs(Number(sourceTx.amount) || 0);
  t.currency = sourceTx.currency;
  t.receivedAmount = Math.abs(Number(destinationTx.amount) || 0);
  t.receivedCurrency = destinationTx.currency;
  t.fxRate = t.currency === t.receivedCurrency
    ? 1
    : (t.receivedAmount && t.amount ? t.receivedAmount / t.amount : null);
  t.fxSource = t.currency === t.receivedCurrency ? "matched_statement" : "matched_statement";
  t.category = "Bank transfer";
  t.status = "recorded";
  t.suggestedPairTransactionId = null;
  t.suggestedPairConfidence = null;
  t.suggestedPairReason = "";
  t.suggestedPairCandidates = [];
  t.suggestedPairCandidateMeta = {};
  t.pairedTransactionId = pair.id;
  t.suggestedType = null;
  t.suggestedSourceAccountId = null;
  t.suggestedDestinationAccountId = null;
  t.handlingConfidence = null;
  t.handlingReason = "";

  pair.status = "superseded";
  pair.pairedTransactionId = t.id;
  pair.suggestedPairTransactionId = null;
  pair.suggestedPairConfidence = null;
  pair.suggestedPairReason = "";
  pair.suggestedPairCandidates = [];
  pair.suggestedPairCandidateMeta = {};
  pair.suggestedType = null;
  pair.suggestedSourceAccountId = null;
  pair.suggestedDestinationAccountId = null;
  pair.handlingConfidence = null;
  pair.handlingReason = "";

  rebuildBalances();
  saveState();
  openTransactionDetail(t.id);
});

$("transactionAcceptHandling")?.addEventListener("click", () => {
  const t = state.transactions.find(x => x.id === $("transactionDialog").dataset.transactionId);
  const source = account(t?.sourceAccountId);
  const suggestedSource = account(t?.suggestedSourceAccountId) || source;
  const destination = account(t?.suggestedDestinationAccountId);
  if (!t || t.suggestedType !== "transfer" || !source) return;
  if (!destination || !suggestedSource || suggestedSource.id === destination.id) {
    editTransaction(t.id);
    return;
  }
  appendTransactionAudit(t, "handling_accepted", { summary: "Confirmed suggested transfer handling", source: "OmniPocket suggestion · confirmed by you", changes: [{ field: "Type", before: t.type, after: "transfer" }, { field: "Destination", before: "Unassigned", after: destination.name }] });
  t.type = "transfer";
  t.sourceAccountId = suggestedSource.id;
  t.destinationAccountId = destination.id;
  t.category = "Bank transfer";
  t.suggestedType = null;
  t.suggestedSourceAccountId = null;
  t.suggestedDestinationAccountId = null;
  t.handlingConfidence = null;
  t.handlingReason = "";
  t.status = "recorded";
  rebuildBalances();
  saveState();
  openTransactionDetail(t.id);
});

$("editTxType")?.addEventListener("change", syncEditTransactionFields);

$("editTransactionForm")?.addEventListener("submit", event => {
  event.preventDefault();
  const t = state.transactions.find(x => x.id === $("editTransactionDialog").dataset.transactionId);
  if (!t) return;
  const beforeEdit = { type: t.type, sourceAccountId: t.sourceAccountId, destinationAccountId: t.destinationAccountId, amount: t.amount, receivedAmount: t.receivedAmount, currency: t.currency, date: t.date, category: t.category, note: t.note, status: t.status, linkedGoalIds: (t.linkedGoalIds || []).join(", ") };
  const amount = Number($("editTxAmount").value);
  const type = $("editTxType").value;
  const source = account($("editTxSource").value);
  const destination = account($("editTxDestination").value);
  if (!(amount > 0) || !source) return alert("Enter a valid amount and account.");
  if ((type === "transfer" || type === "withdrawal") && (!destination || destination.id === source.id)) return alert("Choose a different destination.");
  if (type === "withdrawal" && destination.type !== "cash") return alert("Cash out must land in a Cash account.");
  // Editing a paired transfer re-opens its superseded counterpart so the
  // user does not leave the ledger with a permanently hidden orphan leg.
  if (t.pairedTransactionId) {
    const paired = state.transactions.find(x => x.id === t.pairedTransactionId);
    if (paired) {
      paired.status = "needs_review";
      paired.pairedTransactionId = null;
    }
    t.pairedTransactionId = null;
  }
  if (t.external?.provider === "mono") {
    const manualEdits = new Set(t.external.manualEdits || []);
    if (type !== t.type) manualEdits.add("type");
    if (amount !== Number(t.amount)) manualEdits.add("amount");
    if (source.currency !== t.currency) manualEdits.add("currency");
    if (($("editTxDate").value || t.date) !== t.date) manualEdits.add("date");
    t.external = { ...t.external, manualEdits: [...manualEdits] };
  }
  t.suggestedPairTransactionId = null;
  t.suggestedPairCandidates = [];
  t.suggestedPairCandidateMeta = {};
  t.suggestedPairConfidence = null;
  t.suggestedPairReason = "";
  t.type = type;
  t.sourceAccountId = source.id;
  t.destinationAccountId = type === "transfer" || type === "withdrawal" ? destination.id : null;
  t.amount = amount;
  t.receivedAmount = type === "transfer" || type === "withdrawal" ? (Number($("editTxReceived").value) || convert(amount, source.currency, destination.currency, Number($("editTxFxRate").value) || null)) : null;
  t.receivedCurrency = type === "transfer" || type === "withdrawal" ? destination.currency : null;
  t.fxRate = type === "transfer" || type === "withdrawal" ? (Number($("editTxFxRate").value) || null) : null;
  t.fxSource = t.fxRate ? "manual" : (type === "transfer" || type === "withdrawal" ? "snapshot" : null);
  t.date = $("editTxDate").value || t.date;
t.category = $("editTxCategory").value.trim();
  if (t.category !== ($("editTransactionDialog").dataset.originalCategory || "")) t.categorySource = "user";
  t.suggestedCategory = null;
  t.categoryConfidence = null;
  t.categoryReason = "";
  t.note = $("editTxNote").value.trim();
  t.status = $("editTxStatus").value;
  t.linkedGoalIds = readTransactionGoals("editTxGoals");
  const afterEdit = { type: t.type, sourceAccountId: t.sourceAccountId, destinationAccountId: t.destinationAccountId, amount: t.amount, receivedAmount: t.receivedAmount, currency: t.currency, date: t.date, category: t.category, note: t.note, status: t.status, linkedGoalIds: (t.linkedGoalIds || []).join(", ") };
  const editFields = [["type","Type"],["sourceAccountId","Source account"],["destinationAccountId","Destination account"],["amount","Amount"],["receivedAmount","Received amount"],["currency","Currency"],["date","Date"],["category","Category"],["note","Note"],["status","Status"],["linkedGoalIds","Linked goals"]];
  const editChanges = transactionAuditChanges(beforeEdit, afterEdit, editFields);
  if (editChanges.length) appendTransactionAudit(t, "edited", { summary: "Transaction details edited", changes: editChanges });
  t.createdAt = Date.now();
  rebuildBalances();
  saveState();
  $("editTransactionDialog").close();
});

$("goalDetailEdit")?.addEventListener("click", () => {
  const g = state.goals.find(x => x.id === $("goalDetailDialog").dataset.goalId);
  if (!g) return;
  $("goalDetailDialog").close();
  $("goalName").value = g.name;
  $("goalTarget").value = g.target;
  $("goalCurrency").value = g.currency;
  $("goalDeadline").value = g.deadline || "";
  populateGoalAccounts(g.accountIds);
  $("goalDialog").dataset.editingId = g.id;
  $("goalDialog").showModal();
});










function accountConnectionStatus(a){const c=a?.connection;if(!c||!c.provider)return{label:"Local account",tone:"local",detail:"Managed entirely on this device."};if(a.archived)return{label:"Archived",tone:"warning",detail:"Account is archived. History is preserved and syncing is paused."};if(c.status!=="connected")return{label:"Disconnected",tone:"warning",detail:"Bank connection is disconnected. Imported history remains available."};if(c.syncStatus==="syncing")return{label:"Syncing",tone:"syncing",detail:"Bank data is being refreshed."};if(c.syncStatus==="error")return{label:"Sync failed",tone:"error",detail:c.lastSyncError||"The latest bank refresh failed."};const freshness=window.OmniPocketBank?.freshness?.(c.lastSyncedAt);if(c.syncStatus==="healthy"&&freshness?.state==="stale")return{label:"Stale",tone:"warning",detail:c.lastSyncedAt?"Last synced "+new Date(c.lastSyncedAt).toLocaleString()+" — refresh recommended.":"Bank connection is stale."};if(c.syncStatus==="healthy")return{label:"Connected",tone:"connected",detail:c.lastSyncedAt?"Last synced "+new Date(c.lastSyncedAt).toLocaleString():"Bank connection active."};return{label:"Connection needs attention",tone:"warning",detail:"The bank connection is not currently healthy."};}
function refreshLocalAccount(id){const a=account(id);if(!a)return;rebuildBalances();saveState();openAccountDetail(id);}
async function requestBankSync(id){const a=account(id);if(!a?.connection?.providerAccountId)return alert("This account is local. Use Reconcile to match it with your actual balance.");if(a.archived)return alert("Restore this archived account before syncing.");if(a.connection.syncStatus==="syncing")return alert("A sync for this bank account is already in progress. Please wait for it to finish.");const button=$("accountDetailSync");if(button)button.disabled=true;const startedAt=Date.now();a.connection.syncStatus="syncing";a.connection.lastSyncStartedAt=new Date(startedAt).toISOString();a.connection.lastSyncError="";saveState();openAccountDetail(id);try{if(a.connection.provider==="mock")await syncMockBankAccount();else if(a.connection.provider==="mono")await syncMonoAccount(a.connection.providerAccountId,a.name,a.id);else throw new Error("Unsupported bank provider: "+a.connection.provider);openAccountDetail(id);render();}catch(error){a.connection.syncStatus="error";a.connection.lastSyncError=error?.message||"Sync failed";a.connection.lastSyncCompletedAt=new Date().toISOString();a.connection.lastSyncDurationMs=Date.now()-startedAt;saveState();openAccountDetail(id);alert(a.connection.lastSyncError);}finally{if(button)button.disabled=false;}}

function openAccountDetail(id) {
  const a = account(id);
  if (!a) return;
  const txs = state.transactions.filter(t => t.sourceAccountId === id || t.destinationAccountId === id).sort((x,y) => y.createdAt - x.createdAt);
  const goals = state.goals.filter(g => g.accountIds.includes(id));
  $("accountDetailTitle").textContent = a.name;
  $("accountDetailMeta").textContent = [a.institution || "Personal", a.type, a.currency].join(" · ");
  $("accountDetailBalance").textContent = state.settings.privacyHidden ? "••••••" : money(a.balance, a.currency);
  $("accountDetailConverted").textContent = state.settings.privacyHidden ? "••••••" : "≈ " + money(convert(a.balance, a.currency, state.settings.baseCurrency), state.settings.baseCurrency);
  const connection = accountConnectionStatus(a);
  $("accountDetailStats").innerHTML = "<span>" + txs.length + " transaction" + (txs.length === 1 ? "" : "s") + "</span><span>" + (a.archived ? "Archived" : "Active") + "</span><span class=\"account-connection-chip\" data-tone=\"" + escapeHtml(connection.tone) + "\">" + escapeHtml(connection.label) + "</span>";
  const syncMeta = $("accountDetailSyncMeta");
  if (syncMeta) {
    const providerBalance = Number(a.connection?.providerBalance);
    const localBalance = Number(a.balance);
    const difference = Number.isFinite(providerBalance) && Number.isFinite(localBalance) ? providerBalance - localBalance : null;
    const reconciliation = difference == null ? "" : (Math.abs(difference) < 0.005
      ? '<div class="detail-callout reconciliation-match"><strong>Reconciled</strong><span>Provider and OmniPocket balance match.</span></div>'
      : '<div class="detail-callout reconciliation-warning"><strong>Balance mismatch</strong><span>Provider ' + escapeHtml(money(providerBalance,a.currency)) + ' · OmniPocket ' + escapeHtml(money(localBalance,a.currency)) + ' · Difference ' + escapeHtml(money(difference,a.currency)) + '</span></div>');
    syncMeta.innerHTML = '<strong>' + escapeHtml(connection.detail) + '</strong>' + (a.connection?.lastSyncError ? '<div class="account-sync-error">' + escapeHtml(a.connection.lastSyncError) + '</div>' : '') + reconciliation;
  }
  const historyHost=$("accountDetailSyncHistory"), history=a.connection?.syncHistory||[];
  if(historyHost){
    historyHost.hidden=!a.connection?.provider;
    historyHost.innerHTML=a.connection?.provider ? '<div class="eyebrow">SYNC HISTORY</div><div class="sync-history-list">'+(history.length?history.slice(0,8).map(h=>'<div class="sync-history-row"><span><strong>'+escapeHtml(h.status==="success"?"Successful sync":"Failed sync")+'</strong><small>'+escapeHtml(h.completedAt?new Date(h.completedAt).toLocaleString():"Unknown time")+'</small></span><span><strong>'+escapeHtml(String(h.importedCount||0))+'</strong><small>imported · '+escapeHtml(formatSyncDuration(h.durationMs))+'</small></span></div>').join(""):'<div class="empty-state">No sync runs yet.</div>')+'</div>' : "";
  }
  const syncButton = $("accountDetailSync");
  if (syncButton) { syncButton.hidden = !a.connection?.providerAccountId; syncButton.disabled = a.connection?.syncStatus === "syncing"; syncButton.textContent = a.connection?.syncStatus === "syncing" ? "Syncing…" : "Sync now"; }
  const disconnectButton = $("accountDetailDisconnect");
  if (disconnectButton) { disconnectButton.hidden = !a.connection?.provider; disconnectButton.textContent = a.connection?.status === "connected" ? "Disconnect bank" : "Reconnect bank"; }
  $("accountDetailGoals").innerHTML = goals.length ? goals.map(g => '<button class="link-row" data-goal-from-account="' + escapeHtml(g.id) + '"><strong>' + escapeHtml(g.name) + "</strong><span>" + escapeHtml(money(goalProgress(g).current, g.currency)) + "</span></button>").join("") : '<div class="empty-state">This account is not contributing to a goal.</div>';
  $("accountDetailActivity").innerHTML = txs.slice(0,8).map(t => {
    const incoming = t.destinationAccountId === id && t.sourceAccountId !== id;
    const sign = incoming ? "+" : transactionDirection(t) === "out" ? "−" : "";
    const other = t.sourceAccountId === id ? account(t.destinationAccountId) : account(t.sourceAccountId);
    const displayAmount = incoming && t.receivedAmount != null ? t.receivedAmount : t.amount;
    const displayCurrency = incoming && t.receivedCurrency ? t.receivedCurrency : t.currency;
    return '<div class="activity-row"><div><strong>' + escapeHtml(transactionLabel(t)) + "</strong><div class=\"muted\">" + escapeHtml(t.date) + " · " + escapeHtml(other?.name || "") + "</div></div><span class=\"amount\">" + sign + escapeHtml(money(displayAmount, displayCurrency)) + "</span></div>";
  }).join("") || '<div class="empty-state">No activity yet.</div>';
  $("accountDetailDialog").dataset.accountId = id;
  $("accountDetailDialog").showModal();
}

function editAccount(id) {
  const a = account(id);
  if (!a) return;
  $("editAccountName").value = a.name;
  $("editAccountInstitution").value = a.institution;
  $("editAccountType").value = a.type;
  $("editAccountCurrency").value = a.currency;
  $("editAccountDialog").dataset.accountId = id;
  $("editAccountDialog").showModal();
}

function archiveAccount(id){const a=account(id);if(!a)return;if(a.archived){a.archived=false;saveState();openAccountDetail(id);return;}if(!confirm("Archive "+a.name+"? Its history and bank connection data will be kept."))return;a.archived=true;saveState();$("accountDetailDialog")?.close();}
async function disconnectBankAccount(id){const a=account(id);if(!a?.connection?.provider)return;if(a.connection.status==="connected"||a.connection.status==="reconnecting"){if(!confirm("Disconnect "+a.name+"? OmniPocket will stop syncing it and preserve imported history."))return;const previousStatus=a.connection.status;try{if(a.connection.provider==="mono"){if(!a.connection.serverConnectionId)throw new Error("The server connection reference is missing. Reconnect this bank before unlinking it.");await supabaseFunction("mono-account-lifecycle",{connectionId:a.connection.serverConnectionId,action:"unlink"});}a.connection.status="disconnected";a.connection.syncStatus="paused";a.connection.lastSyncError="";a.connection.disconnectedAt=new Date().toISOString();saveState();openAccountDetail(id);render();}catch(error){a.connection.status=previousStatus;a.connection.syncStatus="error";a.connection.lastSyncError=error?.message||"Disconnect failed";saveState();openAccountDetail(id);alert(a.connection.lastSyncError);}return;}if(a.archived)return alert("Restore the account before reconnecting it.");if(a.connection.provider==="mock"){a.connection.status="connected";a.connection.syncStatus="syncing";a.connection.lastSyncError="";saveState();try{await syncMockBankAccount();openAccountDetail(id);render();}catch(error){a.connection.status="disconnected";a.connection.syncStatus="error";a.connection.lastSyncError=error.message||"Reconnect failed";saveState();openAccountDetail(id);}return;}a.connection.status="reconnecting";a.connection.syncStatus="syncing";saveState();render();window.__omnipocketReconnectAccountId=id;$("accountDetailDialog")?.close();$("accountName").value=a.name;$("accountInstitution").value=a.institution||"";$("accountDialog")?.showModal();try{const ok=await connectBankAccount();if(!ok)throw new Error("Reconnect was cancelled or did not complete.");}catch(error){a.connection.status="disconnected";a.connection.syncStatus="error";a.connection.lastSyncError=error.message||"Reconnect failed";saveState();render();}finally{window.__omnipocketReconnectAccountId=null;}}







function setupDynamicFields() {
  const destination = document.createElement("label");
  destination.id = "quickDestinationWrap";
  destination.style.display = "none";
  destination.innerHTML = 'Destination<select id="quickDestination"></select>';
  $("quickAccount").closest("label").after(destination);

  const received = document.createElement("label");
  received.id = "quickReceivedWrap";
  received.style.display = "none";
  received.innerHTML = '<span id="quickReceivedLabel">Received</span><input id="quickReceivedAmount" inputmode="decimal" type="number" min="0" step="0.01" placeholder="Leave blank to calculate">';
  $("quickDate").closest("label").before(received);

  const fx = document.createElement("label");
  fx.id = "quickFxWrap";
  fx.style.display = "none";
  fx.innerHTML = 'Actual FX rate <span class="muted">(optional)</span><input id="quickFxRate" inputmode="decimal" type="number" min="0" step="0.000001" placeholder="Leave blank for snapshot">';
  received.after(fx);

  const status = document.createElement("label");
  status.id = "quickStatusWrap";
  status.style.display = "none";
  status.innerHTML = 'Status<select id="quickStatus"><option value="recorded">Record now</option><option value="needs_review">Handle later</option></select>';
  $("quickNote").closest("label").after(status);

  const quickGoals = document.createElement("div");
  quickGoals.id = "quickTxGoals";
  quickGoals.className = "check-list";
  quickGoals.innerHTML = '<div class="field-label">Linked goals <span class="muted">(optional)</span></div><div class="muted">Link this movement to one or more goals. This is a relationship, not a separate allocation.</div>';
  $("quickNote").closest("label").after(quickGoals);

  const editGoals = document.createElement("div");
  editGoals.id = "editTxGoals";
  editGoals.className = "check-list";
  editGoals.innerHTML = '<div class="field-label">Linked goals <span class="muted">(optional)</span></div><div class="muted">Links explain which goals this activity relates to; they do not double-count money.</div>';
  $("editTxNote").closest("label").after(editGoals);

  $("quickAccount").addEventListener("change", syncTransferFields);
  $("quickDestination").addEventListener("change", syncTransferFields);
}

$("dashboardAddGoal")?.addEventListener("click", createGoal);
$("dashboardAddAccount")?.addEventListener("click", () => $("accountDialog").showModal());
$("fab")?.addEventListener("click", () => openQuick("expense"));
$("activityAddExpense")?.addEventListener("click",()=>openQuick("expense"));
$("activityAddIncome")?.addEventListener("click",()=>openQuick("income"));
$("activityAddTransfer")?.addEventListener("click",()=>openQuick("transfer"));
$("activityExportCsv")?.addEventListener("click",exportActivityCsv);
$("reportExportCsv")?.addEventListener("click",exportFinancialReport);
$("activityClearFilters")?.addEventListener("click",clearActivityFilters);
$("paymentButton")?.addEventListener("click",openPaymentFlow);document.addEventListener("click",e=>{const b=e.target.closest("[data-demo-scenario]");if(b)simulateDemoBankScenario(b.dataset.demoScenario);});$("paymentSubmit")?.addEventListener("click",submitOmniPayment);
document.querySelectorAll("[data-dashboard-quick]").forEach(button => {
  button.addEventListener("click", () => openQuick(button.dataset.dashboardQuick));
});
$("addAccountPageButton")?.addEventListener("click", () => $("accountDialog").showModal());
$("connectBankButton")?.addEventListener("click", connectBankAccount);
$("addGoalPageButton")?.addEventListener("click", () => createGoal());
$("menuButton")?.addEventListener("click", () => navigate("More"));

$("modeButton")?.addEventListener("click", () => {
  state.settings.mode = state.settings.mode === "offline" ? "hybrid" : "offline";
  $("modeButton").textContent = `Mode · ${state.settings.mode === "offline" ? "Offline" : "Hybrid"}`;
  saveState();
});

if (!$("themeButton")) {
  const settingsList = document.querySelector("#pageMore .settings-list");
  if (settingsList) {
    const themeButton = document.createElement("button");
    themeButton.type = "button";
    themeButton.id = "themeButton";
    themeButton.innerHTML = '<span class="material-symbols-outlined">dark_mode</span> Appearance · System';
    settingsList.prepend(themeButton);
  }
}

$("themeButton")?.addEventListener("click", () => {
  const api = window.OmniPocketTheme;
  if (!api) return;
  api.set(api.get() === "dark" ? "light" : "dark");
  syncThemeControl();
});

function syncThemeControl() {
  const button = $("themeButton");
  if (!button) return;
  const current = window.OmniPocketTheme?.get?.() || "light";
  button.innerHTML = '<span class="material-symbols-outlined">' + (current === "dark" ? "light_mode" : "dark_mode") + '</span> Appearance · ' + (current === "dark" ? "Dark" : "Light");
}
setTimeout(syncThemeControl, 0);

$("privacySettingsButton")?.addEventListener("click", () => {
  state.settings.privacyHidden = !state.settings.privacyHidden;
  syncPrivacyControls();
  saveState();
});

$("exportButton")?.addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `omnipocket-backup-${today()}.json`;
  link.click();
  URL.revokeObjectURL(url);
});

let pendingStatementImport = null;
let statementPreviewFilter = "all";

function statementMapping() {
  return {
    date: $("statementMapDate")?.value || "",
    description: $("statementMapDescription")?.value || "",
    reference: $("statementMapReference")?.value || "",
    amount: $("statementMapAmount")?.value || "",
    debit: $("statementMapDebit")?.value || "",
    credit: $("statementMapCredit")?.value || ""
  };
}
function statementProfileKey(accountTarget) {
  const institution = String(accountTarget?.institution || "").trim().toLowerCase();
  const accountName = String(accountTarget?.name || "default").trim().toLowerCase();
  return "omnipocket.statementProfile." + [institution, accountName].filter(Boolean).join("-").replace(/[^a-z0-9]+/g,"-");
}
function readStatementProfile(accountTarget) {
  try { return JSON.parse(localStorage.getItem(statementProfileKey(accountTarget)) || "null"); } catch { return null; }
}
function saveStatementProfile(accountTarget, mapping) {
  try { localStorage.setItem(statementProfileKey(accountTarget), JSON.stringify(mapping)); } catch {}
}
function effectiveStatementMapping(accountTarget, headers) {
  const saved = readStatementProfile(accountTarget);
  if (!saved) return null;
  const valid = Object.values(saved).every(value => !value || headers.includes(value));
  return valid ? saved : null;
}

function renderStatementMapping(headers) {
  const p = $("statementMappingPanel");
  if (!p) return;
  const preview = pendingStatementImport?.preview;
  const map = preview?.mapping || effectiveStatementMapping(account($("statementImportAccount")?.value), headers) || {};
  $("statementMapDate").innerHTML = statementHeaderOptions(headers, map.date, "Select date column");
  $("statementMapDescription").innerHTML = statementHeaderOptions(headers, map.description, "No description");
  $("statementMapReference").innerHTML = statementHeaderOptions(headers, map.reference, "No reference");
  $("statementMapAmount").innerHTML = statementHeaderOptions(headers, map.amount, "No signed amount");
  $("statementMapDebit").innerHTML = statementHeaderOptions(headers, map.debit, "No debit");
  $("statementMapCredit").innerHTML = statementHeaderOptions(headers, map.credit, "No credit");
  p.hidden = false;
}

function statementPreviewRowsForFilter(preview) {
  const rows = preview?.rows || [];
  switch (statementPreviewFilter) {
    case "transfer": return rows.filter(row => !row.invalid && row.suggestedType === "transfer");
    case "ambiguous": return rows.filter(row => !row.invalid && row.suggestedType === "transfer" && (!row.suggestedPairTransactionId || (row.suggestedPairCandidates?.length || 0) > 1));
    case "duplicate": return rows.filter(row => row.isDuplicate);
    case "invalid": return rows.filter(row => row.invalid);
    default: return rows;
  }
}

function renderStatementPreview() {
  const preview = pendingStatementImport?.preview;
  if (!preview) return;
  const rows = preview.rows || [];
  const valid = rows.filter(row => !row.invalid);
  const duplicateRows = valid.filter(row => row.isDuplicate);
  const stats = preview.stats || {
    valid: valid.length,
    invalid: rows.filter(row => row.invalid).length,
    duplicates: duplicateRows.length,
    likelyTransfers: valid.filter(row => row.suggestedType === "transfer").length,
    ambiguousTransfers: valid.filter(row => row.suggestedType === "transfer" && (!row.suggestedPairTransactionId || (row.suggestedPairCandidates?.length || 0) > 1)).length
  };
  const filterRows = statementPreviewRowsForFilter(preview);
  const filterLabels = [["all","All",rows.length],["transfer","Likely transfers",stats.likelyTransfers],["ambiguous","Ambiguous",stats.ambiguousTransfers],["duplicate","Duplicates",stats.duplicates],["invalid","Invalid",stats.invalid]];
  const filteredLabel = filterLabels.find(item => item[0] === statementPreviewFilter)?.[1] || "All";
  const filters = '<div class="statement-preview-filters" role="toolbar" aria-label="Statement preview filters">' +
    filterLabels.map(([key,label,count]) => '<button type="button" class="statement-preview-filter' + (statementPreviewFilter === key ? ' is-active' : '') + '" data-statement-preview-filter="' + key + '">' + escapeHtml(label) + ' <span>' + count + '</span></button>').join("") +
    '</div>';
  const batchActions = '<div class="statement-batch-analysis"><div class="statement-batch-analysis-head"><div><span class="eyebrow">BATCH ANALYSIS</span><strong>Review before importing</strong><span class="muted">Imported rows stay in the review queue until you record them.</span></div><span class="statement-batch-count">' + filterRows.length + ' shown</span></div>' +
    '<div class="statement-batch-metrics">' +
      '<button type="button" data-statement-preview-filter="transfer"><strong>' + stats.likelyTransfers + '</strong><span>likely transfers</span></button>' +
      '<button type="button" data-statement-preview-filter="ambiguous"><strong>' + stats.ambiguousTransfers + '</strong><span>ambiguous</span></button>' +
      '<button type="button" data-statement-preview-filter="duplicate"><strong>' + stats.duplicates + '</strong><span>probable duplicates</span></button>' +
      '<button type="button" data-statement-preview-filter="invalid"><strong>' + stats.invalid + '</strong><span>invalid rows</span></button>' +
    '</div><div class="statement-batch-action-row">' +
      (stats.ambiguousTransfers ? '<button type="button" class="secondary" data-statement-preview-filter="ambiguous">Review ambiguous transfers</button>' : '') +
      (stats.duplicates ? '<button type="button" class="secondary" data-statement-preview-filter="duplicate">Review duplicates</button>' : '') +
      (stats.invalid ? '<button type="button" class="secondary" data-statement-preview-filter="invalid">Show invalid rows</button>' : '') +
      (statementPreviewFilter !== "all" ? '<button type="button" class="text-button" data-statement-preview-filter="all">Show all rows</button>' : '') +
    '</div></div>';

  $("statementImportSummary").innerHTML = '<strong>' + stats.valid + ' valid</strong> · ' + stats.duplicates + ' duplicate' + (stats.duplicates === 1 ? "" : "s") + ' · ' + stats.invalid + ' invalid' +
    (stats.likelyTransfers ? ' · <strong>' + stats.likelyTransfers + ' likely transfer' + (stats.likelyTransfers === 1 ? "" : "s") + '</strong>' : '') +
    (stats.ambiguousTransfers ? ' · <strong>' + stats.ambiguousTransfers + ' need transfer review</strong>' : '');

  const visibleRows = filterRows.slice(0,12);
  $("statementImportPreview").innerHTML = batchActions + filters +
    '<div class="statement-preview-filter-label">' + escapeHtml(filteredLabel) + ' · ' + filterRows.length + ' row' + (filterRows.length === 1 ? "" : "s") + '</div>' +
    '<div class="statement-import-preview">' +
    (visibleRows.length ? visibleRows.map(row => {
      const candidateIds = row.suggestedPairCandidates || [];
      const candidateHtml = row.suggestedType === "transfer" && candidateIds.length ? '<div class="statement-transfer-candidates"><span class="eyebrow">TRANSFER MATCHES</span>' +
        candidateIds.slice(0,4).map(id => {
          const candidate = state.transactions.find(t => t.id === id);
          const confidence = Number(row.suggestedPairCandidateMeta?.[id]?.confidence ?? (id === row.suggestedPairTransactionId ? row.suggestedPairConfidence : 0)) || 0;
          const reason = row.suggestedPairCandidateMeta?.[id]?.reason || "Possible transfer match";
          const candidateAccount = candidate ? account(candidate.sourceAccountId)?.name || "Unknown account" : "Possible match";
          const candidateMeta = candidate ? candidate.date + " · " + money(candidate.amount,candidate.currency) : "Candidate no longer available";
          return '<button type="button" class="statement-transfer-candidate' + (id === row.suggestedPairTransactionId ? ' is-selected' : '') + '" data-transaction-from-statement="' + escapeHtml(id) + '"><span><strong>' + escapeHtml(candidateAccount) + '</strong><small>' + escapeHtml(candidateMeta) + '</small><small>' + escapeHtml(reason) + '</small></span><strong>' + Math.round(confidence * 100) + '%</strong></button>';
        }).join("") + (candidateIds.length > 4 ? '<small class="muted">+' + (candidateIds.length - 4) + ' more candidates</small>' : '') + '</div>' : "";
      const bits = [];
      if (row.suggestedCategory) bits.push('Category: ' + escapeHtml(row.suggestedCategory) + ' · ' + Math.round((Number(row.categoryConfidence) || 0) * 100) + '%');
      if (row.suggestedType === "transfer") bits.push('Handling: likely transfer' + (row.suggestedDestinationAccountId ? ' · matched account' : ' · destination needs review') + ' · ' + Math.round((Number(row.handlingConfidence) || 0) * 100) + '%');
      if (row.isDuplicate) bits.push('Probable duplicate — already imported');
      return '<div class="statement-import-row ' + (row.invalid ? 'statement-import-invalid ' : '') + (row.isDuplicate ? 'statement-import-duplicate' : '') + '"><span><strong>' + escapeHtml(row.date || ("Row " + row.rowNumber)) + '</strong><small>' + escapeHtml(row.description || row.reason || "No description") + '</small>' + bits.map(bit => '<small>' + bit + '</small>').join("") + candidateHtml + '</span><strong>' + (row.invalid ? escapeHtml(row.reason) : escapeHtml((row.signedAmount > 0 ? "+" : "−") + money(Math.abs(row.signedAmount),row.currency))) + '</strong></div>';
    }).join("") : '<div class="empty-state">No rows match this filter.</div>') +
    '</div>' + (filterRows.length > 12 ? '<div class="muted">Showing first 12 of ' + filterRows.length + ' rows.</div>' : '');
  $("statementImportConfirm").disabled = !valid.length;
}


$("statementImportPreview")?.addEventListener("click", event => {
  const filterButton = event.target.closest("[data-statement-preview-filter]");
  if (filterButton) {
    statementPreviewFilter = filterButton.dataset.statementPreviewFilter || "all";
    renderStatementPreview();
    return;
  }
  const candidateButton = event.target.closest("[data-transaction-from-statement]");
  if (candidateButton) {
    const candidateId = candidateButton.dataset.transactionFromStatement;
    const candidate = state.transactions.find(t => t.id === candidateId);
    if (candidate) {
      openTransactionDetail(candidateId);
    }
  }
});

$("statementImportButton")?.addEventListener("click", () => {
  const active = state.accounts.filter(a => !a.archived);
  if (!active.length) return alert("Add an account before importing a statement.");
  $("statementImportAccount").innerHTML = active.map(a => '<option value="' + escapeHtml(a.id) + '">' + escapeHtml(a.name) + ' · ' + escapeHtml(a.currency) + '</option>').join("");
  pendingStatementImport = null;
  statementPreviewFilter = "all";
  $("statementMappingPanel").hidden = true;
  $("statementImportSummary").textContent = "Choose an account and statement file.";
  $("statementImportPreview").innerHTML = "";
  $("statementImportConfirm").disabled = true;
  $("statementImportDialog").showModal();
});

$("statementImportFilePicker")?.addEventListener("change", async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const extension = file.name.toLowerCase().split(".").pop();
    let text = "";
    let parsed;
    if (extension === "csv") {
      text = await file.text();
      parsed = parseStatementCsv(text);
    } else {
      if (!window.XLSX) throw new Error("Excel support is still loading. Please try again in a moment.");
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true });
      if (!workbook.SheetNames.length) throw new Error("That workbook has no sheets.");
      const sheetName = workbook.SheetNames[0];
      const sheet = workbook.Sheets[sheetName];
      const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: false });
      if (matrix.length < 2) throw new Error("That spreadsheet needs a header row and at least one transaction.");
      const headers = matrix[0].map((h, idx) => String(h || "Column " + (idx + 1)).trim());
      parsed = { headers, rows: matrix.slice(1).map(values => Object.fromEntries(headers.map((h, idx) => [h, values[idx] ?? ""]))) };
    }
    if (!parsed.headers.length) throw new Error("That statement does not contain a usable header row.");
    pendingStatementImport = { text, fileName:file.name, workbookSheet: parsed, preview:null };
    if (extension !== "csv") pendingStatementImport.spreadsheetRows = parsed;
    renderStatementMapping(parsed.headers);
    $("statementImportSummary").textContent = parsed.rows.length + " data row" + (parsed.rows.length === 1 ? "" : "s") + " loaded. Check the mapping, then preview.";
  } catch (error) {
    pendingStatementImport = null;
    $("statementMappingPanel").hidden = true;
    $("statementImportSummary").textContent = error.message || "Could not read that CSV.";
    $("statementImportPreview").innerHTML = "";
    $("statementImportConfirm").disabled = true;
  } finally { event.target.value = ""; }
});

$("statementPreviewButton")?.addEventListener("click", () => {
  if (!pendingStatementImport?.workbookSheet) return;
  try {
    const targetAccount = account($("statementImportAccount").value);
    const mapping = statementMapping();
    pendingStatementImport.preview = pendingStatementImport.spreadsheetRows
      ? previewStatementImportObjects(pendingStatementImport.spreadsheetRows, targetAccount.id, mapping)
      : previewStatementImport(pendingStatementImport.text, targetAccount.id, mapping);
    if ($("statementRememberMapping")?.checked) saveStatementProfile(targetAccount, mapping);
    renderStatementPreview();
  } catch (error) {
    $("statementImportSummary").textContent = error.message || "Could not preview the statement.";
    $("statementImportPreview").innerHTML = "";
    $("statementImportConfirm").disabled = true;
  }
});

$("statementImportAccount")?.addEventListener("change", () => {
  if (!pendingStatementImport?.workbookSheet) return;
  try {
    const targetAccountId = $("statementImportAccount").value;
    const mapping = statementMapping();
    pendingStatementImport.preview = pendingStatementImport.spreadsheetRows
      ? previewStatementImportObjects(pendingStatementImport.spreadsheetRows, targetAccountId, mapping)
      : previewStatementImport(pendingStatementImport.text, targetAccountId, mapping);
    renderStatementMapping(pendingStatementImport.preview.headers);
    renderStatementPreview();
  } catch (error) {
    $("statementImportSummary").textContent = error.message || "Choose a valid account.";
  }
});

$("statementImportConfirm")?.addEventListener("click", () => {
  const rows = pendingStatementImport?.preview?.rows;
  if (!rows?.length) return;
  const result = importStatementRows(rows);
  $("statementImportDialog").close();
  pendingStatementImport = null;
  render();
  animateNewLedgerRows();
  alert(result.imported + " imported to the review queue." + (result.duplicates ? " " + result.duplicates + " duplicate" + (result.duplicates === 1 ? "" : "s") + " skipped." : "") + (result.invalid ? " " + result.invalid + " invalid row" + (result.invalid === 1 ? "" : "s") + " skipped." : ""));
});

$("importButton")?.addEventListener("click", () => $("importFile")?.click());
$("importFile")?.addEventListener("change", async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const imported = migrateState(JSON.parse(await file.text()));
    if (!confirm("Replace current OmniPocket data with this backup?")) return;
    state = imported;
    saveState();
    alert("Backup imported.");
  } catch {
    alert("That file is not a valid OmniPocket backup.");
  } finally {
    event.target.value = "";
  }
});

$("demoBankButton")?.addEventListener("click", connectDemoBankAccount);

$("accountForm").addEventListener("submit", event => {
  event.preventDefault();
  const accountData = {
    id: uid(),
    name: $("accountName").value.trim(),
    institution: $("accountInstitution").value.trim(),
    type: $("accountType").value,
    currency: $("accountCurrency").value,
    openingBalance: Number($("accountBalance").value) || 0,
    balance: Number($("accountBalance").value) || 0,
    archived: false,
    createdAt: Date.now()
  };
  if (!accountData.name) return;
  state.accounts.push(accountData);
  saveState();
  $("accountDialog").close();
  event.target.reset();
});

function saveEditedAccount(id, data) {
  const a = account(id);
  if (!a) return false;
  a.name = data.name;
  a.institution = data.institution;
  a.type = data.type;
  a.currency = data.currency;
  return true;
}



$("editAccountForm")?.addEventListener("submit", event => {
  event.preventDefault();
  const id = $("editAccountDialog").dataset.accountId;
  const name = $("editAccountName").value.trim();
  if (!id || !name) return alert("Give this account a name.");
  if (!saveEditedAccount(id, {
    name,
    institution: $("editAccountInstitution").value.trim(),
    type: $("editAccountType").value,
    currency: $("editAccountCurrency").value
  })) return;
  saveState();
  $("editAccountDialog").close();
  openAccountDetail(id);
});

$("goalForm")?.addEventListener("submit", saveGoalFromForm);

$("quickForm").addEventListener("submit", handleQuickSubmit);

$("privacyButton")?.addEventListener("click", () => {
  state.settings.privacyHidden = !state.settings.privacyHidden;
  saveState();
});

function syncPrivacyControls() {
  const hidden = Boolean(state.settings.privacyHidden);
  const top = $("privacyButton");
  if (top) {
    top.setAttribute("aria-label", hidden ? "Show balances" : "Hide balances");
    top.setAttribute("aria-pressed", String(hidden));
    const icon = top.querySelector(".material-symbols-outlined");
    if (icon) icon.textContent = hidden ? "visibility" : "visibility_off";
  }
  const settingsButton = $("privacySettingsButton");
  if (settingsButton) settingsButton.innerHTML = '<span class="material-symbols-outlined">' + (hidden ? "visibility" : "visibility_off") + '</span> Privacy · ' + (hidden ? "Hidden" : "Visible");
  document.querySelectorAll("[data-financial-value], #netWorth, #galaxyNetWorth").forEach(el => {
    el.classList.toggle("value-hidden", hidden);
    el.classList.toggle("value-visible", !hidden);
    el.dataset.valueHidden = String(hidden);
  });
}

function animateNewLedgerRows() {
  document.querySelectorAll("#activityFullList .activity-row, #activityList .activity-row, #accountsFullList .account-full").forEach((row, index) => {
    row.classList.add("ledger-item");
    row.style.setProperty("--ledger-index", String(Math.min(index, 18)));
  });
}

$("baseCurrencyButton")?.addEventListener("click", () => {
  $("baseCurrencySelect").value = state.settings.baseCurrency;
  $("currencyDialog").showModal();
});

$("currencyForm")?.addEventListener("submit", event => {
  event.preventDefault();
  state.settings.baseCurrency = $("baseCurrencySelect").value;
  saveState();
  $("currencyDialog").close();
});

$("reconcileForm")?.addEventListener("submit", event => {
  event.preventDefault();
  const a = account($("reconcileDialog").dataset.accountId);
  if (!a) return;
  const target = Number($("reconcileAmount").value);
  if (!Number.isFinite(target) || target < 0) return alert("Enter a valid balance.");
  const current = Number(a.balance) || 0;
  const delta = target - current;
  if (Math.abs(delta) < 0.0000001) {
    $("reconcileDialog").close();
    return;
  }
  const note = $("reconcileNote").value.trim() || "Balance reconciliation";
  addTransaction({
    type:"adjustment",
    sourceAccountId:a.id,
    amount:Math.abs(delta),
    currency:a.currency,
    category:delta > 0 ? "Reconciliation increase" : "Reconciliation decrease",
    adjustmentSign: delta > 0 ? 1 : -1,
    note,
    date:today()
  });
  rebuildBalances();
  saveState();
  $("reconcileDialog").close();
});

$("smartParseButton")?.addEventListener("click", parseClipboardText);
$("smartPasteButton")?.addEventListener("click", async () => {
  try { $("smartTextInput").value = await navigator.clipboard.readText(); parseClipboardText(); }
  catch { alert("Clipboard access was blocked. Paste the alert into the box instead."); }
});
$("smartApprove")?.addEventListener("click", approveSmartParse);
$("smartReceiptInput")?.addEventListener("change", event => {
  const file=event.target.files?.[0];
  if(file) { $("receiptStatus").textContent="Receipt selected. Local OCR adapter is ready for a bundled OCR engine; no image is uploaded by OmniPocket."; }
});
$("refreshFxButton")?.addEventListener("click", refreshFxRates);
let draggedWidgetId=null;
document.addEventListener("dragstart", event => { const widget=event.target.closest("[data-widget-id]"); if(!widget) return; draggedWidgetId=widget.dataset.widgetId; widget.classList.add("dragging"); });
document.addEventListener("dragend", event => { const widget=event.target.closest("[data-widget-id]"); widget?.classList.remove("dragging"); draggedWidgetId=null; });
document.addEventListener("dragover", event => { const target=event.target.closest("[data-widget-id]"); if(!target || !draggedWidgetId || target.dataset.widgetId===draggedWidgetId) return; event.preventDefault(); const root=$("dashboardGalaxy"); const dragged=root.querySelector("[data-widget-id='"+draggedWidgetId+"']"); if(!dragged) return; const rect=target.getBoundingClientRect(); root.insertBefore(dragged,event.clientY < rect.top+rect.height/2 ? target : target.nextSibling); });
document.addEventListener("drop", event => { if(!draggedWidgetId) return; const order=[...document.querySelectorAll("#dashboardGalaxy [data-widget-id]")].map(el=>el.dataset.widgetId); state.settings.dashboard.order=order; saveState(); });
$("dashboardCustomizeButton")?.addEventListener("click", () => {
  const hidden=state.settings.dashboard.hidden||[];
  document.querySelectorAll("[data-widget-hidden]").forEach(el=>el.checked=!hidden.includes(el.dataset.widgetHidden));
  const current=(state.settings.dashboard.order||["networth","trend","goals","accounts","activity","quick","fx","relations","insights","spending"]).slice();
  const select=$("widgetOrderSelect");
  if(select){
    const value=current.join(",");
    let option=[...select.options].find(o=>o.value===value);
    if(!option){ option=document.createElement("option"); option.value=value; option.textContent="Current workspace order"; select.appendChild(option); }
    select.value=value;
  }
  $("dashboardSettingsDialog").showModal();
});
$("dashboardSettingsForm")?.addEventListener("submit", event => {
  event.preventDefault();
  const order=($("widgetOrderSelect")?.value || "networth,trend,goals,accounts,activity,quick,fx,relations,insights,spending").split(",");
  const hidden=[...document.querySelectorAll("[data-widget-hidden]:not(:checked)")].map(el=>el.dataset.widgetHidden);
  state.settings.dashboard={...state.settings.dashboard,order,hidden};
  saveState();
  $("dashboardSettingsDialog").close();
});
document.addEventListener("click", event => {
  const widgetQuick=event.target.closest("[data-dashboard-quick]");
  if(widgetQuick) openQuick(widgetQuick.dataset.dashboardQuick);
});
document.querySelectorAll(".nav-item[data-page]").forEach(button => {
  button.addEventListener("click", () => navigate(button.dataset.page));
});
["activitySearch","activityTypeFilter","activityStatusFilter","activityCategoryFilter","activityFromDate","activityToDate"].forEach(id => {
  $(id)?.addEventListener(id === "activitySearch" ? "input" : "change", renderFullViews);
});
$("activitySearch")?.addEventListener("focus", () => {
  if ($("activitySearch").value === "__review__") $("activitySearch").value = "";
});
$("clearReviewButton")?.addEventListener("click", () => {
  navigate("Activity");
  const review = state.transactions.filter(t => t.status === "needs_review" || t.potentialDuplicateStatus === "needs_review" || (t.external?.provider && t.suggestedCategory && Number.isFinite(Number(t.categoryConfidence)) && Number(t.categoryConfidence) < 0.8));
  if (!review.length) return alert("No transactions need review.");
  $("activitySearch").value = "__review__";
  renderFullViews();
});
window.addEventListener("load", async () => {
  // Restore local state first, then refresh connected provider adapters.
  if ("serviceWorker" in navigator && location.protocol !== "file:") navigator.serviceWorker.register("sw.js");
  await bootstrapStorage();
  await window.OmniPocketSync?.start({
    getState: () => state,
    applyState: async next => {
      const migrated = migrateState(next);
      await storage.save(migrated);
      state = migrated;
      rebuildBalances();
      render();
    }
  });
  await handleMonoLinkReturn();
  syncConnectedBankAccounts().catch(error => console.warn("Automatic bank sync failed.", error));
  // Automatic refresh is intentionally opt-in to avoid starting a timer before the bank adapter is ready.\n  if (typeof window.scheduleAutomaticBankSync === "function") window.scheduleAutomaticBankSync();
});
