package com.dadpay.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class OmniPocketBackupParserTest {
    @Test
    fun parsesBackupAndCalculatesLedgerSnapshotWithFx() {
        val raw = """{
            "format":"omnipocket-backup",
            "version":2,
            "exportedAt":"2026-12-24T10:00:00.000Z",
            "data":{
                "settings":{
                    "baseCurrency":"NGN",
                    "fx":{"rates":{"USD":{"NGN":1500}}}
                },
                "accounts":[
                    {"id":"main","name":"Main account","currency":"NGN","openingBalance":100000},
                    {"id":"dollar","name":"Dollar savings","currency":"USD","openingBalance":100}
                ],
                "transactions":[
                    {"id":"expense","date":"2026-12-02","type":"expense","amount":1000,"currency":"NGN","sourceAccountId":"main"},
                    {"id":"pending","date":"2026-12-03","type":"income","amount":5000,"currency":"NGN","sourceAccountId":"main","bankStatus":"pending"}
                ],
                "goals":[
                    {"id":"goal","name":"Emergency fund","currency":"NGN","target":300000,"accountIds":["main","dollar"]}
                ]
            }
        }"""
        val preview = OmniPocketBackupParser.parse(raw)
        assertEquals("NGN", preview.baseCurrency)
        assertEquals(listOf("Main account", "Dollar savings"), preview.accountNames)
        assertEquals(listOf("NGN", "USD"), preview.currencies)
        assertEquals(2, preview.transactionCount)
        assertEquals(1, preview.goalCount)
        assertEquals(2, preview.version)
        assertEquals(249000.0, preview.netWorth, 0.0001)
        assertEquals(emptyList<String>(), preview.unvaluedCurrencies)
        assertEquals(99000.0, preview.accountBalances.first().balance, 0.0001)
        assertEquals("Emergency fund", preview.goalProgress.single().name)
        assertEquals(249000.0, preview.goalProgress.single().current, 0.0001)
        assertEquals(83.0, preview.goalProgress.single().percentage, 0.0001)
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
