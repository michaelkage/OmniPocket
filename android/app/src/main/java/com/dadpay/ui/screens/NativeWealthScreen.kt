package com.dadpay.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.sp
import com.dadpay.data.OmniPocketBackupPreview
import com.dadpay.data.NativeDriveBackupFile
import com.dadpay.data.AccountBalancePreview
import com.dadpay.data.TransactionPreview
import com.dadpay.data.StatementRow
import com.dadpay.data.NativeTransactionDraft
import com.dadpay.data.NativeGoalDraft
import com.dadpay.data.NativeAccountDraft
import com.dadpay.data.NativeBudgetDraft
import com.dadpay.data.NativeRecurringDraft
import com.dadpay.data.GoalProgressPreview
import com.dadpay.ui.theme.DadPayCharcoal
import com.dadpay.ui.theme.DadPayEmerald
import com.dadpay.ui.theme.DadPayMuted
import com.dadpay.ui.theme.DadPayOffWhite
import com.dadpay.ui.theme.DadPayOrange
import java.util.Locale
import java.time.LocalDate

private enum class WealthTab(val label: String, val icon: Int) {
    OVERVIEW("Overview", com.dadpay.R.drawable.ic_home),
    ACCOUNTS("Accounts", com.dadpay.R.drawable.ic_wallet),
    ACTIVITY("Activity", com.dadpay.R.drawable.ic_activity),
    GOALS("Goals", com.dadpay.R.drawable.ic_goal),
    CALENDAR("Calendar", com.dadpay.R.drawable.ic_activity),
    STATISTICS("Stats", com.dadpay.R.drawable.ic_goal),
    IMPORT("Import & sync", com.dadpay.R.drawable.ic_import)
}

@Composable
fun NativeWealthScreen(
    preview: OmniPocketBackupPreview?,
    onImportBackup: () -> Unit,
    onExportBackup: () -> Unit,
    driveAccountEmail: String?,
    onConnectDrive: () -> Unit,
    onBackupDrive: () -> Unit,
    onRestoreDrive: () -> Unit,
    driveBackups: List<NativeDriveBackupFile>,
    onRefreshDriveBackups: () -> Unit,
    onRestoreDriveBackup: (String) -> Unit,
    onDisconnectDrive: () -> Unit,
    driveBackupCadence: String,
    driveBackupStatus: String,
    onScheduleDriveBackup: (String) -> Unit,
    cloudSyncEmail: String?,
    cloudSyncStatus: String,
    cloudSyncOtpPending: Boolean,
    cloudSyncUnlocked: Boolean,
    onUnlockCloudSync: () -> Unit,
    onRefreshCloudSync: () -> Unit,
    onPauseCloudSync: () -> Unit,
    onRequestCloudSyncOtp: (String) -> Unit,
    onVerifyCloudSyncOtp: (String, String) -> Unit,
    onDisconnectCloudSync: () -> Unit,
    onImportStatement: () -> Unit,
    stagedStatementRows: List<StatementRow>,
    onClearStatementRows: () -> Unit,
    onConfirmStatementImport: (String) -> Unit,
    onAddAccount: (NativeAccountDraft) -> Unit,
    onToggleAccountArchive: (String, Boolean) -> Unit,
    onAddTransaction: (NativeTransactionDraft) -> Unit,
    onEditTransaction: (String, NativeTransactionDraft) -> Unit,
    onDeleteTransaction: (String) -> Unit,
    onAddGoal: (NativeGoalDraft) -> Unit,
    onAddBudget: (NativeBudgetDraft) -> Unit,
    onAddRecurring: (NativeRecurringDraft) -> Unit,
    onPostRecurring: (String, String) -> Unit,
    onBanking: () -> Unit,
    onSetup: () -> Unit
) {
    var selectedTab by remember { mutableStateOf(WealthTab.OVERVIEW) }
    Column(
        Modifier.fillMaxSize().background(DadPayOffWhite)
    ) {
        Row(
            Modifier.fillMaxWidth().padding(start = 22.dp, end = 14.dp, top = 18.dp, bottom = 12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("OMNIPOCKET", fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 2.sp, color = DadPayEmerald)
                Text("Do more with your money.", fontSize = 25.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal)
                Text(currencyMark(preview?.baseCurrency ?: "NGN") + "  ·  BASE CURRENCY", fontSize = 10.sp, letterSpacing = 1.sp, color = DadPayMuted)
            }
            TextButton(onClick = onSetup) { Text("Settings", color = DadPayCharcoal) }
        }
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            WealthTab.values().forEach { tab ->
                val active = selectedTab == tab
                Column(
                    Modifier.weight(1f).clip(RoundedCornerShape(4.dp))
                        .background(if (active) DadPayEmerald else Color.Transparent)
                        .clickable { selectedTab = tab }.padding(vertical = 9.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(3.dp)
                ) {
                    Icon(
                        painter = painterResource(tab.icon),
                        contentDescription = tab.label,
                        tint = if (active) Color.White else DadPayMuted,
                        modifier = Modifier.size(19.dp)
                    )
                    Text(tab.label, color = if (active) Color.White else DadPayMuted, fontSize = 9.sp, fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium, maxLines = 1)
                }
            }
        }
        when (selectedTab) {
            WealthTab.OVERVIEW -> OverviewContent(preview, onImportBackup, onBanking)
            WealthTab.ACCOUNTS -> AccountsContent(preview, onImportBackup, onAddAccount, onToggleAccountArchive)
            WealthTab.ACTIVITY -> ActivityContent(preview, onImportBackup, onAddTransaction, onEditTransaction, onDeleteTransaction)
            WealthTab.GOALS -> GoalsContent(preview, onImportBackup, onAddGoal, onAddBudget)
            WealthTab.CALENDAR -> RecurringCalendarScreen(preview, onAddRecurring, onPostRecurring)
            WealthTab.STATISTICS -> StatisticsScreen(preview)
            WealthTab.IMPORT -> ImportContent(preview, onImportBackup, onExportBackup, driveAccountEmail, onConnectDrive, onBackupDrive, onRestoreDrive, driveBackups, onRefreshDriveBackups, onRestoreDriveBackup, onDisconnectDrive, driveBackupCadence, driveBackupStatus, onScheduleDriveBackup, cloudSyncEmail, cloudSyncStatus, cloudSyncOtpPending, cloudSyncUnlocked, onUnlockCloudSync, onRefreshCloudSync, onPauseCloudSync, onRequestCloudSyncOtp, onVerifyCloudSyncOtp, onDisconnectCloudSync, onImportStatement, stagedStatementRows, onClearStatementRows, onConfirmStatementImport)
        }
    }
}

