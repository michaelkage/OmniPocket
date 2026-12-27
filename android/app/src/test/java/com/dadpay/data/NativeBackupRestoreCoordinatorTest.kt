package com.dadpay.data

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class NativeBackupRestoreCoordinatorTest {
    @Test
    fun rollsBackBothStoresWhenLedgerCommitFails() = runBlocking {
        val events = mutableListOf<String>()
        val failure = assertThrows(IllegalStateException::class.java) {
            runBlocking {
                NativeBackupRestoreCoordinator.apply(
                    applyPreferences = { events += "new-preferences" },
                    applyLedger = { events += "new-ledger"; error("Room write failed") },
                    rollbackPreferences = { events += "old-preferences" },
                    rollbackLedger = { events += "old-ledger" }
                )
            }
        }
        assertEquals("Room write failed", failure.message)
        assertEquals(listOf("new-preferences", "new-ledger", "old-ledger", "old-preferences"), events)
    }

    @Test
    fun reportsRollbackFailureWithoutHidingOriginalFailure() = runBlocking {
        val failure = assertThrows(IllegalStateException::class.java) {
            runBlocking {
                NativeBackupRestoreCoordinator.apply(
                    applyPreferences = { },
                    applyLedger = { error("commit failed") },
                    rollbackPreferences = { error("preference rollback failed") },
                    rollbackLedger = { }
                )
            }
        }
        assertEquals("Restore failed and one or more rollback steps also failed. Keep this device unchanged and contact support before retrying.", failure.message)
        assertEquals("commit failed", failure.cause?.message)
    }

    @Test
    fun cancellationStillRunsRollbackBeforePropagating() = runBlocking {
        val events = mutableListOf<String>()
        val failure = assertThrows(java.util.concurrent.CancellationException::class.java) {
            runBlocking {
                NativeBackupRestoreCoordinator.apply(
                    applyPreferences = { events += "new-preferences" },
                    applyLedger = { throw java.util.concurrent.CancellationException("cancelled") },
                    rollbackPreferences = { events += "old-preferences" },
                    rollbackLedger = { events += "old-ledger" }
                )
            }
        }
        assertEquals("cancelled", failure.message)
        assertEquals(listOf("new-preferences", "old-ledger", "old-preferences"), events)
    }

}
