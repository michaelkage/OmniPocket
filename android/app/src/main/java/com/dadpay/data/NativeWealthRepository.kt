package com.dadpay.data

import android.content.Context
import java.io.File
import java.io.FileOutputStream
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.UUID
import java.time.LocalDate
import java.time.YearMonth
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.contentOrNull

/**
 * Keeps an app-private working copy of the user's imported backup. Initial import is
 * byte-preserving; native transaction/goal writes update this copy without touching
 * the original file selected by the user.
 */
class NativeWealthRepository(context: Context) {
    private val backupFile = File(context.applicationContext.filesDir, "omnipocket-wealth-backup.json")

    @Synchronized
    fun readBackup(): String? {
        if (!backupFile.exists()) return null
        return backupFile.readText(Charsets.UTF_8)
    }

    @Synchronized
    fun saveBackup(rawJson: String) {
        require(rawJson.isNotBlank()) { "Backup content is empty." }
        val temporary = File(backupFile.parentFile, backupFile.name + ".tmp")
        FileOutputStream(temporary).use { output ->
            output.write(rawJson.toByteArray(Charsets.UTF_8))
            output.fd.sync()
        }
        try {
            Files.move(temporary.toPath(), backupFile.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
        } catch (_: AtomicMoveNotSupportedException) {
            Files.move(temporary.toPath(), backupFile.toPath(), StandardCopyOption.REPLACE_EXISTING)
        }
    }

    fun appendTransaction(rawJson: String, accountId: String, type: String, amount: Double, date: String, category: String, note: String) =
        NativeWealthJsonMutations.appendTransaction(rawJson, accountId, type, amount, date, category, note)

    @Synchronized
    fun addTransactionToStoredBackup(accountId: String, type: String, amount: Double, date: String, category: String, note: String): String {
        val updated = NativeWealthJsonMutations.appendTransaction(
            readBackup() ?: error("Import an OmniPocket backup first."),
            accountId, type, amount, date, category, note
        )
        saveBackup(updated)
        return updated
    }

    @Synchronized
    fun updateTransactionInStoredBackup(id: String, accountId: String, type: String, amount: Double, date: String, category: String, note: String): String {
        val updated = NativeWealthJsonMutations.updateTransaction(
            readBackup() ?: error("Import an OmniPocket backup first."),
            id, accountId, type, amount, date, category, note
        )
        saveBackup(updated)
        return updated
    }

    @Synchronized
    fun deleteTransactionFromStoredBackup(id: String): String {
        val updated = NativeWealthJsonMutations.deleteTransaction(
            readBackup() ?: error("Import an OmniPocket backup first."), id
        )
        saveBackup(updated)
        return updated
    }

    fun appendGoal(rawJson: String, name: String, target: Double, currency: String, accountIds: List<String>) =
        NativeWealthJsonMutations.appendGoal(rawJson, name, target, currency, accountIds)

    @Synchronized
    fun importStatementRows(accountId: String, rows: List<StatementRow>): StatementImportResult {
        val updated = NativeWealthJsonMutations.importStatementRows(
            readBackup() ?: error("Import an OmniPocket backup first."),
            accountId,
            rows
        )
        saveBackup(updated.rawJson)
        return updated.result
    }

    @Synchronized
    fun addBudgetToStoredBackup(category: String, month: String, amount: Double, currency: String): String {
        val updated = NativeWealthJsonMutations.appendBudget(
            readBackup() ?: error("Import an OmniPocket backup first."),
            category, month, amount, currency
        )
        saveBackup(updated)
        return updated
    }

    @Synchronized
    fun addGoalToStoredBackup(name: String, target: Double, currency: String, accountIds: List<String>): String {
        val updated = NativeWealthJsonMutations.appendGoal(
            readBackup() ?: error("Import an OmniPocket backup first."),
            name, target, currency, accountIds
        )
        saveBackup(updated)
        return updated
    }

    @Synchronized
    fun addAccountToStoredBackup(name: String, currency: String, openingBalance: Double): String {
        val updated = NativeWealthJsonMutations.appendAccount(
            readBackup() ?: error("Import an OmniPocket backup first."),
            name, currency, openingBalance
        )
        saveBackup(updated)
        return updated
    }

    @Synchronized
    fun setAccountArchived(accountId: String, archived: Boolean): String {
        val updated = NativeWealthJsonMutations.setAccountArchived(
            readBackup() ?: error("Import an OmniPocket backup first."),
            accountId, archived
        )
        saveBackup(updated)
        return updated
    }

    @Synchronized
    fun clearBackup() {
        if (backupFile.exists() && !backupFile.delete()) error("Could not delete the local backup.")
    }
}

data class StatementImportResult(val imported: Int, val duplicatesSkipped: Int)

internal data class StatementMutation(val rawJson: String, val result: StatementImportResult)

/** Pure, validated JSON transformations kept separate for deterministic unit tests. */
internal object NativeWealthJsonMutations {
    fun appendTransaction(rawJson: String, accountId: String, type: String, amount: Double, date: String, category: String, note: String): String {
        require(type == "income" || type == "expense") { "Choose income or spending." }
        require(amount.isFinite() && amount > 0.0) { "Enter an amount greater than zero." }
        require(runCatching { LocalDate.parse(date) }.isSuccess) { "Use a valid transaction date." }
        val root = Json.parseToJsonElement(rawJson).jsonObject
        val data = root["data"] as? JsonObject ?: error("Backup data is missing.")
        val accounts = data["accounts"] as? JsonArray ?: JsonArray(emptyList())
        val accountRow = accounts.firstOrNull { it.jsonObject["id"]?.jsonPrimitive?.contentOrNull == accountId }?.jsonObject
            ?: error("Choose an account from this backup.")
        require(accountRow["archived"]?.jsonPrimitive?.contentOrNull != "true") { "Archived accounts cannot receive new activity." }
        val currency = accountRow["currency"]?.jsonPrimitive?.contentOrNull ?: "NGN"
        val transaction = buildJsonObject {
            put("id", JsonPrimitive(UUID.randomUUID().toString()))
            put("date", JsonPrimitive(date))
            put("createdAt", JsonPrimitive(System.currentTimeMillis()))
            put("type", JsonPrimitive(type))
            put("amount", JsonPrimitive(amount))
            put("currency", JsonPrimitive(currency))
            put("sourceAccountId", JsonPrimitive(accountId))
            put("status", JsonPrimitive("recorded"))
            if (category.isNotBlank()) put("category", JsonPrimitive(category.trim()))
            if (note.isNotBlank()) put("note", JsonPrimitive(note.trim()))
        }
        val current = data["transactions"] as? JsonArray ?: JsonArray(emptyList())
        val updatedData = JsonObject(data + ("transactions" to JsonArray(current + transaction)))
        return JsonObject(root + ("data" to updatedData)).toString()
    }

