import assert from "node:assert/strict";
import fs from "node:fs";

const files = [
  "index.html", "styles.css", "sw.js", "manifest.webmanifest", "favicon.svg", "_build.js",
  "app.js", "google-drive-backup.js", "omni-ai.js", "omni-action-contract.js", "omni-action-center.js", "management-ui.js", "domain.js", "storage.js", "bus.js", "bank-core.js", "architecture.js",
  "diagnostics.js", "v1-completion.js", "production-hardening.js", "financial-services.js",
  "supabase-client.js", "sync-engine.js", "service-checkout.js",
  "bank-connection.js",
  "bank-sync-ui.js",
  "payments-ui.js",
  "importer.js",
  "quick-entry-ui.js",
  "transfer-helpers.js",
  "goals-ui.js",
  "accounts-ui.js",
];
for (const file of files) assert(fs.existsSync(file), `Missing required asset: ${file}`);

const html = fs.readFileSync("index.html", "utf8");
const app = fs.readFileSync("app.js", "utf8");
const build = fs.readFileSync("_build.js", "utf8");

for (const marker of ["supabase-js", "bank-core.js", "architecture.js", "diagnostics.js", "service-checkout.js"]) {
  assert(html.includes(marker), `Missing integration marker: ${marker}`);
}
const management = fs.readFileSync("management-ui.js", "utf8");
assert(management.includes("function recordAsPaid"), "recurring schedules must support deliberate ledger recording");
assert(management.includes("engine().budgetUsage"), "budget UI must use the canonical financial budget calculation");
assert(management.includes("recurringOccurrenceDate"), "recurring ledger writes must be idempotent by occurrence");
assert(app.includes('window.openServiceCheckout?.("data")'), "buy-data quick action must open direct service checkout");
assert(app.includes("calendarScheduledMap.get(date)"), "calendar agenda must show each scheduled occurrence");
assert(!fs.readFileSync("index.html", "utf8").includes('id="quickCategory" list="quickCategoryOptions" maxlength="80" required'), "hidden transfer category input must not block submission");
const allApp = [app, management, fs.readFileSync("bank-connection.js", "utf8"), fs.readFileSync("bank-sync-ui.js", "utf8"), fs.readFileSync("payments-ui.js", "utf8"), fs.readFileSync("quick-entry-ui.js", "utf8"), fs.readFileSync("transfer-helpers.js", "utf8"), fs.readFileSync("goals-ui.js", "utf8"), fs.readFileSync("accounts-ui.js", "utf8"), fs.readFileSync("importer.js", "utf8")].join("\n");
for (const marker of ["mono-exchange-token", "mono-account-sync", "omnipocket-payment-initiate"]) {
  assert(allApp.includes(marker), `Missing app integration marker: ${marker}`);
}

// app.js reads window.OMNIPOCKET_CONFIG at parse time, so _build.js must load first.
const buildTag = html.indexOf('src="_build.js"');
const appTag = html.indexOf('src="app.js"');
assert(buildTag !== -1, "_build.js must be loaded by index.html");
assert(appTag !== -1, "app.js must be loaded by index.html");
assert(buildTag < appTag, "_build.js must be loaded before app.js");

// app.js calls supabaseFunction/getSupabaseClient at runtime, so the integration
// boundary must be evaluated first.
const clientTag = html.indexOf('src="supabase-client.js"');
assert(clientTag !== -1, "supabase-client.js must be loaded by index.html");
assert(clientTag < appTag, "supabase-client.js must be loaded before app.js");

const client = fs.readFileSync("supabase-client.js", "utf8");
for (const symbol of ["getSupabaseClient", "ensureSupabaseSession", "supabaseFunction"]) {
  assert(client.includes(`function ${symbol}`), `${symbol} must live in supabase-client.js`);
  assert(!app.includes(`function ${symbol}`), `${symbol} must not remain in app.js`);
}
assert(!/areyxlydzqzlzmgzavpi\.supabase\.co/.test(client + app), "Supabase URL must not be hardcoded");

