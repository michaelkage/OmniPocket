package com.dadpay.data

import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.time.Instant

data class NativeDriveBackupFile(val id: String, val name: String, val createdTime: String)

class DriveAuthorizationRequiredException(message: String) : java.io.IOException(message)

/** Minimal Drive REST client limited to the private appDataFolder. Call only from Dispatchers.IO. */
object NativeGoogleDriveBackup {
    const val APP_DATA_SCOPE = "https://www.googleapis.com/auth/drive.appdata"
    private const val API = "https://www.googleapis.com/drive/v3"
    private const val UPLOAD = "https://www.googleapis.com/upload/drive/v3"

    fun list(token: String): List<NativeDriveBackupFile> {
        val query = URLEncoder.encode("'appDataFolder' in parents and trashed=false", "UTF-8")
        val fields = URLEncoder.encode("files(id,name,createdTime)", "UTF-8")
        val response = request("$API/files?q=$query&orderBy=createdTime%20desc&pageSize=100&fields=$fields", token)
        val files = JSONObject(response).optJSONArray("files") ?: return emptyList()
        return (0 until files.length()).mapNotNull { index ->
            val item = files.optJSONObject(index) ?: return@mapNotNull null
            val id = item.optString("id").takeIf(String::isNotBlank) ?: return@mapNotNull null
            val name = item.optString("name")
            if (!isManagedBackupName(name)) return@mapNotNull null
            NativeDriveBackupFile(id, name, item.optString("createdTime"))
        }
    }

    internal fun isManagedBackupName(name: String): Boolean =
        name.startsWith("OmniPocket-") && name.endsWith(".json")

    fun upload(token: String, encryptedBackup: String): NativeDriveBackupFile {
        val boundary = "omnipocket-${System.nanoTime()}"
        val metadata = JSONObject()
            .put("name", "OmniPocket-${Instant.now().toString().replace(":", "-")}.json")
            .put("mimeType", "application/json")
            .put("parents", org.json.JSONArray().put("appDataFolder"))
        val body = ByteArrayOutputStream()
        body.write("--$boundary\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n".toByteArray())
        body.write(metadata.toString().toByteArray(Charsets.UTF_8))
        body.write("\r\n--$boundary\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n".toByteArray())
        body.write(encryptedBackup.toByteArray(Charsets.UTF_8))
        body.write("\r\n--$boundary--".toByteArray())
        val response = request(
            "$UPLOAD/files?uploadType=multipart&fields=id,name,createdTime",
            token,
            method = "POST",
            contentType = "multipart/related; boundary=$boundary",
            payload = body.toByteArray()
        )
        val json = JSONObject(response)
        val id = json.optString("id").takeIf(String::isNotBlank) ?: error("Google Drive did not return a backup ID.")
        val saved = NativeDriveBackupFile(id, json.optString("name"), json.optString("createdTime"))
        prune(token)
        return saved
    }

    fun download(token: String, fileId: String): String {
        require(fileId.matches(Regex("[A-Za-z0-9_-]+"))) { "Invalid Google Drive backup ID." }
        return request("$API/files/$fileId?alt=media", token)
    }

    fun delete(token: String, fileId: String) {
        require(fileId.matches(Regex("[A-Za-z0-9_-]+"))) { "Invalid Google Drive backup ID." }
        request("$API/files/$fileId", token, method = "DELETE", acceptedEmpty = true)
    }

    private fun prune(token: String) {
        list(token).drop(10).forEach { file -> runCatching { delete(token, file.id) } }
    }

    private fun request(
        endpoint: String,
        token: String,
        method: String = "GET",
        contentType: String? = null,
        payload: ByteArray? = null,
        acceptedEmpty: Boolean = false
    ): String {
        require(token.isNotBlank()) { "Google Drive authorization is missing. Connect your account again." }
        val connection = (URL(endpoint).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 20_000
            readTimeout = 45_000
            setRequestProperty("Authorization", "Bearer $token")
            if (contentType != null) setRequestProperty("Content-Type", contentType)
            if (payload != null) {
                doOutput = true
                setFixedLengthStreamingMode(payload.size)
            }
        }
        try {
            if (payload != null) connection.outputStream.use { it.write(payload) }
            val status = connection.responseCode
            if (status !in 200..299) {
                val detail = connection.errorStream?.bufferedReader()?.use { it.readText() }.orEmpty()
                throw IllegalStateException(
                    when (status) {
                        401 -> throw DriveAuthorizationRequiredException("Google Drive authorization expired. Open OmniPocket and reconnect your Google account.")
                        403 -> "Google Drive denied app-data access. Check the Drive API and consent settings."
                        404 -> "That Google Drive backup no longer exists."
                        else -> "Google Drive request failed (HTTP $status).${detail.take(240)}"
                    }
                )
            }
            if (acceptedEmpty || status == HttpURLConnection.HTTP_NO_CONTENT) return ""
            return connection.inputStream.bufferedReader().use { it.readText() }
        } finally {
            connection.disconnect()
        }
    }
}
