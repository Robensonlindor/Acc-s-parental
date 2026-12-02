package com.parentalcontrol

import android.app.AppOpsManager
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Process
import android.provider.Settings
import java.util.Calendar

data class AppUsageRecord(
    val packageName: String,
    val appName: String,
    val totalTimeMinutes: Int,
    val lastUsedTimestamp: Long
)

/**
 * Reads aggregate per-app foreground usage via official Android UsageStatsManager.
 * Explicitly respects Android privacy boundaries: never collects messages, passwords,
 * notifications content, or keystrokes.
 */
class UsageStatsHelper(private val context: Context) {

    fun hasUsageStatsPermission(): Boolean {
        val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
        val mode = appOps.unsafeCheckOpNoThrow(
            AppOpsManager.OPSTR_GET_USAGE_STATS,
            Process.myUid(),
            context.packageName
        )
        return mode == AppOpsManager.MODE_ALLOWED
    }

    fun openUsageAccessSettings() {
        val intent = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }

    fun queryTodayUsage(): List<AppUsageRecord> {
        if (!hasUsageStatsPermission()) return emptyList()

        val usageStatsManager =
            context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
        val cal = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        val startMs = cal.timeInMillis
        val endMs = System.currentTimeMillis()

        val stats = usageStatsManager.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, startMs, endMs)
            ?: return emptyList()

        val pm = context.packageManager
        return stats
            .filter { it.totalTimeInForeground > 60_000 }
            .mapNotNull { stat ->
                val appName = try {
                    val info = pm.getApplicationInfo(stat.packageName, 0)
                    pm.getApplicationLabel(info).toString()
                } catch (_: PackageManager.NameNotFoundException) {
                    null
                } ?: return@mapNotNull null

                AppUsageRecord(
                    packageName = stat.packageName,
                    appName = appName,
                    totalTimeMinutes = (stat.totalTimeInForeground / 60_000L).toInt(),
                    lastUsedTimestamp = stat.lastTimeUsed
                )
            }
            .sortedByDescending { it.totalTimeMinutes }
    }
}
