package com.dadpay.data

import java.time.YearMonth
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
    fun calculatesMonthlyCategoryBudgetFromEffectiveExpensesOnly() {
        val raw = """{
            "format":"omnipocket-backup","version":2,
            "data":{
                "settings":{"baseCurrency":"NGN"},
                "accounts":[{"id":"cash","name":"Cash","currency":"NGN","openingBalance":100000}],
                "transactions":[
                    {"id":"food1","date":"2026-12-02","type":"expense","amount":12000,"currency":"NGN","sourceAccountId":"cash","category":"Food","status":"recorded"},
                    {"id":"food2","date":"2026-12-10","type":"expense","amount":8000,"currency":"NGN","sourceAccountId":"cash","category":"Food","status":"recorded"},
                    {"id":"pending","date":"2026-12-11","type":"expense","amount":9000,"currency":"NGN","sourceAccountId":"cash","category":"Food","bankStatus":"pending"},
                    {"id":"other","date":"2026-12-12","type":"expense","amount":5000,"currency":"NGN","sourceAccountId":"cash","category":"Transport","status":"recorded"},
                    {"id":"last-month","date":"2026-11-30","type":"expense","amount":4000,"currency":"NGN","sourceAccountId":"cash","category":"Food","status":"recorded"}
                ],
                "goals":[],
                "budgets":[{"id":"food-dec","category":"Food","month":"2026-12","currency":"NGN","amount":40000}]
            }
        }"""
        val budget = OmniPocketBackupParser.parse(raw).budgets.single()
        assertEquals("Food", budget.category)
        assertEquals(20000.0, budget.spent, 0.0001)
        assertEquals(50.0, budget.percentage, 0.0001)
    }


    @Test
    fun parsesRecurringSchedulesSeparatelyFromActualTransactions() {
        val raw = """{
            "format":"omnipocket-backup","version":2,
            "data":{
                "settings":{"baseCurrency":"NGN"},
                "accounts":[{"id":"cash","name":"Main wallet","currency":"NGN","openingBalance":1000}],
                "transactions":[{"id":"actual","date":"2026-12-01","type":"expense","amount":500,"currency":"NGN","sourceAccountId":"cash","status":"recorded"}],
                "recurringTransactions":[
                    {"id":"rent","title":"Rent","type":"expense","amount":75000,"currency":"NGN","accountId":"cash","startDate":"2026-12-31","nextDueDate":"2026-12-31","cadence":"monthly","anchorDay":31,"active":true,"category":"Housing"}
                ]
            }
        }"""
        val preview = OmniPocketBackupParser.parse(raw)
        assertEquals(1, preview.transactions.size)
        assertEquals("actual", preview.transactions.single().id)
        assertEquals(1, preview.recurringItems.size)
        assertEquals("Rent", preview.recurringItems.single().title)
        assertEquals("Main wallet", preview.recurringItems.single().accountName)
        assertEquals("2026-12-31", preview.recurringItems.single().nextDueDate)
        assertEquals(true, preview.recurringItems.single().active)
    }


    @Test
    fun statisticsUseEffectiveDatedLedgerRowsAndRecordedSnapshotsOnly() {
        val month = YearMonth.now()
        val currentDate = month.atDay(5).toString()
        val previousDate = month.minusMonths(1).atDay(12).toString()
        val raw = """{
            "format":"omnipocket-backup","version":2,
            "data":{
                "settings":{"baseCurrency":"NGN","fx":{"rates":{"USD":{"NGN":1500}}}},
                "accounts":[{"id":"cash","name":"Cash","currency":"NGN","openingBalance":100000}],
                "transactions":[
                    {"id":"salary","date":"$currentDate","type":"income","amount":2000,"currency":"NGN","sourceAccountId":"cash","status":"recorded"},
                    {"id":"food","date":"$currentDate","type":"expense","amount":500,"currency":"NGN","sourceAccountId":"cash","category":"Food","status":"recorded"},
                    {"id":"transport","date":"$currentDate","type":"expense","amount":200,"currency":"NGN","sourceAccountId":"cash","category":"Transport","status":"recorded"},
                    {"id":"subscription","date":"$currentDate","type":"expense","amount":10,"currency":"USD","sourceAccountId":"cash","category":"Subscriptions","status":"recorded"},
                    {"id":"pending","date":"$currentDate","type":"expense","amount":9000,"currency":"NGN","sourceAccountId":"cash","category":"Food","bankStatus":"pending"},
                    {"id":"last-month","date":"$previousDate","type":"income","amount":1000,"currency":"NGN","sourceAccountId":"cash","status":"recorded"}
                ],
                "snapshots":[
                    {"date":"$previousDate","baseCurrency":"NGN","value":100000,"balances":[]},
                    {"date":"$currentDate","baseCurrency":"NGN","value":120000,"balances":[]},
                    {"date":"$currentDate","baseCurrency":"USD","value":80,"balances":[]}
                ]
            }
        }"""
        val preview = OmniPocketBackupParser.parse(raw)
        val current = preview.monthlyCashflow.last()
        assertEquals(month.toString(), current.month)
        assertEquals(2000.0, current.income, 0.0001)
        assertEquals(15700.0, current.expense, 0.0001)
        assertEquals(-13700.0, current.net, 0.0001)
        assertEquals("Subscriptions", preview.currentMonthCategories.first().category)
        assertEquals(15000.0, preview.currentMonthCategories.first().amount, 0.0001)
        assertEquals(2, preview.historicalNetWorth.size)
        assertEquals(120000.0, preview.historicalNetWorth.last().value, 0.0001)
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
