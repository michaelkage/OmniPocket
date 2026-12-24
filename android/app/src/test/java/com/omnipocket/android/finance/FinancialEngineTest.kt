package com.omnipocket.android.finance

import org.junit.Assert.assertEquals
import org.junit.Test

class FinancialEngineTest {
    @Test
    fun calculatesIncomeExpenseAndExcludesUnpostedBankRows() {
        val state = FinanceState(
            baseCurrency = "NGN",
            accounts = listOf(FinanceAccount("cash", "Cash", "NGN", 1000.0)),
            transactions = listOf(
                FinanceTransaction("in", "2026-12-01", type = "income", amount = 500.0, currency = "NGN", sourceAccountId = "cash"),
                FinanceTransaction("out", "2026-12-02", type = "expense", amount = 200.0, currency = "NGN", sourceAccountId = "cash"),
                FinanceTransaction("pending", "2026-12-03", type = "income", amount = 900.0, currency = "NGN", sourceAccountId = "cash", bankStatus = "pending"),
                FinanceTransaction("review", "2026-12-04", type = "income", amount = 800.0, currency = "NGN", sourceAccountId = "cash", status = "needs_review")
            )
        )
        assertEquals(1300.0, FinancialEngine.balancesAt(state).single().balance, 0.0001)
    }

    @Test
    fun appliesCrossCurrencyTransfersAndRespectsHistoricalCutoff() {
        val state = FinanceState(
            baseCurrency = "NGN",
            accounts = listOf(
                FinanceAccount("naira", "Naira", "NGN", 100000.0),
                FinanceAccount("dollar", "Dollar", "USD", 0.0)
            ),
            transactions = listOf(
                FinanceTransaction("fx", "2026-12-10", type = "transfer", amount = 75000.0, currency = "NGN", sourceAccountId = "naira", destinationAccountId = "dollar", receivedAmount = 50.0),
                FinanceTransaction("later", "2026-12-11", type = "income", amount = 5000.0, currency = "NGN", sourceAccountId = "naira")
            )
        )
        val balances = FinancialEngine.balancesAt(state, "2026-12-10").associate { it.account.id to it.balance }
        assertEquals(25000.0, balances["naira"]!!, 0.0001)
        assertEquals(50.0, balances["dollar"]!!, 0.0001)
    }

    @Test
    fun calculatesNetWorthAndGoalProgressUsingFxRates() {
        val state = FinanceState(
            baseCurrency = "NGN",
            accounts = listOf(
                FinanceAccount("naira", "Naira", "NGN", 100000.0),
                FinanceAccount("usd", "USD", "USD", 100.0),
                FinanceAccount("archived", "Old", "NGN", 50000.0, archived = true)
            ),
            transactions = emptyList(),
            fxRates = mapOf("USD" to mapOf("NGN" to 1500.0))
        )
        val balances = FinancialEngine.balancesAt(state)
        assertEquals(250000.0, FinancialEngine.netWorth(state, balances), 0.0001)
        val goal = FinanceGoal("goal", "NGN", 300000.0, listOf("naira", "usd"))
        val progress = FinancialEngine.goalProgress(state, goal, balances)
        assertEquals(250000.0, progress.current, 0.0001)
        assertEquals(50000.0, progress.remaining, 0.0001)
        assertEquals(83.3333, progress.percentage, 0.001)
    }

    @Test
    fun supportsInverseAndBaseCurrencyTriangulatedRates() {
        val state = FinanceState(
            baseCurrency = "NGN",
            accounts = emptyList(),
            transactions = emptyList(),
            fxRates = mapOf(
                "USD" to mapOf("NGN" to 1500.0),
                "NGN" to mapOf("EUR" to 0.0006)
            )
        )
        assertEquals(0.5, FinancialEngine.convert(state, 750.0, "NGN", "USD"), 0.0001)
        assertEquals(0.0006, FinancialEngine.rate(state, "NGN", "EUR"), 0.0000001)
        assertEquals(0.0000004, FinancialEngine.rate(state, "USD", "EUR"), 0.00000001)
    }
}
