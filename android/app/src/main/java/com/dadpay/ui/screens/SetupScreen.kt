package com.dadpay.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.dadpay.models.BankType
import com.dadpay.models.Beneficiary
import com.dadpay.models.SimInfo
import com.dadpay.telecom.BankUssdDirectory
import com.dadpay.ui.components.BackHeader
import com.dadpay.ui.components.BigActionButton
import com.dadpay.ui.components.BigOutlinedButton
import com.dadpay.ui.theme.DadPayCharcoal
import com.dadpay.ui.theme.DadPaySuccess
import com.dadpay.ui.theme.DadPayWhite

@Composable
fun SetupScreen(
    callPermissionGranted: Boolean,
    phoneStatePermissionGranted: Boolean,
    sims: List<SimInfo>,
    preferredSimId: Int?,
    beneficiaries: List<Beneficiary>,
    selectedBankIds: Set<String>,
    selectedPurposes: Set<String>,
    selectedOperators: Set<String>,
    onSaveSetupPreferences: (Set<String>, Set<String>, Set<String>) -> Unit,
    onBack: () -> Unit,
    onRequestPermissions: () -> Unit,
    onSelectSim: (Int) -> Unit,
    onAddBeneficiary: (String, String, BankType) -> Unit,
    onDeleteBeneficiary: (String) -> Unit
) {
    var newName by rememberSaveable { mutableStateOf("") }
    var newAccount by rememberSaveable { mutableStateOf("") }
    var newBank by rememberSaveable { mutableStateOf(BankType.GTBANK) }
    var pendingDelete by remember { mutableStateOf<Beneficiary?>(null) }
    var banks by remember(selectedBankIds) { mutableStateOf(selectedBankIds) }
    var purposes by remember(selectedPurposes) { mutableStateOf(selectedPurposes) }
    var operators by remember(selectedOperators) { mutableStateOf(selectedOperators) }

    pendingDelete?.let { person ->
        AlertDialog(
            onDismissRequest = { pendingDelete = null },
            title = { Text("Delete saved person?", fontSize = 25.sp, fontWeight = FontWeight.Bold) },
            text = {
                Text(
                    "Remove ${person.name} from OmniPocket? This only deletes the saved shortcut. It does not affect the bank account.",
                    fontSize = 20.sp
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    onDeleteBeneficiary(person.id)
                    pendingDelete = null
                }) { Text("DELETE", fontSize = 18.sp, fontWeight = FontWeight.Bold) }
            },
            dismissButton = {
                TextButton(onClick = { pendingDelete = null }) {
                    Text("KEEP PERSON", fontSize = 18.sp)
                }
            }
        )
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        BackHeader(title = "Setup", onBack = onBack)
        Text(
            "Tell OmniPocket what you want to do with money. Pick only the services and providers you use; you can change these choices later.",
            fontSize = 19.sp,
            color = DadPayCharcoal
        )

        SetupSection(number = "1", title = "PHONE PERMISSIONS") {
            PermissionLine("Make phone calls", callPermissionGranted)
            PermissionLine("Read SIM information", phoneStatePermissionGranted)
            if (!callPermissionGranted || !phoneStatePermissionGranted) {
                BigActionButton(
                    text = "ALLOW PHONE PERMISSIONS",
                    onClick = onRequestPermissions,
                    height = 76
                )
            } else {
                Text(
                    "Both permissions are allowed.",
                    fontSize = 19.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = DadPaySuccess
                )
            }
        }

        SetupSection(number = "2", title = "WHAT WILL YOU USE OMNIPOCKET FOR?") {
            listOf(
                "banking" to "Banking and transfers",
                "data" to "Buy mobile data",
                "airtime" to "Recharge airtime",
                "bills" to "Pay bills and subscriptions",
                "tracking" to "Track spending, budgets and accounts",
                "fx" to "Convert currencies"
            ).forEach { (id, label) ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(checked = id in purposes, onCheckedChange = { checked ->
                        purposes = if (checked) purposes + id else purposes - id
                    })
                    Text(label, fontSize = 18.sp)
                }
            }
        }

        if ("banking" in purposes) SetupSection(number = "3", title = "YOUR BANKS") {
            Text("Choose every bank you use. OmniPocket opens that bank's own USSD menu; the bank handles authorization and confirmation.", fontSize = 17.sp)
            BankUssdDirectory.banks.forEach { bank ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(checked = bank.id in banks, onCheckedChange = { checked ->
                        banks = if (checked) banks + bank.id else banks - bank.id
                    })
                    Column(modifier = Modifier.weight(1f)) {
                        Text(bank.name, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                        Text(bank.menuCode, fontSize = 16.sp, color = DadPaySuccess)
                    }
                }
            }
        }

        if ("data" in purposes || "airtime" in purposes) SetupSection(number = "4", title = "MOBILE NETWORKS") {
            Text("Choose the mobile operators you use.", fontSize = 17.sp)
            listOf("MTN", "Airtel", "Glo", "9mobile / T2").forEach { operator ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(checked = operator in operators, onCheckedChange = { checked ->
                        operators = if (checked) operators + operator else operators - operator
                    })
                    Text(operator, fontSize = 18.sp)
                }
            }
        }

        BigActionButton(
            text = "SAVE MY SETUP",
            onClick = { onSaveSetupPreferences(banks, purposes, operators) },
            height = 76,
            enabled = purposes.isNotEmpty() && ("banking" !in purposes || banks.isNotEmpty())
        )

        SetupSection(number = "5", title = "PREFERRED SIM FOR USSD") {
            Text(
                "Choose the SIM OmniPocket should prefer when opening a USSD session. You can change it at any time.",
                fontSize = 18.sp
            )
            if (sims.isEmpty()) {
                Text(
                    "No active SIM details are available. Check that a SIM is active and SIM permission is allowed.",
                    fontSize = 19.sp
                )
            } else {
                sims.forEach { sim ->
                    val isSelected = preferredSimId == sim.subscriptionId
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 76.dp)
                            .semantics {
                                contentDescription = sim.displayName
                                selected = isSelected
                                role = Role.RadioButton
                            }
                            .clickable { onSelectSim(sim.subscriptionId) }
                            .padding(vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        RadioButton(selected = isSelected, onClick = null)
                        Column(modifier = Modifier.weight(1f)) {
                            Text(sim.displayName, fontSize = 21.sp, fontWeight = FontWeight.SemiBold)
                            if (isSelected) {
                                Text("Selected for OmniPocket", fontSize = 16.sp, color = DadPaySuccess)
                            }
                        }
                    }
                }
                BigOutlinedButton(
                    text = "USE PHONE DEFAULT SIM",
                    onClick = { onSelectSim(-1) },
                    height = 72,
                    selected = preferredSimId == null
                )
                Text(
                    "If Android cannot match the selected SIM to a call account, it may use the phone's default outgoing SIM. Always check the line shown by Android.",
                    fontSize = 17.sp
                )
            }
        }

        SetupSection(number = "6", title = "SAVED PEOPLE") {
            Text(
                "Save frequently used recipients here. Leaving a name blank is not allowed for saved people; one-time transfers can be made from Send Money.",
                fontSize = 18.sp
            )
            OutlinedTextField(
                value = newName,
                onValueChange = { newName = it.take(40) },
                modifier = Modifier.fillMaxWidth().heightIn(min = 72.dp),
                singleLine = true,
                textStyle = androidx.compose.ui.text.TextStyle(fontSize = 21.sp),
                label = { Text("Person's name", fontSize = 18.sp) },
                placeholder = { Text("e.g. Mechanic", fontSize = 19.sp) }
            )
            OutlinedTextField(
                value = newAccount,
                onValueChange = { newAccount = it.filter(Char::isDigit).take(10) },
                modifier = Modifier.fillMaxWidth().heightIn(min = 72.dp)
                    .semantics { contentDescription = "Saved person's 10 digit bank account number" },
                singleLine = true,
                textStyle = androidx.compose.ui.text.TextStyle(fontSize = 24.sp),
                label = { Text("10-digit account number", fontSize = 18.sp) },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
            )
            Text("${newAccount.length} / 10 digits", fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                BigOutlinedButton(
                    text = "GTBANK",
                    onClick = { newBank = BankType.GTBANK },
                    modifier = Modifier.weight(1f),
                    height = 72,
                    selected = newBank == BankType.GTBANK
                )
                BigOutlinedButton(
                    text = "OTHER BANK",
                    onClick = { newBank = BankType.OTHER_BANK },
                    modifier = Modifier.weight(1f),
                    height = 72,
                    selected = newBank == BankType.OTHER_BANK
                )
            }
            BigActionButton(
                text = "SAVE PERSON",
                onClick = {
                    onAddBeneficiary(newName.trim(), newAccount, newBank)
                    newName = ""
                    newAccount = ""
                },
                height = 76,
                enabled = newName.isNotBlank() && newAccount.length == 10
            )
            if (beneficiaries.isEmpty()) {
                Text("No saved people yet.", fontSize = 19.sp)
            } else {
                beneficiaries.forEach { person ->
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(vertical = 5.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(person.name, fontSize = 20.sp, fontWeight = FontWeight.SemiBold)
                            Text(
                                (if (person.bankType == BankType.GTBANK) "GTBank" else "Other bank") +
                                    " · " + person.accountNumber,
                                fontSize = 17.sp
                            )
                        }
                        BigOutlinedButton(
                            text = "DELETE",
                            onClick = { pendingDelete = person },
                            modifier = Modifier.weight(0.8f),
                            height = 64
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun SetupSection(
    number: String,
    title: String,
    content: @Composable () -> Unit
) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = DadPayWhite),
        elevation = CardDefaults.cardElevation(defaultElevation = 1.dp)
    ) {
        Column(
            modifier = Modifier.padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    number,
                    modifier = Modifier.padding(end = 12.dp),
                    fontSize = 19.sp,
                    fontWeight = FontWeight.Bold,
                    color = DadPaySuccess
                )
                Text(title, fontSize = 17.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal)
            }
            content()
        }
    }
}

@Composable
private fun PermissionLine(label: String, granted: Boolean) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            if (granted) "ALLOWED" else "NEEDED",
            modifier = Modifier.weight(0.42f),
            fontSize = 16.sp,
            fontWeight = FontWeight.Bold,
            color = if (granted) DadPaySuccess else DadPayCharcoal
        )
        Text(label, modifier = Modifier.weight(1f), fontSize = 19.sp)
    }
}
