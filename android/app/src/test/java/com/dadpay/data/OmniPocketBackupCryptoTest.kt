package com.dadpay.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.int

class OmniPocketBackupCryptoTest {
    @Test
    fun encryptsAndDecryptsInteroperableEnvelope() {
        val plaintext = """{"format":"omnipocket.drive-backup","version":1,"data":{"transactions":[]}}"""
        val encrypted = OmniPocketBackupCrypto.encrypt(plaintext, "correct horse battery staple", "2026-12-26T00:00:00Z")
        val root = kotlinx.serialization.json.Json.parseToJsonElement(encrypted).jsonObject
        assertEquals("omnipocket.drive-backup-encrypted", root["format"]?.jsonPrimitive?.content)
        assertEquals(310000, root["iterations"]?.jsonPrimitive?.int)
        assertEquals(plaintext, OmniPocketBackupCrypto.decrypt(encrypted, "correct horse battery staple"))
    }

    @Test
    fun decryptsWebCryptoInteroperabilityFixture() {
        // Generated with Web Crypto PBKDF2-SHA-256 + AES-GCM using fixed salt/IV.
        val fixture = """{"format":"omnipocket.drive-backup-encrypted","version":1,"kdf":"PBKDF2-SHA-256","iterations":310000,"cipher":"AES-256-GCM","salt":"AAECAwQFBgcICQoLDA0ODw==","iv":"EBESExQVFhcYGRob","ciphertext":"PstYcAyKwf+z6cfDNMa7EQOcg3b/vQ734Wltzgz3/C7gACwVxZIBzb2tOfpRm7uvmFh3qgu30UhOJHkiSYEnBOQHYuRZ9Yg5k0fxZhfJ3hYh9yrGWgANea6EMo1gxgx4Os+YjJCetR5Nj7GuujPfXPZiENrnKcbmRxYpfNjeYZh53K2atQqtO7999e0=","createdAt":"2026-12-27T00:00:00Z"}"""
        val expected = """{"format":"omnipocket.drive-backup","version":1,"createdAt":"2026-12-27T00:00:00Z","data":{"accounts":[],"transactions":[]}}"""
        assertEquals(expected, OmniPocketBackupCrypto.decrypt(fixture, "correct horse battery staple"))
    }

    @Test
    fun rejectsMalformedEnvelopeDimensions() {
        val encrypted = OmniPocketBackupCrypto.encrypt("data", "correct horse battery staple", "2026-12-26T00:00:00Z")
        val root = kotlinx.serialization.json.Json.parseToJsonElement(encrypted).jsonObject
        val originalIv = root["iv"]?.jsonPrimitive?.content ?: error("Missing IV")
        val malformed = encrypted.replace(originalIv, "AQID")
        assertThrows(IllegalArgumentException::class.java) {
            OmniPocketBackupCrypto.decrypt(malformed, "correct horse battery staple")
        }
    }

    @Test
    fun rejectsWrongPassphrase() {
        val encrypted = OmniPocketBackupCrypto.encrypt("sensitive ledger", "correct horse battery staple", "2026-12-26T00:00:00Z")
        assertThrows(IllegalArgumentException::class.java) {
            OmniPocketBackupCrypto.decrypt(encrypted, "incorrect passphrase")
        }
    }

    @Test
    fun requiresStrongPassphrase() {
        assertThrows(IllegalArgumentException::class.java) {
            OmniPocketBackupCrypto.encrypt("data", "short", "2026-12-26T00:00:00Z")
        }
    }
}
