package com.dadpay.data

import androidx.room.withTransaction
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Native implementation of the web Cloud Sync event protocol.
 *
 * The JSON recovery ledger remains authoritative. Room stores only the encrypted
 * outbox, cursor, revisions and an encrypted baseline. Remote application uses
 * the repository's compensating file/Room restore path.
 */
class NativeCloudSyncCoordinator(
    private val database: OmniPocketDatabase,
    private val transport: NativeCloudSyncTransport,
    private val queue: NativeCloudSyncQueue = NativeCloudSyncQueue(database)
) {
    data class Status(
        val active: Boolean,
        val paused: Boolean,
        val message: String,
        val pending: Int,
        val conflict: String? = null
    )

    private var session: NativeCloudSyncTransport.Session? = null
    private var key: ByteArray? = null
    private var status = Status(false, false, "Cloud Sync is locked.", 0)

    @Synchronized
    fun status(): Status = status

    suspend fun unlock(
        authenticatedSession: NativeCloudSyncTransport.Session,
        passphrase: String,
        currentBackup: String?,
        applyBackup: suspend (String) -> Unit
    ): Status {
        pause()
        require(passphrase.length >= 12) { "Choose a sync passphrase with at least 12 characters." }
        val permanent = transport.verifyPermanentUser(authenticatedSession)
        val derived = NativeCloudSyncCrypto.deriveKey(passphrase, transport.getOrCreateSalt(permanent))
        session = permanent
        key = derived
        return try {
            val raw = currentBackup
            val local = raw?.let(NativeCloudSyncProjection::snapshot) ?: NativeCloudSyncProjection.empty()
            val cloudFirstPage = transport.readChanges(permanent, 0L, 1)
            val baseline = readBaseline(permanent.userId, derived)
            if (baseline != null) {
                status = Status(true, false, "Encrypted sync unlocked.", queue.pendingCount())
                captureLocalChanges(raw, applyBackup)
                synchronize(raw, applyBackup)
            } else {
                val localHasData = NativeCloudSyncProjection.hasFinancialData(local)
                val cloudHasData = cloudFirstPage.isNotEmpty()
                if (localHasData && cloudHasData) {
                    clearKey()
                    session = null
                    status = Status(false, true, "Initial sync paused: both this device and the cloud contain data. Neither copy was changed.", queue.pendingCount(), "initial")
                    return status
                }
                if (cloudHasData) {
                    writeBaseline(permanent.userId, derived, NativeCloudSyncProjection.empty())
                    synchronize(raw, applyBackup)
                } else {
                    writeBaseline(permanent.userId, derived, NativeCloudSyncProjection.empty())
                    captureLocalChanges(raw, applyBackup)
                    pushPending()
                }
                status = Status(true, false, "Encrypted Cloud Sync is unlocked.", queue.pendingCount())
            }
            status
        } catch (error: Throwable) {
            clearKey()
            session = null
            status = Status(false, true, error.message ?: "Could not unlock Cloud Sync.", queue.pendingCount())
            status
        }
    }

    suspend fun onLocalLedgerChanged(rawBackup: String, applyBackup: suspend (String) -> Unit): Status {
        if (key == null || session == null || status.paused) return status
        return runCatching {
            captureLocalChanges(rawBackup, applyBackup)
            synchronize(rawBackup, applyBackup)
            status.copy(pending = queue.pendingCount()).also { status = it }
        }.getOrElse {
            status = status.copy(message = it.message ?: "Local change remains saved on this device.", pending = queue.pendingCount())
            status
        }
    }

    suspend fun refresh(rawBackup: String?, applyBackup: suspend (String) -> Unit): Status {
        if (key == null || session == null || status.paused) return status
        return runCatching {
            captureLocalChanges(rawBackup, applyBackup)
            synchronize(rawBackup, applyBackup)
            status.copy(pending = queue.pendingCount()).also { status = it }
        }.getOrElse {
            status = status.copy(message = it.message ?: "Cloud Sync is temporarily unavailable.", pending = queue.pendingCount())
            status
        }
    }

    @Synchronized
    fun updateSession(refreshed: NativeCloudSyncTransport.Session) {
        val current = session ?: return
        require(current.userId == refreshed.userId) { "Cloud Sync account changed. Pause and unlock again." }
        session = refreshed
    }

    @Synchronized
    fun pause(): Status {
        clearKey()
        session = null
        status = Status(false, false, "Cloud Sync is paused. Your local ledger and encrypted queue are preserved.", 0)
        return status
    }

    private fun clearKey() {
        key?.fill(0)
        key = null
    }

    private suspend fun captureLocalChanges(rawBackup: String?, applyBackup: suspend (String) -> Unit) {
        val currentSession = session ?: return
        val currentKey = key ?: return
        val raw = rawBackup ?: return
        val previous = readBaseline(currentSession.userId, currentKey) ?: NativeCloudSyncProjection.empty()
        val next = NativeCloudSyncProjection.snapshot(raw)
        val changes = NativeCloudSyncProjection.diff(previous, next)
        for (change in changes) {
            queue.enqueue(
                currentSession.userId,
                queue.deviceId(),
                change.entityType,
                change.entityId,
                change.operation,
                change.payload?.toString(),
                currentKey
            )
        }
        if (changes.isNotEmpty()) writeBaseline(currentSession.userId, currentKey, next)
    }

    private suspend fun synchronize(rawBackup: String?, applyBackup: suspend (String) -> Unit) {
        var latest = pullRemote(rawBackup, applyBackup)
        pushPending()
        if (key != null && session != null) latest = pullRemote(latest, applyBackup)
    }

    private suspend fun pushPending() {
        val currentSession = session ?: return
        val device = queue.deviceId()
        while (true) {
            val event = queue.pending(1).firstOrNull() ?: break
            try {
                transport.insertChange(
                    currentSession,
                    NativeCloudSyncTransport.Change(
                        id = event.id,
                        seq = 0L,
                        entityType = event.entityType,
                        entityId = event.entityId,
                        revision = event.revision,
                        operation = event.operation,
                        payload = event.encryptedPayloadJson,
                        deviceId = device
                    ),
                    event.encryptedPayloadJson
                )
                queue.recordRemoteRevision(event.entityType, event.entityId, event.revision)
                queue.acknowledge(event.id)
                // Upload acknowledgement does not advance the pull cursor; ordered catch-up owns it.
            } catch (error: NativeCloudSyncConflictException) {
                clearKey()
                session = null
                status = Status(false, true, error.message ?: "A record conflict was detected.", queue.pendingCount(), event.entityType + ":" + event.entityId)
                return
            } catch (error: Throwable) {
                queue.markFailed(event.id, error.message ?: "Upload failed")
                status = Status(true, false, error.message ?: "Upload paused; encrypted changes remain queued.", queue.pendingCount())
                return
            }
        }
    }

    private suspend fun pullRemote(rawBackup: String?, applyBackup: suspend (String) -> Unit): String? {
        val currentSession = session ?: return rawBackup
        val currentKey = key ?: return rawBackup
        var workingRaw = rawBackup ?: emptyNativeBackup()
        while (true) {
            val events = transport.readChanges(currentSession, queue.cursor(), 500)
            if (events.isEmpty()) break
            for (event in events) {
                val localPending = queue.pendingForEntity(event.entityType, event.entityId)
                if (localPending.any { it.id == event.id }) {
                    queue.acknowledge(event.id)
                    queue.recordRemoteRevision(event.entityType, event.entityId, event.revision)
                    queue.advanceCursor(event.seq)
                    continue
                }
                if (localPending.isNotEmpty()) {
                    clearKey()
                    session = null
                    status = Status(false, true, "Sync paused: this record was edited on both devices. Both copies are preserved.", queue.pendingCount(), event.entityType + ":" + event.entityId)
                    return workingRaw
                }
                val known = queue.revision(event.entityType, event.entityId)
                if (event.revision <= known) {
                    queue.advanceCursor(event.seq)
                    continue
                }
                if (event.revision != known + 1L) {
                    clearKey()
                    session = null
                    status = Status(false, true, "Sync paused: a record revision is missing. No local data was overwritten.", queue.pendingCount(), event.entityType + ":" + event.entityId)
                    return workingRaw
                }
                val payload = if (event.operation == "upsert") {
                    val encrypted = event.payload ?: error("An upsert event is missing its encrypted payload.")
                    val aad = NativeCloudSyncCrypto.aad(currentSession.userId, event.entityType, event.entityId, event.revision, event.operation)
                    Json.parseToJsonElement(NativeCloudSyncCrypto.decrypt(encrypted, currentKey, aad))
                } else null
                val base = workingRaw ?: error("Import a local OmniPocket ledger before applying cloud changes.")
                val updated = NativeCloudSyncProjection.apply(base, event, payload)
                applyBackup(updated)
                workingRaw = updated
                queue.recordRemoteRevision(event.entityType, event.entityId, event.revision)
                queue.advanceCursor(event.seq)
                writeBaseline(currentSession.userId, currentKey, NativeCloudSyncProjection.snapshot(updated))
            }
            if (events.size < 500) break
        }
        return workingRaw
    }

    private fun emptyNativeBackup(): String = buildJsonObject {
        put("format", "omnipocket-backup")
        put("version", 2)
        put("exportedAt", java.time.Instant.now().toString())
        put("data", buildJsonObject {
            put("settings", buildJsonObject { put("baseCurrency", "NGN") })
            listOf("accounts", "transactions", "goals", "budgets", "recurringTransactions", "snapshots", "deletedExternalTransactions").forEach { put(it, JsonArray(emptyList())) }
        })
    }.toString()

    private suspend fun readBaseline(userId: String, keyBytes: ByteArray): JsonObject? {
        val value = database.metadata().get(BASELINE_KEY + userId)?.valueJson ?: return null
        val aad = ("omnipocket-native-sync-baseline:" + userId).toByteArray(Charsets.UTF_8)
        return Json.parseToJsonElement(NativeCloudSyncCrypto.decrypt(value, keyBytes, aad)).jsonObject
    }

    private suspend fun writeBaseline(userId: String, keyBytes: ByteArray, snapshot: JsonObject) {
        val aad = ("omnipocket-native-sync-baseline:" + userId).toByteArray(Charsets.UTF_8)
        val encrypted = NativeCloudSyncCrypto.encrypt(snapshot.toString(), keyBytes, aad).json().toString()
        database.metadata().put(MetadataRecord(BASELINE_KEY + userId, encrypted))
    }

    private companion object {
        const val BASELINE_KEY = "cloud.sync.encrypted_baseline."
    }
}

