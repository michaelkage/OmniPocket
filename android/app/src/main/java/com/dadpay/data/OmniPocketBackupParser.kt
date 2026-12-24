package com.dadpay.data

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.contentOrNull

data class OmniPocketBackupPreview(
    val version: Int,
    val exportedAt: String?,
    val baseCurrency: String,
    val accountNames: List<String>,
    val transactionCount: Int,
    val goalCount: Int,
    val currencies: List<String>
)

/**
 * Read-only parser for OmniPocket's documented JSON backup envelope.
 * This deliberately previews first; it never overwrites local financial data.
 */
object OmniPocketBackupParser {
    fun parse(raw: String): OmniPocketBackupPreview {
        val root = Json.parseToJsonElement(raw).jsonObject
        require(root["format"]?.jsonPrimitive?.contentOrNull == "omnipocket-backup") {
            "This file is not an OmniPocket backup."
        }
        val data = root["data"]?.jsonObject
            ?: throw IllegalArgumentException("Backup data is missing.")
        val settings = data["settings"]?.jsonObject
        val accounts = data["accounts"] as? JsonArray ?: JsonArray(emptyList())
        val transactions = data["transactions"] as? JsonArray ?: JsonArray(emptyList())
        val goals = data["goals"] as? JsonArray ?: JsonArray(emptyList())

        val names = accounts.mapNotNull { row ->
            row.jsonObject["name"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
        }
        val currencies = accounts.mapNotNull { row ->
            row.jsonObject["currency"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
        }.distinct().sorted()

        return OmniPocketBackupPreview(
            version = root["version"]?.jsonPrimitive?.contentOrNull?.toIntOrNull() ?: 1,
            exportedAt = root["exportedAt"]?.jsonPrimitive?.contentOrNull,
            baseCurrency = settings?.get("baseCurrency")?.jsonPrimitive?.contentOrNull ?: "Unknown",
            accountNames = names,
            transactionCount = transactions.size,
            goalCount = goals.size,
            currencies = currencies
        )
    }
}
