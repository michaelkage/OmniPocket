package com.dadpay.telecom

/**
 * Pure policy for deciding whether DadPay can try explicit subscription routing.
 *
 * API 30 (Android 11) is the first supported version with the public
 * TelephonyManager.getSubscriptionId(PhoneAccountHandle) mapping used by
 * SimRouter. This policy does not claim that a matching account exists;
 * SimRouter still has to query TelecomManager and find one at runtime.
 */
object SimRoutingPolicy {
    fun shouldAttemptExplicitMapping(
        sdkInt: Int,
        hasPhoneStatePermission: Boolean,
        requestedSubscriptionId: Int?
    ): Boolean {
        return sdkInt >= 30 &&
            hasPhoneStatePermission &&
            requestedSubscriptionId != null &&
            requestedSubscriptionId >= 0
    }
}
