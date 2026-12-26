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
