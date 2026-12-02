package com.parentalcontrol

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Environment
import android.os.StatFs
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Background Android WorkManager CoroutineWorker that reads real device hardware metrics
 * (battery, connectivity, internal storage) and aggregate daily UsageStats, then syncs over HTTPS.
 */
class DeviceSyncWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build()

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val prefs = applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val serverBaseUrl = prefs.getString(KEY_SERVER_BASE_URL, null)
        val deviceToken = prefs.getString(KEY_DEVICE_TOKEN, null)

        if (serverBaseUrl.isNullOrBlank() || deviceToken.isNullOrBlank()) {
            return@withContext Result.success()
        }

        val (batteryLevel, isCharging) = readBatteryInfo()
        val (networkType, internetConnected) = readNetworkInfo()
        val (availableMb, totalMb) = readStorageInfo()
        val usageEntries = UsageStatsHelper.queryDailyAppUsage(applicationContext)
        val usedTodayMinutes = usageEntries.sumOf { it.totalTimeMinutes }

        val appsArray = JSONArray()
        for (entry in usageEntries) {
            appsArray.put(JSONObject().apply {
                put("packageName", entry.packageName)
                put("appName", entry.appName)
                put("category", "Android App")
                put("dailyMinutes", entry.totalTimeMinutes)
            })
        }

        val payload = JSONObject().apply {
            put("batteryLevel", batteryLevel)
            put("isCharging", isCharging)
            put("networkType", networkType)
            put("internetConnected", internetConnected)
            put("availableStorageMb", availableMb)
            put("totalStorageMb", totalMb)
            put("usedTodayMinutes", usedTodayMinutes)
            put("apps", appsArray)
        }

        val request = Request.Builder()
            .url("${serverBaseUrl.trimEnd('/')}/api/device-agent/sync")
            .header("Authorization", "Bearer $deviceToken")
            .header("Content-Type", "application/json")
            .post(payload.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
            .build()

        return@withContext try {
            client.newCall(request).execute().use { resp ->
                if (resp.isSuccessful) Result.success() else Result.retry()
            }
        } catch (_: Exception) {
            Result.retry()
        }
    }

    private fun readBatteryInfo(): Pair<Int, Boolean> {
        val intent = applicationContext.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = intent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = intent?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
        val status = intent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
        val pct = if (level >= 0 && scale > 0) ((level * 100f) / scale).toInt().coerceIn(0, 100) else 0
        val charging = status == BatteryManager.BATTERY_STATUS_CHARGING ||
            status == BatteryManager.BATTERY_STATUS_FULL
        return pct to charging
    }

    private fun readNetworkInfo(): Pair<String, Boolean> {
        val cm = applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val network = cm.activeNetwork ?: return "Offline" to false
        val caps = cm.getNetworkCapabilities(network) ?: return "Offline" to false
        val validated = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        val type = when {
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "Cellular"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "Ethernet"
            else -> "Connected"
        }
        return type to validated
    }

    private fun readStorageInfo(): Pair<Long, Long> {
        val stat = StatFs(Environment.getDataDirectory().path)
        val availableMb = stat.availableBytes / (1024L * 1024L)
        val totalMb = stat.totalBytes / (1024L * 1024L)
        return availableMb to totalMb
    }

    companion object {
        const val PREFS_NAME = "parental_control_prefs"
        const val KEY_SERVER_BASE_URL = "server_base_url"
        const val KEY_DEVICE_TOKEN = "device_token"
    }
}
