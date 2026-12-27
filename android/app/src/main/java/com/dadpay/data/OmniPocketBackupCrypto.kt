package com.dadpay.data

import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.intOrNull

/** Interoperable with the web backup format: PBKDF2-SHA-256 + AES-256-GCM. */
object OmniPocketBackupCrypto {
    const val ITERATIONS = 310_000
    private const val KEY_BITS = 256
    private const val GCM_TAG_BITS = 128
    private const val MAX_CIPHERTEXT_BYTES = 100 * 1024 * 1024

    fun encrypt(plaintext: String, passphrase: String, createdAt: String): String {
        require(passphrase.length >= 12) { "Use a backup passphrase of at least 12 characters." }
        val random = SecureRandom()
        val salt = ByteArray(16).also(random::nextBytes)
        val iv = ByteArray(12).also(random::nextBytes)
        val key = deriveKey(passphrase, salt, ITERATIONS)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(GCM_TAG_BITS, iv))
        val plaintextBytes = plaintext.toByteArray(Charsets.UTF_8)
        require(plaintextBytes.size <= MAX_CIPHERTEXT_BYTES - GCM_TAG_BITS / 8) {
            "Backup exceeds the safe 100 MiB encryption limit."
        }
        val ciphertext = cipher.doFinal(plaintextBytes)
        fun encoded(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)
        return """{"format":"omnipocket.drive-backup-encrypted","version":1,"kdf":"PBKDF2-SHA-256","iterations":$ITERATIONS,"cipher":"AES-256-GCM","salt":"${encoded(salt)}","iv":"${encoded(iv)}","ciphertext":"${encoded(ciphertext)}","createdAt":"${createdAt}"}"""
    }

    fun decrypt(envelopeJson: String, passphrase: String): String {
        require(passphrase.length >= 1) { "Enter your backup passphrase." }
        val root = kotlinx.serialization.json.Json.parseToJsonElement(envelopeJson).jsonObject
        require(root["format"]?.jsonPrimitive?.content == "omnipocket.drive-backup-encrypted") {
            "This is not an encrypted OmniPocket backup."
        }
        val version = root["version"]?.jsonPrimitive?.intOrNull ?: 0
        val iterations = root["iterations"]?.jsonPrimitive?.intOrNull ?: 0
        require(version == 1 && iterations in 200_000..1_000_000) { "Unsupported or unsafe backup encryption settings." }
        require(root["kdf"]?.jsonPrimitive?.content == "PBKDF2-SHA-256" && root["cipher"]?.jsonPrimitive?.content == "AES-256-GCM") {
            "Unsupported backup encryption algorithm."
        }
        require(root["createdAt"]?.jsonPrimitive?.content?.isNotBlank() == true) { "Backup creation time is missing." }
        fun decoded(key: String) = Base64.getDecoder().decode(root[key]?.jsonPrimitive?.content ?: error("Backup is missing $key."))
        val salt = decoded("salt")
        val iv = decoded("iv")
        val ciphertext = decoded("ciphertext")
        require(salt.size == 16) { "Backup encryption salt is invalid." }
        require(iv.size == 12) { "Backup encryption nonce is invalid." }
        require(ciphertext.size in 16..MAX_CIPHERTEXT_BYTES) { "Backup ciphertext is empty or exceeds the safe restore limit." }
        return try {
            val key = deriveKey(passphrase, salt, iterations)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(GCM_TAG_BITS, iv))
            String(cipher.doFinal(ciphertext), Charsets.UTF_8)
        } catch (_: Exception) {
            throw IllegalArgumentException("Could not decrypt this backup. Check the passphrase; OmniPocket cannot recover a forgotten passphrase.")
        }
    }

    private fun deriveKey(passphrase: String, salt: ByteArray, iterations: Int): SecretKeySpec {
        val spec = PBEKeySpec(passphrase.toCharArray(), salt, iterations, KEY_BITS)
        return try {
            val bytes = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
            SecretKeySpec(bytes, "AES")
        } finally {
            spec.clearPassword()
        }
    }
}
