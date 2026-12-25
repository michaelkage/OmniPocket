package com.dadpay.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.dadpay.telecom.UssdEngine
import com.dadpay.telecom.BankUssdDirectory
import com.dadpay.models.SimInfo
import com.dadpay.ui.components.BigOutlinedButton
import com.dadpay.ui.components.DashboardActionCard
import com.dadpay.ui.components.ServiceStatusCard
import com.dadpay.ui.components.DataBalanceShortcutsCard
import com.dadpay.ui.theme.DadPayCharcoal
import com.dadpay.ui.theme.DadPayOrange

@Composable
fun HomeScreen(
    onSetup: () -> Unit,
    onSendMoney: () -> Unit,
    onTopUpKuda: () -> Unit,
    onImportWealthBackup: () -> Unit,
    sims: List<SimInfo>,
    preferredSimId: Int?,
    selectedBankIds: Set<String>,
    selectedOperators: Set<String>,
    onDial: (String) -> Unit,
    onDialOnSim: (String, Int) -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 18.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(
                    text = "OmniPocket",
                    fontSize = 28.sp,
                    fontWeight = FontWeight.Bold,
                    color = DadPayCharcoal
                )
                Text(
                    text = "Your money, in one place.",
                    fontSize = 19.sp,
                    color = DadPayCharcoal
                )
            }
            BigOutlinedButton(
                text = "SETUP",
                onClick = onSetup,
                modifier = Modifier.width(112.dp),
                height = 56
            )
        }

        Text(
            text = "EVERYDAY FINANCE",
            fontSize = 16.sp,
            fontWeight = FontWeight.Bold,
            color = DadPayCharcoal
        )
        DashboardActionCard(
            title = "PREVIEW WEALTH BACKUP",
            subtitle = "Safely inspect your existing accounts and financial records",
            onClick = onImportWealthBackup,
            color = DadPayCharcoal,
            height = 82,
            outlined = true
        )
        DashboardActionCard(
            title = "SEND MONEY",
            subtitle = "Choose a saved person or enter an account",
            onClick = onSendMoney,
            color = DadPayOrange,
            height = 112
        )
        Text("YOUR BANKS · USSD", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = DadPayCharcoal)
        BankUssdDirectory.banks.filter { it.id in selectedBankIds }.forEach { bank ->
            DashboardActionCard(
                title = bank.name.uppercase(),
                subtitle = "Open ${bank.name} banking · ${bank.menuCode}",
                onClick = { onDial(bank.menuCode) },
                color = DadPayCharcoal,
                height = 76,
                outlined = true
            )
        }
        DashboardActionCard(
            title = "TOP UP KUDA",
            subtitle = "Prepare a Kuda top-up through GTBank",
            onClick = onTopUpKuda,
            color = DadPayOrange,
            height = 82,
            outlined = true
        )
        DashboardActionCard(
            title = "CHECK GTBANK BALANCE",
            subtitle = "Open the GTBank account balance menu",
            onClick = { onDial(UssdEngine.CHECK_BALANCE) },
            color = DadPayCharcoal,
            height = 82,
            outlined = true
        )

        Spacer(modifier = Modifier.height(4.dp))
        HorizontalDivider()
        Text(
            text = "MOBILE SERVICES · PER SIM",
            fontSize = 16.sp,
            fontWeight = FontWeight.Bold,
            color = DadPayCharcoal
        )
        Text(
            text = "Choose the SIM to use for airtime, data bundles, balance checks and sharing. Your network displays its own menu and confirms any purchase.",
            fontSize = 17.sp,
            color = DadPayCharcoal
        )
        ServiceStatusCard(
            preferredSimId = preferredSimId,
            onCheckGtBank = { onDial("*737#") }
        )
        val chosenSims = if (selectedOperators.isEmpty()) sims else sims.filter { sim ->
            selectedOperators.any { selected ->
                sim.carrierName.contains(selected.substringBefore(" / "), ignoreCase = true) ||
                    (selected.startsWith("9mobile") && (sim.carrierName.contains("9mobile", true) || sim.carrierName.contains("T2", true)))
            }
        }
        DataBalanceShortcutsCard(
            sims = chosenSims,
            onDialOnSim = onDialOnSim
        )
    }
}
