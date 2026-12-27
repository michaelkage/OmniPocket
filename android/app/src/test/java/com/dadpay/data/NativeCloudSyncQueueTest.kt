package com.dadpay.data

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class NativeCloudSyncQueueTest {
    private lateinit var database: OmniPocketDatabase
    private lateinit var queue: NativeCloudSyncQueue
    private val userId = "user-1"
    private val key = NativeCloudSyncCrypto.deriveKey("correct horse battery staple", ByteArray(16) { it.toByte() })

    @Before
    fun createDatabase() {
        database = Room.inMemoryDatabaseBuilder(
            ApplicationProvider.getApplicationContext<Context>(),
            OmniPocketDatabase::class.java
        ).allowMainThreadQueries().build()
        queue = NativeCloudSyncQueue(database)
    }

    @After
    fun closeDatabase() {
        database.close()
        key.fill(0)
    }

    @Test
    fun queuesEncryptedEventsWithMonotonicPerRecordRevisions() = runBlocking {
        val device = queue.deviceId()
        assertEquals(device, queue.deviceId())

        val first = queue.enqueue(
            userId, device, "transactions", "tx-1", "upsert",
            """{"id":"tx-1","amount":4200}""", key
        )
        val second = queue.enqueue(userId, device, "transactions", "tx-1", "delete", null, key)

        assertEquals(1L, first.revision)
        assertEquals(2L, second.revision)
        assertFalse(first.encryptedPayloadJson.contains("4200"))
        assertEquals(
            """{"id":"tx-1","amount":4200}""",
            NativeCloudSyncCrypto.decrypt(
                first.encryptedPayloadJson, key,
                NativeCloudSyncCrypto.aad(userId, "transactions", "tx-1", 1L, "upsert")
            )
        )
        assertEquals(
            "null",
            NativeCloudSyncCrypto.decrypt(
                second.encryptedPayloadJson, key,
                NativeCloudSyncCrypto.aad(userId, "transactions", "tx-1", 2L, "delete")
            )
        )
        assertEquals(2, queue.pendingCount())
        assertEquals(2, queue.pendingForEntity("transactions", "tx-1").size)
    }

    @Test
    fun pendingFailuresAreRetainedAndAcknowledgementDoesNotSkipPullCursor() = runBlocking {
        val event = queue.enqueue(
            userId, queue.deviceId(), "accounts", "account-1", "upsert",
            """{"id":"account-1","name":"Cash"}""", key
        )
        queue.markFailed(event.id, "Network unavailable")
        val failed = queue.pending().single()
        assertEquals(1, failed.attempts)
        assertEquals("Network unavailable", failed.lastError)
        queue.acknowledge(event.id)
        assertEquals(0, queue.pendingCount())
        assertEquals(0L, queue.cursor())
    }

    @Test
    fun cursorAndRemoteRevisionOnlyMoveForward() = runBlocking {
        queue.advanceCursor(18)
        queue.advanceCursor(11)
        assertEquals(18L, queue.cursor())

        queue.recordRemoteRevision("goals", "goal-1", 4)
        queue.recordRemoteRevision("goals", "goal-1", 2)
        assertEquals(4L, queue.revision("goals", "goal-1"))
    }

    @Test
    fun rejectsUnsupportedTypesAndInvalidOperations() = runBlocking {
        val device = queue.deviceId()
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking { queue.enqueue(userId, device, "bankCredentials", "secret-1", "upsert", "{}", key) }
        }
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking { queue.enqueue(userId, device, "transactions", "tx-1", "execute", "{}", key) }
        }
        Unit
    }
}