    fun updateTransaction(rawJson: String, id: String, accountId: String, type: String, amount: Double, date: String, category: String, note: String): String {
        require(type == "income" || type == "expense") { "Choose income or spending." }
        require(amount.isFinite() && amount > 0.0) { "Enter an amount greater than zero." }
        require(runCatching { LocalDate.parse(date) }.isSuccess) { "Use a valid transaction date." }
        val root = Json.parseToJsonElement(rawJson).jsonObject
        val data = root["data"] as? JsonObject ?: error("Backup data is missing.")
        val accounts = data["accounts"] as? JsonArray ?: JsonArray(emptyList())
        val account = accounts.firstOrNull { it.jsonObject["id"]?.jsonPrimitive?.contentOrNull == accountId }?.jsonObject
            ?: error("Choose an account from this backup.")
        require(account["archived"]?.jsonPrimitive?.contentOrNull != "true") { "Archived accounts cannot receive new activity." }
        val currency = account["currency"]?.jsonPrimitive?.contentOrNull ?: "NGN"
        val current = data["transactions"] as? JsonArray ?: JsonArray(emptyList())
        var found = false
        val updated = JsonArray(current.map { element ->
            val row = element.jsonObject
            if (row["id"]?.jsonPrimitive?.contentOrNull == id) {
                found = true
                var next = JsonObject(row + mapOf(
                    "date" to JsonPrimitive(date),
                    "type" to JsonPrimitive(type),
                    "amount" to JsonPrimitive(amount),
                    "currency" to JsonPrimitive(currency),
                    "sourceAccountId" to JsonPrimitive(accountId)
                ))
                next = if (category.isBlank()) JsonObject(next - "category") else JsonObject(next + ("category" to JsonPrimitive(category.trim())))
                next = if (note.isBlank()) JsonObject(next - "note") else JsonObject(next + ("note" to JsonPrimitive(note.trim())))
                next
            } else element
        })
        require(found) { "Transaction could not be found." }
        return JsonObject(root + ("data" to JsonObject(data + ("transactions" to updated)))).toString()
    }

    fun deleteTransaction(rawJson: String, id: String): String {
        val root = Json.parseToJsonElement(rawJson).jsonObject
        val data = root["data"] as? JsonObject ?: error("Backup data is missing.")
        val current = data["transactions"] as? JsonArray ?: JsonArray(emptyList())
        val updated = JsonArray(current.filterNot { it.jsonObject["id"]?.jsonPrimitive?.contentOrNull == id })
        require(updated.size < current.size) { "Transaction could not be found." }
        return JsonObject(root + ("data" to JsonObject(data + ("transactions" to updated)))).toString()
    }

