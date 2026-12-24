package com.dadpay.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.OutlinedButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.dadpay.data.OmniPocketBackupPreview

@Composable
fun WealthBackupPreviewScreen(
    preview: OmniPocketBackupPreview,
    onBack: () -> Unit
) {
    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        Text("WEALTH DATA", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
        Text("Backup preview", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        Text(
            "Your existing OmniPocket data was read without changing it. Review the contents before a future import step.",
            style = MaterialTheme.typography.bodyMedium
        )
        Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant)) {
            Column(Modifier.fillMaxWidth().padding(18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Base currency", style = MaterialTheme.typography.labelMedium)
                Text(preview.baseCurrency, style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
                if (preview.currencies.isNotEmpty()) {
                    Text("Account currencies: " + preview.currencies.joinToString(", "), style = MaterialTheme.typography.bodyMedium)
                }
            }
        }
        Card {
            Column(Modifier.fillMaxWidth().padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                SummaryRow("Accounts", preview.accountNames.size.toString())
                HorizontalDivider()
                SummaryRow("Transactions", preview.transactionCount.toString())
                HorizontalDivider()
                SummaryRow("Goals", preview.goalCount.toString())
                HorizontalDivider()
                SummaryRow("Backup version", preview.version.toString())
            }
        }
        if (preview.accountNames.isNotEmpty()) {
            Text("ACCOUNTS IN THIS BACKUP", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
            preview.accountNames.forEach { name ->
                Text(name, style = MaterialTheme.typography.bodyLarge)
            }
        }
        preview.exportedAt?.let {
            Text("Exported: $it", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Text(
            "Import is not enabled yet. This preview is intentionally read-only so existing balances and records cannot be overwritten accidentally.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        OutlinedButton(onClick = onBack, modifier = Modifier.fillMaxWidth()) { Text("BACK TO OMNIPOCKET") }
    }
}

@Composable
private fun SummaryRow(label: String, value: String) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label, style = MaterialTheme.typography.bodyLarge)
        Text(value, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
    }
}
