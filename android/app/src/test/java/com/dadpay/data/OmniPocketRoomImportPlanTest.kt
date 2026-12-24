package com.dadpay.data

import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OmniPocketRoomImportPlanTest {
    @Test
    fun mapsAllBackupCollectionsAndPreservesOriginalPayloads() {
        val plan = OmniPocketRoomImportPlan.from(fixture)
        assertEquals("cash", plan.accounts.single().id)
        assertFalse(plan.accounts.single().archived)
        assertEquals("2026-12-24", plan.transactions.single().date)
        assertEquals("cash", plan.transactions.single().sourceAccountId)
        assertEquals("Rent", plan.recurring.single().payloadJson.let {
            kotlinx.serialization.json.Json.parseToJsonElement(it).jsonObject["title"]!!.jsonPrimitive.content
        })
        assertEquals("2026-12-01", plan.recurring.single().nextDueDate)
        assertTrue(plan.recurring.single().active)
        assertEquals("2026-12", plan.budgets.single().month)
        assertEquals("2026-12-20", plan.snapshots.single().date)
        assertEquals("\"keep-me\"", kotlinx.serialization.json.Json.parseToJsonElement(plan.settingsJson)
            .jsonObject["marker"]!!.toString())
        assertTrue(plan.transactions.single().payloadJson.contains("\"futureField\":\"preserve\""))
        assertEquals("2", plan.backupVersion)
    }

    @Test
    fun rejectsDuplicatePrimaryKeysBeforeDatabaseMutation() {
        val duplicate = fixture.replace(
            "\"transactions\":[{\"id\":\"tx-1\"",
            "\"transactions\":[{\"id\":\"tx-1\""
        ).replace(
            "\"transactions\":[{\"id\":\"tx-1\",\"date\":\"2026-12-24\",\"type\":\"expense\",\"amount\":1200,\"currency\":\"NGN\",\"sourceAccountId\":\"cash\",\"futureField\":\"preserve\"}]",
            "\"transactions\":[{\"id\":\"tx-1\",\"date\":\"2026-12-24\",\"type\":\"expense\",\"amount\":1200,\"currency\":\"NGN\",\"sourceAccountId\":\"cash\"},{\"id\":\"tx-1\",\"date\":\"2026-12-23\",\"type\":\"income\",\"amount\":100,\"currency\":\"NGN\",\"sourceAccountId\":\"cash\"}]"
        )
        val error = runCatching { OmniPocketRoomImportPlan.from(duplicate) }.exceptionOrNull()
        assertTrue(error is IllegalArgumentException)
        assertTrue(error?.message.orEmpty().contains("duplicate transaction"))
    }

    @Test
    fun rejectsInvalidBackupEnvelope() {
        val error = runCatching { OmniPocketRoomImportPlan.from("{}") }.exceptionOrNull()
        assertTrue(error is IllegalArgumentException)
    }

    private val fixture = """
        {
          "format":"omnipocket-backup","version":2,
          "data":{
            "settings":{"baseCurrency":"NGN","marker":"keep-me"},
            "accounts":[{"id":"cash","name":"Cash","currency":"NGN","openingBalance":1000,"archived":false}],
            "transactions":[{"id":"tx-1","date":"2026-12-24","type":"expense","amount":1200,"currency":"NGN","sourceAccountId":"cash","futureField":"preserve"}],
            "goals":[{"id":"goal-1","name":"Buffer","target":50000}],
            "budgets":[{"id":"budget-1","category":"Food","month":"2026-12","amount":10000}],
            "recurringTransactions":[{"id":"rec-1","title":"Rent","startDate":"2026-12-01","nextDueDate":"2026-12-01","active":true}],
            "snapshots":[{"id":"snap-1","date":"2026-12-20","baseCurrency":"NGN","value":1000}]
          }
        }
    """.trimIndent()
}