@Composable
private fun OverviewContent(
    preview: OmniPocketBackupPreview?,
    onImportBackup: () -> Unit,
    onBanking: () -> Unit
) {
    LazyColumn(
        Modifier.fillMaxSize().padding(horizontal = 18.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        item {
            Spacer(Modifier.height(2.dp))
            if (preview == null) {
                EmptyWealthCard(onImportBackup)
            } else {
                BalanceHero(preview)
            }
        }
        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = Color(0xFFE8EEE8)),
                shape = RoundedCornerShape(4.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Everyday services", fontSize = 19.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal)
                    Text("Send money, buy airtime or data, check balances and use your active SIMs. No wealth backup or expense tracking required.", fontSize = 14.sp, color = DadPayMuted)
                    OutlinedButton(onClick = onBanking) { Text("Open financial services") }
                }
            }
        }
        if (preview != null) {
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    MetricCard("INCOME", currencyMark(preview.baseCurrency) + money(preview.incomeTotal), DadPayEmerald, Modifier.weight(1f))
                    MetricCard("SPENDING", currencyMark(preview.baseCurrency) + money(preview.expenseTotal), DadPayOrange, Modifier.weight(1f))
                }
            }
            item { SectionHeading("Your accounts", "ACCOUNTS") }
            items(preview.accountBalances.filterNot { it.archived }.take(3)) { AccountRow(it) }
            item { SectionHeading("Latest activity", "RECENT") }
            items(preview.transactions.take(4)) { TransactionRow(it) }
            item { SectionHeading("Goals in motion", "GOALS") }
            items(preview.goalProgress.take(2)) { GoalRow(it) }
        }
        item { Spacer(Modifier.height(18.dp)) }
    }
}

@Composable
private fun BalanceHero(preview: OmniPocketBackupPreview) {
    Card(
        Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(6.dp),
        colors = CardDefaults.cardColors(containerColor = DadPayCharcoal)
    ) {
        Column(Modifier.padding(22.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("TOTAL NET WORTH", color = Color(0xFFB7C9BB), fontSize = 11.sp, letterSpacing = 1.6.sp, modifier = Modifier.weight(1f))
                Text("LOCAL SNAPSHOT", color = Color(0xFFB7C9BB), fontSize = 9.sp, letterSpacing = 1.sp)
            }
            Text(currencyMark(preview.baseCurrency) + money(preview.netWorth), color = Color.White, fontSize = 31.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.8).sp)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(7.dp).clip(CircleShape).background(Color(0xFF73D49A)))
                Spacer(Modifier.width(7.dp))
                Text(preview.accountBalances.count { !it.archived }.toString() + " active accounts", color = Color(0xFFD2DED5), fontSize = 12.sp)
                Spacer(Modifier.weight(1f))
                Text(preview.baseCurrency, color = Color(0xFFD2DED5), fontSize = 12.sp)
            }
            if (preview.unvaluedCurrencies.isNotEmpty()) {
                Text("FX rates missing for " + preview.unvaluedCurrencies.joinToString(", "), color = Color(0xFFFFC28C), fontSize = 11.sp)
            }
        }
    }
}

