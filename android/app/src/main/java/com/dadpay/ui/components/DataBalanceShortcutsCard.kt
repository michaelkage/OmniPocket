package com.dadpay.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.dadpay.models.SimInfo
import com.dadpay.telecom.CarrierDataBalance

@Composable
fun DataBalanceShortcutsCard(
    sims: List<SimInfo>,
    onDialOnSim: (String, Int) -> Unit,
    modifier: Modifier = Modifier
) {
    val supportedSims = sims.mapNotNull { sim ->
        CarrierDataBalance.codeFor(sim.carrierName)?.let { code -> sim to code }
    }

    Card(modifier = modifier.fillMaxWidth()) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text(
                text = "MOBILE DATA BALANCE",
                style = MaterialTheme.typography.titleMedium
            )
            if (supportedSims.isEmpty()) {
                Text(
                    text = "No MTN or Glo SIM detected. Check that the SIM is active and allow SIM access in Setup.",
                    fontSize = 20.sp
                )
            } else {
                supportedSims.forEach { (sim, code) ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(sim.displayName, fontSize = 20.sp)
                            Text("Code: $code", fontSize = 20.sp)
                        }
                        Button(
                            onClick = { onDialOnSim(code, sim.subscriptionId) },
                            modifier = Modifier.heightIn(min = 76.dp)
                        ) {
                            Text("CHECK", fontSize = 20.sp)
                        }
                    }
                }
            }
            Text(
                text = "Your carrier returns the balance. DadPay does not estimate or store it.",
                fontSize = 20.sp
            )
        }
    }
}
