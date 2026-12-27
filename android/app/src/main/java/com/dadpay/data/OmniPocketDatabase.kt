package com.dadpay.data

import android.content.Context
import androidx.room.Dao
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Index
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase

/**
 * Normalized local persistence foundation.
 *
 * Each row retains its complete source JSON payload so backup fields unknown to
 * this app version survive a read/write cycle. Indexed columns support common
 * account, date, schedule and outbox queries without parsing every payload.
 *
 * This database is intentionally not wired into the UI repository yet. The
 * JSON working copy remains authoritative until the import/read migration has
 * explicit transactional rollback and regression coverage.
 */
@Entity(tableName = "accounts", indices = [Index("archived")])
data class AccountRecord(
    @PrimaryKey val id: String,
    val payloadJson: String,
    val archived: Boolean = false
)

@Entity(
    tableName = "transactions",
    indices = [Index("date"), Index("sourceAccountId"), Index("date", "id"), Index("type")]
)
data class TransactionRecord(
    @PrimaryKey val id: String,
    val payloadJson: String,
    val date: String,
    val sourceAccountId: String?,
    val type: String
)

@Entity(tableName = "goals")
data class GoalRecord(
    @PrimaryKey val id: String,
    val payloadJson: String
)

@Entity(tableName = "budgets", indices = [Index("month"), Index("category")])
data class BudgetRecord(
    @PrimaryKey val id: String,
    val payloadJson: String,
    val month: String,
    val category: String
)

@Entity(tableName = "recurring_transactions", indices = [Index("nextDueDate"), Index("active")])
data class RecurringTransactionRecord(
    @PrimaryKey val id: String,
    val payloadJson: String,
    val nextDueDate: String,
    val active: Boolean
)

@Entity(tableName = "snapshots", indices = [Index("date"), Index("baseCurrency")])
data class SnapshotRecord(
    @PrimaryKey val id: String,
    val payloadJson: String,
    val date: String,
    val baseCurrency: String
)

@Entity(tableName = "metadata")
data class MetadataRecord(
    @PrimaryKey val key: String,
    val valueJson: String
)

@Entity(tableName = "outbox", indices = [Index("status"), Index("createdAt")])
data class OutboxRecord(
    @PrimaryKey val id: String,
    val payloadJson: String,
    val status: String,
    val createdAt: Long
)

@Entity(
    tableName = "cloud_sync_pending_events",
    indices = [Index("createdAt"), Index(value = ["entityType", "entityId"])]
)
data class CloudSyncPendingEventRecord(
    @PrimaryKey val id: String,
    val deviceId: String,
    val entityType: String,
    val entityId: String,
    val revision: Long,
    val operation: String,
    val encryptedPayloadJson: String,
    val createdAt: Long,
    val attempts: Int = 0,
    val lastError: String? = null
)

@Dao
interface AccountRecordDao {
    @Query("SELECT * FROM accounts ORDER BY id")
    suspend fun getAll(): List<AccountRecord>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(rows: List<AccountRecord>)

    @Query("DELETE FROM accounts")
    suspend fun deleteAll()
}

@Dao
interface TransactionRecordDao {
    @Query("SELECT * FROM transactions ORDER BY date DESC, id DESC LIMIT :limit OFFSET :offset")
    suspend fun page(limit: Int, offset: Int): List<TransactionRecord>

    @Query("SELECT * FROM transactions WHERE sourceAccountId = :accountId ORDER BY date DESC, id DESC")
    suspend fun forAccount(accountId: String): List<TransactionRecord>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(rows: List<TransactionRecord>)

    @Query("DELETE FROM transactions")
    suspend fun deleteAll()
}

@Dao
interface GoalRecordDao {
    @Query("SELECT * FROM goals ORDER BY id")
    suspend fun getAll(): List<GoalRecord>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(rows: List<GoalRecord>)

    @Query("DELETE FROM goals")
    suspend fun deleteAll()
}

@Dao
interface BudgetRecordDao {
    @Query("SELECT * FROM budgets ORDER BY month DESC, category")
    suspend fun getAll(): List<BudgetRecord>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(rows: List<BudgetRecord>)

    @Query("DELETE FROM budgets")
    suspend fun deleteAll()
}

@Dao
interface RecurringTransactionRecordDao {
    @Query("SELECT * FROM recurring_transactions ORDER BY nextDueDate, id")
    suspend fun getAll(): List<RecurringTransactionRecord>

    @Query("SELECT * FROM recurring_transactions WHERE active = 1 AND nextDueDate <= :date ORDER BY nextDueDate, id")
    suspend fun dueOnOrBefore(date: String): List<RecurringTransactionRecord>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(rows: List<RecurringTransactionRecord>)

    @Query("DELETE FROM recurring_transactions")
    suspend fun deleteAll()
}