@Composable
private fun EmptyWealthCard(onImportBackup: () -> Unit) {
    Card(
        Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(6.dp),
        colors = CardDefaults.cardColors(containerColor = DadPayCharcoal)
    ) {
        Column(Modifier.padding(22.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("YOUR MONEY, ONE VIEW", color = Color(0xFFB7C9BB), fontSize = 11.sp, letterSpacing = 1.5.sp)
            Text("Bring your wealth into focus.", color = Color.White, fontSize = 27.sp, fontWeight = FontWeight.Bold, lineHeight = 32.sp)
            Text("Open an OmniPocket backup to see your balances, accounts, activity and goals here.", color = Color(0xFFD2DED5), fontSize = 14.sp)
            Button(onClick = onImportBackup) { Text("Choose backup") }
        }
    }
}

@Composable
private fun MetricCard(label: String, value: String, accent: Color, modifier: Modifier = Modifier) {
    Card(modifier, shape = RoundedCornerShape(4.dp), colors = CardDefaults.cardColors(containerColor = Color.White)) {
        Column(Modifier.padding(15.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
            Text(label, fontSize = 10.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.1.sp, color = DadPayMuted)
            Text(value, fontSize = 17.sp, fontWeight = FontWeight.Bold, color = accent, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun SectionHeading(title: String, eyebrow: String) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
        Text(title, fontSize = 18.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal, modifier = Modifier.weight(1f))
        Text(eyebrow, fontSize = 9.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.2.sp, color = DadPayMuted)
    }
}

@Composable
private fun AccountsContent(
    preview: OmniPocketBackupPreview?,
    onImportBackup: () -> Unit,
    onAddAccount: (NativeAccountDraft) -> Unit,
    onToggleArchive: (String, Boolean) -> Unit
) {
    if (preview == null) return EmptySection("Accounts are waiting.", "Import a backup to see every wallet and bank account in one place.", onImportBackup)
    var showAddDialog by remember { mutableStateOf(false) }
    LazyColumn(Modifier.fillMaxSize().padding(horizontal = 18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("All accounts", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal)
                    Text(preview.accountBalances.size.toString() + " TOTAL", fontSize = 9.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.2.sp, color = DadPayMuted)
                }
                Button(onClick = { showAddDialog = true }) { Text("Add account") }
            }
        }
        items(preview.accountBalances) { account ->
            AccountRow(account, expanded = true, onToggleArchive = { onToggleArchive(account.id, !account.archived) })
        }
        item { Spacer(Modifier.height(16.dp)) }
    }
    if (showAddDialog) {
        AccountEntryDialog(
            defaultCurrency = preview.baseCurrency,
            onDismiss = { showAddDialog = false },
            onSave = { draft -> onAddAccount(draft); showAddDialog = false }
        )
    }
}

@Composable
private fun ActivityContent(
    preview: OmniPocketBackupPreview?,
    onImportBackup: () -> Unit,
    onAddTransaction: (NativeTransactionDraft) -> Unit,
    onEditTransaction: (String, NativeTransactionDraft) -> Unit,
    onDeleteTransaction: (String) -> Unit
) {
    if (preview == null) return EmptySection("No activity yet.", "Import your existing OmniPocket backup to review transactions.", onImportBackup)
    var filter by remember { mutableStateOf("All") }
    var searchQuery by remember { mutableStateOf("") }
    val filtered = preview.transactions.filter { transaction ->
        val matchesType = filter == "All" || (filter == "Income" && transaction.type == "income") || (filter == "Spending" && transaction.type == "expense")
        val query = searchQuery.trim()
        val matchesSearch = query.isBlank() ||
            listOfNotNull(transaction.note, transaction.category, transaction.accountName, transaction.date)
                .any { it.contains(query, ignoreCase = true) }
        matchesType && matchesSearch
    }
    var showAddDialog by remember { mutableStateOf(false) }
    var editingTransaction by remember { mutableStateOf<TransactionPreview?>(null) }
    var pendingDeleteId by remember { mutableStateOf<String?>(null) }
    Column(Modifier.fillMaxSize().padding(horizontal = 18.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("Transactions", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal)
                Text(preview.transactions.size.toString() + " RECORDS", fontSize = 9.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.2.sp, color = DadPayMuted)
            }
            Button(onClick = { showAddDialog = true }, enabled = preview.accountBalances.any { !it.archived }) { Text("Add") }
        }
        OutlinedTextField(
            value = searchQuery,
            onValueChange = { searchQuery = it },
            label = { Text("Search description, category, account or date") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth().padding(top = 10.dp)
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(vertical = 12.dp)) {
            listOf("All", "Income", "Spending").forEach { item ->
                Surface(
                    color = if (filter == item) DadPayCharcoal else Color.White,
                    shape = RoundedCornerShape(50.dp),
                    modifier = Modifier.clickable { filter = item }
                ) {
                    Text(item, color = if (filter == item) Color.White else DadPayMuted, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp))
                }
            }
        }
        LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (filtered.isEmpty()) {
                item { Text("No transactions match this view.", color = DadPayMuted, fontSize = 13.sp, modifier = Modifier.padding(vertical = 18.dp)) }
            }
            items(filtered) { transaction ->
                TransactionRow(
                    transaction,
                    expanded = true,
                    onClick = if (transaction.type == "income" || transaction.type == "expense") {
                        { editingTransaction = transaction }
                    } else null
                )
            }
        }
    }
    if (showAddDialog) {
        TransactionEntryDialog(
            accounts = preview.accountBalances.filterNot { it.archived },
            onDismiss = { showAddDialog = false },
            onSave = { draft -> onAddTransaction(draft); showAddDialog = false }
        )
    }
    editingTransaction?.let { transaction ->
        TransactionEntryDialog(
            accounts = preview.accountBalances.filterNot { it.archived },
            initial = transaction,
            onDismiss = { editingTransaction = null },
            onSave = { draft -> onEditTransaction(transaction.id, draft); editingTransaction = null },
            onDelete = { pendingDeleteId = transaction.id; editingTransaction = null }
        )
    }
    pendingDeleteId?.let { id ->
        AlertDialog(
            onDismissRequest = { pendingDeleteId = null },
            title = { Text("Delete transaction?") },
            text = { Text("This removes the selected ledger entry from this device's working copy. This cannot be undone.") },
            confirmButton = { TextButton(onClick = { onDeleteTransaction(id); pendingDeleteId = null }) { Text("Delete") } },
            dismissButton = { TextButton(onClick = { pendingDeleteId = null }) { Text("Cancel") } }
        )
    }
}

