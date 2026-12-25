package com.dadpay.data

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class NativeWealthRepositoryRecoveryTest {
    private lateinit var repository: NativeWealthRepository

    @Before
    fun setUp() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        repository = NativeWealthRepository(context) { }
        repository.clearBackup()
    }

    @After
    fun tearDown() {
        repository.clearBackup()
    }

    @Test
    fun failedRoomSyncRestoresPreviousRecoveryCopy() = runBlocking {
        repository.saveBackup(previousBackup)
        val syncFailure = IllegalStateException("forced Room import failure")
        val failingRepository = NativeWealthRepository(
            ApplicationProvider.getApplicationContext()
        ) { throw syncFailure }

        val thrown = runCatching {
            failingRepository.saveBackupAndSync(replacementBackup)
        }.exceptionOrNull()

        assertSame(syncFailure, thrown)
        assertEquals(previousBackup, repository.readBackup())
    }

    @Test
    fun failedFirstImportRemovesNewRecoveryCopy() = runBlocking {
        val syncFailure = IllegalStateException("forced first-import failure")
        val failingRepository = NativeWealthRepository(
            ApplicationProvider.getApplicationContext()
        ) { throw syncFailure }

        val thrown = runCatching {
            failingRepository.saveBackupAndSync(replacementBackup)
        }.exceptionOrNull()

        assertSame(syncFailure, thrown)
        assertNull(repository.readBackup())
    }

    @Test
    fun successfulSyncKeepsNewRecoveryCopyAndPassesExactPayloadToRoomSync() = runBlocking {
        var syncedPayload: String? = null
        val syncingRepository = NativeWealthRepository(
            ApplicationProvider.getApplicationContext()
        ) { syncedPayload = it }

        syncingRepository.saveBackupAndSync(replacementBackup)

        assertEquals(replacementBackup, syncedPayload)
        assertEquals(replacementBackup, repository.readBackup())
    }

    private val previousBackup = """{"format":"omnipocket-backup","version":2,"data":{"marker":"previous"}}"""
    private val replacementBackup = """{"format":"omnipocket-backup","version":2,"data":{"marker":"replacement"}}"""
}