// Every same-origin script the page loads must be in the service worker cache,
// otherwise the PWA serves index.html in place of the missing JS when offline.
const sw = fs.readFileSync("sw.js", "utf8");
assert(/const CACHE="omnipocket-shell-v\d+"/.test(sw), "service worker must version its shell cache");
assert(sw.includes('const CACHE="omnipocket-shell-v35"'), "shell cache must be bumped when the app shell changes");
const cacheLine = sw.split("\n").find(line => line.includes("const ASSETS="));
assert(cacheLine, "sw.js must declare an ASSETS list");
for (const marker of ["omni-action-contract.js", "omni-action-center.js", "google-drive-backup.js"]) assert(cacheLine.includes(`"./${marker}"`), `PWA cache must include ${marker}`);
for (const marker of ["omniActionForm", "omniActionReview", "omniActionAuditLog", "omniActionEmergencyPause"]) assert(html.includes(`id="${marker}"`), `Missing Omni AI action UI: ${marker}`);
const storageSource = fs.readFileSync("storage.js", "utf8");
const sync = fs.readFileSync("sync-engine.js", "utf8");
assert.match(html,/src="sync-engine.js"/);
assert.match(sync,/PBKDF2_ITERATIONS=310000/);
assert.match(sync,/AES-GCM/);
assert.match(sync,/omni_sync_changes/);
assert.match(sync,/postgres_changes/);
assert.match(sync,/revision gap was detected/);
assert.match(sync,/Concurrent edits to the same record/);
assert.match(sync,/Both this device and the cloud already contain data/);
assert.match(sync,/delete settings.integrations/);
assert.match(sync,/delete copy.balance/);
assert.match(storageSource,/async getMeta\(key\)/);
assert.match(storageSource,/async setMeta\(key, value\)/);
const syncMigration = fs.readFileSync("supabase/migrations/20261227155532_omni_cloud_sync.sql", "utf8");
assert.match(syncMigration,/enable row level security/);
assert.match(syncMigration,/is_anonymous/);
assert.ok(syncMigration.includes("unique (user_id, entity_type, entity_id, revision)"));
assert.match(syncMigration,/omni_sync_changes_immutable/);
assert.ok(syncMigration.includes("alter publication supabase_realtime add table public.omni_sync_changes"));
assert.ok(syncMigration.includes("grant select, insert on public.omni_sync_changes to authenticated"));
const syncRlsMigration = fs.readFileSync("supabase/migrations/20261227160236_omni_cloud_sync_rls_initplan.sql", "utf8");
assert.ok(syncRlsMigration.includes("(select auth.jwt())"), "cloud sync RLS auth claims must use initplan-safe function calls");
const supabaseConfig = fs.readFileSync("supabase/config.toml", "utf8");
assert(supabaseConfig.includes("[functions.omni-actions]"), "Omni AI action Edge Function must be configured");
for (const match of html.matchAll(/<script src="([^"]+)"/g)) {
  const src = match[1];
  if (!src.startsWith(".")) continue; // skip CDN scripts
  assert(cacheLine.includes(`"./${src}"`), `sw.js cache is missing ${src}`);
}
for (const src of files.filter(f => f.endsWith(".js") && f !== "sw.js")) {
  assert(cacheLine.includes(`"./${src}"`), `sw.js cache is missing ${src}`);
}