@Composable
private fun GoalsContent(
    preview: OmniPocketBackupPreview?,
    onImportBackup: () -> Unit,
    onAddGoal: (NativeGoalDraft) -> Unit,
    onAddBudget: (NativeBudgetDraft) -> Unit
) {
    if (preview == null) return EmptySection("Make room for big plans.", "Your savings goals and progress will appear here after backup import.", onImportBackup)
    var showAddDialog by remember { mutableStateOf(false) }
    var showBudgetDialog by remember { mutableStateOf(false) }
    val activeAccounts = preview.accountBalances.filterNot { it.archived }
    Column(Modifier.fillMaxSize().padding(horizontal = 18.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("Goals & budgets", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal)
                Text(preview.goalProgress.size.toString() + " GOALS · " + preview.budgets.size + " BUDGETS", fontSize = 9.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.2.sp, color = DadPayMuted)
            }
            Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Button(onClick = { showAddDialog = true }, enabled = activeAccounts.isNotEmpty()) { Text("Goal +") }
                OutlinedButton(onClick = { showBudgetDialog = true }, enabled = activeAccounts.isNotEmpty()) { Text("Budget +") }
            }
        }
        LazyColumn(Modifier.weight(1f).padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item { SectionHeading("Savings goals", "GOALS") }
            if (preview.goalProgress.isEmpty()) item { Text("No savings goals yet.", color = DadPayMuted, fontSize = 12.sp) }
            items(preview.goalProgress) { GoalRow(it, expanded = true) }
            item { SectionHeading("Monthly category budgets", "SPENDING LIMITS") }
            if (preview.budgets.isEmpty()) item { Text("Set a limit for categories like Food, Transport or Subscriptions.", color = DadPayMuted, fontSize = 12.sp) }
            items(preview.budgets) { BudgetRow(it) }
            item { Spacer(Modifier.height(16.dp)) }
        }
    }
    if (showAddDialog) {
        GoalEntryDialog(
            accounts = activeAccounts,
            onDismiss = { showAddDialog = false },
            onSave = { draft -> onAddGoal(draft); showAddDialog = false }
        )
    }
    if (showBudgetDialog) {
        BudgetEntryDialog(
            accounts = activeAccounts,
            defaultCurrency = preview.baseCurrency,
            onDismiss = { showBudgetDialog = false },
            onSave = { draft -> onAddBudget(draft); showBudgetDialog = false }
        )
    }
}

