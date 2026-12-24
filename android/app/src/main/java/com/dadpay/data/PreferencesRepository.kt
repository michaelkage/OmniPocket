package com.dadpay.data

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.dadpay.models.Beneficiary
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.serialization.SerializationException
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

private val Context.dadPayDataStore by preferencesDataStore(
    name = "dadpay_preferences"
)

class PreferencesRepository(context: Context) {
    private val dataStore = context.applicationContext.dadPayDataStore

    private object Keys {
        val BENEFICIARIES = stringPreferencesKey("beneficiaries_json")
        val PREFERRED_SIM_ID = intPreferencesKey("preferred_sim_subscription_id")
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
