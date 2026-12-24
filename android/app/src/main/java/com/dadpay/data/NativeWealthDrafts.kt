package com.dadpay.data

data class NativeTransactionDraft(
    val accountId: String,
    val type: String,
    val amount: Double,
    val date: String,
    val category: String,
    val note: String
)

data class NativeGoalDraft(
    val name: String,
    val target: Double,
    val currency: String,
    val accountIds: List<String>
)

data class NativeAccountDraft(
    val name: String,
    val currency: String,
    val openingBalance: Double
)

data class NativeBudgetDraft(
    val category: String,
    val month: String,
    val amount: Double,
    val currency: String
)