@Dao
interface SnapshotRecordDao {
    @Query("SELECT * FROM snapshots ORDER BY date DESC LIMIT :limit")
    suspend fun latest(limit: Int): List<SnapshotRecord>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(rows: List<SnapshotRecord>)

    @Query("DELETE FROM snapshots")
    suspend fun deleteAll()
}

@Dao
interface MetadataRecordDao {
    @Query("SELECT * FROM metadata WHERE `key` = :key LIMIT 1")
    suspend fun get(key: String): MetadataRecord?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun put(record: MetadataRecord)

    @Query("DELETE FROM metadata")
    suspend fun deleteAll()
}

@Dao
interface OutboxRecordDao {
    @Query("SELECT * FROM outbox WHERE status = :status ORDER BY createdAt, id")
    suspend fun byStatus(status: String): List<OutboxRecord>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(record: OutboxRecord)

    @Query("DELETE FROM outbox WHERE id = :id")
    suspend fun delete(id: String)

    @Query("DELETE FROM outbox")
    suspend fun deleteAll()
}

@Dao
interface CloudSyncPendingEventDao {
    @Query("SELECT * FROM cloud_sync_pending_events ORDER BY createdAt, id LIMIT :limit")
    suspend fun pending(limit: Int): List<CloudSyncPendingEventRecord>

    @Query("SELECT * FROM cloud_sync_pending_events WHERE id = :id LIMIT 1")
    suspend fun find(id: String): CloudSyncPendingEventRecord?

    @Query("SELECT * FROM cloud_sync_pending_events WHERE entityType = :entityType AND entityId = :entityId ORDER BY revision")
    suspend fun forEntity(entityType: String, entityId: String): List<CloudSyncPendingEventRecord>

    @Query("SELECT COUNT(*) FROM cloud_sync_pending_events")
    suspend fun count(): Int

    @Insert(onConflict = OnConflictStrategy.ABORT)
    suspend fun insert(record: CloudSyncPendingEventRecord)

    @Query("UPDATE cloud_sync_pending_events SET attempts = attempts + 1, lastError = :message WHERE id = :id")
    suspend fun recordFailure(id: String, message: String)

    @Query("DELETE FROM cloud_sync_pending_events WHERE id = :id")
    suspend fun delete(id: String)

    @Query("DELETE FROM cloud_sync_pending_events")
    suspend fun deleteAll()
}

@Database(
    entities = [
        AccountRecord::class,
        TransactionRecord::class,
        GoalRecord::class,
        BudgetRecord::class,
        RecurringTransactionRecord::class,
        SnapshotRecord::class,
        MetadataRecord::class,
        OutboxRecord::class,
        CloudSyncPendingEventRecord::class
    ],
    version = 2,
    exportSchema = true
)
abstract class OmniPocketDatabase : RoomDatabase() {
    abstract fun accounts(): AccountRecordDao
    abstract fun transactions(): TransactionRecordDao
    abstract fun goals(): GoalRecordDao
    abstract fun budgets(): BudgetRecordDao
    abstract fun recurringTransactions(): RecurringTransactionRecordDao
    abstract fun snapshots(): SnapshotRecordDao
    abstract fun metadata(): MetadataRecordDao
    abstract fun outbox(): OutboxRecordDao
    abstract fun cloudSyncPendingEvents(): CloudSyncPendingEventDao

    companion object {
        val MIGRATION_1_2 = object : Migration(1, 2) {
            override fun migrate(database: SupportSQLiteDatabase) {
                database.execSQL(
                    "CREATE TABLE IF NOT EXISTS cloud_sync_pending_events (" +
                        "id TEXT NOT NULL, deviceId TEXT NOT NULL, entityType TEXT NOT NULL, " +
                        "entityId TEXT NOT NULL, revision INTEGER NOT NULL, operation TEXT NOT NULL, " +
                        "encryptedPayloadJson TEXT NOT NULL, createdAt INTEGER NOT NULL, " +
                        "attempts INTEGER NOT NULL, lastError TEXT, PRIMARY KEY(id))"
                )
                database.execSQL("CREATE INDEX IF NOT EXISTS index_cloud_sync_pending_events_createdAt ON cloud_sync_pending_events(createdAt)")
                database.execSQL("CREATE INDEX IF NOT EXISTS index_cloud_sync_pending_events_entityType_entityId ON cloud_sync_pending_events(entityType, entityId)")
            }
        }
        @Volatile private var instance: OmniPocketDatabase? = null

        fun getInstance(context: Context): OmniPocketDatabase =
            instance ?: synchronized(this) {
                instance ?: Room.databaseBuilder(
                    context.applicationContext,
                    OmniPocketDatabase::class.java,
                    "omnipocket.db"
                ).addMigrations(MIGRATION_1_2).build().also { instance = it }
            }
    }
}