/** Exact entity IDs and field projection shared with sync-engine.js. */
internal object NativeCloudSyncProjection {
    data class Change(val entityType: String, val entityId: String, val operation: String, val payload: JsonElement?)

    private val properties = linkedMapOf(
        "accounts" to "accounts",
        "transactions" to "transactions",
        "goals" to "goals",
        "recurringPayments" to "recurring_payments",
        "budgets" to "budgets",
        "snapshots" to "snapshots",
        "deletedExternalTransactions" to "deleted_external_transactions",
        "settings" to "settings"
    )
    private val sensitive = Regex("^(connection|.*token.*|.*secret.*|password|pin|.*credential.*|authorization|.*api.?key.*|serviceRoleKey)$", RegexOption.IGNORE_CASE)

    fun empty(): JsonObject = buildJsonObject {
        properties.keys.forEach { key ->
            if (key == "settings") put(key, JsonObject(emptyMap())) else put(key, JsonArray(emptyList()))
        }
    }

    fun hasFinancialData(snapshot: JsonObject): Boolean =
        properties.keys.filter { it != "settings" }.any { (snapshot[it] as? JsonArray)?.isNotEmpty() == true }

    fun snapshot(rawBackup: String): JsonObject {
        val root = Json.parseToJsonElement(rawBackup).jsonObject
        val data = root["data"]?.jsonObject ?: error("Backup data is missing.")
        return buildJsonObject {
            properties.forEach { (property, _) ->
                if (property == "settings") {
                    val settings = clean(data[property] as? JsonObject ?: JsonObject(emptyMap())) as JsonObject
                    put(property, JsonObject(settings - "integrations"))
                } else {
                    val rows = when (property) {
                        "recurringPayments" -> data["recurringTransactions"] as? JsonArray ?: JsonArray(emptyList())
                        else -> data[property] as? JsonArray ?: JsonArray(emptyList())
                    }
                    put(property, JsonArray(rows.mapNotNull { element ->
                        val row = element as? JsonObject ?: return@mapNotNull null
                        val safe = clean(row) as JsonObject
                        val projected = if (property == "accounts") JsonObject(safe - "balance") else safe
                        if (property == "recurringPayments") recurringToWeb(projected) else projected
                    }))
                }
            }
        }
    }

