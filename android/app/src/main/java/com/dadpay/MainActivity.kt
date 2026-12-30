package com.dadpay

import android.Manifest
import android.app.AlertDialog
import android.text.InputType
import android.widget.EditText
import android.net.Uri
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.google.android.gms.auth.GoogleAuthUtil
import com.google.android.gms.auth.api.signin.GoogleSignIn
import com.google.android.gms.auth.api.signin.GoogleSignInAccount
import com.google.android.gms.auth.api.signin.GoogleSignInOptions
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.Scope
import com.dadpay.data.NativeGoogleDriveBackup
import com.dadpay.data.NativeDriveBackupFile
import com.dadpay.data.NativeAndroidBackupScheduler
import com.dadpay.data.NativeBackupRestoreCoordinator
import com.dadpay.data.NativeBackupPassphraseVault
import com.dadpay.data.PreferencesRepository
import com.dadpay.data.OmniPocketBackupBundle
import com.dadpay.data.OmniPocketBackupCrypto
import com.dadpay.data.OmniPocketBackupParser
import com.dadpay.data.OmniPocketBackupPreview
import com.dadpay.data.StatementCsvParser
import com.dadpay.data.StatementRow
import com.dadpay.data.NativeWealthRepository
import com.dadpay.data.NativeCloudSyncTransport
import com.dadpay.data.NativeCloudSyncSessionVault
import com.dadpay.data.NativeCloudSyncCoordinator
import com.dadpay.data.OmniPocketDatabase
import com.dadpay.data.NativeTransactionDraft
import com.dadpay.data.NativeGoalDraft
import com.dadpay.data.NativeAccountDraft
import com.dadpay.data.NativeBudgetDraft
import com.dadpay.data.NativeRecurringDraft
import com.dadpay.models.BankType
import com.dadpay.models.Beneficiary
import com.dadpay.models.TransactionMode
import com.dadpay.telecom.SimRouter
import com.dadpay.telecom.UssdEngine
import com.dadpay.ui.screens.AmountScreen
import com.dadpay.ui.screens.BeneficiaryScreen
import com.dadpay.ui.screens.HomeScreen
import com.dadpay.ui.screens.NativeWealthScreen
import com.dadpay.ui.screens.NewRecipientScreen
import com.dadpay.ui.screens.SetupScreen
import com.dadpay.ui.screens.WealthBackupPreviewScreen
import com.dadpay.ui.theme.DadPayOffWhite
import com.dadpay.ui.theme.DadPayTheme
import kotlinx.coroutines.launch
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            DadPayTheme { OmniPocketApp() }
        }
    }
}

