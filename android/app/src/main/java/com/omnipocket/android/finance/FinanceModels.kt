package com.omnipocket.android.finance

data class FinanceAccount(
    val id: String,
    val name: String,
    val currency: String,
    val openingBalance: Double,
    val archived: Boolean = false
)

data class FinanceTransaction(
    val id: String,
    val date: String,
    val createdAt: Long = 0L,
    val type: String,
    val amount: Double,
    val currency: String,
    val sourceAccountId: String? = null,
    val destinationAccountId: String? = null,
    val receivedAmount: Double? = null,
    val fxRate: Double? = null,
    val status: String? = null,
    val bankStatus: String? = null,
    val adjustmentSign: Int? = null,
    val category: String? = null
)

data class FinanceGoal(
    val id: String,
    val currency: String,
    val target: Double,
    val accountIds: List<String>
)

data class FinanceState(
    val baseCurrency: String,
    val accounts: List<FinanceAccount>,
    val transactions: List<FinanceTransaction>,
    val fxRates: Map<String, Map<String, Double>> = emptyMap()
)

data class AccountBalance(
    val account: FinanceAccount,
    val balance: Double
)

data class GoalProgress(
    val current: Double,
    val target: Double,
    val remaining: Double,
    val percentage: Double
)
