package com.dadpay.data

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NativeGoogleDriveBackupTest {
    @Test
    fun historyAndRetentionIgnoreUnmanagedAppDataFiles() {
        assertTrue(NativeGoogleDriveBackup.isManagedBackupName("OmniPocket-2026-12-27T10-00-00Z.json"))
        assertFalse(NativeGoogleDriveBackup.isManagedBackupName("other-app-export.json"))
        assertFalse(NativeGoogleDriveBackup.isManagedBackupName("OmniPocket-not-json.txt"))
        assertFalse(NativeGoogleDriveBackup.isManagedBackupName("OmniPocket-.json.tmp"))
    }
}
