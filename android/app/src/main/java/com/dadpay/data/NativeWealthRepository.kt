package com.dadpay.data

import android.content.Context
import java.io.File
import java.io.FileOutputStream
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/**
 * Keeps the user's imported backup in app-private storage. The original JSON is
 * preserved byte-for-byte so future migrations can re-parse it without lossy rewrites.
 */
class NativeWealthRepository(context: Context) {
    private val backupFile = File(context.applicationContext.filesDir, "omnipocket-wealth-backup.json")

    fun readBackup(): String? {
        if (!backupFile.exists()) return null
        return backupFile.readText(Charsets.UTF_8)
    }

    fun saveBackup(rawJson: String) {
        require(rawJson.isNotBlank()) { "Backup content is empty." }
        val temporary = File(backupFile.parentFile, backupFile.name + ".tmp")
        FileOutputStream(temporary).use { output ->
            output.write(rawJson.toByteArray(Charsets.UTF_8))
            output.fd.sync()
        }
        try {
            Files.move(
                temporary.toPath(),
                backupFile.toPath(),
                StandardCopyOption.REPLACE_EXISTING,
                StandardCopyOption.ATOMIC_MOVE
            )
        } catch (_: AtomicMoveNotSupportedException) {
            Files.move(temporary.toPath(), backupFile.toPath(), StandardCopyOption.REPLACE_EXISTING)
        }
    }

    fun clearBackup() {
        if (backupFile.exists() && !backupFile.delete()) {
            error("Could not delete the local backup.")
        }
    }
}
