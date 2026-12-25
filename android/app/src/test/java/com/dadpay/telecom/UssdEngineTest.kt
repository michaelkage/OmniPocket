package com.dadpay.telecom

import com.dadpay.models.BankType
import com.dadpay.models.TransactionMode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class UssdEngineTest {
    @Test
    fun bankDirectoryContainsMultipleBankSpecificMenus() {
        assertEquals("*737#", BankUssdDirectory.find("gtbank")?.menuCode)
        assertEquals("*901#", BankUssdDirectory.find("access")?.menuCode)
        assertEquals("*966#", BankUssdDirectory.find("zenith")?.menuCode)
        assertEquals("*919#", BankUssdDirectory.find("uba")?.menuCode)
        assertEquals("*894#", BankUssdDirectory.find("firstbank")?.menuCode)
        assertEquals(14, BankUssdDirectory.banks.size)
        assertEquals(null, BankUssdDirectory.find("unknown"))
    }

    @Test
    fun buildsGtBankTransfer() {
        assertEquals(
            "*737*1*5000*0123456789#",
            UssdEngine.buildTransaction(
                TransactionMode.GTBANK_TRANSFER,
                "5000",
                "0123456789"
            )
        )
    }

    @Test
    fun buildsOtherBankTransfer() {
        assertEquals(
            "*737*2*10000*0123456789#",
            UssdEngine.buildTransaction(
                TransactionMode.OTHER_BANK_TRANSFER,
                "10000",
                "0123456789"
            )
        )
    }

    @Test
    fun buildsKudaTopUpRoute() {
        assertEquals("*737*50*5000*416#", UssdEngine.topUpKuda("5000"))
    }

    @Test
    fun resolvesBankMode() {
        assertEquals(
            TransactionMode.GTBANK_TRANSFER,
            UssdEngine.modeForBank(BankType.GTBANK)
        )
        assertEquals(
            TransactionMode.OTHER_BANK_TRANSFER,
            UssdEngine.modeForBank(BankType.OTHER_BANK)
        )
    }

    @Test
    fun rejectsMalformedAccountNumber() {
        assertThrows(IllegalArgumentException::class.java) {
            UssdEngine.transferToGtBank("5000", "12345")
        }
    }

    @Test
    fun rejectsZeroAmount() {
        assertThrows(IllegalArgumentException::class.java) {
            UssdEngine.topUpKuda("0")
        }
    }

    @Test
    fun rejectsNonNumericAmount() {
        assertThrows(IllegalArgumentException::class.java) {
            UssdEngine.topUpKuda("5,000")
        }
    }

    @Test
    fun normalizesLeadingZeroesInAmount() {
        assertEquals("*737*1*5*0123456789#", UssdEngine.transferToGtBank("0005", "0123456789"))
    }

    @Test
    fun rejectsAmountsLongerThanNineDigits() {
        assertThrows(IllegalArgumentException::class.java) {
            UssdEngine.topUpKuda("1000000000")
        }
    }

    @Test
    fun rejectsAccountNumbersContainingWhitespace() {
        assertThrows(IllegalArgumentException::class.java) {
            UssdEngine.transferToOtherBank("5000", "0123 456789")
        }
    }
}
