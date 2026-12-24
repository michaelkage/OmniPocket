package com.dadpay.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.dadpay.data.*
import com.dadpay.ui.theme.*
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.util.Locale

@Composable
fun RecurringCalendarScreen(
    preview: OmniPocketBackupPreview?,
    onAddRecurring: (NativeRecurringDraft) -> Unit,
    onPostRecurring: (String, String) -> Unit
) {
    if (preview == null) {
        Column(Modifier.fillMaxSize().padding(22.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Plan your money ahead.", fontSize = 22.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal)
            Text("Import a backup to see actual activity and upcoming scheduled items together.", color = DadPayMuted)
        }
        return
    }
    var month by remember { mutableStateOf(YearMonth.now()) }
    var selected by remember { mutableStateOf(LocalDate.now()) }
    var showCreate by remember { mutableStateOf(false) }
    val actualForDay: (LocalDate) -> List<TransactionPreview> = { day ->
        preview.transactions.filter { it.date == day.toString() && it.status !in setOf("pending", "failed", "reversed", "needs_review", "superseded") }
    }
    val plannedForDay: (LocalDate) -> List<RecurringItemPreview> = { day ->
        preview.recurringItems.filter { it.active && it.nextDueDate == day.toString() }
    }
    val cells: List<LocalDate?> = List(month.atDay(1).dayOfWeek.value - 1) { null } +
        (1..month.lengthOfMonth()).map { month.atDay(it) }
    val schedules = preview.recurringItems.filter { it.active }.sortedBy { it.nextDueDate }

    LazyColumn(Modifier.fillMaxSize().background(DadPayOffWhite).padding(horizontal = 18.dp), verticalArrangement = Arrangement.spacedBy(11.dp)) {
        item {
            Row(Modifier.fillMaxWidth().padding(top = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Calendar & recurring", fontSize = 19.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal)
                    Text("ACTUALS ≠ PLANS", fontSize = 9.sp, letterSpacing = 1.2.sp, color = DadPayMuted, fontWeight = FontWeight.Bold)
                }
                Button(onClick = { showCreate = true }, enabled = preview.accountBalances.any { !it.archived }) { Text("Schedule") }
            }
        }
        item {
            Card(shape = RoundedCornerShape(5.dp), colors = CardDefaults.cardColors(containerColor = Color.White)) {
                Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(month.format(DateTimeFormatter.ofPattern("MMMM yyyy", Locale.getDefault())), fontSize = 17.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal, modifier = Modifier.weight(1f))
                        TextButton(onClick = { month = month.minusMonths(1); selected = month.atDay(1) }) { Text("‹") }
                        TextButton(onClick = { month = month.plusMonths(1); selected = month.atDay(1) }) { Text("›") }
                    }
                    Row { listOf("M","T","W","T","F","S","S").forEach { Text(it, Modifier.weight(1f), textAlign = TextAlign.Center, color = DadPayMuted, fontSize = 10.sp, fontWeight = FontWeight.Bold) } }
                    cells.chunked(7).forEach { week ->
                        Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                            week.forEach { day ->
                                if (day == null) Spacer(Modifier.weight(1f).height(50.dp))
                                else {
                                    val actual = actualForDay(day).isNotEmpty()
                                    val planned = plannedForDay(day).isNotEmpty()
                                    val active = selected == day
                                    Column(Modifier.weight(1f).height(50.dp).clip(RoundedCornerShape(4.dp))
                                        .background(if (active) DadPayEmerald else if (day == LocalDate.now()) Color(0xFFE8EEE8) else Color.Transparent)
                                        .clickable { selected = day }.padding(vertical = 5.dp),
                                        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                        Text(day.dayOfMonth.toString(), color = if (active) Color.White else DadPayCharcoal, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                                        Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                                            if (actual) Box(Modifier.size(5.dp).clip(RoundedCornerShape(50)).background(if (active) Color.White else DadPayOrange))
                                            if (planned) Box(Modifier.size(5.dp).clip(RoundedCornerShape(50)).background(if (active) Color(0xFFB7D9C0) else DadPayEmerald))
                                        }
                                    }
                                }
                            }
                            repeat((7-week.size).coerceAtLeast(0)) { Spacer(Modifier.weight(1f).height(50.dp)) }
                        }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                        LegendDot("Actual", DadPayOrange); LegendDot("Scheduled", DadPayEmerald)
                    }
                }
            }
        }
        item { Text(selected.format(DateTimeFormatter.ofPattern("EEEE, d MMMM", Locale.getDefault())), fontSize = 16.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal) }
        item { SectionLabel("ACTUAL TRANSACTIONS") }
        val actuals = actualForDay(selected)
        if (actuals.isEmpty()) item { Text("No recorded transactions on this date.", color = DadPayMuted, fontSize = 12.sp) }
        else items(actuals) { ActualRow(it) }
        item { SectionLabel("PLANNED FOR THIS DATE") }
        val planned = plannedForDay(selected)
        if (planned.isEmpty()) item { Text("Nothing scheduled for this date.", color = DadPayMuted, fontSize = 12.sp) }
        else items(planned) { PlannedRow(it, onPostRecurring) }
        item {
            Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Upcoming schedules", fontSize = 17.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal, modifier = Modifier.weight(1f))
                Text("${schedules.size} ACTIVE", fontSize = 9.sp, fontWeight = FontWeight.Bold, color = DadPayMuted)
            }
        }
        if (schedules.isEmpty()) item { Text("No recurring items yet. Add salary, rent, subscriptions or bills.", color = DadPayMuted, fontSize = 12.sp) }
        else items(schedules) { PlannedRow(it, onPostRecurring) }
        item { Spacer(Modifier.height(18.dp)) }
    }
    if (showCreate) RecurringEntryDialog(preview.accountBalances.filterNot { it.archived }, { showCreate = false }) {
        onAddRecurring(it); showCreate = false
    }
}

