package com.dadpay.data

import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class NativeWealthRepositoryTest {
    private val repository = NativeWealthRepositoryTestAccess()

    @Test
    fun appendsIncomeWithoutDroppingExistingBackupData() {
        val updated = repository.appendTransaction(
            fixture, "cash", "income", 2500.0, "2026-12-24", "Salary", "December pay"
        )
        val root = kotlinx.serialization.json.Json.parseToJsonElement(updated).jsonObject
        val data = root.getValue("data").jsonObject
        val rows = data.getValue("transactions").jsonArray
        assertEquals(1, rows.size)
        assertEquals("income", rows.single().jsonObject.getValue("type").jsonPrimitive.content)
        assertEquals("NGN", rows.single().jsonObject.getValue("currency").jsonPrimitive.content)
        assertEquals("cash", rows.single().jsonObject.getValue("sourceAccountId").jsonPrimitive.content)
        assertEquals("keep-me", data.getValue("settings").jsonObject.getValue("marker").jsonPrimitive.content)
    }

    @Test
    fun appendsGoalForSelectedAccount() {
        val updated = repository.appendGoal(fixture, "Emergency fund", 50000.0, "NGN", listOf("cash"))
        val data = kotlinx.serialization.json.Json.parseToJsonElement(updated).jsonObject.getValue("data").jsonObject
        val goal = data.getValue("goals").jsonArray.single().jsonObject
        assertEquals("Emergency fund", goal.getValue("name").jsonPrimitive.content)
        assertEquals("cash", goal.getValue("accountIds").jsonArray.single().jsonPrimitive.content)
    }

    @Test
    fun createsMonthlyCategoryBudgetAndRejectsDuplicate() {
        val withBudget = NativeWealthJsonMutations.appendBudget(fixture, "Food", "2026-12", 50000.0, "ngn")
        val data = kotlinx.serialization.json.Json.parseToJsonElement(withBudget).jsonObject.getValue("data").jsonObject
        val budget = data.getValue("budgets").jsonArray.single().jsonObject
        assertEquals("Food", budget.getValue("category").jsonPrimitive.content)
        assertEquals("NGN", budget.getValue("currency").jsonPrimitive.content)
        assertThrows(IllegalArgumentException::class.java) {
            NativeWealthJsonMutations.appendBudget(withBudget, "food", "2026-12", 60000.0, "NGN")
        }
    }

    @Test
    fun rejectsInvalidBudgetMonthAndLimit() {
        assertThrows(IllegalArgumentException::class.java) {
            NativeWealthJsonMutations.appendBudget(fixture, "Food", "December", 500.0, "NGN")
        }
        assertThrows(IllegalArgumentException::class.java) {
            NativeWealthJsonMutations.appendBudget(fixture, "Food", "2026-12", 0.0, "NGN")
        }
    }

    @Test
    fun statementImportSkipsDuplicateRowsAndPreservesBackupMetadata() {
        val row = StatementRow("2026-12-24", "Coffee shop", 1200.0, "NGN", "expense", "Food")
        val result = NativeWealthJsonMutations.importStatementRows(fixture, "cash", listOf(row, row))
        assertEquals(1, result.result.imported)
        assertEquals(1, result.result.duplicatesSkipped)
        val data = kotlinx.serialization.json.Json.parseToJsonElement(result.rawJson).jsonObject.getValue("data").jsonObject
        assertEquals(1, data.getValue("transactions").jsonArray.size)
        assertEquals("keep-me", data.getValue("settings").jsonObject.getValue("marker").jsonPrimitive.content)
    }

    @Test(expected = IllegalArgumentException::class)
    fun statementImportRejectsCurrencyMismatch() {
        NativeWealthJsonMutations.importStatementRows(
            fixture, "cash",
            listOf(StatementRow("2026-12-24", "Foreign currency", 20.0, "USD", "expense", null))
        )
    }

    @Test
    fun addsAccountWithOpeningBalanceAndCanArchiveIt() {
        val withAccount = NativeWealthJsonMutations.appendAccount(fixture, "Savings", "usd", 150.0)
        val parsed = kotlinx.serialization.json.Json.parseToJsonElement(withAccount).jsonObject
        val accounts = parsed.getValue("data").jsonObject.getValue("accounts").jsonArray
        val created = accounts.last().jsonObject
        assertEquals("USD", created.getValue("currency").jsonPrimitive.content)
        assertEquals("150.0", created.getValue("openingBalance").jsonPrimitive.content)
        val archived = NativeWealthJsonMutations.setAccountArchived(
            withAccount, created.getValue("id").jsonPrimitive.content, true
        )
        val archivedRow = kotlinx.serialization.json.Json.parseToJsonElement(archived).jsonObject
            .getValue("data").jsonObject.getValue("accounts").jsonArray.last().jsonObject
        assertEquals("true", archivedRow.getValue("archived").jsonPrimitive.content)
    }

    @Test
    fun rejectsEntriesForArchivedAccounts() {
        assertThrows(IllegalArgumentException::class.java) {
            repository.appendTransaction(fixture.replace("\"archived\":false", "\"archived\":true"), "cash", "expense", 10.0, "2026-12-24", "Food", "")
        }
    }

    @Test
    fun editsTransactionWithoutDroppingUnrelatedMetadata() {
        val created = repository.appendTransaction(fixture, "cash", "expense", 1200.0, "2026-12-24", "Food", "Lunch")
        val data = kotlinx.serialization.json.Json.parseToJsonElement(created).jsonObject.getValue("data").jsonObject
        val id = data.getValue("transactions").jsonArray.single().jsonObject.getValue("id").jsonPrimitive.content
        val edited = NativeWealthJsonMutations.updateTransaction(
            created, id, "cash", "income", 2500.0, "2026-12-23", "Salary", "Correction"
        )
        val root = kotlinx.serialization.json.Json.parseToJsonElement(edited).jsonObject
        val row = root.getValue("data").jsonObject.getValue("transactions").jsonArray.single().jsonObject
        assertEquals("income", row.getValue("type").jsonPrimitive.content)
        assertEquals("2500.0", row.getValue("amount").jsonPrimitive.content)
        assertEquals("Correction", row.getValue("note").jsonPrimitive.content)
        assertEquals("keep-me", root.getValue("data").jsonObject.getValue("settings").jsonObject.getValue("marker").jsonPrimitive.content)
    }

    @Test
    fun deletesOnlyTheSelectedTransaction() {
        val first = repository.appendTransaction(fixture, "cash", "expense", 1200.0, "2026-12-24", "Food", "Lunch")
        val firstId = kotlinx.serialization.json.Json.parseToJsonElement(first).jsonObject.getValue("data").jsonObject
            .getValue("transactions").jsonArray.single().jsonObject.getValue("id").jsonPrimitive.content
        val second = repository.appendTransaction(first, "cash", "income", 5000.0, "2026-12-24", "Work", "Pay")
        val secondId = kotlinx.serialization.json.Json.parseToJsonElement(second).jsonObject.getValue("data").jsonObject
            .getValue("transactions").jsonArray.last().jsonObject.getValue("id").jsonPrimitive.content
        val deleted = NativeWealthJsonMutations.deleteTransaction(second, firstId)
        val rows = kotlinx.serialization.json.Json.parseToJsonElement(deleted).jsonObject.getValue("data").jsonObject
            .getValue("transactions").jsonArray
        assertEquals(1, rows.size)
        assertEquals(secondId, rows.single().jsonObject.getValue("id").jsonPrimitive.content)
    }


    @Test
    fun recurringSchedulePostsExplicitlyAndAdvancesMonthlyWithoutDateDrift() {
        val scheduled = NativeWealthJsonMutations.appendRecurring(
            fixture, "Rent", "expense", 75000.0, "cash", "2026-01-31",
            "monthly", "Housing", "Monthly rent", "2026-03-31"
        )
        val root = kotlinx.serialization.json.Json.parseToJsonElement(scheduled).jsonObject
        val data = root.getValue("data").jsonObject
        val item = data.getValue("recurringTransactions").jsonArray.single().jsonObject
        val id = item.getValue("id").jsonPrimitive.content
        assertEquals(0, data.getValue("transactions").jsonArray.size)
        assertEquals("2026-01-31", item.getValue("nextDueDate").jsonPrimitive.content)

        val first = NativeWealthJsonMutations.postRecurringOccurrence(scheduled, id, "2026-01-31")
        val firstData = kotlinx.serialization.json.Json.parseToJsonElement(first).jsonObject.getValue("data").jsonObject
        assertEquals(1, firstData.getValue("transactions").jsonArray.size)
        val firstTx = firstData.getValue("transactions").jsonArray.single().jsonObject
        assertEquals("2026-01-31", firstTx.getValue("date").jsonPrimitive.content)
        assertEquals(id, firstTx.getValue("recurringId").jsonPrimitive.content)
        assertEquals("2026-02-28", firstData.getValue("recurringTransactions").jsonArray.single().jsonObject.getValue("nextDueDate").jsonPrimitive.content)

        assertThrows(IllegalArgumentException::class.java) {
            NativeWealthJsonMutations.postRecurringOccurrence(first, id, "2026-01-31")
        }
        val second = NativeWealthJsonMutations.postRecurringOccurrence(first, id, "2026-02-28")
        val secondData = kotlinx.serialization.json.Json.parseToJsonElement(second).jsonObject.getValue("data").jsonObject
        assertEquals("2026-03-31", secondData.getValue("recurringTransactions").jsonArray.single().jsonObject.getValue("nextDueDate").jsonPrimitive.content)
        val third = NativeWealthJsonMutations.postRecurringOccurrence(second, id, "2026-03-31")
        val thirdSchedule = kotlinx.serialization.json.Json.parseToJsonElement(third).jsonObject.getValue("data").jsonObject
            .getValue("recurringTransactions").jsonArray.single().jsonObject
        assertEquals("false", thirdSchedule.getValue("active").jsonPrimitive.content)
    }

    @Test
    fun recurringOccurrenceCannotBePostedBeforeItsDueDate() {
        val scheduled = NativeWealthJsonMutations.appendRecurring(
            fixture, "Salary", "income", 250000.0, "cash", "2026-12-31",
            "monthly", "Salary", "", null
        )
        val id = kotlinx.serialization.json.Json.parseToJsonElement(scheduled).jsonObject.getValue("data").jsonObject
            .getValue("recurringTransactions").jsonArray.single().jsonObject.getValue("id").jsonPrimitive.content
        assertThrows(IllegalArgumentException::class.java) {
            NativeWealthJsonMutations.postRecurringOccurrence(scheduled, id, "2027-01-31")
        }
    }


    @Test
    fun recurringOccurrenceCannotBePostedAheadOfItsDueDate() {
        val scheduled = NativeWealthJsonMutations.appendRecurring(
            fixture, "Salary", "income", 250000.0, "cash", "2026-12-31",
            "monthly", "Salary", "", null
        )
        val id = kotlinx.serialization.json.Json.parseToJsonElement(scheduled).jsonObject.getValue("data").jsonObject
            .getValue("recurringTransactions").jsonArray.single().jsonObject.getValue("id").jsonPrimitive.content
        assertThrows(IllegalArgumentException::class.java) {
            NativeWealthJsonMutations.postRecurringOccurrence(scheduled, id, "2026-12-31")
        }
    }

    private val fixture = """{
        "format":"omnipocket-backup","version":2,
        "data":{
            "settings":{"baseCurrency":"NGN","marker":"keep-me"},
            "accounts":[{"id":"cash","name":"Cash","currency":"NGN","openingBalance":1000,"archived":false}],
            "transactions":[],
            "goals":[]
        }
    }"""
}

/** Pure JSON transformation methods tested without constructing an Android Context. */
private class NativeWealthRepositoryTestAccess {
    fun appendTransaction(raw: String, accountId: String, type: String, amount: Double, date: String, category: String, note: String) =
        NativeWealthJsonMutations.appendTransaction(raw, accountId, type, amount, date, category, note)
    fun appendGoal(raw: String, name: String, target: Double, currency: String, accountIds: List<String>) =
        NativeWealthJsonMutations.appendGoal(raw, name, target, currency, accountIds)
}
