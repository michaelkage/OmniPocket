package com.dadpay.telecom

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CarrierDataBalanceTest {
    @Test
    fun mapsAllRecognisedNigerianNetworksToHarmonisedDataBalanceCode() {
        listOf("MTN Nigeria", "Airtel", "Globacom", "9mobile", "T2").forEach { carrier ->
            assertEquals(carrier, CarrierDataBalance.DATA_BALANCE_CODE, CarrierDataBalance.codeFor(carrier))
        }
    }

    @Test
    fun doesNotGuessCodesForUnknownCarriers() {
        assertNull(CarrierDataBalance.codeFor("Unknown Network"))
    }

    @Test
    fun exposesNccHarmonisedServiceCodes() {
        assertEquals("*310#", CarrierDataBalance.AIRTIME_BALANCE_CODE)
        assertEquals("*311#", CarrierDataBalance.AIRTIME_RECHARGE_CODE)
        assertEquals("*312#", CarrierDataBalance.DATA_PLAN_CODE)
        assertEquals("*321#", CarrierDataBalance.SHARE_SERVICES_CODE)
        assertEquals("*323#", CarrierDataBalance.DATA_BALANCE_CODE)
    }
}