@Composable
private fun ImportContent(
    preview: OmniPocketBackupPreview?,
    onImportBackup: () -> Unit,
    onExportBackup: () -> Unit,
    driveAccountEmail: String?,
    onConnectDrive: () -> Unit,
    onBackupDrive: () -> Unit,
    onRestoreDrive: () -> Unit,
    driveBackups: List<NativeDriveBackupFile>,
    onRefreshDriveBackups: () -> Unit,
    onRestoreDriveBackup: (String) -> Unit,
    onDisconnectDrive: () -> Unit,
    driveBackupCadence: String,
    driveBackupStatus: String,
    onScheduleDriveBackup: (String) -> Unit,
    cloudSyncEmail: String?,
    cloudSyncStatus: String,
    cloudSyncOtpPending: Boolean,
    cloudSyncUnlocked: Boolean,
    onUnlockCloudSync: () -> Unit,
    onRefreshCloudSync: () -> Unit,
    onPauseCloudSync: () -> Unit,
    onRequestCloudSyncOtp: (String) -> Unit,
    onVerifyCloudSyncOtp: (String, String) -> Unit,
    onDisconnectCloudSync: () -> Unit,
    onImportStatement: () -> Unit,
    stagedRows: List<StatementRow>,
    onClearStagedRows: () -> Unit,
    onConfirmImport: (String) -> Unit
) {
    var selectedAccountId by remember(preview, stagedRows) {
        mutableStateOf(preview?.accountBalances?.firstOrNull { !it.archived }?.id.orEmpty())
    }
    var accountMenuExpanded by remember { mutableStateOf(false) }
    var syncEmailInput by remember(cloudSyncEmail) { mutableStateOf(cloudSyncEmail.orEmpty()) }
    var syncOtpInput by remember { mutableStateOf("") }
    val availableAccounts = preview?.accountBalances?.filterNot { it.archived }.orEmpty()
    val selectedAccount = availableAccounts.firstOrNull { it.id == selectedAccountId }
    val currencyMatches = selectedAccount != null && stagedRows.all { it.currency.equals(selectedAccount.currency, true) }
    LazyColumn(Modifier.fillMaxSize().padding(horizontal = 18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { SectionHeading("OmniPocket Cloud Sync", "ENCRYPTED MULTI-DEVICE") }
        item {
            Card(shape = RoundedCornerShape(4.dp), colors = CardDefaults.cardColors(containerColor = Color.White)) {
                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        if (cloudSyncEmail.isNullOrBlank()) "Connect this Android device" else "Connected · $cloudSyncEmail",
                        fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = DadPayCharcoal
                    )
                    Text(
                        if (cloudSyncEmail.isNullOrBlank())
                            "Sign in with the same confirmed email used by OmniPocket Cloud Sync on the web. If your web account is still anonymous, link it first in web Settings → OmniPocket Cloud Sync. Your bank connections and provider credentials are never copied into Cloud Sync."
                        else "Encrypted ledger sync is opt-in. Your bank links and provider credentials stay on this device.",
                        color = DadPayMuted, fontSize = 12.sp
                    )
                    if (cloudSyncEmail.isNullOrBlank()) {
                        OutlinedTextField(
                            value = syncEmailInput,
                            onValueChange = { syncEmailInput = it.trim() },
                            label = { Text("Email address") },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                            modifier = Modifier.fillMaxWidth()
                        )
                        Button(
                            onClick = { onRequestCloudSyncOtp(syncEmailInput) },
                            enabled = syncEmailInput.contains("@"),
                            modifier = Modifier.fillMaxWidth()
                        ) { Text(if (cloudSyncOtpPending) "Resend sign-in code" else "Send sign-in code") }
                        if (cloudSyncOtpPending) {
                            OutlinedTextField(
                                value = syncOtpInput,
                                onValueChange = { syncOtpInput = it.filter(Char::isDigit).take(8) },
                                label = { Text("Email verification code") },
                                singleLine = true,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                                modifier = Modifier.fillMaxWidth()
                            )
                            Button(
                                onClick = { onVerifyCloudSyncOtp(syncEmailInput, syncOtpInput) },
                                enabled = syncOtpInput.length in 6..8,
                                modifier = Modifier.fillMaxWidth()
                            ) { Text("Verify & connect") }
                        }
                    } else {
                        Text(
                            if (cloudSyncUnlocked) "ENCRYPTION UNLOCKED · " + cloudSyncStatus else cloudSyncStatus,
                            color = if (cloudSyncUnlocked) DadPayEmerald else DadPayMuted,
                            fontSize = 12.sp
                        )
                        if (cloudSyncUnlocked) {
                            Button(onClick = onRefreshCloudSync, modifier = Modifier.fillMaxWidth()) {
                                Text("Sync now")
                            }
                            OutlinedButton(onClick = onPauseCloudSync, modifier = Modifier.fillMaxWidth()) {
                                Text("Pause encrypted sync")
                            }
                        } else {
                            Button(onClick = onUnlockCloudSync, modifier = Modifier.fillMaxWidth()) {
                                Text("Unlock with sync passphrase")
                            }
                        }
                        OutlinedButton(onClick = onDisconnectCloudSync, modifier = Modifier.fillMaxWidth()) {
                            Text("Disconnect Cloud Sync account")
                        }
                    }
                }
            }
        }
        item { SectionHeading("Google Drive", "CLOUD BACKUP") }
        item {
            ImportCard(
                title = if (driveAccountEmail.isNullOrBlank()) "Connect Google Drive" else "Connected · ${driveAccountEmail}",
                body = "Link your Google account for direct encrypted backups in OmniPocket's private app-data folder. Only this app's backup files are accessible.",
                action = if (driveAccountEmail.isNullOrBlank()) "Connect Google account" else "Reconnect account",
                onClick = onConnectDrive
            )
        }
        item {
            ImportCard(
                title = "Back up to Drive",
                body = "Encrypt this device's ledger and preferences with your backup passphrase, then upload directly to Google Drive. The newest ten snapshots are retained.",
                action = "Encrypt & back up now",
                onClick = onBackupDrive
            )
        }
        item {
            ImportCard(
                title = "Restore from Drive",
                body = "Choose a dated restore point. OmniPocket previews its contents and asks you to confirm before replacing this device's ledger.",
                action = "Refresh backup history",
                onClick = onRefreshDriveBackups
            )
        }
        items(driveBackups, key = { it.id }) { file ->
            ImportCard(
                title = file.name,
                body = "Saved ${file.createdTime.ifBlank { "date unavailable" }} · encrypted snapshot",
                action = "Preview & restore",
                onClick = { onRestoreDriveBackup(file.id) }
            )
        }
        item {
            ImportCard(
                title = "Automatic Android backups",
                body = if (driveBackupCadence == "off") "Off. Choose a schedule to back up when the device has a network connection and battery is not low. Android protects the saved passphrase with its Keystore. Status: ${driveBackupStatus}." else "Currently ${driveBackupCadence}. ${driveBackupStatus}. WorkManager runs with network and battery constraints; reconnect if authorization needs attention.",
                action = if (driveBackupCadence == "off") "Set daily schedule" else "Change / disable schedule",
                onClick = { onScheduleDriveBackup(if (driveBackupCadence == "off") "daily" else "choose") }
            )
        }
        if (!driveAccountEmail.isNullOrBlank()) {
            item {
                ImportCard(
                    title = "Disconnect Google Drive",
                    body = "Sign out on this device, clear scheduled backup credentials and cancel background work. Existing cloud snapshots remain in Drive.",
                    action = "Disconnect account",
                    onClick = onDisconnectDrive
                )
            }
        }
        item { SectionHeading("Local file backup", "PORTABLE") }
        item {
            ImportCard(
                title = "Encrypted full backup",
                body = "Export your ledger, saved beneficiaries, preferred SIM and service setup to an encrypted portable JSON file. The same backup can be restored on web or Android.",
                action = "Encrypt & save backup",
                onClick = onExportBackup
            )
        }
        item {
            ImportCard(
                title = "OmniPocket backup",
                body = if (preview == null) "Read your accounts, transactions and goals from an existing JSON backup." else "Last preview: " + preview.accountBalances.size + " accounts · " + preview.transactions.size + " transactions.",
                action = "Choose backup",
                onClick = onImportBackup
            )
        }
        item {
            ImportCard(
                title = "Bank statement",
                body = "Preview CSV rows, map them to an active account, check currency, skip exact duplicates and confirm before posting.",
                action = "Choose CSV statement",
                onClick = onImportStatement
            )
        }
        if (stagedRows.isNotEmpty()) {
            item {
                SectionHeading("Statement review", stagedRows.size.toString() + " STAGED")
            }
            item {
                Card(shape = RoundedCornerShape(4.dp), colors = CardDefaults.cardColors(containerColor = Color.White)) {
                    Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Nothing has been added to your ledger.", color = DadPayEmerald, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                        Text("Choose the destination account. Matching rows already in that account will be skipped as duplicates.", color = DadPayMuted, fontSize = 12.sp)
                        Box {
                            OutlinedButton(
                                onClick = { accountMenuExpanded = true },
                                enabled = availableAccounts.isNotEmpty(),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text(selectedAccount?.let { it.name + " · " + it.currency } ?: "Choose destination account", maxLines = 1)
                            }
                            DropdownMenu(expanded = accountMenuExpanded, onDismissRequest = { accountMenuExpanded = false }) {
                                availableAccounts.forEach { account ->
                                    DropdownMenuItem(
                                        text = { Text(account.name + " · " + account.currency) },
                                        onClick = { selectedAccountId = account.id; accountMenuExpanded = false }
                                    )
                                }
                            }
                        }
                        if (!currencyMatches) {
                            Text("Every statement row must use the selected account currency. Split mixed-currency statements or choose a matching account.", color = MaterialTheme.colorScheme.error, fontSize = 11.sp)
                        }
                        stagedRows.take(12).forEach { row ->
                            HorizontalDivider(color = Color(0xFFE8EEE8))
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                    Text(row.description, color = DadPayCharcoal, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Text(row.date + " · " + row.type + " · " + row.currency, color = DadPayMuted, fontSize = 10.sp)
                                }
                                Text(row.currency + " " + money(row.amount), color = if (row.type == "income") DadPayEmerald else DadPayCharcoal, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                            }
                        }
                        if (stagedRows.size > 12) Text("And " + (stagedRows.size - 12) + " more rows…", color = DadPayMuted, fontSize = 11.sp)
                        Button(
                            onClick = { onConfirmImport(selectedAccountId) },
                            enabled = currencyMatches && stagedRows.isNotEmpty()
                        ) { Text("Import " + stagedRows.size + " rows") }
                        OutlinedButton(onClick = onClearStagedRows) { Text("Clear staged statement") }
                    }
                }
            }
        }
        item {
            Card(shape = RoundedCornerShape(4.dp), colors = CardDefaults.cardColors(containerColor = Color(0xFFE8EEE8))) {
                Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Sync status", fontSize = 17.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal)
                    Text("Local-first · Drive backup is opt-in", color = DadPayEmerald, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                    Text("Your ledger stays on this device unless you connect Google Drive and choose a backup schedule. Background uploads run only on that schedule when network, battery and Google authorization allow; OmniPocket does not continuously sync the ledger.", color = DadPayMuted, fontSize = 12.sp)
                }
            }
        }
        item { Spacer(Modifier.height(16.dp)) }
    }
}

