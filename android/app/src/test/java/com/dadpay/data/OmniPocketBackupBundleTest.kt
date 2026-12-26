package com.dadpay.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive

class OmniPocketBackupBundleTest {
    private val ledger = """{"format":"omnipocket-backup","version":2,"data":{"settings":{"baseCurrency":"NGN"},"accounts":[],"transactions":[],"goals":[]}}"""

    @Test
    fun bundlesNativePreferencesAndKeepsWebRestoreShape() {
        val prefs = Json.parseToJsonElement("""{"beneficiaries":[],"selectedBankIds":["gtbank"]}""").jsonObject
        val envelope = OmniPocketBackupBundle.create(ledger, prefs, "2026-12-26T00:00:00Z")
        val root = Json.parseToJsonElement(envelope).jsonObject
        assertEquals("omnipocket.drive-backup", root["format"]?.toString()?.trim('"'))
        assertEquals(prefs, OmniPocketBackupBundle.nativePreferences(envelope))
        assertEquals("[]", root["data"]?.jsonObject?.get("deletedExternalTransactions")?.toString())
        assertEquals("[]", root["data"]?.jsonObject?.get("recurringPayments")?.toString())
        assertEquals("[]", root["data"]?.jsonObject?.get("snapshots")?.toString())
        val nativeLedger = Json.parseToJsonElement(OmniPocketBackupBundle.toNativeLedgerBackup(envelope)).jsonObject
        assertEquals("omnipocket-backup", nativeLedger["format"]?.toString()?.trim('"'))
        assertNull(OmniPocketBackupBundle.nativePreferences(OmniPocketBackupBundle.toNativeLedgerBackup(envelope)))
    }
}
