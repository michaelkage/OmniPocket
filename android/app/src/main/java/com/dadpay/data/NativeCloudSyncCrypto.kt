package com.dadpay.data

import java.nio.ByteBuffer
import java.nio.charset.StandardCharsets
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.int
import kotlinx.serialization.json.put

/** Wire-compatible v2 crypto used by the browser Cloud Sync engine. */
object NativeCloudSyncCrypto {
    const val ITERATIONS = 310_000
    private const val KEY_BYTES = 32
    private const val IV_BYTES = 12
    private const val TAG_BITS = 128
    private val random = SecureRandom()

    data class Envelope(val v: Int, val iv: String, val ciphertext: String) {
        fun json(): JsonObject = buildJsonObject {
            put("v", v); put("iv", iv); put("ciphertext", ciphertext)
        }
    }

    fun deriveKey(passphrase: String, salt: ByteArray): ByteArray {
        require(passphrase.length >= 12) { "Choose a sync passphrase with at least 12 characters." }
        require(salt.size == 16) { "Cloud sync key salt is invalid." }
        val password = passphrase.toByteArray(StandardCharsets.UTF_8)
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(password, "HmacSHA256"))
        val block = mac.doFinal(salt + byteArrayOf(0, 0, 0, 1))
        var u = block
        val result = block.copyOf()
        repeat(ITERATIONS - 1) {
            u = mac.doFinal(u)
            for (i in result.indices) result[i] = (result[i].toInt() xor u[i].toInt()).toByte()
        }
        password.fill(0)
        return result.copyOf(KEY_BYTES)
    }

    fun aad(userId: String, entityType: String, entityId: String, revision: Long, operation: String): ByteArray {
        // JSON.stringify([userId, entity_type, entity_id, revision, operation])
        val values = listOf(userId, entityType, entityId, revision.toString(), operation)
        val json = "[\"" + values.mapIndexed { index, value ->
            if (index == 3) value else Json.encodeToString(kotlinx.serialization.serializer<String>(), value)
                .removePrefix("\"").removeSuffix("\"")
        }.joinToString("\",\"") + "\"]"
        return json.toByteArray(StandardCharsets.UTF_8)
    }

    fun encrypt(plaintext: String, key: ByteArray, associatedData: ByteArray): Envelope {
        require(key.size == KEY_BYTES) { "Cloud sync key is invalid." }
        val iv = ByteArray(IV_BYTES).also(random::nextBytes)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BITS, iv))
        cipher.updateAAD(associatedData)
        val encrypted = cipher.doFinal(plaintext.toByteArray(StandardCharsets.UTF_8))
        return Envelope(2, android.util.Base64.encodeToString(iv, android.util.Base64.NO_WRAP), android.util.Base64.encodeToString(encrypted, android.util.Base64.NO_WRAP))
    }

    fun decrypt(envelopeJson: String, key: ByteArray, associatedData: ByteArray): String {
        val envelope = Json.parseToJsonElement(envelopeJson).jsonObject
        require(envelope["v"]?.jsonPrimitive?.int == 2) { "Cloud sync record has an unsupported encrypted format." }
        val iv = android.util.Base64.decode(envelope["iv"]?.jsonPrimitive?.content ?: "", android.util.Base64.DEFAULT)
        val ciphertext = android.util.Base64.decode(envelope["ciphertext"]?.jsonPrimitive?.content ?: "", android.util.Base64.DEFAULT)
        require(iv.size == IV_BYTES && ciphertext.size >= 16) { "Cloud sync record has invalid encrypted dimensions." }
        return try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG_BITS, iv))
            cipher.updateAAD(associatedData)
            String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8)
        } catch (_: Exception) {
            throw IllegalArgumentException("Could not decrypt cloud data. Check the sync passphrase and account.")
        }
    }
}