    fun diff(previous: JsonObject, current: JsonObject): List<Change> {
        val result = mutableListOf<Change>()
        properties.forEach { (property, entityType) ->
            val before = rows(previous, property).associateBy { id(property, it) }
            val after = rows(current, property).associateBy { id(property, it) }
            (before.keys + after.keys).toSortedSet().forEach { rowId ->
                val old = before[rowId]
                val new = after[rowId]
                if (old?.toString() == new?.toString()) return@forEach
                result += Change(entityType, rowId, if (new == null) "delete" else "upsert", new)
            }
        }
        return result
    }

    fun apply(rawBackup: String, event: NativeCloudSyncTransport.Change, payload: JsonElement?): String {
        val root = Json.parseToJsonElement(rawBackup).jsonObject
        val data = root["data"]?.jsonObject ?: error("Backup data is missing.")
        val property = properties.entries.firstOrNull { it.value == event.entityType }?.key
            ?: error("Unsupported cloud record type: " + event.entityType)
        val target = if (property == "recurringPayments") "recurringTransactions" else property
        if (property == "settings") {
            val local = data[target] as? JsonObject ?: JsonObject(emptyMap())
            val remote = payload as? JsonObject ?: JsonObject(emptyMap())
            val merged = JsonObject((local + remote) - "integrations" + ("integrations" to (local["integrations"] ?: JsonObject(emptyMap()))))
            return JsonObject(root + ("data" to JsonObject(data + (target to merged)))).toString()
        }
        val list = (data[target] as? JsonArray)?.toMutableList() ?: mutableListOf()
        val index = list.indexOfFirst { element -> (element as? JsonObject)?.let { id(property, it) == event.entityId } == true }
        if (event.operation == "delete") {
            if (index >= 0) list.removeAt(index)
        } else {
            val remote = payload as? JsonObject ?: error("Cloud upsert payload is not an object.")
            val restored = if (property == "recurringPayments") recurringToNative(remote) else remote
            val merged = if (property == "accounts" && index >= 0) {
                val local = list[index] as? JsonObject ?: JsonObject(emptyMap())
                JsonObject(restored + (local["connection"]?.let { mapOf("connection" to it) } ?: emptyMap()))
            } else restored
            if (index >= 0) list[index] = merged else list.add(merged)
        }
        return JsonObject(root + ("data" to JsonObject(data + (target to JsonArray(list))))).toString()
    }

