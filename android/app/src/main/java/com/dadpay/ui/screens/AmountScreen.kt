package com.dadpay.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.sp
import com.dadpay.models.TransactionMode
import com.dadpay.ui.components.BackHeader
import com.dadpay.ui.components.BigActionButton
import com.dadpay.ui.components.BigOutlinedButton
import com.dadpay.ui.theme.DadPayCharcoal
import com.dadpay.ui.theme.DadPayEmerald
import java.text.NumberFormat
import java.util.Locale

@Composable
fun AmountScreen(
    mode: TransactionMode,
    accountNumber: String?,
    recipientName: String?,
    bankLabel: String?,
    onBack: () -> Unit,
    onDial: (String) -> Unit
) {
    var amountDigits by rememberSaveable { mutableStateOf("") }
    var showConfirmation by rememberSaveable { mutableStateOf(false) }
    var detailsChecked by rememberSaveable { mutableStateOf(false) }

    val formattedAmount = amountDigits.toLongOrNull()?.let {
        NumberFormat.getIntegerInstance(Locale.US).format(it)
    }.orEmpty()
    val isKuda = mode == TransactionMode.KUDA_TOPUP
    val header = if (isKuda) {
        "Top up Kuda"
    } else {
        "Sending to " + (recipientName?.takeIf { it.isNotBlank() } ?: "new account")
    }
    val formattedAccount = accountNumber?.takeIf { it.length == 10 }?.let {
        it.substring(0, 4) + " " + it.substring(4, 7) + " " + it.substring(7, 10)
    }.orEmpty()

    if (showConfirmation) {
        AlertDialog(
            onDismissRequest = {
                showConfirmation = false
                detailsChecked = false
            },
            title = {
                Text(
                    text = if (isKuda) "Review Kuda top-up" else "Review transfer",
                    fontSize = 25.sp,
                    fontWeight = FontWeight.Bold
                )
            },
            text = {
                Column(
                    modifier = Modifier.heightIn(max = 360.dp).verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Text("AMOUNT", fontSize = 15.sp, fontWeight = FontWeight.Bold)
                    Text(
                        "₦$formattedAmount",
                        fontSize = 29.sp,
                        fontWeight = FontWeight.ExtraBold,
                        color = DadPayCharcoal
                    )
                    if (!isKuda) {
                        Text("RECIPIENT", fontSize = 15.sp, fontWeight = FontWeight.Bold)
                        Text(
                            recipientName?.ifBlank { "One-time recipient" } ?: "One-time recipient",
                            fontSize = 20.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                        Text("BANK  ·  ${bankLabel ?: "Not selected"}", fontSize = 18.sp)
                        Text("ACCOUNT  ·  $formattedAccount", fontSize = 20.sp, fontWeight = FontWeight.Bold)
                        Text(
                            "DadPay has not verified who owns this account. After the bank menu opens, compare the name shown by GTBank with the person you intend to pay. Cancel the bank session if it does not match.",
                            fontSize = 18.sp
                        )
                    } else {
                        Text(
                            "This shortcut uses GTBank biller code 416. That code has not been independently verified. Check the biller and recipient details in the GTBank menu before entering your PIN.",
                            fontSize = 18.sp
                        )
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth().heightIn(min = 64.dp).toggleable(
                            value = detailsChecked,
                            role = Role.Checkbox,
                            onValueChange = { detailsChecked = it }
                        ),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Checkbox(checked = detailsChecked, onCheckedChange = null)
                        Text(
                            text = if (isKuda) {
                                "I understand this Kuda biller code is unverified"
                            } else {
                                "I checked the amount and account number"
                            },
                            fontSize = 17.sp
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(
                    enabled = detailsChecked,
                    onClick = {
                        showConfirmation = false
                        detailsChecked = false
                        onDial(amountDigits)
                    }
                ) {
                    Text("OPEN BANK USSD", fontSize = 17.sp, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(
                    onClick = {
                        showConfirmation = false
                        detailsChecked = false
                    }
                ) { Text("GO BACK", fontSize = 17.sp) }
            }
        )
    }

    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(15.dp)
    ) {
        BackHeader(title = "Amount", onBack = onBack)
        Text(header, fontSize = 25.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal)
        if (!isKuda) {
            Text(
                text = (bankLabel ?: "Bank") + "  ·  " + formattedAccount,
                fontSize = 19.sp,
                color = DadPayCharcoal
            )
        }
        Text("AMOUNT IN NAIRA", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal)
        OutlinedTextField(
            value = formattedAmount,
            onValueChange = { input ->
                amountDigits = input.filter(Char::isDigit).take(9).trimStart('0')
                detailsChecked = false
            },
            modifier = Modifier.fillMaxWidth().heightIn(min = 88.dp)
                .semantics { contentDescription = "Amount in Nigerian naira" },
            textStyle = androidx.compose.ui.text.TextStyle(
                fontSize = 42.sp,
                fontWeight = FontWeight.ExtraBold,
                color = DadPayCharcoal
            ),
            singleLine = true,
            prefix = { Text("₦", fontSize = 36.sp, fontWeight = FontWeight.Bold) },
            placeholder = { Text("0", fontSize = 42.sp) },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
        )
        Text("COMMON AMOUNTS", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal)
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                QuickAmountButton("₦1,000", "1000", Modifier.weight(1f)) {
                    amountDigits = it
                    detailsChecked = false
                }
                QuickAmountButton("₦2,000", "2000", Modifier.weight(1f)) {
                    amountDigits = it
                    detailsChecked = false
                }
            }
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                QuickAmountButton("₦5,000", "5000", Modifier.weight(1f)) {
                    amountDigits = it
                    detailsChecked = false
                }
                QuickAmountButton("₦10,000", "10000", Modifier.weight(1f)) {
                    amountDigits = it
                    detailsChecked = false
                }
            }
        }
        BigActionButton(
            text = "REVIEW TRANSFER",
            onClick = {
                detailsChecked = false
                showConfirmation = true
            },
            modifier = Modifier.padding(top = 4.dp),
            color = DadPayEmerald,
            height = 84,
            enabled = amountDigits.toLongOrNull()?.let { it > 0L } == true
        )
    }
}

@Composable
private fun QuickAmountButton(
    label: String,
    value: String,
    modifier: Modifier,
    onSelect: (String) -> Unit
) {
    BigOutlinedButton(text = label, onClick = { onSelect(value) }, modifier = modifier, height = 64)
}
