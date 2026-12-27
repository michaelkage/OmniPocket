package com.dadpay.data

import androidx.room.withTransaction
import java.util.Base64
import java.util.UUID
import kotlinx.serialization.json.Json

/**
 * Durable, encrypted local outbox for ledger sync events.
 *
 * Queue records contain only v2 encrypted payload envelopes. Revision counters,
 * device identity and the server sequence cursor are persisted in Room metadata.
 * This class deliberately does not send events or apply remote state; those
 * operations belong to the sync coordinator and must retain conflict safeguards.
 */
class NativeCloudSyncQueue(private val database: OmniPocketDatabase) {
    suspend fun deviceId(): String = database.withTransaction {
        val existing = database.metadata().get(DEVICE_ID_KEY)?.valueJson
        if (!existing.isNullOrBlank()) return@withTransaction existing
        val created = UUID.randomUUID().toString()
        database.metadata().put(MetadataRecord(DEVICE_ID_KEY, created))
        created
    }

    suspend fun enqueue(
        userId: String,
        deviceId: String,
        entityType: String,
        entityId: String,
        operation: String,
        payloadJson: String?,
        key: ByteArray
    ): CloudSyncPendingEventRecord {
        require(userId.isNotBlank()) { "Sign in before queueing Cloud Sync changes." }
        require(deviceId.isNotBlank()) { "This device has no Cloud Sync identity." }
        require(entityType in SYNC_ENTITY_TYPES) { "This record type is not supported by Cloud Sync." }
        require(entityId.isNotBlank()) { "A synchronized record must have an ID." }
        require(operation == "upsert" || operation == "delete") { "Unsupported Cloud Sync operation." }
        val plaintext = payloadJson ?: "null"
        Json.parseToJsonElement(plaintext)
        val eventId = UUID.randomUUID().toString()
        return database.withTransaction {
            val revisionKey = revisionKey(entityType, entityId)
            val previous = database.metadata().get(revisionKey)?.valueJson?.toLongOrNull() ?: 0L
            val revision = previous + 1L
            val envelope = if (operation == "upsert") {
                val aad = NativeCloudSyncCrypto.aad(userId, entityType, entityId, revision, operation)
                NativeCloudSyncCrypto.encrypt(plaintext, key, aad).json().toString()
            } else null
            val record = CloudSyncPendingEventRecord(
                id = eventId,
                deviceId = deviceId,
                entityType = entityType,
                entityId = entityId,
                revision = revision,
                operation = operation,
                encryptedPayloadJson = envelope,
                createdAt = System.currentTimeMillis()
            )
            database.cloudSyncPendingEvents().insert(record)
            database.metadata().put(MetadataRecord(revisionKey, revision.toString()))
            record
        }
    }

    suspend fun pending(limit: Int = 100): List<CloudSyncPendingEventRecord> =
        database.cloudSyncPendingEvents().pending(limit.coerceIn(1, 500))

    suspend fun pendingCount(): Int = database.cloudSyncPendingEvents().count()

    suspend fun markFailed(id: String, message: String) {
        database.cloudSyncPendingEvents().recordFailure(id, message.take(500))
    }

    suspend fun acknowledge(id: String) {
        // Do not advance the global cursor here: an earlier remote event may still
        // need to be pulled. Cursor movement happens only after ordered pull/apply.
        database.cloudSyncPendingEvents().delete(id)
    }

    suspend fun cursor(): Long =
        database.metadata().get(CURSOR_KEY)?.valueJson?.toLongOrNull()?.coerceAtLeast(0L) ?: 0L

    suspend fun advanceCursor(sequence: Long) {
        require(sequence >= 0L) { "Cloud Sync cursor cannot be negative." }
        database.withTransaction {
            val current = database.metadata().get(CURSOR_KEY)?.valueJson?.toLongOrNull() ?: 0L
            if (sequence > current) database.metadata().put(MetadataRecord(CURSOR_KEY, sequence.toString()))
        }
    }

    suspend fun revision(entityType: String, entityId: String): Long =
        database.metadata().get(revisionKey(entityType, entityId))?.valueJson?.toLongOrNull() ?: 0L

    suspend fun recordRemoteRevision(entityType: String, entityId: String, revision: Long) {
        require(entityType in SYNC_ENTITY_TYPES && entityId.isNotBlank() && revision >= 0L)
        database.withTransaction {
            val key = revisionKey(entityType, entityId)
            val current = database.metadata().get(key)?.valueJson?.toLongOrNull() ?: 0L
            if (revision > current) database.metadata().put(MetadataRecord(key, revision.toString()))
        }
    }

    suspend fun pendingForEntity(entityType: String, entityId: String): List<CloudSyncPendingEventRecord> =
        database.cloudSyncPendingEvents().forEntity(entityType, entityId)

    private fun revisionKey(entityType: String, entityId: String): String {
        val encoded = Base64.getUrlEncoder().withoutPadding()
            .encodeToString("$entityType\u0000$entityId".toByteArray(Charsets.UTF_8))
        return REVISION_PREFIX + encoded
    }

    private companion object {
        const val DEVICE_ID_KEY = "cloud.sync.device_id"
        const val CURSOR_KEY = "cloud.sync.cursor"
        const val REVISION_PREFIX = "cloud.sync.revision."
        val SYNC_ENTITY_TYPES = setOf(
            "accounts", "transactions", "goals", "recurring_payments",
            "budgets", "snapshots", "deleted_external_transactions", "settings"
        )
    }
}
