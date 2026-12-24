package com.dadpay.data

import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException

data class StatementRow(
    val date: String,
    val description: String,
    val amount: Double,
    val currency: String,
    val type: String,
    val category: String?
)

/**
 * Conservative CSV statement reader. It stages normalized rows only; callers must
 * show a review/duplicate-check step before writing anything to the financial ledger.
 */
object StatementCsvParser {
    fun parse(csv: String, defaultCurrency: String = "NGN"): List<StatementRow> {
        val lines = csv.lineSequence().filter { it.isNotBlank() }.toList()
        require(lines.size >= 2) { "The statement needs a header and at least one transaction row." }
        val headers = splitCsvLine(lines.first()).map { it.trim().lowercase() }
        fun column(vararg names: String): Int? = headers.indexOfFirst { it in names }.takeIf { it >= 0 }
        val dateCol = column("date", "transaction date", "value date", "posted date")
            ?: throw IllegalArgumentException("Could not find a date column.")
        val amountCol = column("amount", "transaction amount", "value")
        val debitCol = column("debit amount", "debit", "withdrawal", "withdrawals")
        val creditCol = column("credit amount", "credit", "deposit", "deposits")
        require(amountCol != null || debitCol != null || creditCol != null) {
            "Could not find an amount, debit or credit column."
        }
        val descriptionCol = column("description", "narration", "details", "memo", "transaction details")
        val currencyCol = column("currency", "ccy")
        val typeCol = column("type", "transaction type", "debit/credit")
        val categoryCol = column("category")
        return lines.drop(1).mapNotNull { line ->
            val cells = splitCsvLine(line)
            fun cell(index: Int?): String? = index?.let { cells.getOrNull(it)?.trim() }?.takeIf { it.isNotBlank() }
            val rawDate = cell(dateCol) ?: return@mapNotNull null
            val date = normalizeDate(rawDate) ?: return@mapNotNull null
            fun parsedAmount(index: Int?): Double? {
                val raw = cell(index)?.replace(",", "")?.replace(Regex("[^0-9.()\\-]"), "") ?: return null
                return raw.removePrefix("(").removeSuffix(")").toDoubleOrNull()
                    ?.let { if (raw.startsWith("(")) -kotlin.math.abs(it) else it }
            }
            val debit = parsedAmount(debitCol)
            val credit = parsedAmount(creditCol)
            if (debit != null && credit != null && debit > 0.0 && credit > 0.0) return@mapNotNull null
            val separateDebitCredit = when {
                debit != null && debit > 0.0 -> -kotlin.math.abs(debit)
                credit != null && credit > 0.0 -> kotlin.math.abs(credit)
                else -> null
            }
            val amount = separateDebitCredit ?: parsedAmount(amountCol) ?: return@mapNotNull null
            val explicitType = cell(typeCol)?.lowercase()
            val type = when {
                separateDebitCredit != null && debit != null && debit > 0.0 -> "expense"
                separateDebitCredit != null -> "income"
                explicitType?.contains("credit") == true || explicitType?.contains("income") == true -> "income"
                explicitType?.contains("debit") == true || explicitType?.contains("expense") == true -> "expense"
                amount < 0 -> "expense"
                else -> "income"
            }
            StatementRow(
                date = date,
                description = cell(descriptionCol) ?: "Imported transaction",
                amount = kotlin.math.abs(amount),
                currency = cell(currencyCol)?.uppercase() ?: defaultCurrency,
                type = type,
                category = cell(categoryCol)
            )
        }
    }

    private fun normalizeDate(value: String): String? {
        val formats = listOf(
            DateTimeFormatter.ISO_LOCAL_DATE,
            DateTimeFormatter.ofPattern("d/M/uuuu"),
            DateTimeFormatter.ofPattern("dd/MM/uuuu"),
            DateTimeFormatter.ofPattern("d-M-uuuu"),
            DateTimeFormatter.ofPattern("dd-MM-uuuu"),
            DateTimeFormatter.ofPattern("d MMM uuuu"),
            DateTimeFormatter.ofPattern("dd MMM uuuu")
        )
        for (format in formats) {
            try {
                return LocalDate.parse(value.trim(), format).toString()
            } catch (_: DateTimeParseException) {
                // Try the next common bank-export date format.
            }
        }
        return null
    }

    private fun splitCsvLine(line: String): List<String> {
        val cells = mutableListOf<String>()
        val current = StringBuilder()
        var quoted = false
        var index = 0
        while (index < line.length) {
            val char = line[index]
            when {
                char == '"' && quoted && index + 1 < line.length && line[index + 1] == '"' -> {
                    current.append('"')
                    index++
                }
                char == '"' -> quoted = !quoted
                char == ',' && !quoted -> {
                    cells += current.toString()
                    current.clear()
                }
                else -> current.append(char)
            }
            index++
        }
        cells += current.toString()
        return cells
    }
}
