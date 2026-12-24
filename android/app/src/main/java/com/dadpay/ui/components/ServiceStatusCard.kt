package com.dadpay.ui.components

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.telephony.PhoneStateListener
import android.telephony.SignalStrength
import android.telephony.SubscriptionManager
import android.telephony.TelephonyCallback
import android.telephony.TelephonyManager
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.dadpay.diagnostics.ConnectivityProbe
import com.dadpay.ui.theme.DadPaySuccess
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun ServiceStatusCard(
    preferredSimId: Int?,
    onCheckGtBank: () -> Unit,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val connectivityManager = remember(context) {
        context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    }
    val telephonyManager = remember(context) {
        context.getSystemService(Context.TELEPHONY_SERVICE) as TelephonyManager
    }
    val hasPhonePermission = ContextCompat.checkSelfPermission(
        context,
        Manifest.permission.READ_PHONE_STATE
    ) == PackageManager.PERMISSION_GRANTED

    var internetAvailable by remember { mutableStateOf(false) }
    var networkLabel by remember { mutableStateOf("Checking connection…") }
    var probeResult by remember { mutableStateOf<ConnectivityProbe.Result?>(null) }
    var probing by remember { mutableStateOf(false) }
    var signalLevel by remember { mutableStateOf(-1) }
    var signalUnavailable by remember { mutableStateOf(false) }
    var bankResult by rememberSaveable { mutableStateOf("NOT_TESTED") }

    fun refresh(network: Network? = connectivityManager.activeNetwork) {
        val capabilities = network?.let(connectivityManager::getNetworkCapabilities)
        internetAvailable = capabilities?.hasCapability(
            NetworkCapabilities.NET_CAPABILITY_VALIDATED
        ) == true
        networkLabel = when {
            capabilities == null -> "No active network"
            capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi"
            capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "Mobile network"
            capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "Ethernet"
            else -> "Connected network"
        }
    }

    DisposableEffect(connectivityManager) {
        refresh()
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                refresh(network)
            }

            override fun onCapabilitiesChanged(
                network: Network,
                networkCapabilities: NetworkCapabilities
            ) {
                internetAvailable = networkCapabilities.hasCapability(
                    NetworkCapabilities.NET_CAPABILITY_VALIDATED
                )
                networkLabel = when {
                    networkCapabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi"
                    networkCapabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "Mobile network"
                    networkCapabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "Ethernet"
                    else -> "Connected network"
                }
            }

            override fun onLost(network: Network) {
                refresh()
            }
        }
        connectivityManager.registerDefaultNetworkCallback(callback)
        onDispose {
            connectivityManager.unregisterNetworkCallback(callback)
        }
    }

    DisposableEffect(telephonyManager, hasPhonePermission, preferredSimId) {
        signalLevel = -1
        signalUnavailable = false

        if (!hasPhonePermission) {
            signalUnavailable = true
            onDispose { }
        } else {
            val dataSubscriptionId = preferredSimId
                ?: SubscriptionManager.getDefaultDataSubscriptionId()
            val signalManager = try {
                if (dataSubscriptionId != SubscriptionManager.INVALID_SUBSCRIPTION_ID) {
                    telephonyManager.createForSubscriptionId(dataSubscriptionId)
                } else {
                    telephonyManager
                }
            } catch (_: Exception) {
                telephonyManager
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                // Android 12+ replacement for the deprecated PhoneStateListener API.
                val callback = object : TelephonyCallback(),
                    TelephonyCallback.SignalStrengthsListener {
                    override fun onSignalStrengthsChanged(signalStrength: SignalStrength) {
                        signalLevel = signalStrength.level
                        signalUnavailable = false
                    }
                }

                try {
                    // Seed the UI immediately when the framework already has a reading.
                    signalManager.signalStrength?.let {
                        signalLevel = it.level
                    }
                    signalManager.registerTelephonyCallback(context.mainExecutor, callback)
                } catch (_: SecurityException) {
                    signalUnavailable = true
                } catch (_: IllegalStateException) {
                    signalUnavailable = true
                }

                onDispose {
                    try {
                        signalManager.unregisterTelephonyCallback(callback)
                    } catch (_: RuntimeException) {
                        // The service can disappear during SIM removal or permission changes.
                    }
                }
            } else {
                // API 26–30 compatibility path. PhoneStateListener is deprecated on API 31+.
                val listener = object : PhoneStateListener() {
                    override fun onSignalStrengthsChanged(signalStrength: SignalStrength) {
                        signalLevel = signalStrength.level
                        signalUnavailable = false
                    }
                }

                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        signalManager.signalStrength?.let {
                            signalLevel = it.level
                        }
                    }
                    signalManager.listen(
                        listener,
                        PhoneStateListener.LISTEN_SIGNAL_STRENGTHS
                    )
                } catch (_: SecurityException) {
                    signalUnavailable = true
                } catch (_: RuntimeException) {
                    signalUnavailable = true
                }

                onDispose {
                    try {
                        signalManager.listen(listener, PhoneStateListener.LISTEN_NONE)
                    } catch (_: RuntimeException) {
                        // Permission may have been revoked or the SIM removed while open.
                    }
                }
            }
        }
    }

    val signalText = when {
        !hasPhonePermission -> "Allow SIM permission in Setup"
        signalUnavailable -> "Signal reading unavailable"
        signalLevel < 0 -> "Waiting for signal reading…"
        signalLevel <= 1 -> "Weak mobile signal"
        signalLevel == 2 -> "Fair mobile signal"
        else -> "Good mobile signal"
    }

    Card(
        modifier = modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(
            containerColor = MaterialTheme.colorScheme.surface
        )
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Text("SERVICE DIAGNOSTICS", style = MaterialTheme.typography.titleMedium)

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("Internet connection", style = MaterialTheme.typography.bodyLarge)
                    Text(networkLabel, fontSize = 20.sp)
                }
                Text(
                    text = if (internetAvailable) "CONNECTED" else "NO INTERNET",
                    color = if (internetAvailable) DadPaySuccess else MaterialTheme.colorScheme.error,
                    style = MaterialTheme.typography.labelLarge
                )
            }
            if (!internetAvailable) {
                Text(
                    "No internet. Connect to Wi-Fi or mobile data, then test again.",
                    fontSize = 20.sp
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        if (preferredSimId != null) "Mobile signal (GTBank SIM)" else "Mobile signal (data SIM)",
                        style = MaterialTheme.typography.bodyLarge
                    )
                    Text(signalText, fontSize = 20.sp)
                }
                if (signalLevel in 0..1) {
                    Text(
                        "WEAK",
                        color = MaterialTheme.colorScheme.error,
                        style = MaterialTheme.typography.labelLarge
                    )
                }
            }

            Button(
                onClick = {
                    scope.launch {
                        probing = true
                        probeResult = withContext(Dispatchers.IO) {
                            ConnectivityProbe.run()
                        }
                        probing = false
                    }
                },
                enabled = internetAvailable && !probing,
                modifier = Modifier.fillMaxWidth().heightIn(min = 76.dp)
            ) {
                Text(if (probing) "TESTING INTERNET…" else "TEST INTERNET RESPONSE")
            }
            when (val result = probeResult) {
                is ConnectivityProbe.Result.Success -> Text(
                    "Internet response: ${result.latencyMs} ms",
                    fontSize = 20.sp,
                    color = DadPaySuccess
                )
                ConnectivityProbe.Result.Failed -> Text(
                    "Internet probe failed. The network may be unstable or blocking the test.",
                    fontSize = 20.sp,
                    color = MaterialTheme.colorScheme.error
                )
                null -> Text(
                    "The test measures HTTPS response time, not your full download speed.",
                    fontSize = 20.sp
                )
            }

            Text("GTBANK 737", style = MaterialTheme.typography.titleMedium)
            Text(
                "Open the 737 menu below. DadPay cannot see the bank's USSD session, so report what appears after you return here.",
                fontSize = 20.sp
            )
            Button(
                onClick = {
                    bankResult = "NOT_TESTED"
                    onCheckGtBank()
                },
                modifier = Modifier.fillMaxWidth().heightIn(min = 76.dp)
            ) {
                Text("OPEN GTBANK 737")
            }
            OutlinedButton(
                onClick = { bankResult = "SUCCESS" },
                modifier = Modifier.fillMaxWidth().heightIn(min = 76.dp)
            ) {
                Text("MENU APPEARED")
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                OutlinedButton(
                    onClick = { bankResult = "FAILED" },
                    modifier = Modifier.weight(1f).heightIn(min = 76.dp)
                ) {
                    Text("ERROR")
                }
                OutlinedButton(
                    onClick = { bankResult = "NO_RESPONSE" },
                    modifier = Modifier.weight(1f).heightIn(min = 76.dp)
                ) {
                    Text("NO RESPONSE")
                }
            }
            when (bankResult) {
                "SUCCESS" -> Text(
                    "Bank response received. The 737 menu replied; this does not mean a transaction was completed.",
                    fontSize = 20.sp,
                    color = DadPaySuccess
                )
                "FAILED" -> Text(
                    "USSD request failed. Check mobile signal and the SIM selected for GTBank. This does not prove GTBank is down.",
                    fontSize = 20.sp,
                    color = MaterialTheme.colorScheme.error
                )
                "NO_RESPONSE" -> Text(
                    "No response from 737. The request may have timed out or the mobile network may be having trouble. Try again when signal is stable.",
                    fontSize = 20.sp,
                    color = MaterialTheme.colorScheme.error
                )
                else -> Text(
                    "After trying 737, report what happened: menu appeared, an error appeared, or there was no response.",
                    fontSize = 20.sp
                )
            }
            Text(
                "Internet status and data balance are different. Use the carrier balance shortcuts below to check your actual allowance.",
                fontSize = 20.sp
            )
        }
    }
}
