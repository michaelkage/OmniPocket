package com.dadpay.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class StatementCsvParserTest {
    @Test
    fun parsesQuotedDescriptionsAndDebitCreditSigns() {
        val rows = StatementCsvParser.parse(
            """Date,Description,Amount,Currency
2026-12-01,"Transfer, rent",-125000,NGN
2026-12-02,Salary,850000,NGN"""
        )
        assertEquals(2, rows.size)
        assertEquals("Transfer, rent", rows[0].description)
        assertEquals("expense", rows[0].type)
        assertEquals(125000.0, rows[0].amount, 0.001)
        assertEquals("income", rows[1].type)
    }

    @Test
    fun supportsExplicitDebitCreditColumnAndDefaultCurrency() {
        val rows = StatementCsvParser.parse(
            """Value Date,Narration,Amount,Debit/Credit
2026-12-03,POS purchase,4500,Debit
2026-12-04,Refund,900,Credit"""
        )
        assertEquals("expense", rows[0].type)
        assertEquals("income", rows[1].type)
        assertTrue(rows.all { it.currency == "NGN" })
    }

    @Test
    fun normalizesCommonNigerianStatementDates() {
        val rows = StatementCsvParser.parse(
            "Date,Description,Amount\\n24/12/2026,POS purchase,4500\\n5-1-2026,Salary,90000"
        )
        assertEquals("2026-12-24", rows[0].date)
        assertEquals("2026-01-05", rows[1].date)
    }

    @Test(expected = IllegalArgumentException::class)
    fun rejectsStatementsWithoutAmountColumn() {
        StatementCsvParser.parse("Date,Description\n2026-12-01,Salary")
    }
}
