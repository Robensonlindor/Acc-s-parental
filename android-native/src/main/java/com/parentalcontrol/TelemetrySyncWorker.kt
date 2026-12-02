package com.parentalcontrol

import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.util.Log
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.google.firebase.firestore.FieldValue
import kotlinx.coroutines.tasks.await
import java.util.Calendar

/**
 * Background Android WorkManager worker for device status, battery, and authorized
 * UsageStatsManager synchronization with Cloud Firestore & Firebase Cloud Functions.
 * Respects Android Doze/Standby constraints and never collects private messages or keystrokes.
 */
class TelemetrySyncWorker(
    appContext: Context,
    workerParams: WorkerParameters
) : CoroutineWorker(appContext, workerParams) {

    override suspend fun doWork(): Result {
        val prefs = applicationContext.getSharedPreferences("parental_agent_prefs", Context.MODE_PRIVATE)
        val deviceId = prefs.getString("paired_device_id", null) ?: return Result.success()

        val authUser = FirebaseAgentClient.auth(applicationContext).currentUser
        if (authUser == null || !authUser.isEmailVerified) {
            return Result.retry()
        }

        val batteryInfo = readBatteryStatus()
        val netInfo = readNetworkStatus()
        val usageSummary = readUsageMinutesToday()

        return try {
            // Attempt secure Cloud Function call (App Check + Auth enforced)
            val syncedViaFunction = FirebaseAgentClient.syncTelemetryViaCloudFunction(
                context = applicationContext,
                deviceId = deviceId,
                batteryLevel = batteryInfo.first,
                isCharging = batteryInfo.second,
                networkType = netInfo.first,
                internetConnected = netInfo.second,
                usedTodayMinutes = usageSummary.first
            )

            // Fallback / direct Firestore update scoped by hardened firestore.rules
            if (!syncedViaFunction) {
                val db = FirebaseAgentClient.firestore(applicationContext)
                db.collection("child_devices").document(deviceId).update(
                    mapOf(
                        "batteryLevel" to batteryInfo.first,
                        "isCharging" to batteryInfo.second,
                        "networkType" to netInfo.first,
                        "internetConnected" to netInfo.second,
                        "onlineStatus" to "online",
                        "lastSyncAt" to FieldValue.serverTimestamp(),
                        "updatedAt" to FieldValue.serverTimestamp()
                    )
                ).await()
            }

            Result.success()
        } catch (err: Exception) {
            Log.w("TelemetrySyncWorker", "Sync attempt failed, retrying: ${err.message}")
            Result.retry()
        }
    }

    private fun readBatteryStatus(): Pair<Int, Boolean> {
        val intent = applicationContext.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = intent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = intent?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
        val pct = if (level >= 0 && scale > 0) ((level * 100f) / scale).toInt().coerceIn(0, 100) else 85
        val status = intent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
        val charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL
        return Pair(pct, charging)
    }

    private fun readNetworkStatus(): Pair<String, Boolean> {
        val cm = applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            ?: return Pair("Unknown", false)
        val network = cm.activeNetwork ?: return Pair("Offline", false)
        val caps = cm.getNetworkCapabilities(network) ?: return Pair("Offline", false)
        val type = when {
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "Cellular"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "Ethernet"
            else -> "Other"
        }
        val connected = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        return Pair(type, connected)
    }

    private fun readUsageMinutesToday(): Pair<Int, Int> {
        val usm = applicationContext.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager
            ?: return Pair(0, 0)
        val cal = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
        }
        val stats = usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, cal.timeInMillis, System.currentTimeMillis())
        if (stats.isNullOrEmpty()) return Pair(0, 0)

        var totalMs = 0L
        for (entry in stats) {
            totalMs += entry.totalTimeInForeground
        }
        val totalMinutes = (totalMs / 60_000L).toInt().coerceIn(0, 1440)
        return Pair(totalMinutes, stats.size)
    }
}