    fun importStatementRows(rawJson: String, accountId: String, rows: List<StatementRow>): StatementMutation {
        require(rows.isNotEmpty()) { "There are no statement rows to import." }
        val root = Json.parseToJsonElement(rawJson).jsonObject
        val data = root["data"] as? JsonObject ?: error("Backup data is missing.")
        val accounts = data["accounts"] as? JsonArray ?: JsonArray(emptyList())
        val account = accounts.firstOrNull { it.jsonObject["id"]?.jsonPrimitive?.contentOrNull == accountId }?.jsonObject
            ?: error("Choose an account from this backup.")
        require(account["archived"]?.jsonPrimitive?.contentOrNull != "true") { "Archived accounts cannot receive statement activity." }
        val currency = account["currency"]?.jsonPrimitive?.contentOrNull ?: "NGN"
        require(rows.all { it.currency.equals(currency, ignoreCase = true) }) {
            "Statement currency must match the selected account ($currency). Split mixed-currency statements before importing."
        }
        val current = data["transactions"] as? JsonArray ?: JsonArray(emptyList())
        fun fingerprint(row: JsonObject): String? {
            val source = row["sourceAccountId"]?.jsonPrimitive?.contentOrNull ?: return null
            val date = row["date"]?.jsonPrimitive?.contentOrNull ?: return null
            val type = row["type"]?.jsonPrimitive?.contentOrNull ?: return null
            val amount = row["amount"]?.jsonPrimitive?.contentOrNull?.toDoubleOrNull() ?: return null
            val ccy = row["currency"]?.jsonPrimitive?.contentOrNull ?: currency
            val note = row["note"]?.jsonPrimitive?.contentOrNull.orEmpty().trim()
            return listOf(source, date, type, amount.toBigDecimal().stripTrailingZeros().toPlainString(), ccy, note).joinToString("|")
        }
        val seen = current.mapNotNull { element -> runCatching { fingerprint(element.jsonObject) }.getOrNull() }.toMutableSet()
        val additions = mutableListOf<JsonObject>()
        var duplicates = 0
        rows.forEach { row ->
            require(row.amount.isFinite() && row.amount > 0.0) { "Statement contains an invalid amount." }
            require(row.type == "income" || row.type == "expense") { "Statement contains an unsupported transaction type." }
            val date = runCatching { LocalDate.parse(row.date).toString() }.getOrElse {
                error("Statement contains an invalid date: " + row.date)
            }
            val normalized = row.copy(date = date, currency = currency)
            val candidate = buildJsonObject {
                put("sourceAccountId", JsonPrimitive(accountId))
                put("date", JsonPrimitive(normalized.date))
                put("type", JsonPrimitive(normalized.type))
                put("amount", JsonPrimitive(normalized.amount))
                put("currency", JsonPrimitive(currency))
                put("note", JsonPrimitive(normalized.description.trim()))
            }
            val key = fingerprint(candidate)!!
            if (!seen.add(key)) {
                duplicates++
            } else {
                additions += buildJsonObject {
                    put("id", JsonPrimitive(UUID.randomUUID().toString()))
                    put("date", JsonPrimitive(normalized.date))
                    put("createdAt", JsonPrimitive(System.currentTimeMillis()))
                    put("type", JsonPrimitive(normalized.type))
                    put("amount", JsonPrimitive(normalized.amount))
                    put("currency", JsonPrimitive(currency))
                    put("sourceAccountId", JsonPrimitive(accountId))
                    put("status", JsonPrimitive("recorded"))
                    put("note", JsonPrimitive(normalized.description.trim()))
                    normalized.category?.takeIf { it.isNotBlank() }?.let { put("category", JsonPrimitive(it.trim())) }
                }
            }
        }
        val updatedData = JsonObject(data + ("transactions" to JsonArray(current + additions)))
        return StatementMutation(
            JsonObject(root + ("data" to updatedData)).toString(),
            StatementImportResult(additions.size, duplicates)
        )
    }

