package com.parentalcontrol.app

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
import java.util.Calendar

class DeviceSyncWorker(
    appContext: Context,
    params: WorkerParameters,
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val client = FirebaseAgentClient(applicationContext)
        val cfg = client.getConfig()
        if (cfg.deviceToken.isNullOrBlank()) {
            return@withContext Result.success()
        }

        val batteryInfo = readBattery(applicationContext)
        val networkInfo = readNetwork(applicationContext)
        val storageInfo = readStorageMb()
        val usageItems = UsageStatsHelper.getTodayAppUsage(applicationContext)

        val fcmToken = applicationContext
            .getSharedPreferences("parental_access_agent", Context.MODE_PRIVATE)
            .getString("fcm_token", null)

        val rules = client.syncTelemetry(
            batteryLevel = batteryInfo.first,
            isCharging = batteryInfo.second,
            networkType = networkInfo.first,
            internetConnected = networkInfo.second,
            availableStorageMb = storageInfo.first,
            totalStorageMb = storageInfo.second,
            appUsageItems = usageItems,
            fcmToken = fcmToken,
        ) ?: return@withContext Result.retry()

        val now = Calendar.getInstance()
        val minuteOfDay = now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE)
        ParentalPolicyManager.enforceLockIfAllowed(applicationContext, rules, minuteOfDay)

        Result.success()
    }

    private fun readBattery(context: Context): Pair<Int, Boolean> {
        val intent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = intent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = intent?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
        val status = intent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
        val pct = if (level >= 0 && scale > 0) (level * 100) / scale else 100
        val charging = status == BatteryManager.BATTERY_STATUS_CHARGING ||
            status == BatteryManager.BATTERY_STATUS_FULL
        return pct to charging
    }

    private fun readNetwork(context: Context): Pair<String, Boolean> {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val active = cm.activeNetwork ?: return "Offline" to false
        val caps = cm.getNetworkCapabilities(active) ?: return "Offline" to false
        val connected = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        val type = when {
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "Cellular"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "Ethernet"
            else -> "Online"
        }
        return type to connected
    }

    private fun readStorageMb(): Pair<Long, Long> {
        val stat = StatFs(Environment.getDataDirectory().path)
        val availableMb = stat.availableBytes / (1024L * 1024L)
        val totalMb = stat.totalBytes / (1024L * 1024L)
        return availableMb to totalMb
    }
}
