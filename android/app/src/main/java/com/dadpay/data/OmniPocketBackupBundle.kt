package com.dadpay.data

import java.time.Instant
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put

/** Builds the same decrypted payload shape consumed by the web Drive backup. */
object OmniPocketBackupBundle {
    fun create(financeBackupJson: String, nativePreferences: JsonObject, createdAt: String = Instant.now().toString()): String {
        val root = Json.parseToJsonElement(financeBackupJson).jsonObject
        val sourceData = root["data"] as? JsonObject ?: error("The current financial backup is invalid.")
        val portableData = sourceData.toMutableMap()
        if (portableData["recurringPayments"] == null && portableData["recurringTransactions"] != null) {
            val rows = portableData.getValue("recurringTransactions") as? kotlinx.serialization.json.JsonArray
                ?: kotlinx.serialization.json.JsonArray(emptyList())
            portableData["recurringPayments"] = kotlinx.serialization.json.JsonArray(rows.mapNotNull { element ->
                val row = element as? JsonObject ?: return@mapNotNull null
                val mapped = row.toMutableMap()
                mapped["name"] = row["title"] ?: row["name"] ?: kotlinx.serialization.json.JsonPrimitive("Scheduled item")
                mapped["nextDate"] = row["nextDueDate"] ?: row["nextDate"] ?: row["startDate"] ?: kotlinx.serialization.json.JsonPrimitive("")
                JsonObject(mapped)
            })
        }
        val budgets = portableData["budgets"] as? kotlinx.serialization.json.JsonArray
        if (budgets != null) {
            portableData["budgets"] = kotlinx.serialization.json.JsonArray(budgets.mapNotNull { element ->
                val row = element as? JsonObject ?: return@mapNotNull null
                JsonObject(row + ("period" to (row["period"] ?: kotlinx.serialization.json.JsonPrimitive("monthly"))))
            })
        }
        listOf("accounts", "transactions", "goals", "recurringPayments", "budgets", "snapshots", "deletedExternalTransactions").forEach { key ->
            if (portableData[key] == null) portableData[key] = kotlinx.serialization.json.JsonArray(emptyList())
        }
        val combinedData = JsonObject(portableData + ("native" to nativePreferences))
        return buildJsonObject {
            put("format", "omnipocket.drive-backup")
            put("version", 1)
            put("createdAt", createdAt)
            put("data", combinedData)
        }.toString()
    }

    fun toNativeLedgerBackup(decryptedEnvelopeJson: String): String {
        val root = Json.parseToJsonElement(decryptedEnvelopeJson).jsonObject
        require(root["format"]?.toString()?.trim('"') == "omnipocket.drive-backup") {
            "This is not a compatible OmniPocket cloud backup."
        }
        val data = root["data"] as? JsonObject ?: error("Backup data is missing.")
        val nativeCompatible = data.toMutableMap()
        if (nativeCompatible["recurringTransactions"] == null && nativeCompatible["recurringPayments"] != null) {
            val rows = nativeCompatible.getValue("recurringPayments") as? kotlinx.serialization.json.JsonArray
                ?: kotlinx.serialization.json.JsonArray(emptyList())
            nativeCompatible["recurringTransactions"] = kotlinx.serialization.json.JsonArray(rows.mapNotNull { element ->
                val row = element as? JsonObject ?: return@mapNotNull null
                val mapped = row.toMutableMap()
                mapped["title"] = row["title"] ?: row["name"] ?: kotlinx.serialization.json.JsonPrimitive("Scheduled item")
                mapped["startDate"] = row["startDate"] ?: row["nextDate"] ?: row["nextDueDate"] ?: kotlinx.serialization.json.JsonPrimitive("")
                mapped["nextDueDate"] = row["nextDueDate"] ?: row["nextDate"] ?: row["startDate"] ?: kotlinx.serialization.json.JsonPrimitive("")
                JsonObject(mapped)
            })
        }
        val ledgerData = JsonObject(nativeCompatible - "native" - "recurringPayments")
        require(ledgerData["settings"] is JsonObject && ledgerData["accounts"] != null && ledgerData["transactions"] != null) {
            "Backup is missing core financial data."
        }
        return buildJsonObject {
            put("format", "omnipocket-backup")
            put("version", 2)
            put("exportedAt", root["createdAt"]?.toString()?.trim('"') ?: Instant.now().toString())
            put("data", ledgerData)
        }.toString()
    }

    fun nativePreferences(decryptedEnvelopeJson: String): JsonObject? {
        val root = Json.parseToJsonElement(decryptedEnvelopeJson).jsonObject
        return (root["data"] as? JsonObject)?.get("native") as? JsonObject
    }
}