@Composable
private fun ImportCard(title: String, body: String, action: String, onClick: () -> Unit) {
    Card(shape = RoundedCornerShape(4.dp), colors = CardDefaults.cardColors(containerColor = Color.White)) {
        Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
            Text(title, fontSize = 17.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal)
            Text(body, fontSize = 13.sp, color = DadPayMuted)
            OutlinedButton(onClick = onClick) { Text(action) }
        }
    }
}

@Composable
private fun EmptySection(title: String, body: String, onImportBackup: () -> Unit) {
    Column(Modifier.fillMaxSize().padding(22.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(title, fontSize = 22.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal)
        Text(body, color = DadPayMuted)
        Button(onClick = onImportBackup) { Text("Import OmniPocket backup") }
    }
}

@Composable
private fun AccountRow(
    account: AccountBalancePreview,
    expanded: Boolean = false,
    onToggleArchive: (() -> Unit)? = null
) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(4.dp)).background(Color.White).padding(15.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(Modifier.size(40.dp).clip(RoundedCornerShape(4.dp)).background(Color(0xFFE8EEE8)), contentAlignment = Alignment.Center) {
            Text("▤", fontSize = 19.sp, color = DadPayEmerald)
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(account.name, fontWeight = FontWeight.SemiBold, color = DadPayCharcoal, fontSize = 14.sp)
            Text(account.currency + if (account.archived) " · Archived" else " · Active", color = DadPayMuted, fontSize = 11.sp)
        }
        Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(currencyMark(account.currency) + money(account.balance), fontSize = 13.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal)
            if (expanded && onToggleArchive != null) {
                TextButton(onClick = onToggleArchive) {
                    Text(if (account.archived) "Restore" else "Archive", fontSize = 10.sp)
                }
            }
        }
    }
}

