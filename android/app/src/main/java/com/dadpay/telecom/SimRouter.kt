package com.dadpay.telecom

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager
import android.telephony.SubscriptionInfo
import android.telephony.SubscriptionManager
import android.telephony.TelephonyManager
import androidx.core.content.ContextCompat
import com.dadpay.models.SimInfo

object SimRouter {
    private const val PHONE_ACCOUNT_EXTRA =
        "android.telecom.extra.PHONE_ACCOUNT_HANDLE"

    sealed interface DialResult {
        data class Started(val preferredSimApplied: Boolean) : DialResult
        data object PermissionRequired : DialResult
        data object NoTelephonyHandler : DialResult
        data object Failed : DialResult
    }

    fun hasCallPermission(context: Context): Boolean =
        ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.CALL_PHONE
        ) == PackageManager.PERMISSION_GRANTED

    fun hasPhoneStatePermission(context: Context): Boolean =
        ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.READ_PHONE_STATE
        ) == PackageManager.PERMISSION_GRANTED

    fun hasRequiredPermissions(context: Context): Boolean =
        hasCallPermission(context) && hasPhoneStatePermission(context)

    fun getAvailableSims(context: Context): List<SimInfo> {
        if (!hasPhoneStatePermission(context)) return emptyList()

        return try {
            val manager = context.getSystemService(
                Context.TELEPHONY_SUBSCRIPTION_SERVICE
            ) as SubscriptionManager

            manager.activeSubscriptionInfoList
                .orEmpty()
                .sortedBy { it.simSlotIndex }
                .map { subscription -> subscription.toSimInfo() }
        } catch (_: SecurityException) {
            emptyList()
        } catch (_: UnsupportedOperationException) {
            emptyList()
        }
    }

    private fun SubscriptionInfo.toSimInfo(): SimInfo {
        val carrier = carrierName?.toString()
            ?.takeIf { it.isNotBlank() }
            ?: displayName.toString()
        return SimInfo(
            subscriptionId = subscriptionId,
            slotIndex = simSlotIndex,
            carrierName = carrier,
            displayName = "SIM " + (simSlotIndex + 1) + " (" + carrier + ")"
        )
    }

    private fun findPhoneAccount(
        context: Context,
        subscriptionId: Int
    ): PhoneAccountHandle? {
        if (!hasPhoneStatePermission(context)) return null

        // Only attempt the public mapping when the OS, permission and requested ID
        // make it possible. The actual matching account may still be absent.
        if (!SimRoutingPolicy.shouldAttemptExplicitMapping(
                sdkInt = Build.VERSION.SDK_INT,
                hasPhoneStatePermission = true,
                requestedSubscriptionId = subscriptionId
            )
        ) return null

        return try {
            val telecom = context.getSystemService(
                Context.TELECOM_SERVICE
            ) as TelecomManager
            val accounts = telecom.callCapablePhoneAccounts
            val telephony = context.getSystemService(
                Context.TELEPHONY_SERVICE
            ) as TelephonyManager

            accounts.firstOrNull { handle ->
                try {
                    telephony.getSubscriptionId(handle) == subscriptionId
                } catch (_: SecurityException) {
                    false
                } catch (_: IllegalArgumentException) {
                    false
                }
            }
        } catch (_: SecurityException) {
            null
        } catch (_: UnsupportedOperationException) {
            null
        }
    }

    fun dialUssd(
        context: Context,
        ussdCode: String,
        preferredSubscriptionId: Int? = null
    ): DialResult {
        if (!hasCallPermission(context)) return DialResult.PermissionRequired
        if (!ussdCode.matches(Regex("^\\*[0-9*]+#$"))) {
            return DialResult.Failed
        }

        return try {
            val encodedCode = ussdCode.replace("#", Uri.encode("#"))
            val intent = Intent(
                Intent.ACTION_CALL,
                Uri.parse("tel:$encodedCode")
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

            val account = preferredSubscriptionId?.let {
                findPhoneAccount(context, it)
            }

            if (account != null) {
                intent.putExtra(PHONE_ACCOUNT_EXTRA, account)
            }

            context.startActivity(intent)
            DialResult.Started(preferredSimApplied = account != null)
        } catch (_: SecurityException) {
            DialResult.PermissionRequired
        } catch (_: ActivityNotFoundException) {
            DialResult.NoTelephonyHandler
        } catch (_: IllegalArgumentException) {
            DialResult.Failed
        } catch (_: UnsupportedOperationException) {
            DialResult.Failed
        }
    }
}
