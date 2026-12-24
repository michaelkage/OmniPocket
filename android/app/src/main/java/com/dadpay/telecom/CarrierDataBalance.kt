package com.dadpay.telecom

/**
 * Officially documented Nigerian consumer data-balance shortcuts.
 * DadPay only launches the carrier USSD menu; it never reads or estimates a balance.
 */
object CarrierDataBalance {
    const val MTN_CODE = "*323*4#"
    const val GLO_CODE = "*323#"

    fun codeFor(carrierName: String): String? {
        val carrier = carrierName.trim().lowercase()
        return when {
            "mtn" in carrier -> MTN_CODE
            "glo" in carrier || "globacom" in carrier -> GLO_CODE
            else -> null
        }
    }
}