    private fun rows(snapshot: JsonObject, property: String): List<JsonObject> =
        if (property == "settings") listOf(snapshot[property] as? JsonObject ?: JsonObject(emptyMap()))
        else (snapshot[property] as? JsonArray)?.mapNotNull { it as? JsonObject } ?: emptyList()

    private fun id(property: String, row: JsonObject): String = when (property) {
        "settings" -> "preferences"
        "deletedExternalTransactions" -> JsonArray(listOf(
            JsonPrimitive(row["provider"]?.jsonPrimitive?.contentOrNull ?: ""),
            JsonPrimitive(row["providerAccountId"]?.jsonPrimitive?.contentOrNull ?: ""),
            JsonPrimitive(row["providerTransactionId"]?.jsonPrimitive?.contentOrNull ?: "")
        )).toString()
        else -> row["id"]?.jsonPrimitive?.contentOrNull.orEmpty()
    }

    private fun recurringToWeb(row: JsonObject): JsonObject = JsonObject(row + mapOf(
        "name" to (row["name"] ?: row["title"] ?: JsonPrimitive("Scheduled item")),
        "nextDate" to (row["nextDate"] ?: row["nextDueDate"] ?: row["startDate"] ?: JsonPrimitive(""))
    ))

    private fun recurringToNative(row: JsonObject): JsonObject = JsonObject(row + mapOf(
        "title" to (row["title"] ?: row["name"] ?: JsonPrimitive("Scheduled item")),
        "startDate" to (row["startDate"] ?: row["nextDate"] ?: row["nextDueDate"] ?: JsonPrimitive("")),
        "nextDueDate" to (row["nextDueDate"] ?: row["nextDate"] ?: row["startDate"] ?: JsonPrimitive(""))
    ))

    private fun clean(value: JsonElement): JsonElement = when (value) {
        is JsonArray -> JsonArray(value.map(::clean))
        is JsonObject -> JsonObject(value.filterKeys { !sensitive.matches(it) && it != "connection" }.mapValues { clean(it.value) })
        else -> value
    }
}
