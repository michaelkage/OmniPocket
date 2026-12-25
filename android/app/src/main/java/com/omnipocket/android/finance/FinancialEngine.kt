package com.omnipocket.android.finance

/**
 * Kotlin parity layer for the existing OmniPocket JavaScript ledger.
 * Keep behavior aligned with domain.js and expand only alongside parity tests.
 */
object FinancialEngine {
    fun isFinanciallyEffective(transaction: FinanceTransaction): Boolean {
        val status = transaction.status.orEmpty().trim().lowercase()
        val bankStatus = transaction.bankStatus.orEmpty().trim().lowercase()
        return status != "needs_review" &&
            status != "superseded" &&
            bankStatus !in setOf("pending", "failed", "reversed")
    }

    fun balancesAt(state: FinanceState, untilDate: String? = null): List<AccountBalance> {
        val balances = state.accounts.associate { it.id to it.openingBalance }.toMutableMap()
        val accounts = state.accounts.associateBy { it.id }
        val transactions = state.transactions
            .filter { untilDate == null || it.date <= untilDate }
            .sortedWith(compareBy<FinanceTransaction> { it.date }.thenBy { it.createdAt })

        for (transaction in transactions) {
            if (!isFinanciallyEffective(transaction)) continue
            val sourceId = transaction.sourceAccountId
            val destinationId = transaction.destinationAccountId
            when (transaction.type) {
                "income" -> if (sourceId != null && balances.containsKey(sourceId)) {
                    balances[sourceId] = balances.getValue(sourceId) + kotlin.math.abs(transaction.amount)
                }
                "expense" -> if (sourceId != null && balances.containsKey(sourceId)) {
                    balances[sourceId] = balances.getValue(sourceId) - kotlin.math.abs(transaction.amount)
                }
                "adjustment" -> if (sourceId != null && balances.containsKey(sourceId)) {
                    balances[sourceId] = balances.getValue(sourceId) + adjustmentDelta(transaction)
                }
                "transfer", "withdrawal" -> {
                    if (sourceId != null && balances.containsKey(sourceId)) {
                        balances[sourceId] = balances.getValue(sourceId) - kotlin.math.abs(transaction.amount)
                    }
                    if (destinationId != null && balances.containsKey(destinationId)) {
                        val destination = accounts.getValue(destinationId)
                        val received = transaction.receivedAmount?.let { kotlin.math.abs(it) }
                            ?: convert(
                                state,
                                kotlin.math.abs(transaction.amount),
                                transaction.currency,
                                destination.currency,
                                transaction.fxRate
                            )
                        balances[destinationId] = balances.getValue(destinationId) + received
                    }
                }
            }
        }
        return state.accounts.map { account ->
            AccountBalance(account, balances[account.id] ?: account.openingBalance)
        }
    }

    fun netWorth(state: FinanceState, balances: List<AccountBalance> = balancesAt(state)): Double {
        return balances.filterNot { it.account.archived }.sumOf { row ->
            convert(state, row.balance, row.account.currency, state.baseCurrency)
        }
    }

    fun goalProgress(
        state: FinanceState,
        goal: FinanceGoal,
        balances: List<AccountBalance> = balancesAt(state)
    ): GoalProgress {
        val byId = balances.associateBy { it.account.id }
        val current = goal.accountIds.sumOf { id ->
            val row = byId[id]
            if (row == null) 0.0 else convert(state, row.balance, row.account.currency, goal.currency)
        }
        val target = maxOf(0.0, goal.target)
        return GoalProgress(
            current = current,
            target = target,
            remaining = maxOf(0.0, target - current),
            percentage = if (target > 0.0) minOf(100.0, current / target * 100.0) else 0.0
        )
    }

    fun convert(
        state: FinanceState,
        amount: Double,
        from: String,
        to: String,
        overrideRate: Double? = null
    ): Double = amount * rate(state, from, to, overrideRate)

    fun rate(
        state: FinanceState,
        from: String,
        to: String,
        overrideRate: Double? = null
    ): Double {
        if (from == to) return 1.0
        if (overrideRate != null && overrideRate.isFinite() && overrideRate > 0.0) return overrideRate
        val table = state.fxRates
        positive(table[from]?.get(to))?.let { return it }
        positive(table[to]?.get(from))?.let { return 1.0 / it }

        val base = state.baseCurrency
        if (from != base && to != base) {
            val sourceToBase = positive(table[from]?.get(base))
            val baseToTarget = positive(table[base]?.get(to))
            if (sourceToBase != null && baseToTarget != null) return sourceToBase * baseToTarget

            val baseToSource = positive(table[base]?.get(from))
            val targetToBase = positive(table[to]?.get(base))
            if (baseToSource != null && targetToBase != null) return 1.0 / (baseToSource * targetToBase)
        }
        // Matches the existing JS engine's fallback when no FX quote is available.
        return 1.0
    }

    private fun adjustmentDelta(transaction: FinanceTransaction): Double {
        val amount = kotlin.math.abs(transaction.amount)
        return when (transaction.adjustmentSign) {
            -1 -> -amount
            1 -> amount
            else -> if (transaction.category.orEmpty().lowercase().contains("decrease")) -amount else amount
        }
    }

    private fun positive(value: Double?): Double? = value?.takeIf { it.isFinite() && it > 0.0 }
}
