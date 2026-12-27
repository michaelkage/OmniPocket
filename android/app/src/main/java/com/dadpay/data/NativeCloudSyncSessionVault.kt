package com.dadpay.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/**
 * Stores only the rotating Supabase session tokens, encrypted with an AES-GCM
 * key generated inside Android Keystore. The file lives in noBackupFilesDir so
 * an OS backup cannot copy ciphertext without its device-bound key.
 */
class NativeCloudSyncSessionVault(context: Context) {
    private val appContext = context.applicationContext
    private val sessionFile = File(appContext.noBackupFilesDir, "omnipocket-cloud-sync-session.bin")

    fun save(session: NativeCloudSyncTransport.Session) {
        val plain = buildJsonObject {
            put("access_token", session.accessToken)
            put("refresh_token", session.refreshToken)
            put("user_id", session.userId)
            session.email?.let { put("email", it) }
        }.toString().toByteArray(Charsets.UTF_8)
        val iv = ByteArray(12).also(java.security.SecureRandom()::nextBytes)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, iv))
        cipher.updateAAD(AAD)
        val encrypted = cipher.doFinal(plain)
        plain.fill(0)
        val bytes = ByteBuffer.allocate(4 + iv.size + encrypted.size)
            .putInt(iv.size).put(iv).put(encrypted).array()
        val temporary = File(sessionFile.parentFile, sessionFile.name + ".tmp")
        FileOutputStream(temporary).use { output -> output.write(bytes); output.fd.sync() }
        try {
            Files.move(temporary.toPath(), sessionFile.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
        } catch (_: AtomicMoveNotSupportedException) {
            Files.move(temporary.toPath(), sessionFile.toPath(), StandardCopyOption.REPLACE_EXISTING)
        } finally {
            encrypted.fill(0)
            iv.fill(0)
            bytes.fill(0)
        }
    }

    fun load(): NativeCloudSyncTransport.Session? {
        if (!sessionFile.exists()) return null
        return try {
            val bytes = sessionFile.readBytes()
            require(bytes.size in 33..16384) { "Stored Cloud Sync session is malformed." }
            val buffer = ByteBuffer.wrap(bytes)
            val ivLength = buffer.int
            require(ivLength == 12 && buffer.remaining() > ivLength + 16) { "Stored Cloud Sync session is malformed." }
            val iv = ByteArray(ivLength).also(buffer::get)
            val encrypted = ByteArray(buffer.remaining()).also(buffer::get)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, iv))
            cipher.updateAAD(AAD)
            val plain = cipher.doFinal(encrypted)
            bytes.fill(0)
            val root = Json.parseToJsonElement(String(plain, Charsets.UTF_8)).jsonObject
            plain.fill(0)
            NativeCloudSyncTransport.Session(
                accessToken = root["access_token"]?.jsonPrimitive?.content ?: error("Session access token is missing."),
                refreshToken = root["refresh_token"]?.jsonPrimitive?.content ?: error("Session refresh token is missing."),
                userId = root["user_id"]?.jsonPrimitive?.content ?: error("Session user ID is missing."),
                email = root["email"]?.jsonPrimitive?.content
            )
        } catch (error: Throwable) {
            clear()
            throw IllegalStateException("The saved Cloud Sync session could not be unlocked. Sign in again.", error)
        }
    }

    fun clear() {
        if (sessionFile.exists() && !sessionFile.delete()) {
            throw IllegalStateException("Could not remove the saved Cloud Sync session.")
        }
        runCatching {
            val store = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
            store.deleteEntry(KEY_ALIAS)
        }
    }

    private fun getOrCreateKey(): SecretKey {
        val store = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        (store.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        generator.init(
            KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            ).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .setKeySize(256)
                .build()
        )
        return generator.generateKey()
    }

    private companion object {
        const val ANDROID_KEYSTORE = "AndroidKeyStore"
        const val KEY_ALIAS = "omnipocket.cloudsync.session.v1"
        val AAD = "com.omnipocket.android:cloud-sync-session:v1".toByteArray(Charsets.UTF_8)
    }
}
