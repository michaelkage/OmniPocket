package com.dadpay.data

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.jsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class OmniPocketRoomImporterDatabaseTest {
    private lateinit var database: OmniPocketDatabase

    @Before
    fun createDatabase() {
        database = Room.inMemoryDatabaseBuilder(
            ApplicationProvider.getApplicationContext<Context>(),
            OmniPocketDatabase::class.java
        ).allowMainThreadQueries().build()
    }

    @After
    fun closeDatabase() {
        database.close()
    }

    @Test
    fun replacementPreservesOutboxAndUnrelatedMetadata() = runBlocking {
        database.outbox().upsert(OutboxRecord("pending-1", "{}", "pending", 123L))
        database.metadata().put(MetadataRecord("bank.sync.cursor", "\"cursor-7\""))

        OmniPocketRoomImporter(database).replaceFromBackup(fixture)

        assertEquals("cash", database.accounts().getAll().single().id)
        assertEquals("tx-1", database.transactions().page(10, 0).single().id)
        assertEquals("goal-1", database.goals().getAll().single().id)
        assertEquals("budget-1", database.budgets().getAll().single().id)
        assertEquals("rec-1", database.recurringTransactions().getAll().single().id)
        assertEquals("2026-12-01", database.recurringTransactions().getAll().single().nextDueDate)
        assertEquals("snap-1", database.snapshots().latest(10).single().id)
        assertEquals("pending-1", database.outbox().byStatus("pending").single().id)
        assertEquals("\"cursor-7\"", database.metadata().get("bank.sync.cursor")?.valueJson)
        assertEquals("\"NGN\"", database.metadata().get("backup.settings")?.valueJson
            ?.let { kotlinx.serialization.json.Json.parseToJsonElement(it).jsonObject["baseCurrency"]?.toString() })
    }

    @Test
    fun failedReplacementRollsBackDeletedRowsAndKeepsOutbox() = runBlocking {
        val importer = OmniPocketRoomImporter(database)
        importer.replaceFromBackup(fixture)
        database.outbox().upsert(OutboxRecord("pending-1", "{}", "pending", 123L))

        // Force an SQL failure after the importer has deleted the old rows and
        // started inserting the replacement. Room must roll the whole operation back.
        database.openHelper.writableDatabase.execSQL(
            "CREATE TRIGGER reject_transaction_insert BEFORE INSERT ON transactions " +
                "BEGIN SELECT RAISE(ABORT, 'forced importer failure'); END"
        )

        val failure = runCatching {
            importer.replaceFromBackup(fixture.replace("Cash", "Updated Cash"))
        }.exceptionOrNull()

        assertTrue("Expected the trigger to abort the replacement", failure != null)
        assertEquals("cash", database.accounts().getAll().single().id)
        assertTrue(database.accounts().getAll().single().payloadJson.contains("\"name\":\"Cash\""))
        assertEquals("tx-1", database.transactions().page(10, 0).single().id)
        assertEquals("pending-1", database.outbox().byStatus("pending").single().id)
    }

    private val fixture = """
        {
          "format":"omnipocket-backup","version":2,
          "data":{
            "settings":{"baseCurrency":"NGN"},
            "accounts":[{"id":"cash","name":"Cash","currency":"NGN","openingBalance":1000,"archived":false}],
            "transactions":[{"id":"tx-1","date":"2026-12-24","type":"expense","amount":1200,"currency":"NGN","sourceAccountId":"cash"}],
            "goals":[{"id":"goal-1","name":"Emergency fund","target":50000,"currency":"NGN","accountIds":["cash"]}],
            "budgets":[{"id":"budget-1","category":"Food","month":"2026-12","amount":10000,"currency":"NGN"}],
            "recurringTransactions":[{"id":"rec-1","title":"Rent","type":"expense","amount":75000,"accountId":"cash","startDate":"2026-12-01","nextDueDate":"2026-12-01","cadence":"monthly","active":true}],
            "snapshots":[{"id":"snap-1","date":"2026-12-20","baseCurrency":"NGN","value":100000}]
          }
        }
    """.trimIndent()
}
