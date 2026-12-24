package com.dadpay.data

import androidx.room.withTransaction
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * Converts a validated backup into a complete Room replacement.
 *
 * Mapping is prepared before opening the transaction. The transaction then
 * replaces only backup-owned tables; the bank-sync outbox is deliberately
 * retained because it is independent durable work.
 */
internal data class OmniPocketRoomImportPlan(
    val accounts: List<AccountRecord>,
    val transactions: List<TransactionRecord>,
    val goals: List<GoalRecord>,
    val budgets: List<BudgetRecord>,
    val recurring: List<RecurringTransactionRecord>,
    val snapshots: List<SnapshotRecord>,
    val settingsJson: String,
    val backupVersion: String
) {
    companion object {
        fun from(rawJson: String): OmniPocketRoomImportPlan {
            // Reuse the app's strict envelope and ledger validation before mapping.
            OmniPocketBackupParser.parse(rawJson)
            val root = Json.parseToJsonElement(rawJson).jsonObject
            val data = root["data"] as? JsonObject ?: error("Backup data is missing.")

            fun rows(key: String): List<JsonObject> =
                (data[key] as? JsonArray)?.map { it.jsonObject } ?: emptyList()

            fun JsonObject.string(key: String): String? =
                this[key]?.let { runCatching { it.jsonPrimitive.contentOrNull }.getOrNull() }

            fun JsonObject.requiredId(kind: String, index: Int): String =
                string("id")?.takeIf { it.isNotBlank() } ?: "$kind-$index"

            fun ensureUnique(kind: String, ids: List<String>) {
                require(ids.size == ids.toSet().size) { "Backup contains duplicate $kind IDs." }
            }

            val accountRows = rows("accounts")
            val transactionRows = rows("transactions")
            val goalRows = rows("goals")
            val budgetRows = rows("budgets")
            val recurringRows = rows("recurringTransactions")
            val snapshotRows = rows("snapshots")

            val accounts = accountRows.mapIndexed { index, row ->
                AccountRecord(
                    id = row.requiredId("account", index),
                    payloadJson = row.toString(),
                    archived = row["archived"]?.let { runCatching { it.jsonPrimitive.booleanOrNull }.getOrNull() } ?: false
                )
            }
            val transactions = transactionRows.mapIndexed { index, row ->
                TransactionRecord(
                    id = row.requiredId("transaction", index),
                    payloadJson = row.toString(),
                    date = row.string("date") ?: "0000-00-00",
                    sourceAccountId = row.string("sourceAccountId"),
                    type = row.string("type") ?: ""
                )
            }
            val goals = goalRows.mapIndexed { index, row ->
                GoalRecord(row.requiredId("goal", index), row.toString())
            }
            val budgets = budgetRows.mapIndexed { index, row ->
                BudgetRecord(
                    id = row.requiredId("budget", index),
                    payloadJson = row.toString(),
                    month = row.string("month") ?: "",
                    category = row.string("category") ?: ""
                )
            }
            val recurring = recurringRows.mapIndexed { index, row ->
                RecurringTransactionRecord(
                    id = row.requiredId("recurring", index),
                    payloadJson = row.toString(),
                    nextDueDate = row.string("nextDueDate") ?: row.string("startDate") ?: "9999-12-31",
                    active = row["active"]?.let { runCatching { it.jsonPrimitive.booleanOrNull }.getOrNull() } ?: true
                )
            }
            val snapshots = snapshotRows.mapIndexed { index, row ->
                val date = row.string("date") ?: ""
                val currency = row.string("baseCurrency") ?: ""
                SnapshotRecord(
                    id = row.requiredId("snapshot", index).ifBlank { "$date-$currency" },
                    payloadJson = row.toString(),
                    date = date,
                    baseCurrency = currency
                )
            }

            ensureUnique("account", accounts.map { it.id })
            ensureUnique("transaction", transactions.map { it.id })
            ensureUnique("goal", goals.map { it.id })
            ensureUnique("budget", budgets.map { it.id })
            ensureUnique("recurring item", recurring.map { it.id })
            ensureUnique("snapshot", snapshots.map { it.id })

            return OmniPocketRoomImportPlan(
                accounts = accounts,
                transactions = transactions,
                goals = goals,
                budgets = budgets,
                recurring = recurring,
                snapshots = snapshots,
                settingsJson = (data["settings"] as? JsonObject)?.toString() ?: "{}",
                backupVersion = root["version"]?.jsonPrimitive?.contentOrNull ?: "1"
            )
        }
    }
}

internal class OmniPocketRoomImporter(private val database: OmniPocketDatabase) {
    suspend fun replaceFromBackup(rawJson: String) {
        // Parsing, validation and duplicate checks happen before touching stored data.
        val plan = OmniPocketRoomImportPlan.from(rawJson)
        database.withTransaction {
            database.accounts().deleteAll()
            database.transactions().deleteAll()
            database.goals().deleteAll()
            database.budgets().deleteAll()
            database.recurringTransactions().deleteAll()
            database.snapshots().deleteAll()

            database.accounts().upsertAll(plan.accounts)
            database.transactions().upsertAll(plan.transactions)
            database.goals().upsertAll(plan.goals)
            database.budgets().upsertAll(plan.budgets)
            database.recurringTransactions().upsertAll(plan.recurring)
            database.snapshots().upsertAll(plan.snapshots)
            database.metadata().put(MetadataRecord("backup.settings", plan.settingsJson))
            database.metadata().put(MetadataRecord("backup.version", plan.backupVersion))
        }
    }
}
