package com.dadpay.diagnostics

import android.os.SystemClock
import java.net.HttpURLConnection
import java.net.URL
import javax.net.ssl.HttpsURLConnection

/**
 * A small, explicit HTTPS reachability check.
 *
 * This is not a bandwidth test or ICMP ping. It measures the time required
 * for DNS/TLS/HTTP to reach Android's commonly used connectivity-check endpoint.
 */
object ConnectivityProbe {
    sealed interface Result {
        data class Success(val latencyMs: Long) : Result
        data object Failed : Result
    }

    private const val ENDPOINT = "https://connectivitycheck.gstatic.com/generate_204"
    private const val TIMEOUT_MS = 4_000

    fun run(): Result {
        var connection: HttpsURLConnection? = null
        return try {
            connection = (URL(ENDPOINT).openConnection() as HttpsURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = TIMEOUT_MS
                readTimeout = TIMEOUT_MS
                useCaches = false
                instanceFollowRedirects = false
                setRequestProperty("Cache-Control", "no-cache")
                setRequestProperty("User-Agent", "DadPay-ConnectivityCheck")
            }

            val startedAt = SystemClock.elapsedRealtime()
            connection.connect()
            val responseCode = connection.responseCode
            val elapsed = SystemClock.elapsedRealtime() - startedAt

            if (responseCode == HttpURLConnection.HTTP_NO_CONTENT) {
                Result.Success(elapsed)
            } else {
                Result.Failed
            }
        } catch (_: Exception) {
            Result.Failed
        } finally {
            connection?.disconnect()
        }
    }
}
