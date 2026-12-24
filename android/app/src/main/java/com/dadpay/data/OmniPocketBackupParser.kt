package com.dadpay.data

import com.omnipocket.android.finance.FinanceAccount
import com.omnipocket.android.finance.FinanceGoal
import com.omnipocket.android.finance.FinanceState
import com.omnipocket.android.finance.FinanceTransaction
import com.omnipocket.android.finance.FinancialEngine
import java.time.YearMonth
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.booleanOrNull

data class AccountBalancePreview(
    val id: String,
    val name: String,
    val currency: String,
    val balance: Double,
    val archived: Boolean
)

data class TransactionPreview(
    val id: String,
    val date: String,
    val type: String,
    val amount: Double,
    val currency: String,
    val category: String?,
    val note: String?,
    val accountName: String?,
    val status: String?,
    val accountId: String?
)

data class GoalProgressPreview(
    val name: String,
    val currency: String,
    val current: Double,
    val target: Double,
    val percentage: Double
)

data class BudgetProgressPreview(
    val id: String,
    val category: String,
    val month: String,
    val currency: String,
    val limit: Double,
    val spent: Double,
    val percentage: Double
)

data class RecurringItemPreview(
    val id: String,
    val title: String,
    val type: String,
    val amount: Double,
    val currency: String,
    val accountId: String,
    val accountName: String?,
    val category: String?,
    val note: String?,
    val cadence: String,
    val startDate: String,
    val nextDueDate: String,
    val endDate: String?,
    val anchorDay: Int,
    val active: Boolean
)

data class MonthlyCashflowPreview(
    val month: String,
    val income: Double,
    val expense: Double,
    val net: Double
)

data class CategorySpendPreview(
    val category: String,
    val amount: Double
)

data class HistoricalNetWorthPreview(
    val date: String,
    val value: Double
)

data class OmniPocketBackupPreview(
    val version: Int,
    val exportedAt: String?,
    val baseCurrency: String,
    val accountNames: List<String>,
    val transactionCount: Int,
    val goalCount: Int,
    val currencies: List<String>,
    val netWorth: Double,
    val unvaluedCurrencies: List<String>,
    val accountBalances: List<AccountBalancePreview>,
    val goalProgress: List<GoalProgressPreview>,
    val budgets: List<BudgetProgressPreview>,
    val recurringItems: List<RecurringItemPreview>,
    val monthlyCashflow: List<MonthlyCashflowPreview>,
    val currentMonthCategories: List<CategorySpendPreview>,
    val historicalNetWorth: List<HistoricalNetWorthPreview>,
    val transactions: List<TransactionPreview>,
    val incomeTotal: Double,
    val expenseTotal: Double
)

/**
 * Read-only parser for OmniPocket's documented JSON backup envelope.
 * It uses the Kotlin ledger parity layer to calculate a preview and never
 * overwrites local financial data.
 */
