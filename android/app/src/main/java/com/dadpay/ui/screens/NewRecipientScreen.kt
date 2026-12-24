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
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.dadpay.models.BankType
import com.dadpay.ui.components.BackHeader
import com.dadpay.ui.components.BigActionButton
import com.dadpay.ui.components.BigOutlinedButton
import com.dadpay.ui.theme.DadPayCharcoal
import com.dadpay.ui.theme.DadPaySuccess

@Composable
fun NewRecipientScreen(
    onBack: () -> Unit,
    onContinue: (String, BankType, String) -> Unit
) {
    var accountNumber by rememberSaveable { mutableStateOf("") }
    var bankType by rememberSaveable { mutableStateOf(BankType.GTBANK) }
    var name by rememberSaveable { mutableStateOf("") }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(15.dp)
    ) {
        BackHeader(title = "New recipient", onBack = onBack)
        Text(
            "Enter the account details. You can save a name for next time, or leave it blank for a one-time transfer.",
            fontSize = 19.sp,
            color = DadPayCharcoal
        )
        Text("ACCOUNT NUMBER", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal)
        OutlinedTextField(
            value = accountNumber,
            onValueChange = { accountNumber = it.filter(Char::isDigit).take(10) },
            modifier = Modifier.fillMaxWidth().heightIn(min = 76.dp)
                .semantics { contentDescription = "Recipient's 10 digit bank account number" },
            textStyle = androidx.compose.ui.text.TextStyle(fontSize = 28.sp, fontWeight = FontWeight.Bold),
            singleLine = true,
            label = { Text("10-digit account number", fontSize = 18.sp) },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
        )
        Text(
            "${accountNumber.length} / 10 digits",
            fontSize = 18.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (accountNumber.length == 10) DadPaySuccess else DadPayCharcoal
        )

        Text("BANK", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal)
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            BigOutlinedButton(
                text = "GTBANK",
                onClick = { bankType = BankType.GTBANK },
                modifier = Modifier.weight(1f),
                height = 76,
                selected = bankType == BankType.GTBANK
            )
            BigOutlinedButton(
                text = "OTHER BANK",
                onClick = { bankType = BankType.OTHER_BANK },
                modifier = Modifier.weight(1f),
                height = 76,
                selected = bankType == BankType.OTHER_BANK
            )
        }

        Text("SAVE NAME (OPTIONAL)", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal)
        OutlinedTextField(
            value = name,
            onValueChange = { name = it.take(40) },
            modifier = Modifier.fillMaxWidth().heightIn(min = 76.dp),
            textStyle = androidx.compose.ui.text.TextStyle(fontSize = 22.sp),
            singleLine = true,
            label = { Text("Name for your saved list", fontSize = 18.sp) },
            placeholder = { Text("e.g. My son", fontSize = 19.sp) }
        )
        BigActionButton(
            text = "REVIEW TRANSFER",
            onClick = { onContinue(accountNumber, bankType, name.trim()) },
            height = 80,
            enabled = accountNumber.length == 10
        )
    }
}