// Config must not be hardcoded in app.js any more.
assert(build.includes("OMNIPOCKET_CONFIG"), "_build.js must define the runtime config");
const secretSetup = fs.readFileSync("scripts/configure-omni-action-secrets.sh", "utf8");
assert(secretSetup.includes("supabase secrets set --project-ref"), "secret setup helper must target the selected Supabase project");
assert(secretSetup.includes("openssl rand -base64 32") && secretSetup.includes("openssl rand -hex 32"), "secret setup helper must generate strong encryption and worker secrets");
assert(secretSetup.includes(String.raw`trap 'rm -f "$env_file"' EXIT`), "secret setup helper must remove its temporary secret file");
assert(!secretSetup.includes('echo "$encryption_key"') && !secretSetup.includes('echo "$worker_token"'), "secret setup helper must not print generated secrets");
assert(build.includes("https://cgdfrmdghosgtvvprmix.supabase.co"), "_build.js must default to the selected OmniPocket Supabase project");
assert(build.includes("sb_publishable_zRqnU_2XUktpea1HcV-kZw_5yYYHVpW"), "_build.js must use the selected project's publishable key");
assert(!/areyxlydzqzlzmgzavpi\.supabase\.co/.test(app), "Supabase URL must not be hardcoded in app.js");
assert(!/sb_publishable_/.test(app), "Supabase publishable key must not be hardcoded in app.js");
assert(app.includes('merchantName: String(t.external.merchantName || "").trim().slice(0, 160) || null'), "transaction migration must preserve bounded external merchant names for learned categorisation");
assert(app.includes('if (!CURRENCIES.includes(next.settings.baseCurrency)) next.settings.baseCurrency = "NGN";'), "migration must replace unsupported persisted base currencies with NGN");
assert(app.includes("const finiteOrZero = value => Number.isFinite(Number(value)) ? Number(value) : 0;"), "migration must normalize non-finite financial values");
assert(app.includes("balance: finiteOrZero(a.balance)"), "account balances must not retain Infinity or NaN from persisted state");
assert(app.includes("amount: Math.abs(finiteOrZero(t.amount))"), "transaction amounts must be finite after migration");
assert(app.includes("Math.abs(finiteOrZero(t.receivedAmount))"), "received amounts must be finite after migration");
assert(app.includes("Number.isFinite(Number(t.fxRate)) && Number(t.fxRate) > 0"), "invalid or non-positive FX rates must be discarded during migration");
assert(app.includes("value: finiteOrZero(s.value)"), "snapshot values must be finite after migration");
assert(app.includes("const accountIds = new Set(next.accounts.map(account => account.id));"), "migration must build the valid account reference set");
assert(app.includes("const transactionIds = new Set(next.transactions.map(transaction => transaction.id));"), "migration must build the valid transaction reference set");
assert(app.includes("if (transaction.sourceAccountId && !accountIds.has(transaction.sourceAccountId)) transaction.sourceAccountId = null;"), "orphaned transaction source accounts must be cleared");
assert(app.includes("if (transaction.destinationAccountId && !accountIds.has(transaction.destinationAccountId)) transaction.destinationAccountId = null;"), "orphaned transaction destination accounts must be cleared");
assert(app.includes("transaction.suggestedPairCandidates.filter(id => id !== transaction.id && transactionIds.has(id))"), "transfer suggestions must not retain missing or self references");
assert(app.includes("transaction.linkedGoalIds = [...new Set(transaction.linkedGoalIds.filter(id => typeof id === \"string\" && goalIds.has(id)))]"), "transaction goal links must reference existing goals only");
assert(app.includes("goal.accountIds = [...new Set(goal.accountIds.filter(id => typeof id === \"string\" && accountIds.has(id)))]"), "goal account links must reference existing accounts only");
assert(app.includes("transaction.potentialDuplicateStatus = null;"), "orphaned duplicate links must also clear their review status");
// The prompt's help text may mention the test_pk_ prefix; a real key may not be inlined.
assert(!/["']test_pk_\w{8,}["']/.test(app), "Mono public key must not be hardcoded in app.js");
assert(/window\.OMNIPOCKET_CONFIG/.test(app), "app.js must read the runtime config");

// Persistence writes must be serialized to prevent stale IndexedDB snapshots winning races.
assert(app.includes("let persistenceQueue = Promise.resolve()"), "persistence must have a serialized write queue");
assert(app.includes("persistenceQueue = persistenceQueue.catch(() => {}).then(async () =>"), "each persistence snapshot must wait for the prior write");
assert(app.includes("return persistenceQueue;"), "flushPersistence must expose the queued write for deterministic callers");
const storage = fs.readFileSync("storage.js", "utf8");
const srcStorageLoad = storage.slice(storage.indexOf("async load()"), storage.indexOf("async save("));
assert(storage.includes("if (this.dbPromise === tracked) this.dbPromise = null"), "failed IndexedDB opens must be retryable");
assert(storage.includes("if (settled) {\n          db.close();"), "late IndexedDB opens must close their connection");
assert(storage.includes("tx.onabort = () => reject(tx.error || new Error(\"OmniPocket clear was aborted.\"))"), "storage clear must reject on aborted transactions");
assert(storage.includes("OmniPocket read was aborted."), "storage reads must reject on aborted transactions");
assert(storage.includes("tx.oncomplete = () => resolve(result)"), "storage reads must wait for transaction completion before resolving");
assert(storage.includes("localStorage.removeItem(this.legacyKey)"), "clearing and migration must remove the legacy fallback to prevent stale data resurrection");
const bootstrapMigration = app.slice(app.indexOf("async function bootstrapStorage()"), app.indexOf("\nfunction migrateState"));
assert(bootstrapMigration.indexOf("state = migrateState(loaded || loadState());") < bootstrapMigration.indexOf("await storage.save(state);"), "bootstrap must normalize legacy data before committing it to normalized stores");
assert(storage.includes("tx.oncomplete = () => {\n        this.cache = nextCache;"), "normalized persistence must wait for the IndexedDB transaction to commit");
assert(storage.includes("localStorage.removeItem(this.legacyKey)"), "legacy localStorage data must only be removed after normalized persistence commits");
assert(app.includes("persistenceReady = false;"), "failed IndexedDB saves must switch persistence to local fallback");

const activityPaging = app.slice(app.indexOf("async function loadActivityCursorPage"), app.indexOf("function renderFullViews"));
assert(activityPaging.includes("storage.getTransactionPage(options)"), "Activity must query the indexed transaction page API");
assert(activityPaging.includes("activityRequestSequence"), "stale Activity page responses must not overwrite newer filters");
assert(activityPaging.includes("activityCursorRows.concat(page.items)"), "Load more must append rather than replace earlier Activity pages");
assert(app.includes("data-activity-load-more"), "Activity must expose a working load-more control");
assert(app.includes('window.addEventListener("omnipocket:external-state-change"'), "other-tab commits must trigger a visible stale-ledger warning");
assert(app.includes("if (persistenceConflict) return;"), "a stale tab must stop writing instead of falling back over newer data");

const persistenceBlock = app.slice(app.indexOf("function flushPersistence()"), app.indexOf("function account(id)"));
assert(persistenceBlock.includes("await storage.save(snapshot);") && persistenceBlock.includes('window.dispatchEvent(new CustomEvent("omnipocket:state-persisted"') && persistenceBlock.includes("return;"), "healthy IndexedDB writes must persist and notify without a synchronous localStorage mirror");
assert(persistenceBlock.includes("if (persistenceReady)"), "IndexedDB must remain the primary persistence path");
assert(persistenceBlock.includes("localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...snapshot, __omnipocketFallback: true }));"), "localStorage fallback must be marked so it can supersede stale IndexedDB state");
assert(srcStorageLoad.includes("fallback?.__omnipocketFallback"), "storage load must detect a marked recovery snapshot before reading IndexedDB");
assert(storage.includes("this.available = false"), "storage adapter must expose IndexedDB failure state");
assert(persistenceBlock.indexOf("await storage.save(snapshot);") < persistenceBlock.indexOf("localStorage.setItem(STORAGE_KEY"), "localStorage fallback must only run after IndexedDB is unavailable or fails");
assert(app.includes("Could not persist OmniPocket state to local storage."), "local fallback failures must be reported independently");

// Transaction receipts must remain privacy-aware, safely escaped, and honestly labelled.
const receiptRows = app.slice(app.indexOf("function transactionReceiptRows"), app.indexOf("function openTransactionDetail"));
assert(receiptRows.includes("function transactionReceiptCode(t)"), "receipt record IDs must be generated");
assert(receiptRows.includes("function transactionReceiptText(t)"), "shareable receipt text must be generated");
assert(receiptRows.includes('hidden && (label==="Received" || label==="Exchange rate")'), "shared receipt must mask received amount and FX rate in privacy mode");
assert(receiptRows.includes('const amount=hidden?"Hidden · Privacy mode":money(t.amount,t.currency)'), "shared receipt must mask its primary amount in privacy mode");
assert(receiptRows.includes("Locally generated record. Not bank-issued proof of payment."), "shared receipt must not imply bank-issued proof");
assert(receiptRows.includes('if(navigator.clipboard?.writeText)'), "receipt copy must use the Clipboard API when available");
assert(receiptRows.includes('document.execCommand("copy")'), "receipt copy must retain a legacy-browser fallback");
assert(receiptRows.includes("navigator.share"), "receipt sharing must use the native share API when available");
assert(receiptRows.includes("Sharing is unavailable here. Receipt details copied instead."), "unsupported native sharing must fall back to copying");
assert(receiptRows.includes("escapeHtml(value)"), "receipt row values must be escaped before HTML rendering");
assert(receiptRows.includes('dialog.querySelector("[data-receipt-copy]")'), "receipt copy control must be wired");
assert(receiptRows.includes('dialog.querySelector("[data-receipt-share]")'), "receipt share control must be wired");
assert(receiptRows.includes('dialog.querySelector("[data-receipt-print]")'), "receipt print control must be wired");

const overviewMarkup = fs.readFileSync("index.html", "utf8");
assert(overviewMarkup.includes('id="moneyOverviewPeriod"'), "Home must expose a period selector for the Money Overview");
assert(overviewMarkup.includes('id="moneyOverviewBudgets"') && overviewMarkup.includes('id="moneyOverviewRecurring"') && overviewMarkup.includes('id="moneyOverviewAccounts"'), "Money Overview must expose budget, recurring and account sections");
assert(app.includes("function renderMoneyOverview()"), "Money Overview must be rendered from the canonical state");
assert(app.includes("moneyOverviewPeriodRange"), "Money Overview must use explicit period boundaries");
assert(app.includes('data-money-drill'), "Money Overview metrics must provide working Activity drill-down");
assert(app.includes('renderMoneyOverview();'), "Money Overview must refresh with the main render cycle");
const reportMarkup = fs.readFileSync("index.html", "utf8");
assert(reportMarkup.includes('id="reportPeriod"') && reportMarkup.includes('id="reportExportCsv"'), "Insights must expose report period and CSV export controls");
assert(reportMarkup.includes('id="reportMonthlyChart"') && reportMarkup.includes('id="reportCategoryBreakdown"') && reportMarkup.includes('id="reportComparison"'), "Financial reports must include monthly, category and comparison views");
assert(app.includes("function reportData(period)"), "Financial reports must aggregate ledger data by period");
assert(app.includes("function exportFinancialReport()"), "Financial reports must support CSV export");
assert(app.includes("data-report-category") && app.includes("data-report-month"), "Report rows and categories must drill into Activity");
assert(app.includes("renderFinancialReports();"), "Financial reports must refresh when the Insights page renders");
console.log("OmniPocket static smoke tests passed");
assert(html.includes('id="pageServices"'), "financial services must have a dedicated workspace");
assert(html.includes('data-service-action="buy-data"'), "data purchase USSD shortcut must be discoverable");
assert(html.includes('id="servicesFxAmount"'), "standalone FX conversion must not require ledger tracking");
assert(html.includes('data-page="Services"'), "Services must be a primary navigation destination");
assert(app.includes("function renderServicesFx()"), "services FX converter must use the financial engine");
assert(app.includes('launchUssd("*737*4#")'), "GTBank data shortcut must use the established USSD code");
assert(app.includes("function launchUssd(code)"), "USSD handoffs must be validated before opening the dialer");

const androidHome = fs.readFileSync("android/app/src/main/java/com/dadpay/ui/screens/NativeWealthScreen.kt", "utf8");
const androidMobile = fs.readFileSync("android/app/src/main/java/com/dadpay/ui/components/DataBalanceShortcutsCard.kt", "utf8");
const carrierCodes = fs.readFileSync("android/app/src/main/java/com/dadpay/telecom/CarrierDataBalance.kt", "utf8");
assert(androidHome.includes('Text("Everyday services"') && androidHome.indexOf('Text("Everyday services"') < androidHome.indexOf("if (preview != null)"), "native everyday services must render independently of wealth backup import");
assert(androidMobile.includes("CarrierDataBalance.DATA_PLAN_CODE") && androidMobile.includes("sim.subscriptionId"), "native mobile actions must route through each selected SIM");
for (const code of ['"*310#"', '"*311#"', '"*312#"', '"*321#"', '"*323#"']) assert(carrierCodes.includes(code), "NCC mobile code missing: " + code);
for (const action of ["airtime-recharge","check-airtime-balance","check-data-balance","share-mobile","gtbank-buy-data"]) assert(html.includes('data-service-action="' + action + '"'), "mobile service action missing: " + action);
assert(app.includes('launchUssd("*312#")') && app.includes('launchUssd("*311#")'), "web mobile service actions must use harmonised NCC codes");


const driveBackup = fs.readFileSync("google-drive-backup.js", "utf8");
const completionUi = fs.readFileSync("v1-completion.js", "utf8");
assert(driveBackup.includes("https://www.googleapis.com/auth/drive.appdata"), "Drive backups must request only the appDataFolder scope");
assert(driveBackup.includes('parents:["appDataFolder"]'), "Drive backups must be isolated to the appDataFolder");
assert(driveBackup.includes("KEEP=10"), "Drive backup retention must be bounded");
assert(driveBackup.includes("not restored, to prevent accidental duplicate financial actions"), "restore must not replay pending financial operations");
assert(driveBackup.includes("omnipocket.drive.lastBackupAt"), "Drive backup must track the last successful backup");
assert(driveBackup.includes("omnipocket:state-persisted"), "automatic backups must react to persisted local state");
assert(!driveBackup.includes("localStorage.setItem(\"omnipocket.drive.accessToken\""), "OAuth access tokens must not be persisted");
assert(fs.readFileSync("v1-completion.js", "utf8").includes("googleDriveBackupPanel"), "Settings must expose the Google Drive backup controls");
assert(html.includes('src="google-drive-backup.js"'), "Google Drive backup module must be loaded");

assert(driveBackup.includes("PBKDF2-SHA-256") && driveBackup.includes("PBKDF2_ITERATIONS=310000"), "Drive backups must derive encryption keys with PBKDF2-SHA-256");
assert(driveBackup.includes('name:"AES-GCM",length:256'), "Drive backups must use AES-256-GCM");
assert(driveBackup.includes("await encryptBackup(envelope,backupPassphrase())"), "Drive backup payloads must be encrypted before upload");
assert(driveBackup.includes("await decryptBackup(downloaded,backupPassphrase())"), "encrypted Drive backups must be decrypted before restore");
assert(driveBackup.includes('String($("googleDriveBackupPassphrase")?.value||"").length<PASSPHRASE_MIN'), "automatic backups must stop when the in-memory passphrase is unavailable");
assert(!driveBackup.includes("localStorage.setItem(\"omnipocket.drive.passphrase\""), "backup passphrases must never be persisted");
assert(fs.readFileSync("v1-completion.js", "utf8").includes('id="googleDriveBackupPassphrase"'), "Drive settings must expose a passphrase input");


const nativePreferencesRepo = fs.readFileSync("android/app/src/main/java/com/dadpay/data/PreferencesRepository.kt", "utf8");
const nativeImportFlow = fs.readFileSync("android/app/src/main/java/com/dadpay/MainActivity.kt", "utf8");
assert(nativePreferencesRepo.includes("fun validateBackupData(snapshot: JsonObject)"), "Android backup restore must pre-validate native preferences");
assert(nativePreferencesRepo.includes("The backup contains invalid saved beneficiaries."), "Android backup restore must reject malformed beneficiary data");
assert(nativeImportFlow.indexOf("repository.validateBackupData(nativePreferences)") < nativeImportFlow.indexOf("commitBackupRestore(ledgerBackup, nativePreferences)"), "native preference validation must happen before coordinated Android restore");


const nativeDrive = fs.readFileSync("android/app/src/main/java/com/dadpay/data/NativeGoogleDriveBackup.kt", "utf8");
const nativeMain = fs.readFileSync("android/app/src/main/java/com/dadpay/MainActivity.kt", "utf8");
assert(nativeDrive.includes('https://www.googleapis.com/auth/drive.appdata'), "native Drive integration must use the private appDataFolder scope");
assert(nativeDrive.includes('"appDataFolder"') && nativeDrive.includes("pageSize=100"), "native Drive backups must stay in appDataFolder and support retention");
assert(nativeDrive.includes("fun upload(token: String, encryptedBackup: String)"), "native Drive must upload encrypted backup payloads directly");
assert(nativeDrive.includes("fun download(token: String, fileId: String)"), "native Drive must support restoring a selected remote snapshot");

const androidDriveScheduler = fs.readFileSync("android/app/src/main/java/com/dadpay/data/NativeAndroidBackupScheduler.kt", "utf8");
assert.match(androidDriveScheduler, /AndroidKeyStore/);
assert.match(androidDriveScheduler, /AES\/GCM\/NoPadding/);
assert.match(androidDriveScheduler, /ExistingPeriodicWorkPolicy\.UPDATE/);
assert.match(androidDriveScheduler, /NetworkType\.CONNECTED/);
assert.match(androidDriveScheduler, /setRequiresBatteryNotLow\(true\)/);
assert.match(androidDriveScheduler, /NativeGoogleDriveBackup\.upload/);
assert.match(androidDriveScheduler, /NativeBackupPassphraseVault\.read/);
assert.match(androidDriveScheduler, /cancelUniqueWork/);
assert.match(nativeMain, /Review backup before replacing data/);
assert.match(nativeMain, /Replace & restore/);
assert.match(nativeMain, /Review restore before replacing data/);
assert.match(nativeMain, /revokeAccess\(\)/);


const driveDocs = fs.readFileSync("docs/GOOGLE-DRIVE-BACKUP.md", "utf8");
assert.match(driveDocs, /Daily and weekly background backups are implemented with unique WorkManager periodic work/);
assert.doesNotMatch(driveDocs, /Automatic\/background Android sync is not enabled/);
assert.match(nativeMain, /NativeBackupPassphraseVault\.save\(context, passphrase\)/);
assert.match(nativeMain, /NativeAndroidBackupScheduler\.schedule\(context, cadence\)/);
assert.match(nativeMain, /NativeAndroidBackupScheduler\.disable\(context\)/);
assert.match(nativeMain, /NativeGoogleDriveBackup\.list\(token\)/);
assert.match(nativeMain, /repository\.validateBackupData\(prefs\)/);

const nativeRestoreCoordinator = fs.readFileSync("android/app/src/main/java/com/dadpay/data/NativeBackupRestoreCoordinator.kt", "utf8");
const nativeRestoreTests = fs.readFileSync("android/app/src/test/java/com/dadpay/data/NativeBackupRestoreCoordinatorTest.kt", "utf8");
assert.match(nativeRestoreCoordinator, /rollbackLedger\(\)/);
assert.match(nativeRestoreCoordinator, /rollbackPreferences\(\)/);
assert.match(nativeRestoreCoordinator, /failure\.suppressed/);
assert.match(nativeRestoreTests, /rollsBackBothStoresWhenLedgerCommitFails/);
assert.match(nativeRestoreTests, /reportsRollbackFailureWithoutHidingOriginalFailure/);
assert.match(nativeMain, /commitBackupRestore\(ledgerBackup, nativePreferences\)/);
assert.match(nativeMain, /commitBackupRestore\(ledger, prefs\)/);
assert.match(androidDriveScheduler, /markAuthorizationRequired/);
assert.match(androidDriveScheduler, /markSuccess/);
assert.match(androidDriveScheduler, /catch \(_: UserRecoverableAuthException\)/);
assert.match(androidDriveScheduler, /Result\.failure\(\)/);
assert.match(nativeDrive, /class DriveAuthorizationRequiredException/);
assert.match(nativeMain, /driveBackupStatus = driveBackupStatus/);

assert.match(nativeRestoreCoordinator, /withContext\(NonCancellable\)/);
assert.match(nativeRestoreTests, /cancellationStillRunsRollbackBeforePropagating/);
assert.match(nativeDrive, /isManagedBackupName/);
assert.match(nativeDrive, /name\.startsWith\("OmniPocket-"\)/);
assert.match(nativeMain, /Review backup before replacing data/);
const nativeCrypto = fs.readFileSync("android/app/src/main/java/com/dadpay/data/OmniPocketBackupCrypto.kt", "utf8");
assert.match(nativeCrypto, /MAX_CIPHERTEXT_BYTES/);
const nativeCryptoTests = fs.readFileSync("android/app/src/test/java/com/dadpay/data/OmniPocketBackupCryptoTest.kt", "utf8");
assert.match(nativeCryptoTests, /decryptsWebCryptoInteroperabilityFixture/);
assert.match(nativeCryptoTests, /rejectsMalformedEnvelopeDimensions/);
assert.match(nativeDrive, /isManagedBackupName/);
assert.match(fs.readFileSync("android/app/src/test/java/com/dadpay/data/NativeGoogleDriveBackupTest.kt", "utf8"), /historyAndRetentionIgnoreUnmanagedAppDataFiles/);
assert.match(driveBackup, /ciphertext\.length>100\*1024\*1024/);
assert.match(driveBackup, /function renderRecoveryHealth/);
assert.match(driveBackup, /function verifySelectedBackup/);
assert.match(driveBackup, /MAX_BACKUP_BYTES=100\*1024\*1024/);
assert.match(driveBackup, /fields=id,name,mimeType,size,modifiedTime/);
assert.match(driveBackup, /Could not download this backup/);
assert.match(driveBackup, /new TextEncoder\(\)\.encode\(raw\)\.length>MAX_BACKUP_BYTES/);

assert.match(driveBackup, /No local data was changed/);
assert.match(driveBackup, /function renderRestoreComparison/);
assert.match(driveBackup, /function newestTransactionDate/);
assert.match(driveBackup, /Transactions unique to this device/);
assert.match(driveBackup, /this device contains transaction history that is newer or absent/);
assert.match(driveBackup, /Your local ledger changed after the preview/);
assert.match(driveBackup, /await uploadBackup\(localSnapshot,\{preserveId:targetId\}\)/);
assert.match(driveBackup, /selected cloud snapshot changed after preview/);
assert.match(driveBackup, /pendingRestore/);
assert.match(completionUi, /googleDriveRestoreComparison/);
assert.match(completionUi, /Protect this device & restore/);
assert.match(driveBackup, /googleDriveVerify/);
assert.match(completionUi, /googleDriveHealthStatus/);
assert.match(completionUi, /googleDriveHealthMeta/);
assert.match(completionUi, /Verify selected backup/);


