
package com.dadpay.telecom

/** Main menu entry points. Customers complete and authorize actions in their bank's own menu. */
data class BankUssdProfile(val id: String, val name: String, val menuCode: String)

object BankUssdDirectory {
    val banks = listOf(
        BankUssdProfile("gtbank", "GTBank", "*737#"),
        BankUssdProfile("access", "Access Bank", "*901#"),
        BankUssdProfile("zenith", "Zenith Bank", "*966#"),
        BankUssdProfile("uba", "UBA", "*919#"),
        BankUssdProfile("firstbank", "FirstBank", "*894#"),
        BankUssdProfile("fidelity", "Fidelity Bank", "*770#"),
        BankUssdProfile("stanbic", "Stanbic IBTC", "*909#"),
        BankUssdProfile("sterling", "Sterling Bank", "*822#"),
        BankUssdProfile("wema", "Wema Bank", "*945#"),
        BankUssdProfile("union", "Union Bank", "*826#"),
        BankUssdProfile("polaris", "Polaris Bank", "*833#"),
        BankUssdProfile("fcmb", "FCMB", "*329#"),
        BankUssdProfile("ecobank", "Ecobank", "*326#"),
        BankUssdProfile("keystone", "Keystone Bank", "*7111#")
    )
    fun find(id: String): BankUssdProfile? = banks.firstOrNull { it.id == id }
}
