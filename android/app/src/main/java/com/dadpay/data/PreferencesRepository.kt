package com.dadpay.data

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.core.stringSetPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.dadpay.models.Beneficiary
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.first
import kotlinx.serialization.SerializationException
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

private val Context.dadPayDataStore by preferencesDataStore(
    name = "dadpay_preferences"
)

class PreferencesRepository(context: Context) {
    private val dataStore = context.applicationContext.dadPayDataStore

    private object Keys {
        val BENEFICIARIES = stringPreferencesKey("beneficiaries_json")
        val PREFERRED_SIM_ID = intPreferencesKey("preferred_sim_subscription_id")
        val SELECTED_BANKS = stringSetPreferencesKey("selected_bank_ussd_profiles")
        val SELECTED_PURPOSES = stringSetPreferencesKey("selected_finance_purposes")
        val SELECTED_OPERATORS = stringSetPreferencesKey("selected_mobile_operators")
    }

    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    val beneficiaries: Flow<List<Beneficiary>> =
        dataStore.data.map { preferences ->
            decodeBeneficiaries(preferences[Keys.BENEFICIARIES])
        }

    val preferredSimId: Flow<Int?> =
        dataStore.data.map { preferences ->
            preferences[Keys.PREFERRED_SIM_ID]
        }

    val selectedBankIds: Flow<Set<String>> = dataStore.data.map { it[Keys.SELECTED_BANKS] ?: setOf("gtbank") }
    val selectedPurposes: Flow<Set<String>> = dataStore.data.map { it[Keys.SELECTED_PURPOSES] ?: emptySet() }
    val selectedOperators: Flow<Set<String>> = dataStore.data.map { it[Keys.SELECTED_OPERATORS] ?: emptySet() }

    suspend fun saveSetupPreferences(banks: Set<String>, purposes: Set<String>, operators: Set<String>) {
        dataStore.edit { prefs ->
            prefs[Keys.SELECTED_BANKS] = banks
            prefs[Keys.SELECTED_PURPOSES] = purposes
            prefs[Keys.SELECTED_OPERATORS] = operators
        }
    }

    suspend fun saveBeneficiaries(items: List<Beneficiary>) {
        dataStore.edit { preferences ->
            preferences[Keys.BENEFICIARIES] = json.encodeToString(items)
        }
    }

    suspend fun addBeneficiary(beneficiary: Beneficiary) {
        dataStore.edit { preferences ->
            val current = decodeBeneficiaries(preferences[Keys.BENEFICIARIES])
            val updated = current
                .filterNot { it.id == beneficiary.id }
                .plus(beneficiary)
            preferences[Keys.BENEFICIARIES] = json.encodeToString(updated)
        }
    }

    suspend fun deleteBeneficiary(id: String) {
        dataStore.edit { preferences ->
            val updated = decodeBeneficiaries(preferences[Keys.BENEFICIARIES])
                .filterNot { it.id == id }
            preferences[Keys.BENEFICIARIES] = json.encodeToString(updated)
        }
    }

    suspend fun setPreferredSim(subscriptionId: Int) {
        dataStore.edit { preferences ->
            preferences[Keys.PREFERRED_SIM_ID] = subscriptionId
        }
    }

    suspend fun clearPreferredSim() {
        dataStore.edit { preferences ->
            preferences.remove(Keys.PREFERRED_SIM_ID)
        }
    }


    suspend fun exportBackupData(): JsonObject {
        val preferences = dataStore.data.first()
        val beneficiariesJson = runCatching {
            json.parseToJsonElement(preferences[Keys.BENEFICIARIES] ?: "[]")
        }.getOrDefault(JsonArray(emptyList()))
        return buildJsonObject {
            put("beneficiaries", beneficiariesJson)
            put("preferredSimSubscriptionId", preferences[Keys.PREFERRED_SIM_ID]?.let { JsonPrimitive(it) } ?: JsonNull)
            put("selectedBankIds", JsonArray((preferences[Keys.SELECTED_BANKS] ?: setOf("gtbank")).sorted().map(::JsonPrimitive)))
            put("selectedPurposes", JsonArray((preferences[Keys.SELECTED_PURPOSES] ?: emptySet()).sorted().map(::JsonPrimitive)))
            put("selectedOperators", JsonArray((preferences[Keys.SELECTED_OPERATORS] ?: emptySet()).sorted().map(::JsonPrimitive)))
        }
    }

    /** Validate every native preference before replacing the financial ledger. */
    fun validateBackupData(snapshot: JsonObject) {
        val beneficiaryRows = snapshot["beneficiaries"] as? JsonArray ?: JsonArray(emptyList())
        runCatching {
            json.decodeFromString<List<Beneficiary>>(beneficiaryRows.toString())
        }.getOrElse { throw IllegalArgumentException("The backup contains invalid saved beneficiaries.") }

        val preferredSimValue = snapshot["preferredSimSubscriptionId"]
        if (preferredSimValue != null && preferredSimValue !is JsonNull) {
            require((preferredSimValue as? JsonPrimitive)?.content?.toIntOrNull() != null) {
                "The backup contains an invalid preferred SIM selection."
            }
        }
        listOf("selectedBankIds", "selectedPurposes", "selectedOperators").forEach { key ->
            val value = snapshot[key] ?: return@forEach
            require(value is JsonArray) { "The backup contains invalid $key preferences." }
            require(value.all { it is JsonPrimitive && it.isString }) {
                "The backup contains invalid $key preferences."
            }
        }
    }

    suspend fun restoreBackupData(snapshot: JsonObject) {
        validateBackupData(snapshot)
        val beneficiaryRows = snapshot["beneficiaries"] as? JsonArray ?: JsonArray(emptyList())
        val restoredBeneficiaries = runCatching {
            json.decodeFromString<List<Beneficiary>>(beneficiaryRows.toString())
        }.getOrElse { throw IllegalArgumentException("The backup contains invalid saved beneficiaries.") }
        fun stringSet(key: String): Set<String> =
            (snapshot[key] as? JsonArray)?.mapNotNull { element -> runCatching { element.jsonPrimitive.content }.getOrNull() }?.toSet() ?: emptySet()
        val preferredSim = (snapshot["preferredSimSubscriptionId"] as? JsonPrimitive)?.content?.toIntOrNull()
        dataStore.edit { prefs ->
            prefs[Keys.BENEFICIARIES] = json.encodeToString(restoredBeneficiaries)
            if (preferredSim == null) prefs.remove(Keys.PREFERRED_SIM_ID) else prefs[Keys.PREFERRED_SIM_ID] = preferredSim
            prefs[Keys.SELECTED_BANKS] = stringSet("selectedBankIds").ifEmpty { setOf("gtbank") }
            prefs[Keys.SELECTED_PURPOSES] = stringSet("selectedPurposes")
            prefs[Keys.SELECTED_OPERATORS] = stringSet("selectedOperators")
        }
    }

    private fun decodeBeneficiaries(value: String?): List<Beneficiary> {
        if (value.isNullOrBlank()) return emptyList()
        return try {
            json.decodeFromString<List<Beneficiary>>(value)
        } catch (_: SerializationException) {
            emptyList()
        } catch (_: IllegalArgumentException) {
            emptyList()
        }
    }
}
