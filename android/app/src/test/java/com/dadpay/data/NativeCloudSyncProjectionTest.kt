package com.dadpay.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive

class NativeCloudSyncProjectionTest {
    private fun backup(data: String) = """{"format":"omnipocket-backup","version":2,"data":$data}"""

    @Test
    fun recurringSchedulesUseTheWebEntityAndRoundTripToNativeFields() {
        val local = backup("""{"settings":{"baseCurrency":"NGN"},"accounts":[],"transactions":[],"recurringTransactions":[{"id":"r-1","title":"Rent","nextDueDate":"2027-01-01","startDate":"2026-01-01","amount":1000}]}""")
        val projected = NativeCloudSyncProjection.snapshot(local)
        val rows = projected["recurringPayments"]!!.jsonArray
        assertEquals("Rent", rows.single().jsonObject["name"]!!.jsonPrimitive.content)
        val change = NativeCloudSyncProjection.diff(NativeCloudSyncProjection.empty(), projected).single { it.entityType == "recurring_payments" }
        assertEquals("r-1", change.entityId)
        val remote = NativeCloudSyncProjection.apply(
            backup("""{"settings":{"baseCurrency":"NGN"},"accounts":[],"transactions":[],"recurringTransactions":[]}"""),
            NativeCloudSyncTransport.Change("event", 1, change.entityType, change.entityId, 1, "upsert", null, "device"),
            change.payload
        )
        val nativeRow = Json.parseToJsonElement(remote).jsonObject["data"]!!.jsonObject["recurringTransactions"]!!.jsonArray.single().jsonObject
        assertEquals("Rent", nativeRow["title"]!!.jsonPrimitive.content)
        assertEquals("2027-01-01", nativeRow["nextDueDate"]!!.jsonPrimitive.content)
    }

    @Test
    fun projectionStripsCredentialsAndComputedBalancesButPreservesFinancialFields() {
        val local = backup("""{"settings":{"baseCurrency":"NGN","integrations":{"secret":"x"},"apiKey":"bad"},"accounts":[{"id":"a","name":"Main","balance":500,"connection":{"token":"private"},"openingBalance":100}],"transactions":[{"id":"t","amount":25,"note":"groceries","authorization":"private"}]}""")
        val projected = NativeCloudSyncProjection.snapshot(local)
        val account = projected["accounts"]!!.jsonArray.single().jsonObject
        assertFalse(account.containsKey("balance"))
        assertFalse(account.containsKey("connection"))
        assertEquals("100", account["openingBalance"]!!.jsonPrimitive.content)
        val tx = projected["transactions"]!!.jsonArray.single().jsonObject
        assertFalse(tx.containsKey("authorization"))
        assertEquals("groceries", tx["note"]!!.jsonPrimitive.content)
        assertFalse(projected["settings"]!!.toString().contains("secret"))
        assertFalse(projected["settings"]!!.toString().contains("integrations"))
    }

    @Test
    fun deletedExternalTransactionUsesTheSameCompositeIdAsWeb() {
        val local = backup("""{"settings":{},"accounts":[],"transactions":[],"deletedExternalTransactions":[{"provider":"bank","providerAccountId":"acct","providerTransactionId":"tx-9"}]}""")
        val projected = NativeCloudSyncProjection.snapshot(local)
        val event = NativeCloudSyncProjection.diff(NativeCloudSyncProjection.empty(), projected).single()
        assertEquals("deleted_external_transactions", event.entityType)
        assertEquals("""["bank","acct","tx-9"]""", event.entityId)
    }

    @Test
    fun accountRemoteUpdatePreservesLocalConnectionObject() {
        val local = backup("""{"settings":{},"accounts":[{"id":"a","name":"Old","connection":{"id":"local-bank-link"}}],"transactions":[]}""")
        val remote = Json.parseToJsonElement("""{"id":"a","name":"Updated"}""")
        val result = NativeCloudSyncProjection.apply(
            local,
            NativeCloudSyncTransport.Change("event", 2, "accounts", "a", 1, "upsert", null, "other-device"),
            remote
        )
        val row = Json.parseToJsonElement(result).jsonObject["data"]!!.jsonObject["accounts"]!!.jsonArray.single().jsonObject
        assertEquals("Updated", row["name"]!!.jsonPrimitive.content)
        assertEquals("local-bank-link", row["connection"]!!.jsonObject["id"]!!.jsonPrimitive.content)
    }
}
