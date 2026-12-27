package com.dadpay.data

import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext

/**
 * Coordinates restore across DataStore and the local ledger/Room mirror.
 * Each store has its own transaction boundary, so failures trigger compensating
 * rollback of every store that may have been touched.
 */
internal object NativeBackupRestoreCoordinator {
    suspend fun apply(
        applyPreferences: suspend () -> Unit,
        applyLedger: suspend () -> Unit,
        rollbackPreferences: suspend () -> Unit,
        rollbackLedger: suspend () -> Unit
    ) {
        try {
            applyPreferences()
            applyLedger()
        } catch (failure: Throwable) {
            withContext(NonCancellable) {
                runCatching { rollbackLedger() }.exceptionOrNull()?.let(failure::addSuppressed)
                runCatching { rollbackPreferences() }.exceptionOrNull()?.let(failure::addSuppressed)
            }
            if (failure.suppressed.isNotEmpty()) {
                throw IllegalStateException(
                    "Restore failed and one or more rollback steps also failed. Keep this device unchanged and contact support before retrying.",
                    failure
                )
            }
            throw failure
        }
    }
}
