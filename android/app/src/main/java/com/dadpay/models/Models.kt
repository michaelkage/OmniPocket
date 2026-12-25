package com.dadpay.models

import kotlinx.serialization.Serializable
import java.util.UUID

@Serializable
enum class BankType {
    GTBANK,
    OTHER_BANK
}

@Serializable
data class Beneficiary(
    val id: String = UUID.randomUUID().toString(),
    val name: String,
    val accountNumber: String,
    val bankType: BankType
)

enum class TransactionMode {
    GTBANK_TRANSFER,
    OTHER_BANK_TRANSFER,
    KUDA_TOPUP
}

data class SimInfo(
    val subscriptionId: Int,
    val slotIndex: Int,
    val carrierName: String,
    val displayName: String
)
