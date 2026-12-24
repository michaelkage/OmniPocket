package com.dadpay.telecom

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CarrierDataBalanceTest {
    @Test
    fun mapsMtnToOfficialBalanceCode() {
        assertEquals(CarrierDataBalance.MTN_CODE, CarrierDataBalance.codeFor("MTN Nigeria"))
    }

    @Test
    fun mapsGloToOfficialBalanceCode() {
        assertEquals(CarrierDataBalance.GLO_CODE, CarrierDataBalance.codeFor("Globacom"))
    }

    @Test
    fun doesNotGuessUnknownCarrierCodes() {
        assertNull(CarrierDataBalance.codeFor("Airtel"))
    }
}