@Composable
private fun OmniPocketApp() {
    val context = LocalContext.current
    val navController = rememberNavController()
    val repository = remember { PreferencesRepository(context.applicationContext) }
    val wealthRepository = remember { NativeWealthRepository(context.applicationContext) }
    val scope = rememberCoroutineScope()
    val cloudSyncTransport = remember {
        NativeCloudSyncTransport(
            "https://cgdfrmdghosgtvvprmix.supabase.co",
            "sb_publishable_zRqnU_2XUktpea1HcV-kZw_5yYYHVpW"
        )
    }
    val cloudSyncVault = remember { NativeCloudSyncSessionVault(context.applicationContext) }
    val cloudSyncCoordinator = remember { NativeCloudSyncCoordinator(OmniPocketDatabase.getInstance(context.applicationContext), cloudSyncTransport) }
    var cloudSyncUnlocked by remember { mutableStateOf(false) }
    var cloudSyncSession by remember { mutableStateOf<NativeCloudSyncTransport.Session?>(null) }
    var cloudSyncStatus by remember { mutableStateOf("Not connected on this device.") }
    var cloudSyncOtpPending by remember { mutableStateOf(false) }
    var backupRaw by remember { mutableStateOf<String?>(null) }
    var stagedStatementRows by remember { mutableStateOf<List<StatementRow>>(emptyList()) }
    var backupPreview by remember { mutableStateOf<OmniPocketBackupPreview?>(null) }
    var pendingBackupExport by remember { mutableStateOf<String?>(null) }
    var driveAccount by remember { mutableStateOf<GoogleSignInAccount?>(null) }
    var driveBackups by remember { mutableStateOf<List<NativeDriveBackupFile>>(emptyList()) }
    var driveBackupCadence by remember { mutableStateOf(NativeAndroidBackupScheduler.cadence(context)) }
    var driveBackupStatus by remember { mutableStateOf(NativeAndroidBackupScheduler.status(context)) }
    val driveScope = remember { Scope(NativeGoogleDriveBackup.APP_DATA_SCOPE) }
    val driveSignInClient = remember {
        val options = GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
            .requestEmail().requestScopes(driveScope).build()
        GoogleSignIn.getClient(context, options)
    }
    val driveSignInLauncher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (result.resultCode == android.app.Activity.RESULT_OK) {
            runCatching { GoogleSignIn.getSignedInAccountFromIntent(result.data).getResult(ApiException::class.java) }
                .onSuccess { account ->
                    driveAccount = account
                    NativeAndroidBackupScheduler.markAuthorizationRestored(context)
                    driveBackupStatus = NativeAndroidBackupScheduler.status(context)
                    Toast.makeText(context, "Google Drive connected: ${account.email ?: "Google account"}.", Toast.LENGTH_LONG).show()
                    scope.launch {
                        runCatching { withContext(Dispatchers.IO) { val token = GoogleAuthUtil.getToken(context, account.account ?: error("Google account details are unavailable."), "oauth2:${NativeGoogleDriveBackup.APP_DATA_SCOPE}"); NativeGoogleDriveBackup.list(token) } }
                            .onSuccess { driveBackups = it }
                            .onFailure { Toast.makeText(context, "Drive connected, but history could not load. Reconnect if authorization expired.", Toast.LENGTH_LONG).show() }
                    }
                }.onFailure { error ->
                    Toast.makeText(context, error.message ?: "Google sign-in was not completed.", Toast.LENGTH_LONG).show()
                }
        }
    }
    LaunchedEffect(Unit) {
        driveSignInClient.silentSignIn().addOnCompleteListener { task ->
            if (task.isSuccessful) driveAccount = task.result
        }
    }
    LaunchedEffect(Unit) {
        val saved = withContext(Dispatchers.IO) { runCatching { cloudSyncVault.load() }.getOrNull() }
        if (saved != null) {
            cloudSyncSession = saved
            cloudSyncStatus = "Refreshing secure session for " + (saved.email ?: "your account") + "…"
            val refreshed = withContext(Dispatchers.IO) {
                runCatching {
                    cloudSyncTransport.refresh(saved.refreshToken).let(cloudSyncTransport::verifyPermanentUser)
                        .also(cloudSyncVault::save)
                }
            }
            refreshed.onSuccess { session ->
                cloudSyncSession = session
                cloudSyncStatus = "Signed in. Enter your Cloud Sync passphrase to unlock this device."
            }.onFailure {
                cloudSyncStatus = "Saved session for " + (saved.email ?: "your account") + ". Reconnect when online to refresh authorization."
            }
        }
    }

    fun requestCloudSyncPassphrase(onSubmit: (String) -> Unit) {
        val field = EditText(context).apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            hint = "At least 12 characters"
        }
        AlertDialog.Builder(context)
            .setTitle("Unlock encrypted Cloud Sync")
            .setMessage("Use the same passphrase on every device. It is never sent to Supabase or saved on this device.")
            .setView(field)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Unlock") { _, _ -> onSubmit(field.text.toString()) }
            .show()
    }

    fun requestBackupPassphrase(title: String, onSubmit: (String) -> Unit) {
        val field = EditText(context).apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            hint = "At least 12 characters"
        }
        AlertDialog.Builder(context)
            .setTitle(title)
            .setMessage("This passphrase encrypts the backup on your device. It is never saved as plaintext. If you enable automatic Android backups, it is wrapped by a non-exportable Android Keystore key on this device. You still need it to restore data elsewhere.")
            .setView(field)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Continue") { _, _ -> onSubmit(field.text.toString()) }
            .show()
    }

    suspend fun commitBackupRestore(ledger: String, nativePreferences: kotlinx.serialization.json.JsonObject?) {
        val previousLedger = withContext(Dispatchers.IO) { wealthRepository.readBackup() }
        val previousPreferences = repository.exportBackupData()
        NativeBackupRestoreCoordinator.apply(
            applyPreferences = {
                nativePreferences?.let { repository.restoreBackupData(it) }
            },
            applyLedger = {
                withContext(Dispatchers.IO) { wealthRepository.saveBackupAndSync(ledger) }
            },
            rollbackPreferences = {
                if (nativePreferences != null) repository.restoreBackupData(previousPreferences)
            },
            rollbackLedger = {
                withContext(Dispatchers.IO) {
                    if (previousLedger != null) wealthRepository.saveBackupAndSync(previousLedger)
                    // When no JSON recovery copy existed, saveBackupAndSync already rolls back
                    // its file on Room transaction failure; Room's transaction preserves old rows.
                }
            }
        )
    }

    suspend fun importBackupContent(raw: String, passphrase: String?): String {
        val decrypted = if (runCatching { Json.parseToJsonElement(raw).jsonObject["format"]?.jsonPrimitive?.content == "omnipocket.drive-backup-encrypted" }.getOrDefault(false)) {
            OmniPocketBackupCrypto.decrypt(raw, passphrase.orEmpty())
        } else raw
        val format = runCatching { Json.parseToJsonElement(decrypted).jsonObject["format"]?.jsonPrimitive?.content }.getOrNull()
        val nativePreferences = if (format == "omnipocket.drive-backup") OmniPocketBackupBundle.nativePreferences(decrypted) else null
        val ledgerBackup = if (format == "omnipocket.drive-backup") OmniPocketBackupBundle.toNativeLedgerBackup(decrypted) else decrypted
        nativePreferences?.let { repository.validateBackupData(it) }
        withContext(Dispatchers.IO) { OmniPocketBackupParser.parse(ledgerBackup) }
        commitBackupRestore(ledgerBackup, nativePreferences)
        return ledgerBackup
    }

    suspend fun syncRoomBestEffort(rawJson: String) {
        runCatching { withContext(Dispatchers.IO) { wealthRepository.syncBackupToRoom(rawJson) } }
            .onFailure { error ->
                Toast.makeText(context, "Local database mirror needs attention: ${error.message ?: "sync failed"}. Your JSON recovery copy is safe.", Toast.LENGTH_LONG).show()
            }
        if (cloudSyncUnlocked) {
            val current = cloudSyncSession
            if (current != null) {
                val refreshed = withContext(Dispatchers.IO) {
                    runCatching {
                        cloudSyncTransport.refresh(current.refreshToken)
                            .let(cloudSyncTransport::verifyPermanentUser)
                            .also(cloudSyncVault::save)
                    }.getOrNull()
                }
                if (refreshed != null) {
                    cloudSyncSession = refreshed
                    cloudSyncCoordinator.updateSession(refreshed)
                }
            }
            val sync = withContext(Dispatchers.IO) {
                cloudSyncCoordinator.onLocalLedgerChanged(rawJson) { remote ->
                    wealthRepository.saveBackupAndSync(remote)
                    backupRaw = remote
                }
            }
            cloudSyncStatus = sync.message
            if (sync.paused) cloudSyncUnlocked = false
        }
    }

    LaunchedEffect(Unit) {
        backupRaw = withContext(Dispatchers.IO) { runCatching { wealthRepository.readBackup() }.getOrNull() }
        backupRaw?.let { syncRoomBestEffort(it) }
    }
    LaunchedEffect(backupRaw) {
        val raw = backupRaw
        backupPreview = withContext(Dispatchers.IO) {
            raw?.let { runCatching { OmniPocketBackupParser.parse(it) }.getOrNull() }
        }
    }
    val backupPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) scope.launch {
            val read = runCatching {
                withContext(Dispatchers.IO) {
                    context.contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() }
                        ?: error("Could not read the selected backup file.")
                }
            }
            read.onSuccess { raw ->
                val encrypted = runCatching { Json.parseToJsonElement(raw).jsonObject["format"]?.jsonPrimitive?.content == "omnipocket.drive-backup-encrypted" }.getOrDefault(false)
                val proceed: (String?) -> Unit = { passphrase ->
                    scope.launch {
                        val staged = runCatching {
                            withContext(Dispatchers.IO) {
                                val decrypted = if (encrypted) OmniPocketBackupCrypto.decrypt(raw, passphrase.orEmpty()) else raw
                                val format = runCatching { Json.parseToJsonElement(decrypted).jsonObject["format"]?.jsonPrimitive?.content }.getOrNull()
                                val nativePrefs = if (format == "omnipocket.drive-backup") OmniPocketBackupBundle.nativePreferences(decrypted) else null
                                val ledger = if (format == "omnipocket.drive-backup") OmniPocketBackupBundle.toNativeLedgerBackup(decrypted) else decrypted
                                nativePrefs?.let { repository.validateBackupData(it) }
                                val preview = OmniPocketBackupParser.parse(ledger)
                                preview
                            }
                        }
                        staged.onSuccess { preview ->
                            AlertDialog.Builder(context)
                                .setTitle("Review backup before replacing data")
                                .setMessage(
                                    "This backup will replace the current Android ledger and saved setup.\\n\\n" +
                                        "Accounts: ${preview.accountBalances.size}\\n" +
                                        "Transactions: ${preview.transactions.size}\\n" +
                                        "Goals: ${preview.goalProgress.size}\\n" +
                                        "Budgets: ${preview.budgets.size}\\n" +
                                        "Recurring items: ${preview.recurringItems.size}\\n" +
                                        "Currencies: ${preview.currencies.joinToString(", ")}\\n\\n" +
                                        "Cancel to keep your current data."
                                )
                                .setNegativeButton("Keep current data", null)
                                .setPositiveButton("Replace & restore") { _, _ ->
                                    scope.launch {
                                        val result = runCatching { importBackupContent(raw, passphrase) }
                                        result.onSuccess { savedRaw ->
                                            backupRaw = savedRaw
                                            navController.navigate("home") {
                                                popUpTo("home") { inclusive = true }
                                                launchSingleTop = true
                                            }
                                            Toast.makeText(context, "OmniPocket backup restored.", Toast.LENGTH_LONG).show()
                                        }.onFailure { error ->
                                            Toast.makeText(context, error.message ?: "Could not restore this backup.", Toast.LENGTH_LONG).show()
                                        }
                                    }
                                }.show()
                        }.onFailure { error ->
                            Toast.makeText(context, error.message ?: "This backup could not be validated.", Toast.LENGTH_LONG).show()
                        }
                    }
                }
                if (encrypted) requestBackupPassphrase("Unlock OmniPocket backup", proceed) else proceed(null)
            }.onFailure { error ->
                Toast.makeText(context, error.message ?: "Could not read this backup.", Toast.LENGTH_LONG).show()
            }
        }
    }

    val exportPicker = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        if (uri != null) scope.launch {
            val result = runCatching {
                val payload = pendingBackupExport ?: error("No prepared backup is available.")
                withContext(Dispatchers.IO) {
                    context.contentResolver.openOutputStream(uri)?.use { it.write(payload.toByteArray(Charsets.UTF_8)) }
                        ?: error("Could not write the selected backup destination.")
                }
            }
            result.onSuccess {
                Toast.makeText(context, "Encrypted backup saved. If you selected Google Drive, it is now in your Drive.", Toast.LENGTH_LONG).show()
            }.onFailure { error ->
                Toast.makeText(context, error.message ?: "Could not save the backup.", Toast.LENGTH_LONG).show()
            }
            pendingBackupExport = null
        } else pendingBackupExport = null
    }

    val statementPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) {
            scope.launch {
                val result = runCatching {
                    withContext(Dispatchers.IO) {
                        val raw = context.contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() }
                            ?: error("Could not read the selected statement.")
                        StatementCsvParser.parse(raw)
                    }
                }
                result.onSuccess { rows ->
                    stagedStatementRows = rows
                    Toast.makeText(
                        context,
                        "Detected ${rows.size} statement rows. Review them in Import & sync; nothing was posted.",
                        Toast.LENGTH_LONG
                    ).show()
                }.onFailure { error ->
                    Toast.makeText(context, error.message ?: "Could not read this statement.", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    val beneficiaries by repository.beneficiaries.collectAsState(initial = emptyList())
    val preferredSimId by repository.preferredSimId.collectAsState(initial = null)
    val selectedBankIds by repository.selectedBankIds.collectAsState(initial = setOf("gtbank"))
    val selectedPurposes by repository.selectedPurposes.collectAsState(initial = emptySet())
    val selectedOperators by repository.selectedOperators.collectAsState(initial = emptySet())

    var permissionRefresh by remember { mutableIntStateOf(0) }
    val callPermissionGranted = remember(permissionRefresh) {
        SimRouter.hasCallPermission(context)
    }
    val phoneStatePermissionGranted = remember(permissionRefresh) {
        SimRouter.hasPhoneStatePermission(context)
    }
    val sims = remember(permissionRefresh) {
        SimRouter.getAvailableSims(context)
    }

    val permissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestMultiplePermissions()
    ) {
        permissionRefresh += 1
    }

    fun dial(code: String, targetSubscriptionId: Int? = preferredSimId) {
        when (val result = SimRouter.dialUssd(context, code, targetSubscriptionId)) {
            is SimRouter.DialResult.Started -> {
                if (targetSubscriptionId != null && !result.preferredSimApplied) {
                    Toast.makeText(
                        context,
                        "Requested SIM could not be selected. Android will use its default SIM.",
                        Toast.LENGTH_LONG
                    ).show()
                }
            }
            SimRouter.DialResult.PermissionRequired -> {
                Toast.makeText(
                    context,
                    "Allow phone permissions in Setup before dialing.",
                    Toast.LENGTH_LONG
                ).show()
                navController.navigate("setup")
            }
            SimRouter.DialResult.NoTelephonyHandler -> {
                Toast.makeText(context, "No phone calling app is available.", Toast.LENGTH_LONG).show()
            }
            SimRouter.DialResult.Failed -> {
                Toast.makeText(context, "OmniPocket could not start this USSD call.", Toast.LENGTH_LONG).show()
            }
        }
    }

    NavHost(
        navController = navController,
        startDestination = "home",
        modifier = Modifier
            .fillMaxSize()
            .background(DadPayOffWhite)
            .safeDrawingPadding()
    ) {
        composable("home") {
            NativeWealthScreen(
                preview = backupPreview,
                onImportBackup = { backupPicker.launch(arrayOf("application/json", "text/*")) },
                driveAccountEmail = driveAccount?.email,
                onConnectDrive = { driveSignInLauncher.launch(driveSignInClient.signInIntent) },
                onBackupDrive = {
                    val currentBackup = backupRaw
                    val account = driveAccount
                    if (account == null) {
                        driveSignInLauncher.launch(driveSignInClient.signInIntent)
                        Toast.makeText(context, "Connect Google Drive, then choose Back up to Drive again.", Toast.LENGTH_LONG).show()
                    } else if (currentBackup.isNullOrBlank()) {
                        Toast.makeText(context, "Import or create your wealth ledger before backing up.", Toast.LENGTH_LONG).show()
                    } else requestBackupPassphrase("Encrypt backup for Google Drive") { passphrase ->
                        scope.launch {
                            val result = runCatching {
                                require(passphrase.length >= 12) { "Use a passphrase of at least 12 characters." }
                                withContext(Dispatchers.IO) {
                                    val accountHandle = account.account ?: error("Google account details are unavailable. Reconnect Google Drive.")
                                    val token = GoogleAuthUtil.getToken(context, accountHandle, "oauth2:${NativeGoogleDriveBackup.APP_DATA_SCOPE}")
                                    val nativePrefs = repository.exportBackupData()
                                    val envelope = OmniPocketBackupBundle.create(currentBackup, nativePrefs)
                                    val encrypted = OmniPocketBackupCrypto.encrypt(envelope, passphrase, java.time.Instant.now().toString())
                                    NativeGoogleDriveBackup.upload(token, encrypted)
                                }
                            }
                            result.onSuccess { saved ->
                                Toast.makeText(context, "Encrypted backup saved to your private Google Drive app data.", Toast.LENGTH_LONG).show()
                            }.onFailure { error ->
                                Toast.makeText(context, error.message ?: "Google Drive backup failed.", Toast.LENGTH_LONG).show()
                            }
                        }
                    }
                },
                driveBackups = driveBackups,
                onRefreshDriveBackups = {
                    val account = driveAccount
                    if (account == null) driveSignInLauncher.launch(driveSignInClient.signInIntent)
                    else scope.launch {
                        val result = runCatching {
                            withContext(Dispatchers.IO) {
                                val token = GoogleAuthUtil.getToken(context, account.account ?: error("Reconnect Google Drive."), "oauth2:${NativeGoogleDriveBackup.APP_DATA_SCOPE}")
                                NativeGoogleDriveBackup.list(token)
                            }
                        }
                        result.onSuccess { driveBackups = it }
                            .onFailure { error ->
                                Toast.makeText(context, error.message ?: "Could not refresh Drive history. Reconnect Google Drive.", Toast.LENGTH_LONG).show()
                                if (error is com.google.android.gms.auth.UserRecoverableAuthException) driveSignInLauncher.launch(driveSignInClient.signInIntent)
                            }
                    }
                },
                onRestoreDriveBackup = { fileId ->
                    val account = driveAccount
                    if (account == null) driveSignInLauncher.launch(driveSignInClient.signInIntent)
                    else scope.launch {
                        val downloaded = runCatching {
                            withContext(Dispatchers.IO) {
                                val token = GoogleAuthUtil.getToken(context, account.account ?: error("Reconnect Google Drive."), "oauth2:${NativeGoogleDriveBackup.APP_DATA_SCOPE}")
                                NativeGoogleDriveBackup.download(token, fileId)
                            }
                        }
                        downloaded.onSuccess { encrypted ->
                            requestBackupPassphrase("Unlock selected Drive backup") { passphrase ->
                                scope.launch {
                                    val staged = runCatching {
                                        withContext(Dispatchers.IO) {
                                            val decrypted = OmniPocketBackupCrypto.decrypt(encrypted, passphrase)
                                            val ledger = OmniPocketBackupBundle.toNativeLedgerBackup(decrypted)
                                            val prefs = OmniPocketBackupBundle.nativePreferences(decrypted) ?: error("This Drive backup is missing native Android preferences.")
                                            repository.validateBackupData(prefs)
                                            val preview = OmniPocketBackupParser.parse(ledger)
                                            Triple(ledger, prefs, preview)
                                        }
                                    }
                                    staged.onSuccess { (ledger, prefs, preview) ->
                                        AlertDialog.Builder(context)
                                            .setTitle("Review restore before replacing data")
                                            .setMessage(
                                                "This replaces the current Android ledger and saved setup with the selected Drive snapshot.\n\n" +
                                                    "Accounts: ${preview.accountBalances.size}\n" +
                                                    "Transactions: ${preview.transactions.size}\n" +
                                                    "Goals: ${preview.goalProgress.size}\n" +
                                                    "Budgets: ${preview.budgets.size}\n" +
                                                    "Recurring items: ${preview.recurringItems.size}\n" +
                                                    "Currencies: ${preview.currencies.joinToString(", ")}\n\n" +
                                                    "Your existing local data will be replaced. Cancel now to keep it."
                                            )
                                            .setNegativeButton("Keep current data", null)
                                            .setPositiveButton("Replace & restore") { _, _ ->
                                                scope.launch {
                                                    val restored = runCatching {
                                                        commitBackupRestore(ledger, prefs)
                                                        ledger
                                                    }
                                                    restored.onSuccess { saved ->
                                                        backupRaw = saved
                                                        Toast.makeText(context, "Selected Google Drive snapshot restored.", Toast.LENGTH_LONG).show()
                                                    }.onFailure { error ->
                                                        Toast.makeText(context, error.message ?: "Restore failed; local data was preserved where possible.", Toast.LENGTH_LONG).show()
                                                    }
                                                }
                                            }.show()
                                    }.onFailure { error ->
                                        Toast.makeText(context, error.message ?: "This Drive backup could not be validated.", Toast.LENGTH_LONG).show()
                                    }
                                }
                            }
                        }.onFailure { error ->
                            Toast.makeText(context, error.message ?: "Could not download this backup.", Toast.LENGTH_LONG).show()
                            if (error is com.google.android.gms.auth.UserRecoverableAuthException) driveSignInLauncher.launch(driveSignInClient.signInIntent)
                        }
                    }
                },
                onDisconnectDrive = {
                    NativeAndroidBackupScheduler.disable(context)
                    driveBackupCadence = "off"
                    driveBackups = emptyList()
                    driveAccount = null
                    driveSignInClient.revokeAccess().addOnCompleteListener {
                        driveSignInClient.signOut()
                        Toast.makeText(context, "Google Drive disconnected. Cloud backups were not deleted.", Toast.LENGTH_LONG).show()
                    }
                },
                driveBackupCadence = driveBackupCadence,
                driveBackupStatus = driveBackupStatus,
                onScheduleDriveBackup = { requested ->
                    if (driveAccount == null) {
                        driveSignInLauncher.launch(driveSignInClient.signInIntent)
                        Toast.makeText(context, "Connect Google Drive before scheduling automatic backups.", Toast.LENGTH_LONG).show()
                    } else if (requested == "choose") {
                        AlertDialog.Builder(context)
                            .setTitle("Automatic backup schedule")
                            .setItems(arrayOf("Daily", "Weekly", "Turn off")) { _, choice ->
                                if (choice == 2) {
                                    NativeAndroidBackupScheduler.disable(context)
                                    driveBackupCadence = "off"
                                    driveBackupStatus = NativeAndroidBackupScheduler.status(context)
                                } else {
                                    val cadence = if (choice == 0) "daily" else "weekly"
                                    requestBackupPassphrase("Protect scheduled backup passphrase") { passphrase ->
                                        runCatching {
                                            NativeBackupPassphraseVault.save(context, passphrase)
                                            NativeAndroidBackupScheduler.schedule(context, cadence)
                                        }.onSuccess { driveBackupCadence = cadence; driveBackupStatus = NativeAndroidBackupScheduler.status(context) }
                                            .onFailure { error -> Toast.makeText(context, error.message ?: "Could not schedule backups.", Toast.LENGTH_LONG).show() }
                                    }
                                }
                            }.show()
                    } else {
                        requestBackupPassphrase("Protect scheduled backup passphrase") { passphrase ->
                            runCatching {
                                NativeBackupPassphraseVault.save(context, passphrase)
                                NativeAndroidBackupScheduler.schedule(context, "daily")
                            }.onSuccess { driveBackupCadence = "daily"; driveBackupStatus = NativeAndroidBackupScheduler.status(context); Toast.makeText(context, "Daily encrypted Drive backups scheduled.", Toast.LENGTH_LONG).show() }
                                .onFailure { error -> Toast.makeText(context, error.message ?: "Could not schedule backups.", Toast.LENGTH_LONG).show() }
                        }
                    }
                },
                onRestoreDrive = {
                    val account = driveAccount
                    if (account == null) {
                        driveSignInLauncher.launch(driveSignInClient.signInIntent)
                        Toast.makeText(context, "Connect Google Drive, then choose Restore from Drive again.", Toast.LENGTH_LONG).show()
                    } else scope.launch {
                        val result = runCatching {
                            withContext(Dispatchers.IO) {
                                val accountHandle = account.account ?: error("Google account details are unavailable. Reconnect Google Drive.")
                                val token = GoogleAuthUtil.getToken(context, accountHandle, "oauth2:${NativeGoogleDriveBackup.APP_DATA_SCOPE}")
                                val latest = NativeGoogleDriveBackup.list(token).firstOrNull() ?: error("No OmniPocket backups were found in this Google Drive account.")
                                NativeGoogleDriveBackup.download(token, latest.id)
                            }
                        }
                        result.onSuccess { encrypted ->
                            requestBackupPassphrase("Unlock Google Drive backup") { passphrase ->
                                scope.launch {
                                    val restored = runCatching { importBackupContent(encrypted, passphrase) }
                                    restored.onSuccess { saved ->
                                        backupRaw = saved
                                        syncRoomBestEffort(saved)
                                        Toast.makeText(context, "Google Drive backup restored.", Toast.LENGTH_LONG).show()
                                    }.onFailure { error ->
                                        Toast.makeText(context, error.message ?: "Could not restore Google Drive backup.", Toast.LENGTH_LONG).show()
                                    }
                                }
                            }
                        }.onFailure { error ->
                            Toast.makeText(context, error.message ?: "Could not find a Google Drive backup.", Toast.LENGTH_LONG).show()
                        }
                    }
                },
                onExportBackup = {
                    val currentBackup = backupRaw
                    if (currentBackup.isNullOrBlank()) {
                        Toast.makeText(context, "Import or create your wealth ledger before exporting a full backup.", Toast.LENGTH_LONG).show()
                    } else requestBackupPassphrase("Encrypt full OmniPocket backup") { passphrase ->
                        scope.launch {
                            val result = runCatching {
                                require(passphrase.length >= 12) { "Use a passphrase of at least 12 characters." }
                                val nativePrefs = repository.exportBackupData()
                                val envelope = withContext(Dispatchers.IO) { OmniPocketBackupBundle.create(currentBackup, nativePrefs) }
                                withContext(Dispatchers.IO) { OmniPocketBackupCrypto.encrypt(envelope, passphrase, java.time.Instant.now().toString()) }
                            }
                            result.onSuccess { encrypted ->
                                pendingBackupExport = encrypted
                                exportPicker.launch("OmniPocket-encrypted-backup.json")
                            }.onFailure { error ->
                                Toast.makeText(context, error.message ?: "Could not prepare backup.", Toast.LENGTH_LONG).show()
                            }
                        }
                    }
                },

                cloudSyncEmail = cloudSyncSession?.email,
                cloudSyncStatus = cloudSyncStatus,
                cloudSyncOtpPending = cloudSyncOtpPending,
                cloudSyncUnlocked = cloudSyncUnlocked,
                onUnlockCloudSync = {
                    val signedIn = cloudSyncSession
                    if (signedIn == null) {
                        Toast.makeText(context, "Connect your email account first.", Toast.LENGTH_LONG).show()
                    } else requestCloudSyncPassphrase { passphrase ->
                        scope.launch {
                            cloudSyncStatus = "Unlocking encrypted ledger…"
                            val result = runCatching {
                                withContext(Dispatchers.IO) {
                                    cloudSyncCoordinator.unlock(signedIn, passphrase, wealthRepository.readBackup()) { remote ->
                                        wealthRepository.saveBackupAndSync(remote)
                                        backupRaw = remote
                                    }
                                }
                            }
                            result.onSuccess { sync ->
                                cloudSyncUnlocked = sync.active && !sync.paused
                                cloudSyncStatus = sync.message
                                if (sync.paused) Toast.makeText(context, sync.message, Toast.LENGTH_LONG).show()
                            }.onFailure { error ->
                                cloudSyncUnlocked = false
                                cloudSyncStatus = error.message ?: "Could not unlock Cloud Sync."
                            }
                        }
                    }
                },
                onRefreshCloudSync = {
                    scope.launch {
                        val current = cloudSyncSession
                        if (current != null) {
                            val refreshed = withContext(Dispatchers.IO) {
                                runCatching {
                                    cloudSyncTransport.refresh(current.refreshToken)
                                        .let(cloudSyncTransport::verifyPermanentUser)
                                        .also(cloudSyncVault::save)
                                }.getOrNull()
                            }
                            if (refreshed != null) {
                                cloudSyncSession = refreshed
                                cloudSyncCoordinator.updateSession(refreshed)
                            }
                        }
                        cloudSyncStatus = "Checking for ledger updates…"
                        val result = withContext(Dispatchers.IO) {
                            cloudSyncCoordinator.refresh(backupRaw) { remote ->
                                wealthRepository.saveBackupAndSync(remote)
                                backupRaw = remote
                            }
                        }
                        cloudSyncStatus = result.message
                        if (result.paused) cloudSyncUnlocked = false
                    }
                },
                onPauseCloudSync = {
                    cloudSyncCoordinator.pause()
                    cloudSyncUnlocked = false
                    cloudSyncStatus = "Cloud Sync paused. Local data and encrypted queued changes are preserved."
                },
                onRequestCloudSyncOtp = { email ->
                    scope.launch {
                        cloudSyncStatus = "Sending a sign-in code…"
                        val result = runCatching {
                            withContext(Dispatchers.IO) { cloudSyncTransport.requestOtp(email) }
                        }
                        result.onSuccess {
                            cloudSyncOtpPending = true
                            cloudSyncStatus = "A code was sent to $email. Enter it here to finish signing in."
                        }.onFailure { error ->
                            cloudSyncStatus = error.message ?: "Could not send a sign-in code. Try again shortly."
                            Toast.makeText(context, cloudSyncStatus, Toast.LENGTH_LONG).show()
                        }
                    }
                },
                onVerifyCloudSyncOtp = { email, code ->
                    scope.launch {
                        cloudSyncStatus = "Verifying email…"
                        val result = runCatching {
                            withContext(Dispatchers.IO) {
                                cloudSyncTransport.verifyOtp(email, code)
                                    .let(cloudSyncTransport::verifyPermanentUser)
                                    .also(cloudSyncVault::save)
                            }
                        }
                        result.onSuccess { session ->
                            cloudSyncSession = session
                            cloudSyncOtpPending = false
                            cloudSyncStatus = "Signed in as " + (session.email ?: email) + ". Enter your sync passphrase to unlock this device."
                            Toast.makeText(context, "OmniPocket Cloud Sync account connected.", Toast.LENGTH_LONG).show()
                        }.onFailure { error ->
                            cloudSyncStatus = error.message ?: "Email verification failed. Check the code and try again."
                            Toast.makeText(context, cloudSyncStatus, Toast.LENGTH_LONG).show()
                        }
                    }
                },
                onDisconnectCloudSync = {
                    scope.launch {
                        val current = cloudSyncSession
                        withContext(Dispatchers.IO) {
                            runCatching { current?.let(cloudSyncTransport::logout) }
                            cloudSyncVault.clear()
                        }
                        cloudSyncCoordinator.pause()
                        cloudSyncUnlocked = false
                        cloudSyncSession = null
                        cloudSyncOtpPending = false
                        cloudSyncStatus = "Disconnected. Encrypted cloud data remains in your account."
                        Toast.makeText(context, "Cloud Sync disconnected on this device.", Toast.LENGTH_LONG).show()
                    }
                },
                onImportStatement = { statementPicker.launch(arrayOf("text/csv", "text/comma-separated-values", "text/*")) },
                stagedStatementRows = stagedStatementRows,
                onClearStatementRows = { stagedStatementRows = emptyList() },
                onAddAccount = { draft ->
                    scope.launch {
                        val result = runCatching {
                            withContext(Dispatchers.IO) {
                                wealthRepository.addAccountToStoredBackup(draft.name, draft.currency, draft.openingBalance)
                            }
                        }
                        result.onSuccess { updated ->
                            backupRaw = updated
                            syncRoomBestEffort(updated)
                            Toast.makeText(context, "Account added on this device.", Toast.LENGTH_SHORT).show()
                        }.onFailure { error ->
                            Toast.makeText(context, error.message ?: "Could not add account.", Toast.LENGTH_LONG).show()
                        }
                    }
                },
                onToggleAccountArchive = { accountId, archived ->
                    scope.launch {
                        val result = runCatching {
                            withContext(Dispatchers.IO) { wealthRepository.setAccountArchived(accountId, archived) }
                        }
                        result.onSuccess { updated ->
                            backupRaw = updated
                            syncRoomBestEffort(updated)
                            Toast.makeText(context, if (archived) "Account archived." else "Account restored.", Toast.LENGTH_SHORT).show()
                        }.onFailure { error ->
                            Toast.makeText(context, error.message ?: "Could not update account.", Toast.LENGTH_LONG).show()
                        }
                    }
                },
                onConfirmStatementImport = { accountId ->
                    if (backupRaw == null) {
                        Toast.makeText(context, "Import an OmniPocket backup before posting statement rows.", Toast.LENGTH_LONG).show()
                    } else {
                        scope.launch {
                            val result = runCatching {
                                withContext(Dispatchers.IO) {
                                    wealthRepository.importStatementRows(accountId, stagedStatementRows)
                                }
                            }
                            result.onSuccess { summary ->
                                val updatedBackup = withContext(Dispatchers.IO) { wealthRepository.readBackup() }
                                backupRaw = updatedBackup
                                updatedBackup?.let { syncRoomBestEffort(it) }
                                stagedStatementRows = emptyList()
                                Toast.makeText(
                                    context,
                                    summary.imported.toString() + " imported · " + summary.duplicatesSkipped + " duplicates skipped.",
                                    Toast.LENGTH_LONG
                                ).show()
                            }.onFailure { error ->
                                Toast.makeText(context, error.message ?: "Could not import this statement.", Toast.LENGTH_LONG).show()
                            }
                        }
                    }
                },
                onAddTransaction = { draft ->
                    val current = backupRaw
                    if (current == null) {
                        Toast.makeText(context, "Import a backup before adding ledger activity.", Toast.LENGTH_LONG).show()
                    } else {
                        scope.launch {
                            val result = runCatching {
                                withContext(Dispatchers.IO) {
                                    wealthRepository.addTransactionToStoredBackup(
                                        draft.accountId, draft.type, draft.amount,
                                        draft.date, draft.category, draft.note
                                    )
                                }
                            }
                            result.onSuccess { updated ->
                                syncRoomBestEffort(updated)
                                backupRaw = updated
                                Toast.makeText(context, "Transaction saved on this device.", Toast.LENGTH_SHORT).show()
                            }.onFailure { error ->
                                Toast.makeText(context, error.message ?: "Could not save transaction.", Toast.LENGTH_LONG).show()
                            }
                        }
                    }
                },
                onEditTransaction = { id, draft ->
                    scope.launch {
                        val result = runCatching {
                            withContext(Dispatchers.IO) {
                                wealthRepository.updateTransactionInStoredBackup(
                                    id, draft.accountId, draft.type, draft.amount,
                                    draft.date, draft.category, draft.note
                                )
                            }
                        }
                        result.onSuccess { updated ->
                            backupRaw = updated
                            syncRoomBestEffort(updated)
                            Toast.makeText(context, "Transaction updated on this device.", Toast.LENGTH_SHORT).show()
                        }.onFailure { error ->
                            Toast.makeText(context, error.message ?: "Could not update transaction.", Toast.LENGTH_LONG).show()
                        }
                    }
                },
                onDeleteTransaction = { id ->
                    scope.launch {
                        val result = runCatching {
                            withContext(Dispatchers.IO) { wealthRepository.deleteTransactionFromStoredBackup(id) }
                        }
                        result.onSuccess { updated ->
                            backupRaw = updated
                            syncRoomBestEffort(updated)
                            Toast.makeText(context, "Transaction deleted from this device.", Toast.LENGTH_SHORT).show()
                        }.onFailure { error ->
                            Toast.makeText(context, error.message ?: "Could not delete transaction.", Toast.LENGTH_LONG).show()
                        }
                    }
                },
                onAddBudget = { draft ->
                    scope.launch {
                        val result = runCatching {
                            withContext(Dispatchers.IO) {
                                wealthRepository.addBudgetToStoredBackup(
                                    draft.category, draft.month, draft.amount, draft.currency
                                )
                            }
                        }
                        result.onSuccess { updated ->
                            backupRaw = updated
                            syncRoomBestEffort(updated)
                            Toast.makeText(context, "Monthly budget saved on this device.", Toast.LENGTH_SHORT).show()
                        }.onFailure { error ->
                            Toast.makeText(context, error.message ?: "Could not save budget.", Toast.LENGTH_LONG).show()
                        }
                    }
                },
                onAddRecurring = { draft ->
                    scope.launch {
                        val result = runCatching {
                            withContext(Dispatchers.IO) { wealthRepository.addRecurringToStoredBackup(draft) }
                        }
                        result.onSuccess { updated ->
                            backupRaw = updated
                            syncRoomBestEffort(updated)
                            Toast.makeText(context, "Recurring schedule saved. No transaction was posted.", Toast.LENGTH_LONG).show()
                        }.onFailure { error ->
                            Toast.makeText(context, error.message ?: "Could not save recurring schedule.", Toast.LENGTH_LONG).show()
                        }
                    }
                },
                onPostRecurring = { id, dueDate ->
                    scope.launch {
                        val result = runCatching {
                            withContext(Dispatchers.IO) { wealthRepository.postRecurringOccurrence(id, dueDate) }
                        }
                        result.onSuccess { updated ->
                            backupRaw = updated
                            syncRoomBestEffort(updated)
                            Toast.makeText(context, "Scheduled occurrence posted to your ledger.", Toast.LENGTH_SHORT).show()
                        }.onFailure { error ->
                            Toast.makeText(context, error.message ?: "Could not post scheduled occurrence.", Toast.LENGTH_LONG).show()
                        }
                    }
                },
                onAddGoal = { draft ->
                    val current = backupRaw
                    if (current == null) {
                        Toast.makeText(context, "Import a backup before creating a goal.", Toast.LENGTH_LONG).show()
                    } else {
                        scope.launch {
                            val result = runCatching {
                                withContext(Dispatchers.IO) {
                                    wealthRepository.addGoalToStoredBackup(
                                        draft.name, draft.target, draft.currency, draft.accountIds
                                    )
                                }
                            }
                            result.onSuccess { updated ->
                                syncRoomBestEffort(updated)
                                backupRaw = updated
                                Toast.makeText(context, "Goal saved on this device.", Toast.LENGTH_SHORT).show()
                            }.onFailure { error ->
                                Toast.makeText(context, error.message ?: "Could not save goal.", Toast.LENGTH_LONG).show()
                            }
                        }
                    }
                },
                onBanking = { navController.navigate("banking") },
                onSetup = { navController.navigate("setup") }
            )
        }

        composable("banking") {
            HomeScreen(
                onSetup = { navController.navigate("setup") },
                onSendMoney = { navController.navigate("beneficiaries") },
                onImportWealthBackup = { backupPicker.launch(arrayOf("application/json", "text/*")) },
                onTopUpKuda = { navController.navigate(amountRoute(TransactionMode.KUDA_TOPUP)) },
                sims = sims,
                preferredSimId = preferredSimId,
                selectedBankIds = selectedBankIds,
                selectedOperators = selectedOperators,
                onDial = { code -> dial(code) },
                onDialOnSim = { code, subscriptionId -> dial(code, subscriptionId) }
            )
        }

        composable("beneficiaries") {
            BeneficiaryScreen(
                beneficiaries = beneficiaries,
                onBack = { navController.popBackStack() },
                onNewRecipient = { navController.navigate("new-recipient") },
                onSelect = { person ->
                    navController.navigate(
                        amountRoute(
                            mode = UssdEngine.modeForBank(person.bankType),
                            accountNumber = person.accountNumber,
                            recipientName = person.name,
                            bankType = person.bankType.name
                        )
                    )
                }
            )
        }

        composable("new-recipient") {
            NewRecipientScreen(
                onBack = { navController.popBackStack() },
                onContinue = { accountNumber, bankType, name ->
                    if (name.isNotBlank()) {
                        scope.launch {
                            repository.addBeneficiary(
                                Beneficiary(
                                    name = name,
                                    accountNumber = accountNumber,
                                    bankType = bankType
                                )
                            )
                        }
                    }
                    navController.navigate(
                        amountRoute(
                            mode = UssdEngine.modeForBank(bankType),
                            accountNumber = accountNumber,
                            recipientName = name.ifBlank { "New account" },
                            bankType = bankType.name
                        )
                    ) {
                        popUpTo("new-recipient") { inclusive = true }
                    }
                }
            )
        }

        composable(
            route = "amount/{mode}/{accountNumber}/{recipientName}/{bankType}",
            arguments = listOf(
                navArgument("mode") { type = NavType.StringType },
                navArgument("accountNumber") { type = NavType.StringType },
                navArgument("recipientName") { type = NavType.StringType },
                navArgument("bankType") { type = NavType.StringType }
            )
        ) { entry ->
            val mode = runCatching {
                TransactionMode.valueOf(entry.arguments?.getString("mode").orEmpty())
            }.getOrDefault(TransactionMode.KUDA_TOPUP)
            val accountNumber = entry.arguments?.getString("accountNumber")
                ?.takeUnless { it == "-" }
            val recipientName = entry.arguments?.getString("recipientName")
                ?.takeUnless { it == "-" }
            val bankType = entry.arguments?.getString("bankType")
                ?.takeUnless { it == "-" }
            val bankLabel = when (bankType) {
                BankType.GTBANK.name -> "GTBank"
                BankType.OTHER_BANK.name -> "Other Bank"
                else -> null
            }

            AmountScreen(
                mode = mode,
                accountNumber = accountNumber,
                recipientName = recipientName,
                bankLabel = bankLabel,
                onBack = { navController.popBackStack() },
                onDial = { amount ->
                    try {
                        val code = UssdEngine.buildTransaction(
                            mode = mode,
                            amount = amount,
                            accountNumber = accountNumber
                        )
                        dial(code)
                    } catch (error: IllegalArgumentException) {
                        Toast.makeText(
                            context,
                            error.message ?: "Check the amount and try again.",
                            Toast.LENGTH_LONG
                        ).show()
                    }
                }
            )
        }

        composable("wealth-backup") {
            backupPreview?.let { preview ->
                WealthBackupPreviewScreen(preview = preview, onBack = { navController.popBackStack() })
            }
        }

        composable("setup") {
            SetupScreen(
                callPermissionGranted = callPermissionGranted,
                phoneStatePermissionGranted = phoneStatePermissionGranted,
                sims = sims,
                preferredSimId = preferredSimId,
                beneficiaries = beneficiaries,
                selectedBankIds = selectedBankIds,
                selectedPurposes = selectedPurposes,
                selectedOperators = selectedOperators,
                onSaveSetupPreferences = { bankIds, purposes, operators ->
                    scope.launch {
                        repository.saveSetupPreferences(bankIds, purposes, operators)
                        Toast.makeText(context, "Your OmniPocket services are configured.", Toast.LENGTH_SHORT).show()
                    }
                },
                onBack = { navController.popBackStack() },
                onRequestPermissions = {
                    permissionLauncher.launch(
                        arrayOf(
                            Manifest.permission.CALL_PHONE,
                            Manifest.permission.READ_PHONE_STATE
                        )
                    )
                },
                onSelectSim = { id ->
                    scope.launch {
                        if (id < 0) repository.clearPreferredSim()
                        else repository.setPreferredSim(id)
                    }
                },
                onAddBeneficiary = { name, account, bank ->
                    scope.launch {
                        repository.addBeneficiary(
                            Beneficiary(name = name, accountNumber = account, bankType = bank)
                        )
                    }
                },
                onDeleteBeneficiary = { id ->
                    scope.launch { repository.deleteBeneficiary(id) }
                }
            )
        }
    }
}

private fun amountRoute(
    mode: TransactionMode,
    accountNumber: String = "-",
    recipientName: String = "-",
    bankType: String = "-"
): String {
    return "amount/" +
        Uri.encode(mode.name) + "/" +
        Uri.encode(accountNumber) + "/" +
        Uri.encode(recipientName) + "/" +
        Uri.encode(bankType)
}
