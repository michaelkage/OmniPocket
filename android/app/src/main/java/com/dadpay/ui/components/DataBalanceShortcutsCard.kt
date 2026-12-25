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
import androidx.compose.material3.OutlinedButton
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
    Card(modifier = modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("MOBILE SERVICES", style = MaterialTheme.typography.titleMedium)
            if (sims.isEmpty()) {
                Text("No active SIM details are available. Check that a SIM is active and allow SIM access in Setup.", fontSize = 14.sp)
            } else {
                sims.forEach { sim ->
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(sim.displayName, style = MaterialTheme.typography.titleSmall)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                            Button(onClick = { onDialOnSim(CarrierDataBalance.DATA_PLAN_CODE, sim.subscriptionId) }, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text("BUY DATA", fontSize = 11.sp) }
                            OutlinedButton(onClick = { onDialOnSim(CarrierDataBalance.AIRTIME_RECHARGE_CODE, sim.subscriptionId) }, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text("AIRTIME", fontSize = 11.sp) }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                            OutlinedButton(onClick = { onDialOnSim(CarrierDataBalance.AIRTIME_BALANCE_CODE, sim.subscriptionId) }, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text("AIRTIME BAL.", fontSize = 10.sp) }
                            OutlinedButton(onClick = { onDialOnSim(CarrierDataBalance.DATA_BALANCE_CODE, sim.subscriptionId) }, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text("DATA BAL.", fontSize = 10.sp) }
                            OutlinedButton(onClick = { onDialOnSim(CarrierDataBalance.SHARE_SERVICES_CODE, sim.subscriptionId) }, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text("SHARE", fontSize = 10.sp) }
                        }
                    }
                }
            }
            Text("Uses NCC harmonised starting codes. Your network controls the menu, pricing and final confirmation.", fontSize = 12.sp)
        }
    }
}
