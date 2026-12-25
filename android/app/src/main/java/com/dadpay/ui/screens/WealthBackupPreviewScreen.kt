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
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.dadpay.data.OmniPocketBackupPreview
import java.util.Locale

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
            "Your existing OmniPocket data was read without changing it. Review the snapshot before a future import step.",
            style = MaterialTheme.typography.bodyMedium
        )
        Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant)) {
            Column(Modifier.fillMaxWidth().padding(18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Estimated net worth", style = MaterialTheme.typography.labelMedium)
                Text(
                    preview.baseCurrency + " " + formatAmount(preview.netWorth),
                    style = MaterialTheme.typography.headlineLarge,
                    fontWeight = FontWeight.Bold
                )
                Text("Base currency: " + preview.baseCurrency, style = MaterialTheme.typography.bodyMedium)
                if (preview.currencies.isNotEmpty()) {
                    Text("Account currencies: " + preview.currencies.joinToString(", "), style = MaterialTheme.typography.bodyMedium)
                }
            }
        }
        if (preview.unvaluedCurrencies.isNotEmpty()) {
            Text(
                "Missing FX rates for " + preview.unvaluedCurrencies.joinToString(", ") +
                    ". The ledger fallback is 1:1, so this net-worth estimate is incomplete.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.error
            )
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
        if (preview.accountBalances.isNotEmpty()) {
            Text("ACCOUNT BALANCES", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
            Card {
                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    preview.accountBalances.forEachIndexed { index, account ->
                        if (index > 0) HorizontalDivider()
                        SummaryRow(account.name, account.currency + " " + formatAmount(account.balance))
                    }
                }
            }
        }
        if (preview.goalProgress.isNotEmpty()) {
            Text("GOAL PROGRESS", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
            Card {
                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    preview.goalProgress.forEachIndexed { index, goal ->
                        if (index > 0) HorizontalDivider()
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            SummaryRow(goal.name, String.format(Locale.US, "%.1f%%", goal.percentage))
                            Text(
                                goal.currency + " " + formatAmount(goal.current) + " of " +
                                    formatAmount(goal.target),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }
            }
        }
        preview.exportedAt?.let {
            Text("Exported: " + it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Text(
            "Import is not enabled yet. This preview is read-only so existing balances and records cannot be overwritten accidentally.",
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

private fun formatAmount(value: Double): String = String.format(Locale.US, "%,.2f", value)