object OmniPocketBackupParser {
    fun parse(raw: String): OmniPocketBackupPreview {
        val root = Json.parseToJsonElement(raw).jsonObject
        require(root["format"].stringValue() == "omnipocket-backup") {
            "This file is not an OmniPocket backup."
        }
        val data = root["data"] as? JsonObject
            ?: throw IllegalArgumentException("Backup data is missing.")
        val settings = data["settings"] as? JsonObject
        val baseCurrency = settings?.get("baseCurrency").stringValue() ?: "NGN"
        val accountRows = data["accounts"] as? JsonArray ?: JsonArray(emptyList())
        val transactionRows = data["transactions"] as? JsonArray ?: JsonArray(emptyList())
        val goalRows = data["goals"] as? JsonArray ?: JsonArray(emptyList())

        val accounts = accountRows.mapIndexed { index, element ->
            val row = element.jsonObject
            FinanceAccount(
                id = row["id"].stringValue() ?: "account-$index",
                name = row["name"].stringValue() ?: "Unnamed account",
                currency = row["currency"].stringValue()?.takeIf { it.isNotBlank() } ?: baseCurrency,
                openingBalance = row["openingBalance"].doubleValue() ?: 0.0,
                archived = row["archived"].booleanValue() ?: false
            )
        }

        val transactions = transactionRows.mapIndexed { index, element ->
            val row = element.jsonObject
            FinanceTransaction(
                id = row["id"].stringValue() ?: "transaction-$index",
                date = row["date"].stringValue() ?: "0000-00-00",
                createdAt = row["createdAt"].longValue() ?: 0L,
                type = row["type"].stringValue() ?: "",
                amount = row["amount"].doubleValue() ?: 0.0,
                currency = row["currency"].stringValue() ?: baseCurrency,
                sourceAccountId = row["sourceAccountId"].stringValue(),
                destinationAccountId = row["destinationAccountId"].stringValue(),
                receivedAmount = row["receivedAmount"].doubleValue(),
                fxRate = row["fxRate"].doubleValue(),
                status = row["status"].stringValue(),
                bankStatus = row["bankStatus"].stringValue(),
                adjustmentSign = row["adjustmentSign"].intValue(),
                category = row["category"].stringValue()
            )
        }

        val fx = settings?.get("fx") as? JsonObject
        val ratesObject = fx?.get("rates") as? JsonObject
        val rates = ratesObject?.mapValues { (_, value) ->
            (value as? JsonObject)?.mapNotNull { (target, quote) ->
                quote.doubleValue()?.let { target to it }
            }?.toMap() ?: emptyMap()
        } ?: emptyMap()

        val state = FinanceState(
            baseCurrency = baseCurrency,
            accounts = accounts,
            transactions = transactions,
            fxRates = rates
        )
        val balances = FinancialEngine.balancesAt(state)
        val currenciesNeedingRates = accounts.filterNot { it.archived }.map { it.currency } +
            transactions.filter { it.fxRate == null || !it.fxRate.isFinite() || it.fxRate <= 0.0 }.map { it.currency }
        val unvaluedCurrencies = currenciesNeedingRates.distinct()
            .filterNot { hasValuationRate(it, baseCurrency, baseCurrency, rates) }.sorted()
        val accountBalances = balances.map { row ->
            AccountBalancePreview(row.account.id, row.account.name, row.account.currency, row.balance, row.account.archived)
        }
        val accountNamesById = accounts.associate { it.id to it.name }
        val transactionPreviews = transactions.sortedByDescending { it.date }.map { tx ->
            TransactionPreview(
                id = tx.id,
                date = tx.date,
                type = tx.type,
                amount = tx.amount,
                currency = tx.currency,
                category = tx.category,
                note = transactionRows.firstOrNull { it.jsonObject["id"].stringValue() == tx.id }
                    ?.jsonObject?.get("note")?.stringValue(),
                accountName = tx.sourceAccountId?.let { accountNamesById[it] },
                status = tx.bankStatus ?: tx.status,
                accountId = tx.sourceAccountId
            )
        }
        val incomeTotal = transactions
            .filter { it.type == "income" && FinancialEngine.isFinanciallyEffective(it) }
            .sumOf { FinancialEngine.convert(state, kotlin.math.abs(it.amount), it.currency, baseCurrency, it.fxRate) }
        val expenseTotal = transactions
            .filter { it.type == "expense" && FinancialEngine.isFinanciallyEffective(it) }
            .sumOf { FinancialEngine.convert(state, kotlin.math.abs(it.amount), it.currency, baseCurrency, it.fxRate) }
        val goals = goalRows.mapIndexed { index, element ->
            val row = element.jsonObject
            FinanceGoal(
                id = row["id"].stringValue() ?: "goal-$index",
                currency = row["currency"].stringValue() ?: baseCurrency,
                target = row["target"].doubleValue() ?: 0.0,
                accountIds = (row["accountIds"] as? JsonArray)?.mapNotNull { it.stringValue() } ?: emptyList()
            )
        }
        val goalProgress = goals.mapIndexed { index, goal ->
            val row = goalRows[index].jsonObject
            val progress = FinancialEngine.goalProgress(state, goal, balances)
            GoalProgressPreview(
                name = row["name"].stringValue() ?: ("Goal " + (index + 1)),
                currency = goal.currency,
                current = progress.current,
                target = progress.target,
                percentage = progress.percentage
            )
        }

        val budgetRows = data["budgets"] as? JsonArray ?: JsonArray(emptyList())
        val budgetProgress = budgetRows.mapNotNull { element ->
            val row = element as? JsonObject ?: return@mapNotNull null
            val id = row["id"].stringValue() ?: return@mapNotNull null
            val category = row["category"].stringValue()?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
            val month = row["month"].stringValue()?.takeIf { it.matches(Regex("\\d{4}-\\d{2}")) } ?: return@mapNotNull null
            val currency = row["currency"].stringValue() ?: baseCurrency
            val limit = row["amount"].doubleValue()?.takeIf { it.isFinite() && it > 0.0 } ?: return@mapNotNull null
            val spent = transactions.asSequence()
                .filter { tx ->
                    tx.type == "expense" &&
                        tx.date.startsWith(month) &&
                        tx.currency.equals(currency, ignoreCase = true) &&
                        tx.category.equals(category, ignoreCase = true) &&
                        FinancialEngine.isFinanciallyEffective(tx)
                }
                .sumOf { kotlin.math.abs(it.amount) }
            BudgetProgressPreview(id, category, month, currency, limit, spent, (spent / limit * 100.0).coerceAtLeast(0.0))
        }


        val recurringRows = data["recurringTransactions"] as? JsonArray ?: JsonArray(emptyList())
        val recurringItems = recurringRows.mapNotNull { element ->
            val row = element as? JsonObject ?: return@mapNotNull null
            val id = row["id"].stringValue() ?: return@mapNotNull null
            val accountId = row["accountId"].stringValue() ?: return@mapNotNull null
            val startDate = row["startDate"].stringValue() ?: return@mapNotNull null
            val nextDueDate = row["nextDueDate"].stringValue() ?: startDate
            val cadence = row["cadence"].stringValue()?.takeIf { it in setOf("weekly", "monthly", "yearly") } ?: "monthly"
            val amount = row["amount"].doubleValue()?.takeIf { it.isFinite() && it > 0.0 } ?: return@mapNotNull null
            val type = row["type"].stringValue()?.takeIf { it == "income" || it == "expense" } ?: return@mapNotNull null
            RecurringItemPreview(
                id = id,
                title = row["title"].stringValue() ?: "Recurring item",
                type = type,
                amount = amount,
                currency = row["currency"].stringValue() ?: baseCurrency,
                accountId = accountId,
                accountName = accountNamesById[accountId],
                category = row["category"].stringValue(),
                note = row["note"].stringValue(),
                cadence = cadence,
                startDate = startDate,
                nextDueDate = nextDueDate,
                endDate = row["endDate"].stringValue(),
                anchorDay = row["anchorDay"].intValue() ?: runCatching { java.time.LocalDate.parse(startDate).dayOfMonth }.getOrDefault(1),
                active = row["active"].booleanValue() ?: true
            )
        }


        // Reports use only effective, dated ledger entries with a defensible FX valuation.
        val valuedTransactions = transactions.filter { tx ->
            FinancialEngine.isFinanciallyEffective(tx) &&
                tx.type in setOf("income", "expense") &&
                (tx.currency.equals(baseCurrency, ignoreCase = true) ||
                    (tx.fxRate != null && tx.fxRate.isFinite() && tx.fxRate > 0.0) ||
                    hasValuationRate(tx.currency, baseCurrency, baseCurrency, rates))
        }
        val datedMonths = valuedTransactions.mapNotNull { tx ->
            runCatching { YearMonth.parse(tx.date.take(7)) }.getOrNull()
        }
        val currentMonth = YearMonth.now()
        val firstReportMonth = datedMonths.minOrNull()?.let { earliest ->
            if (earliest.isBefore(currentMonth.minusMonths(11))) currentMonth.minusMonths(11) else earliest
        }
        val reportMonths = if (firstReportMonth == null || firstReportMonth.isAfter(currentMonth)) emptyList()
            else generateSequence(firstReportMonth) { month ->
                month.plusMonths(1).takeIf { !it.isAfter(currentMonth) }
            }.toList()
        val monthlyCashflow = reportMonths.map { month ->
            val rows = valuedTransactions.filter { it.date.startsWith(month.toString()) }
            val income = rows.filter { it.type == "income" }.sumOf {
                FinancialEngine.convert(state, kotlin.math.abs(it.amount), it.currency, baseCurrency, it.fxRate)
            }
            val expense = rows.filter { it.type == "expense" }.sumOf {
                FinancialEngine.convert(state, kotlin.math.abs(it.amount), it.currency, baseCurrency, it.fxRate)
            }
            MonthlyCashflowPreview(month.toString(), income, expense, income - expense)
        }
        val currentMonthCategories = valuedTransactions.asSequence()
            .filter { it.type == "expense" && it.date.startsWith(currentMonth.toString()) }
            .groupBy { it.category?.takeIf(String::isNotBlank) ?: "Uncategorised" }
            .map { (category, rows) ->
                CategorySpendPreview(category, rows.sumOf {
                    FinancialEngine.convert(state, kotlin.math.abs(it.amount), it.currency, baseCurrency, it.fxRate)
                })
            }
            .sortedByDescending { it.amount }

        val snapshotRows = data["snapshots"] as? JsonArray ?: JsonArray(emptyList())
        val historicalNetWorth = snapshotRows.mapNotNull { element ->
            val row = element as? JsonObject ?: return@mapNotNull null
            val date = row["date"].stringValue()?.takeIf { it.matches(Regex("\\d{4}-\\d{2}-\\d{2}")) }
                ?: return@mapNotNull null
            val snapshotCurrency = row["baseCurrency"].stringValue() ?: return@mapNotNull null
            if (!snapshotCurrency.equals(baseCurrency, ignoreCase = true)) return@mapNotNull null
            val value = row["value"].doubleValue()?.takeIf { it.isFinite() } ?: return@mapNotNull null
            HistoricalNetWorthPreview(date, value)
        }.sortedBy { it.date }.takeLast(365)

        return OmniPocketBackupPreview(
            version = root["version"].intValue() ?: 1,
            exportedAt = root["exportedAt"].stringValue(),
            baseCurrency = baseCurrency,
            accountNames = accounts.map { it.name },
            transactionCount = transactions.size,
            goalCount = goals.size,
            currencies = accounts.map { it.currency }.distinct().sorted(),
            netWorth = FinancialEngine.netWorth(state, balances),
            unvaluedCurrencies = unvaluedCurrencies,
            accountBalances = accountBalances,
            goalProgress = goalProgress,
            budgets = budgetProgress,
            recurringItems = recurringItems,
            monthlyCashflow = monthlyCashflow,
            currentMonthCategories = currentMonthCategories,
            historicalNetWorth = historicalNetWorth,
            transactions = transactionPreviews,
            incomeTotal = incomeTotal,
            expenseTotal = expenseTotal
        )
    }

