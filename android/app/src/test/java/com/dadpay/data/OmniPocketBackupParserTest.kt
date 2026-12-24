package com.dadpay.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class OmniPocketBackupParserTest {
    @Test
    fun parsesOmniPocketBackupWithoutMutatingItsPayload() {
        val raw = """{
            "format":"omnipocket-backup",
            "version":2,
            "exportedAt":"2026-12-24T10:00:00.000Z",
            "data":{
                "settings":{"baseCurrency":"NGN"},
                "accounts":[
                    {"name":"Main account","currency":"NGN"},
                    {"name":"Dollar savings","currency":"USD"}
                ],
                "transactions":[{"id":"t1"},{"id":"t2"}],
                "goals":[{"id":"g1"}]
            }
        }"""
        val preview = OmniPocketBackupParser.parse(raw)
        assertEquals("NGN", preview.baseCurrency)
        assertEquals(listOf("Main account", "Dollar savings"), preview.accountNames)
        assertEquals(listOf("NGN", "USD"), preview.currencies)
        assertEquals(2, preview.transactionCount)
        assertEquals(1, preview.goalCount)
        assertEquals(2, preview.version)
    }

    @Test
    fun rejectsFilesThatAreNotOmniPocketBackups() {
        assertThrows(IllegalArgumentException::class.java) {
            OmniPocketBackupParser.parse("""{"format":"other","data":{}}""")
        }
    }

    @Test
    fun rejectsBackupsWithoutData() {
        assertThrows(IllegalArgumentException::class.java) {
            OmniPocketBackupParser.parse("""{"format":"omnipocket-backup"}""")
        }
    }
}