    fun appendAccount(rawJson: String, name: String, currency: String, openingBalance: Double): String {
        require(name.isNotBlank()) { "Give the account a name." }
        val normalizedCurrency = currency.trim().uppercase()
        require(normalizedCurrency.matches(Regex("[A-Z]{3}"))) { "Use a three-letter currency code." }
        require(openingBalance.isFinite()) { "Enter a valid opening balance." }
        val root = Json.parseToJsonElement(rawJson).jsonObject
        val data = root["data"] as? JsonObject ?: error("Backup data is missing.")
        val current = data["accounts"] as? JsonArray ?: JsonArray(emptyList())
        val account = buildJsonObject {
            put("id", JsonPrimitive(UUID.randomUUID().toString()))
            put("name", JsonPrimitive(name.trim()))
            put("currency", JsonPrimitive(normalizedCurrency))
            put("openingBalance", JsonPrimitive(openingBalance))
            put("archived", JsonPrimitive(false))
        }
        val updatedData = JsonObject(data + ("accounts" to JsonArray(current + account)))
        return JsonObject(root + ("data" to updatedData)).toString()
    }

    fun setAccountArchived(rawJson: String, accountId: String, archived: Boolean): String {
        val root = Json.parseToJsonElement(rawJson).jsonObject
        val data = root["data"] as? JsonObject ?: error("Backup data is missing.")
        val current = data["accounts"] as? JsonArray ?: JsonArray(emptyList())
        var found = false
        val updatedAccounts = JsonArray(current.map { element ->
            val row = element.jsonObject
            if (row["id"]?.jsonPrimitive?.contentOrNull == accountId) {
                found = true
                JsonObject(row + ("archived" to JsonPrimitive(archived)))
            } else element
        })
        require(found) { "Account could not be found." }
        val updatedData = JsonObject(data + ("accounts" to updatedAccounts))
        return JsonObject(root + ("data" to updatedData)).toString()
    }

    fun appendBudget(rawJson: String, category: String, month: String, amount: Double, currency: String): String {
        require(category.isNotBlank()) { "Choose a budget category." }
        require(runCatching { YearMonth.parse(month) }.isSuccess) { "Choose a valid budget month." }
        require(amount.isFinite() && amount > 0.0) { "Enter a budget limit greater than zero." }
        val normalizedCurrency = currency.trim().uppercase()
        require(normalizedCurrency.matches(Regex("[A-Z]{3}"))) { "Use a three-letter currency code." }
        val root = Json.parseToJsonElement(rawJson).jsonObject
        val data = root["data"] as? JsonObject ?: error("Backup data is missing.")
        val current = data["budgets"] as? JsonArray ?: JsonArray(emptyList())
        val duplicate = current.any { element ->
            val row = element.jsonObject
            row["month"]?.jsonPrimitive?.contentOrNull == month &&
                row["category"]?.jsonPrimitive?.contentOrNull.equals(category.trim(), ignoreCase = true) &&
                row["currency"]?.jsonPrimitive?.contentOrNull.equals(normalizedCurrency, ignoreCase = true)
        }
        require(!duplicate) { "A budget already exists for this category, month and currency." }
        val budget = buildJsonObject {
            put("id", JsonPrimitive(UUID.randomUUID().toString()))
            put("category", JsonPrimitive(category.trim()))
            put("month", JsonPrimitive(month))
            put("amount", JsonPrimitive(amount))
            put("currency", JsonPrimitive(normalizedCurrency))
        }
        return JsonObject(root + ("data" to JsonObject(data + ("budgets" to JsonArray(current + budget))))).toString()
    }

    fun appendGoal(rawJson: String, name: String, target: Double, currency: String, accountIds: List<String>): String {
        require(name.isNotBlank()) { "Give your goal a name." }
        require(target.isFinite() && target > 0.0) { "Enter a target greater than zero." }
        require(accountIds.isNotEmpty()) { "Choose at least one account for this goal." }
        val root = Json.parseToJsonElement(rawJson).jsonObject
        val data = root["data"] as? JsonObject ?: error("Backup data is missing.")
        val accounts = data["accounts"] as? JsonArray ?: JsonArray(emptyList())
        val validIds = accounts.mapNotNull { it.jsonObject["id"]?.jsonPrimitive?.contentOrNull }.toSet()
        require(accountIds.all { it in validIds }) { "One of the selected accounts is no longer available." }
        val goal = buildJsonObject {
            put("id", JsonPrimitive(UUID.randomUUID().toString()))
            put("name", JsonPrimitive(name.trim()))
            put("target", JsonPrimitive(target))
            put("currency", JsonPrimitive(currency))
            put("accountIds", JsonArray(accountIds.distinct().map { JsonPrimitive(it) }))
            put("status", JsonPrimitive("active"))
        }
        val current = data["goals"] as? JsonArray ?: JsonArray(emptyList())
        val updatedData = JsonObject(data + ("goals" to JsonArray(current + goal)))
        return JsonObject(root + ("data" to updatedData)).toString()
    }
}