    private fun hasValuationRate(
        from: String,
        to: String,
        base: String,
        rates: Map<String, Map<String, Double>>
    ): Boolean {
        if (from == to) return true
        fun positive(value: Double?) = value != null && value.isFinite() && value > 0.0
        if (positive(rates[from]?.get(to)) || positive(rates[to]?.get(from))) return true
        if (from != base && to != base) {
            val sourceToBase = positive(rates[from]?.get(base))
            val baseToTarget = positive(rates[base]?.get(to))
            if (sourceToBase && baseToTarget) return true
            val baseToSource = positive(rates[base]?.get(from))
            val targetToBase = positive(rates[to]?.get(base))
            if (baseToSource && targetToBase) return true
        }
        return false
    }

    private fun JsonElement?.stringValue(): String? =
        runCatching { this?.jsonPrimitive?.contentOrNull }.getOrNull()

    private fun JsonElement?.doubleValue(): Double? =
        runCatching { this?.jsonPrimitive?.doubleOrNull }.getOrNull()

    private fun JsonElement?.longValue(): Long? =
        runCatching { this?.jsonPrimitive?.longOrNull }.getOrNull()

    private fun JsonElement?.intValue(): Int? =
        runCatching { this?.jsonPrimitive?.intOrNull }.getOrNull()

    private fun JsonElement?.booleanValue(): Boolean? =
        runCatching { this?.jsonPrimitive?.booleanOrNull }.getOrNull()
}
