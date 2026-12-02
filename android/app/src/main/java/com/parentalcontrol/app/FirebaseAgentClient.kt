package com.parentalcontrol.app

import android.content.Context
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

data class AgentConfig(
    val serverUrl: String,
    val deviceId: String?,
    val deviceToken: String?,
    val deviceName: String?,
)

data class PairingClaimResponse(
    val ok: Boolean,
    val requestId: String? = null,
    val message: String? = null,
)

data class DevicePolicyRules(
    val dailyLimitMinutes: Int,
    val usedTodayMinutes: Int,
    val bedtimeEnabled: Boolean,
    val bedtimeStart: String,
    val bedtimeEnd: String,
    val isDeviceLocked: Boolean,
)

class FirebaseAgentClient(context: Context) {
    private val prefs = context.getSharedPreferences("parental_access_agent", Context.MODE_PRIVATE)

    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .build()

    fun getConfig(): AgentConfig {
        return AgentConfig(
            serverUrl = prefs.getString("server_url", DEFAULT_SERVER_URL) ?: DEFAULT_SERVER_URL,
            deviceId = prefs.getString("device_id", null),
            deviceToken = prefs.getString("device_token", null),
            deviceName = prefs.getString("device_name", null),
        )
    }

    fun saveServerUrl(url: String) {
        val clean = url.trim().trimEnd('/')
        if (clean.startsWith("https://")) {
            prefs.edit().putString("server_url", clean).apply()
        }
    }

    fun saveDeviceCredentials(deviceId: String, deviceToken: String, deviceName: String) {
        prefs.edit()
            .putString("device_id", deviceId)
            .putString("device_token", deviceToken)
            .putString("device_name", deviceName)
            .apply()
    }

    fun claimPairing(
        pairingToken: String?,
        oneTimeCode: String?,
        deviceName: String,
        deviceModel: String,
        androidVersion: String,
    ): PairingClaimResponse {
        val cfg = getConfig()
        val body = JSONObject().apply {
            if (!pairingToken.isNullOrBlank()) put("pairingToken", pairingToken)
            if (!oneTimeCode.isNullOrBlank()) put("oneTimeCode", oneTimeCode)
            put("deviceName", deviceName)
            put("deviceModel", deviceModel)
            put("androidVersion", androidVersion)
        }
        val req = Request.Builder()
            .url("${cfg.serverUrl}/api/pairing/claim")
            .post(body.toString().toRequestBody(JSON_MEDIA))
            .build()

        client.newCall(req).execute().use { res ->
            val raw = res.body?.string() ?: "{}"
            val json = JSONObject(raw)
            if (!res.isSuccessful) {
                return PairingClaimResponse(
                    ok = false,
                    message = json.optString("error", "Pairing failed (${res.code})"),
                )
            }
            return PairingClaimResponse(
                ok = true,
                requestId = json.optString("requestId"),
                message = "Awaiting guardian approval",
            )
        }
    }

    fun syncTelemetry(
        batteryLevel: Int,
        isCharging: Boolean,
        networkType: String,
        internetConnected: Boolean,
        availableStorageMb: Long,
        totalStorageMb: Long,
        appUsageItems: List<AppUsageSummary>,
        fcmToken: String? = null,
    ): DevicePolicyRules? {
        val cfg = getConfig()
        val token = cfg.deviceToken ?: return null

        val usageArray = JSONArray()
        for (item in appUsageItems) {
            usageArray.put(
                JSONObject().apply {
                    put("packageName", item.packageName)
                    put("appName", item.appName)
                    put("dailyMinutes", item.dailyMinutes)
                    put("category", item.category)
                }
            )
        }

        val payload = JSONObject().apply {
            put("batteryLevel", batteryLevel)
            put("isCharging", isCharging)
            put("networkType", networkType)
            put("internetConnected", internetConnected)
            put("availableStorageMb", availableStorageMb)
            put("totalStorageMb", totalStorageMb)
            put("appUsage", usageArray)
            if (!fcmToken.isNullOrBlank()) put("fcmToken", fcmToken)
        }

        val req = Request.Builder()
            .url("${cfg.serverUrl}/api/device-agent/sync")
            .header("Authorization", "Bearer $token")
            .post(payload.toString().toRequestBody(JSON_MEDIA))
            .build()

        client.newCall(req).execute().use { res ->
            if (!res.isSuccessful) return null
            val json = JSONObject(res.body?.string() ?: "{}")
            val rules = json.optJSONObject("rules") ?: return null
            return DevicePolicyRules(
                dailyLimitMinutes = rules.optInt("daily_limit_minutes", 120),
                usedTodayMinutes = rules.optInt("used_today_minutes", 0),
                bedtimeEnabled = rules.optInt("bedtime_enabled", 1) == 1,
                bedtimeStart = rules.optString("bedtime_start", "21:00"),
                bedtimeEnd = rules.optString("bedtime_end", "07:00"),
                isDeviceLocked = rules.optInt("is_device_locked", 0) == 1,
            )
        }
    }

    companion object {
        private const val DEFAULT_SERVER_URL = "https://ais-pre-fpjfxm7n3uccbh5buhofbm-877216945243.us-east1.run.app"
        private val JSON_MEDIA = "application/json; charset=utf-8".toMediaType()
    }
}
