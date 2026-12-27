package com.dadpay.data

import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.util.Base64
import java.nio.charset.StandardCharsets
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/**
 * Small Android transport for the existing OmniPocket Cloud Sync REST contract.
 * It uses only the publishable key and the end-user access token; service-role
 * credentials are never shipped to the app.
 */
class CloudSyncHttpException(val status: Int, val code: String?, override val message: String) : IllegalStateException(message)

class NativeCloudSyncConflictException(message: String) : IllegalStateException(message)

class NativeCloudSyncTransport(
    private val projectUrl: String,
    private val publishableKey: String
) {
    data class Session(val accessToken: String, val refreshToken: String, val userId: String, val email: String?)
    data class Change(
        val id: String, val seq: Long, val entityType: String, val entityId: String,
        val revision: Long, val operation: String, val payload: String?, val deviceId: String
    )

    init {
        require(projectUrl.startsWith("https://")) { "Cloud Sync requires a secure Supabase URL." }
        require(publishableKey.startsWith("sb_publishable_") || publishableKey.startsWith("eyJ")) {
            "The Supabase publishable key is missing."
        }
    }

    fun requestOtp(email: String) {
        require(Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$").matches(email.trim())) { "Enter a valid email address." }
        request("POST", "/auth/v1/otp", null, buildJsonObject {
            put("email", email.trim())
            put("create_user", true)
        })
    }

    fun logout(session: Session) {
        request("POST", "/auth/v1/logout", session.accessToken, JsonObject(emptyMap()))
    }

    fun verifyOtp(email: String, token: String): Session {
        require(token.trim().length in 6..8) { "Enter the email verification code." }
        val result = request("POST", "/auth/v1/verify", null, buildJsonObject {
            put("email", email.trim()); put("token", token.trim()); put("type", "email")
        }).jsonObject
        return sessionFrom(result)
    }

    fun refresh(refreshToken: String): Session {
        val result = request("POST", "/auth/v1/token?grant_type=refresh_token", null, buildJsonObject {
            put("refresh_token", refreshToken)
        }).jsonObject
        return sessionFrom(result)
    }

    fun verifyPermanentUser(session: Session): Session {
        val user = request("GET", "/auth/v1/user", session.accessToken).jsonObject
        require(user["is_anonymous"]?.jsonPrimitive?.content != "true") {
            "Link this device to a confirmed email account before enabling multi-device sync."
        }
        return session.copy(
            userId = user["id"]?.jsonPrimitive?.content ?: error("Supabase did not return a user ID."),
            email = user["email"]?.jsonPrimitive?.content
        )
    }

    fun getOrCreateSalt(session: Session): ByteArray {
        val rows = request("GET", "/rest/v1/omni_sync_profiles?select=key_salt&user_id=eq.${session.userId}&limit=1", session.accessToken)
            .jsonArray
        if (rows.isNotEmpty()) return Base64.getDecoder().decode(rows[0].jsonObject["key_salt"]!!.jsonPrimitive.content)
        val salt = ByteArray(16).also(java.security.SecureRandom()::nextBytes)
        val encoded = Base64.getEncoder().encodeToString(salt)
        runCatching {
            request("POST", "/rest/v1/omni_sync_profiles", session.accessToken, JsonArray(listOf(buildJsonObject {
                put("user_id", session.userId); put("key_salt", encoded)
            })), prefer = "return=minimal")
        }.onFailure {
            // Another device may have won the unique user_id insert. Read its salt.
        }
        val confirmed = request("GET", "/rest/v1/omni_sync_profiles?select=key_salt&user_id=eq.${session.userId}&limit=1", session.accessToken)
            .jsonArray.firstOrNull()?.jsonObject?.get("key_salt")?.jsonPrimitive?.content
            ?: error("Could not initialize the encrypted sync profile.")
        return Base64.getDecoder().decode(confirmed)
    }

    fun readChanges(session: Session, afterSequence: Long, limit: Int = 500): List<Change> {
        val rows = request(
            "GET",
            "/rest/v1/omni_sync_changes?select=id,seq,entity_type,entity_id,revision,operation,payload,device_id&seq=gt.$afterSequence&order=seq.asc&limit=${limit.coerceIn(1, 500)}",
            session.accessToken
        ).jsonArray
        return rows.map { item ->
            val row = item.jsonObject
            Change(
                id = row.getValue("id").jsonPrimitive.content,
                seq = row.getValue("seq").jsonPrimitive.content.toLong(),
                entityType = row.getValue("entity_type").jsonPrimitive.content,
                entityId = row.getValue("entity_id").jsonPrimitive.content,
                revision = row.getValue("revision").jsonPrimitive.content.toLong(),
                operation = row.getValue("operation").jsonPrimitive.content,
                payload = row["payload"]?.takeUnless { it is kotlinx.serialization.json.JsonNull }?.toString(),
                deviceId = row.getValue("device_id").jsonPrimitive.content
            )
        }
    }

    fun insertChange(session: Session, change: Change, encryptedPayload: String?): Long {
        val payload = encryptedPayload?.let { Json.parseToJsonElement(it) }
        val row = buildJsonObject {
            put("id", change.id); put("user_id", session.userId); put("device_id", change.deviceId)
            put("entity_type", change.entityType); put("entity_id", change.entityId)
            put("revision", change.revision); put("operation", change.operation)
            if (payload != null) put("payload", payload) else put("payload", kotlinx.serialization.json.JsonNull)
        }
        return try {
            val inserted = request(
                "POST", "/rest/v1/omni_sync_changes?select=id,seq", session.accessToken,
                JsonArray(listOf(row)), prefer = "return=representation"
            ).jsonArray.single().jsonObject
            inserted.getValue("seq").jsonPrimitive.content.toLong()
        } catch (error: CloudSyncHttpException) {
            if (error.code != "23505") throw error
            // A retry after a lost response is idempotent only when the same event
            // ID already exists with identical event metadata and ciphertext.
            val existing = request(
                "GET",
                "/rest/v1/omni_sync_changes?select=id,seq,device_id,entity_type,entity_id,revision,operation,payload&id=eq.${change.id}&limit=1",
                session.accessToken
            ).jsonArray.firstOrNull()?.jsonObject
                ?: throw NativeCloudSyncConflictException("Another device committed this record revision first. Sync is paused to protect both copies.")
            val same = existing["device_id"]?.jsonPrimitive?.content == change.deviceId &&
                existing["entity_type"]?.jsonPrimitive?.content == change.entityType &&
                existing["entity_id"]?.jsonPrimitive?.content == change.entityId &&
                existing["revision"]?.jsonPrimitive?.content?.toLongOrNull() == change.revision &&
                existing["operation"]?.jsonPrimitive?.content == change.operation &&
                existing["payload"]?.toString() == (payload?.toString() ?: "null")
            if (!same) throw NativeCloudSyncConflictException("The event ID already exists with different content. Sync is paused to protect your data.")
            existing.getValue("seq").jsonPrimitive.content.toLong()
        }
    }

    private fun sessionFrom(root: JsonObject): Session {
        val user = root["user"]?.jsonObject ?: error("Supabase did not return an authenticated user.")
        return Session(
            accessToken = root["access_token"]?.jsonPrimitive?.content ?: error("Missing access token."),
            refreshToken = root["refresh_token"]?.jsonPrimitive?.content ?: error("Missing refresh token."),
            userId = user["id"]?.jsonPrimitive?.content ?: error("Missing user ID."),
            email = user["email"]?.jsonPrimitive?.content
        )
    }

    private fun request(
        method: String, path: String, accessToken: String?, body: kotlinx.serialization.json.JsonElement? = null,
        prefer: String? = null
    ): kotlinx.serialization.json.JsonElement {
        val connection = (URL(projectUrl.trimEnd('/') + path).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 15_000; readTimeout = 25_000
            setRequestProperty("apikey", publishableKey)
            setRequestProperty("Authorization", "Bearer ${accessToken ?: publishableKey}")
            setRequestProperty("Accept", "application/json")
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
            if (prefer != null) setRequestProperty("Prefer", prefer)
        }
        try {
            if (body != null) connection.outputStream.use { it.write(body.toString().toByteArray(StandardCharsets.UTF_8)) }
            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
            val raw = stream?.use { input -> BufferedReader(InputStreamReader(input, StandardCharsets.UTF_8)).readText() }.orEmpty()
            if (code !in 200..299) {
                val errorJson = runCatching { Json.parseToJsonElement(raw).jsonObject }.getOrNull()
                val detail = errorJson?.get("message")?.jsonPrimitive?.content
                val errorCode = errorJson?.get("code")?.jsonPrimitive?.content
                throw CloudSyncHttpException(code, errorCode, detail ?: "Cloud Sync request failed (HTTP $code).")
            }
            return if (raw.isBlank()) JsonObject(emptyMap()) else Json.parseToJsonElement(raw)
        } finally { connection.disconnect() }
    }
}