@Composable private fun SectionLabel(label: String) {
    Text(label, fontSize = 9.sp, letterSpacing = 1.1.sp, fontWeight = FontWeight.Bold, color = DadPayMuted)
}
@Composable private fun LegendDot(label: String, color: Color) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        Box(Modifier.size(6.dp).clip(RoundedCornerShape(50)).background(color))
        Text(label, color = DadPayMuted, fontSize = 10.sp)
    }
}
@Composable private fun ActualRow(tx: TransactionPreview) {
    val income = tx.type == "income"
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(4.dp)).background(Color.White).padding(13.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(if (income) "+" else "−", color = if (income) DadPayEmerald else DadPayOrange, fontSize = 19.sp, fontWeight = FontWeight.Bold)
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Text(tx.note?.takeIf { it.isNotBlank() } ?: tx.category ?: tx.type, fontWeight = FontWeight.SemiBold, color = DadPayCharcoal, fontSize = 12.sp)
            Text(tx.accountName ?: tx.accountId.orEmpty(), color = DadPayMuted, fontSize = 10.sp)
        }
        Text((if (income) "+" else "−") + currencyMark(tx.currency) + money(tx.amount), color = if (income) DadPayEmerald else DadPayCharcoal, fontWeight = FontWeight.Bold, fontSize = 12.sp)
    }
}
@Composable private fun PlannedRow(item: RecurringItemPreview, onPost: (String, String) -> Unit) {
    val due = runCatching { LocalDate.parse(item.nextDueDate) }.getOrNull()
    val canPost = due != null && !due.isAfter(LocalDate.now())
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(4.dp)).background(Color.White).padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(if (item.type == "income") "↙" else "↗", color = DadPayEmerald, fontSize = 17.sp)
        Spacer(Modifier.width(9.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(item.title, color = DadPayCharcoal, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            Text(listOfNotNull(item.nextDueDate, item.cadence, item.accountName).joinToString(" · "), color = DadPayMuted, fontSize = 10.sp)
            Text(if (canPost) "Planned · ready to record" else "Planned · upcoming", color = DadPayEmerald, fontSize = 9.sp)
        }
        Column(horizontalAlignment = Alignment.End) {
            Text((if (item.type == "income") "+" else "−") + currencyMark(item.currency) + money(item.amount), color = if (item.type == "income") DadPayEmerald else DadPayCharcoal, fontSize = 11.sp, fontWeight = FontWeight.Bold)
            TextButton(enabled = canPost, onClick = { onPost(item.id, item.nextDueDate) }) { Text("Mark posted", fontSize = 10.sp) }
        }
    }
}
@Composable private fun RecurringEntryDialog(accounts: List<AccountBalancePreview>, onDismiss: () -> Unit, onSave: (NativeRecurringDraft) -> Unit) {
    var title by remember { mutableStateOf("") }
    var type by remember { mutableStateOf("expense") }
    var amount by remember { mutableStateOf("") }
    var accountId by remember(accounts) { mutableStateOf(accounts.firstOrNull()?.id.orEmpty()) }
    var category by remember { mutableStateOf("Bills") }
    var note by remember { mutableStateOf("") }
    var start by remember { mutableStateOf(LocalDate.now().toString()) }
    var end by remember { mutableStateOf("") }
    var cadence by remember { mutableStateOf("monthly") }
    var accountMenu by remember { mutableStateOf(false) }
    var cadenceMenu by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val account = accounts.firstOrNull { it.id == accountId }
    AlertDialog(onDismissRequest = onDismiss, title = { Text("New recurring item") }, text = {
        Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
            OutlinedTextField(title, { title = it }, label = { Text("Name (salary, rent, subscription…)") }, singleLine = true)
            Row(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                listOf("expense" to "Bill / spending", "income" to "Income").forEach { (v,l) ->
                    Surface(color = if (type == v) DadPayEmerald else Color(0xFFEFECE6), shape = RoundedCornerShape(50.dp), modifier = Modifier.clickable { type = v }) {
                        Text(l, color = if (type == v) Color.White else DadPayCharcoal, modifier = Modifier.padding(9.dp), fontSize = 10.sp)
                    }
                }
            }
            OutlinedTextField(amount, { amount = it }, label = { Text("Amount") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal))
            Box {
                OutlinedButton(onClick = { accountMenu = true }, modifier = Modifier.fillMaxWidth()) { Text((account?.name ?: "Choose account") + " · " + (account?.currency ?: "")) }
                DropdownMenu(accountMenu, { accountMenu = false }) { accounts.forEach { a -> DropdownMenuItem(text = { Text(a.name + " · " + a.currency) }, onClick = { accountId = a.id; accountMenu = false }) } }
            }
            Box {
                OutlinedButton(onClick = { cadenceMenu = true }, modifier = Modifier.fillMaxWidth()) { Text("Repeats " + cadence) }
                DropdownMenu(cadenceMenu, { cadenceMenu = false }) { listOf("weekly","monthly","yearly").forEach { v -> DropdownMenuItem(text = { Text(v.replaceFirstChar { it.uppercase() }) }, onClick = { cadence = v; cadenceMenu = false }) } }
            }
            OutlinedTextField(category, { category = it }, label = { Text("Category") }, singleLine = true)
            OutlinedTextField(start, { start = it }, label = { Text("First due date (YYYY-MM-DD)") }, singleLine = true)
            OutlinedTextField(end, { end = it }, label = { Text("End date (optional)") }, singleLine = true)
            OutlinedTextField(note, { note = it }, label = { Text("Note (optional)") }, singleLine = true)
            Text("This is a plan only. It changes balances only when you mark an occurrence as posted.", color = DadPayMuted, fontSize = 10.sp)
            error?.let { Text(it, color = DadPayOrange, fontSize = 11.sp) }
        }
    }, confirmButton = {
        TextButton(onClick = {
            val value = amount.toDoubleOrNull()
            val startDate = runCatching { LocalDate.parse(start) }.getOrNull()
            val endDate = end.takeIf { it.isNotBlank() }?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
            when {
                title.isBlank() -> error = "Give this item a name."
                value == null || !value.isFinite() || value <= 0.0 -> error = "Enter an amount greater than zero."
                account == null -> error = "Choose an active account."
                startDate == null -> error = "Use a valid start date."
                end.isNotBlank() && endDate == null -> error = "Use a valid end date."
                endDate != null && endDate.isBefore(startDate) -> error = "End date cannot be before start date."
                else -> onSave(NativeRecurringDraft(title, type, value, accountId, startDate.toString(), cadence, category, note, endDate?.toString()))
            }
        }) { Text("Save schedule") }
    }, dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } })
}
private fun currencyMark(code: String) = when (code.uppercase()) {
    "NGN" -> "₦"; "USD" -> "\\$"; "GBP" -> "£"; "EUR" -> "€"; "GHS" -> "₵"; "KES" -> "KSh "; "ZAR" -> "R"
    else -> code.uppercase() + " "
}
private fun money(value: Double) = String.format(Locale.US, "%,.2f", value)
