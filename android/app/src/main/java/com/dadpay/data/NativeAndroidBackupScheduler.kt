package com.dadpay.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.google.android.gms.auth.GoogleAuthUtil
import com.google.android.gms.auth.api.signin.GoogleSignIn
import java.security.KeyStore
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Locally wraps the backup passphrase with a non-exportable Android Keystore AES key. */
object NativeBackupPassphraseVault {
    private const val STORE = "omnipocket_backup_schedule"
    private const val VALUE = "wrapped_passphrase"
    private const val KEY_ALIAS = "omnipocket.backup.passphrase.v1"

    fun save(context: Context, passphrase: String) {
        require(passphrase.length >= 12) { "Use a backup passphrase of at least 12 characters." }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val encrypted = cipher.doFinal(passphrase.toByteArray(Charsets.UTF_8))
        context.getSharedPreferences(STORE, Context.MODE_PRIVATE).edit()
            .putString(VALUE, android.util.Base64.encodeToString(cipher.iv + encrypted, android.util.Base64.NO_WRAP))
            .apply()
    }

    fun read(context: Context): String? {
        val packed = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
            .getString(VALUE, null)?.let { android.util.Base64.decode(it, android.util.Base64.NO_WRAP) } ?: return null
        require(packed.size > 12) { "Scheduled backup encryption settings are damaged. Reconfigure the schedule." }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, packed.copyOfRange(0, 12)))
        return String(cipher.doFinal(packed.copyOfRange(12, packed.size)), Charsets.UTF_8)
    }

    fun clear(context: Context) {
        context.getSharedPreferences(STORE, Context.MODE_PRIVATE).edit().remove(VALUE).apply()
    }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .setUserAuthenticationRequired(false)
            .build())
        return generator.generateKey()
    }
}

object NativeAndroidBackupScheduler {
    private const val UNIQUE_WORK = "omnipocket-google-drive-backup"

    fun schedule(context: Context, cadence: String) {
        require(cadence == "daily" || cadence == "weekly") { "Choose daily or weekly backups." }
        val interval = if (cadence == "daily") 1L else 7L
        val request = PeriodicWorkRequestBuilder<NativeGoogleDriveBackupWorker>(interval, TimeUnit.DAYS)
            .setConstraints(Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .setRequiresBatteryNotLow(true)
                .build())
            .build()
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(UNIQUE_WORK, ExistingPeriodicWorkPolicy.UPDATE, request)
        context.getSharedPreferences("omnipocket_backup_schedule", Context.MODE_PRIVATE).edit().putString("cadence", cadence).apply()
    }

    fun disable(context: Context) {
        WorkManager.getInstance(context).cancelUniqueWork(UNIQUE_WORK)
        NativeBackupPassphraseVault.clear(context)
        context.getSharedPreferences("omnipocket_backup_schedule", Context.MODE_PRIVATE).edit().remove("cadence").apply()
    }

    fun cadence(context: Context): String =
        context.getSharedPreferences("omnipocket_backup_schedule", Context.MODE_PRIVATE).getString("cadence", "off") ?: "off"
}

/** Executes only with network and battery constraints; never restores or mutates the ledger. */
class NativeGoogleDriveBackupWorker(appContext: Context, params: WorkerParameters) : CoroutineWorker(appContext, params) {
    override suspend fun doWork(): Result {
        return try {
        val passphrase = NativeBackupPassphraseVault.read(applicationContext) ?: return Result.failure()
        val account = GoogleSignIn.getLastSignedInAccount(applicationContext) ?: return Result.retry()
        val accountHandle = account.account ?: return Result.retry()
        val raw = NativeWealthRepository(applicationContext).readBackup() ?: return Result.success()
        val token = GoogleAuthUtil.getToken(applicationContext, accountHandle, "oauth2:${NativeGoogleDriveBackup.APP_DATA_SCOPE}")
        val preferences = PreferencesRepository(applicationContext).exportBackupData()
        val bundle = OmniPocketBackupBundle.create(raw, preferences)
        val encrypted = OmniPocketBackupCrypto.encrypt(bundle, passphrase, java.time.Instant.now().toString())
        NativeGoogleDriveBackup.upload(token, encrypted)
        Result.success()
    } catch (_: com.google.android.gms.auth.UserRecoverableAuthException) {
        Result.retry()
    } catch (_: java.io.IOException) {
        Result.retry()
    } catch (_: SecurityException) {
        Result.retry()
    } catch (_: Exception) {
        Result.failure()
    }
}
}