@Composable
private fun TransactionRow(transaction: TransactionPreview, expanded: Boolean = false, onClick: (() -> Unit)? = null) {
    val positive = transaction.type == "income"
    val amountColor = if (positive) DadPayEmerald else DadPayCharcoal
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(4.dp)).background(Color.White).clickable(enabled = onClick != null) { onClick?.invoke() }.padding(14.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(Modifier.size(38.dp).clip(CircleShape).background(if (positive) Color(0xFFE5F2E9) else Color(0xFFF5ECE7)), contentAlignment = Alignment.Center) {
            Text(if (positive) "↙" else "↗", color = if (positive) DadPayEmerald else DadPayOrange, fontSize = 18.sp, fontWeight = FontWeight.Bold)
        }
        Spacer(Modifier.width(11.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(transaction.note?.takeIf { it.isNotBlank() } ?: transaction.category ?: transaction.type.replaceFirstChar { it.uppercase() }, fontWeight = FontWeight.SemiBold, color = DadPayCharcoal, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(listOfNotNull(transaction.date, transaction.accountName, transaction.status).joinToString(" · "), color = DadPayMuted, fontSize = 10.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Spacer(Modifier.width(8.dp))
        Text((if (positive) "+" else if (transaction.type == "expense") "−" else "") + currencyMark(transaction.currency) + money(transaction.amount), fontSize = 12.sp, fontWeight = FontWeight.Bold, color = amountColor)
    }
}

@Composable
private fun GoalRow(goal: GoalProgressPreview, expanded: Boolean = false) {
    Card(shape = RoundedCornerShape(4.dp), colors = CardDefaults.cardColors(containerColor = Color.White)) {
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(goal.name, fontWeight = FontWeight.Bold, color = DadPayCharcoal, modifier = Modifier.weight(1f))
                Text(String.format(Locale.US, "%.0f%%", goal.percentage), color = DadPayEmerald, fontWeight = FontWeight.Bold)
            }
            Box(Modifier.fillMaxWidth().height(8.dp).clip(CircleShape).background(Color(0xFFE8EEE8))) {
                Box(Modifier.fillMaxWidth((goal.percentage / 100.0).toFloat().coerceIn(0f, 1f)).height(8.dp).clip(CircleShape).background(DadPayEmerald))
            }
            Text(currencyMark(goal.currency) + money(goal.current) + " of " + money(goal.target), fontSize = 11.sp, color = DadPayMuted)
        }
    }
}

@Composable
private fun SectionSpacer() { Spacer(Modifier.height(8.dp)) }

private fun currencyMark(code: String): String = when (code.uppercase()) {
    "NGN" -> "₦"
    "USD" -> "\$"
    "GBP" -> "£"
    "EUR" -> "€"
    "GHS" -> "₵"
    "KES" -> "KSh "
    "ZAR" -> "R"
    else -> code.uppercase() + " "
}

private fun money(value: Double): String = String.format(Locale.US, "%,.2f", value)


@Composable
private fun TransactionEntryDialog(
    accounts: List<AccountBalancePreview>,
    initial: TransactionPreview? = null,
    onDismiss: () -> Unit,
    onSave: (NativeTransactionDraft) -> Unit,
    onDelete: (() -> Unit)? = null
) {
    var type by remember(initial) { mutableStateOf(initial?.type ?: "expense") }
    var amount by remember(initial) { mutableStateOf(initial?.amount?.toString() ?: "") }
    var date by remember(initial) { mutableStateOf(initial?.date ?: LocalDate.now().toString()) }
    var category by remember(initial) { mutableStateOf(initial?.category ?: "Other") }
    var note by remember(initial) { mutableStateOf(initial?.note.orEmpty()) }
    var accountId by remember(accounts, initial) { mutableStateOf(initial?.accountId ?: accounts.firstOrNull()?.id.orEmpty()) }
    var accountMenu by remember { mutableStateOf(false) }
    var validation by remember { mutableStateOf<String?>(null) }
    val selected = accounts.firstOrNull { it.id == accountId }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (initial == null) "Add transaction" else "Edit transaction") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf("expense" to "Spending", "income" to "Income").forEach { (value, label) ->
                        Surface(
                            color = if (type == value) DadPayEmerald else MaterialTheme.colorScheme.surfaceVariant,
                            shape = RoundedCornerShape(50.dp),
                            modifier = Modifier.clickable { type = value }
                        ) {
                            Text(label, color = if (type == value) Color.White else MaterialTheme.colorScheme.onSurface, modifier = Modifier.padding(horizontal = 14.dp, vertical = 9.dp), fontSize = 12.sp)
                        }
                    }
                }
                Box {
                    OutlinedButton(onClick = { accountMenu = true }, modifier = Modifier.fillMaxWidth()) {
                        Text((selected?.name ?: "Choose account") + " · " + (selected?.currency ?: ""), maxLines = 1)
                    }
                    DropdownMenu(expanded = accountMenu, onDismissRequest = { accountMenu = false }) {
                        accounts.forEach { account ->
                            DropdownMenuItem(
                                text = { Text(account.name + " · " + account.currency) },
                                onClick = { accountId = account.id; accountMenu = false }
                            )
                        }
                    }
                }
                OutlinedTextField(
                    value = amount,
                    onValueChange = { amount = it; validation = null },
                    label = { Text("Amount " + (selected?.currency ?: "")) },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(value = date, onValueChange = { date = it; validation = null }, label = { Text("Date (YYYY-MM-DD)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = category, onValueChange = { category = it }, label = { Text("Category") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = note, onValueChange = { note = it }, label = { Text("Note (optional)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                validation?.let { Text(it, color = MaterialTheme.colorScheme.error, fontSize = 12.sp) }
            }
        },
        confirmButton = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (onDelete != null) TextButton(onClick = onDelete) { Text("Delete", color = MaterialTheme.colorScheme.error) }
                Spacer(Modifier.weight(1f))
                TextButton(onClick = {
                val parsedAmount = amount.toDoubleOrNull()
                when {
                    selected == null -> validation = "Choose an account."
                    parsedAmount == null || !parsedAmount.isFinite() || parsedAmount <= 0.0 -> validation = "Enter a valid amount."
                    !date.matches(Regex("\\d{4}-\\d{2}-\\d{2}")) -> validation = "Use YYYY-MM-DD for the date."
                    else -> onSave(NativeTransactionDraft(accountId, type, parsedAmount, date, category, note))
                }
            }) { Text(if (initial == null) "Save transaction" else "Save changes") }
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

@Composable
private fun BudgetRow(budget: com.dadpay.data.BudgetProgressPreview) {
    val overBudget = budget.spent > budget.limit
    val progress = (budget.spent / budget.limit).coerceIn(0.0, 1.0).toFloat()
    Card(shape = RoundedCornerShape(4.dp), colors = CardDefaults.cardColors(containerColor = Color.White)) {
        Column(Modifier.fillMaxWidth().padding(15.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(budget.category, fontWeight = FontWeight.SemiBold, color = DadPayCharcoal, fontSize = 14.sp)
                    Text(budget.month + " · " + budget.currency, color = DadPayMuted, fontSize = 10.sp)
                }
                Text(
                    if (overBudget) "Over limit" else String.format(Locale.getDefault(), "%.0f%% used", budget.percentage),
                    color = if (overBudget) MaterialTheme.colorScheme.error else DadPayEmerald,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold
                )
            }
            Box(Modifier.fillMaxWidth().height(7.dp).clip(RoundedCornerShape(8.dp)).background(Color(0xFFE8EEE8))) {
                Box(Modifier.fillMaxWidth(progress).height(7.dp).clip(RoundedCornerShape(8.dp)).background(if (overBudget) DadPayOrange else DadPayEmerald))
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(budget.currency + " " + money(budget.spent) + " spent", color = DadPayCharcoal, fontSize = 11.sp, modifier = Modifier.weight(1f))
                Text("of " + budget.currency + " " + money(budget.limit), color = DadPayMuted, fontSize = 11.sp)
            }
        }
    }
}

@Composable
private fun BudgetEntryDialog(
    accounts: List<AccountBalancePreview>,
    defaultCurrency: String,
    onDismiss: () -> Unit,
    onSave: (NativeBudgetDraft) -> Unit
) {
    var category by remember { mutableStateOf("") }
    var month by remember { mutableStateOf(java.time.YearMonth.now().toString()) }
    var amount by remember { mutableStateOf("") }
    var currency by remember(accounts) { mutableStateOf(accounts.firstOrNull()?.currency ?: defaultCurrency) }
    var currencyMenu by remember { mutableStateOf(false) }
    var validation by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Set monthly budget") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(value = category, onValueChange = { category = it; validation = null }, label = { Text("Category (e.g. Food)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = month, onValueChange = { month = it; validation = null }, label = { Text("Month (YYYY-MM)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = amount, onValueChange = { amount = it; validation = null }, label = { Text("Spending limit") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), singleLine = true, modifier = Modifier.fillMaxWidth())
                Box {
                    OutlinedButton(onClick = { currencyMenu = true }, modifier = Modifier.fillMaxWidth()) { Text("Currency · " + currency) }
                    DropdownMenu(expanded = currencyMenu, onDismissRequest = { currencyMenu = false }) {
                        accounts.map { it.currency }.distinct().forEach { code ->
                            DropdownMenuItem(text = { Text(code) }, onClick = { currency = code; currencyMenu = false })
                        }
                    }
                }
                Text("Spending is calculated from recorded expenses in this category, month and currency.", color = DadPayMuted, fontSize = 11.sp)
                validation?.let { Text(it, color = MaterialTheme.colorScheme.error, fontSize = 12.sp) }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                val parsed = amount.toDoubleOrNull()
                when {
                    category.isBlank() -> validation = "Enter a category."
                    !month.matches(Regex("\\d{4}-\\d{2}")) || runCatching { java.time.YearMonth.parse(month) }.isFailure -> validation = "Use a valid YYYY-MM month."
                    parsed == null || !parsed.isFinite() || parsed <= 0.0 -> validation = "Enter a limit greater than zero."
                    else -> onSave(NativeBudgetDraft(category.trim(), month, parsed, currency))
                }
            }) { Text("Create budget") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

@Composable
private fun GoalEntryDialog(
    accounts: List<AccountBalancePreview>,
    onDismiss: () -> Unit,
    onSave: (NativeGoalDraft) -> Unit
) {
    var name by remember { mutableStateOf("") }
    var target by remember { mutableStateOf("") }
    var accountId by remember(accounts) { mutableStateOf(accounts.firstOrNull()?.id.orEmpty()) }
    var accountMenu by remember { mutableStateOf(false) }
    var validation by remember { mutableStateOf<String?>(null) }
    val selected = accounts.firstOrNull { it.id == accountId }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Create a goal") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(value = name, onValueChange = { name = it; validation = null }, label = { Text("Goal name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(
                    value = target,
                    onValueChange = { target = it; validation = null },
                    label = { Text("Target " + (selected?.currency ?: "")) },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Box {
                    OutlinedButton(onClick = { accountMenu = true }, modifier = Modifier.fillMaxWidth()) {
                        Text("Track balance in " + (selected?.name ?: "Choose account"), maxLines = 1)
                    }
                    DropdownMenu(expanded = accountMenu, onDismissRequest = { accountMenu = false }) {
                        accounts.forEach { account ->
                            DropdownMenuItem(
                                text = { Text(account.name + " · " + account.currency) },
                                onClick = { accountId = account.id; accountMenu = false }
                            )
                        }
                    }
                }
                validation?.let { Text(it, color = MaterialTheme.colorScheme.error, fontSize = 12.sp) }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                val parsedTarget = target.toDoubleOrNull()
                when {
                    name.isBlank() -> validation = "Give your goal a name."
                    selected == null -> validation = "Choose an account."
                    parsedTarget == null || !parsedTarget.isFinite() || parsedTarget <= 0.0 -> validation = "Enter a target greater than zero."
                    else -> onSave(NativeGoalDraft(name, parsedTarget, selected.currency, listOf(selected.id)))
                }
            }) { Text("Create goal") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}


@Composable
private fun AccountEntryDialog(
    defaultCurrency: String,
    onDismiss: () -> Unit,
    onSave: (NativeAccountDraft) -> Unit
) {
    var name by remember { mutableStateOf("") }
    var currency by remember { mutableStateOf(defaultCurrency) }
    var openingBalance by remember { mutableStateOf("0") }
    var validation by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add account") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(value = name, onValueChange = { name = it; validation = null }, label = { Text("Account name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = currency, onValueChange = { currency = it.uppercase(); validation = null }, label = { Text("Currency (ISO code)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(
                    value = openingBalance,
                    onValueChange = { openingBalance = it; validation = null },
                    label = { Text("Opening balance") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Text("Opening balance is the starting point before any transactions are recorded.", color = DadPayMuted, fontSize = 11.sp)
                validation?.let { Text(it, color = MaterialTheme.colorScheme.error, fontSize = 12.sp) }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                val parsed = openingBalance.toDoubleOrNull()
                when {
                    name.isBlank() -> validation = "Give the account a name."
                    !currency.trim().matches(Regex("[A-Z]{3}")) -> validation = "Use a three-letter currency code."
                    parsed == null || !parsed.isFinite() -> validation = "Enter a valid opening balance."
                    else -> onSave(NativeAccountDraft(name, currency.trim(), parsed))
                }
            }) { Text("Add account") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}
