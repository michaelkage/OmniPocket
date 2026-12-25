package com.dadpay.telecom

/**
 * Nigerian NCC harmonised mobile-service USSD codes.
 * These codes open the carrier's own menu; OmniPocket does not execute,
 * price, or confirm airtime/data purchases.
 */
object CarrierDataBalance {
    const val AIRTIME_BALANCE_CODE = "*310#"
    const val AIRTIME_RECHARGE_CODE = "*311#"
    const val DATA_PLAN_CODE = "*312#"
    const val SHARE_SERVICES_CODE = "*321#"
    const val DATA_BALANCE_CODE = "*323#"

    fun codeFor(carrierName: String): String? {
        val carrier = carrierName.trim().lowercase()
        val supported = listOf("mtn", "airtel", "glo", "globacom", "9mobile", "t2", "etisalat")
        return if (supported.any { it in carrier }) DATA_BALANCE_CODE else null
    }
}
