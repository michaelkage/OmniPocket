package com.dadpay.data

import android.content.Context
import java.io.File
import java.io.FileOutputStream
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.UUID
import java.time.LocalDate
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

    fun appendGoal(rawJson: String, name: String, target: Double, currency: String, accountIds: List<String>) =
        NativeWealthJsonMutations.appendGoal(rawJson, name, target, currency, accountIds)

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
    fun clearBackup() {
        if (backupFile.exists() && !backupFile.delete()) error("Could not delete the local backup.")
    }
}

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
