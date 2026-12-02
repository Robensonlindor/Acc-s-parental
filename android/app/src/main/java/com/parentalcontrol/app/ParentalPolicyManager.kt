package com.parentalcontrol.app

import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context

object ParentalPolicyManager {
    fun isDeviceAdminActive(context: Context): Boolean {
        val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        val component = ComponentName(context, ParentalDeviceAdminReceiver::class.java)
        return dpm.isAdminActive(component)
    }

    fun enforceLockIfAllowed(context: Context, rules: DevicePolicyRules, currentMinuteOfDay: Int): Boolean {
        val shouldLock = shouldEnforceLock(
            isExplicitlyLocked = rules.isDeviceLocked,
            usedTodayMinutes = rules.usedTodayMinutes,
            dailyLimitMinutes = rules.dailyLimitMinutes,
            bedtimeEnabled = rules.bedtimeEnabled,
            bedtimeStart = rules.bedtimeStart,
            bedtimeEnd = rules.bedtimeEnd,
            currentMinuteOfDay = currentMinuteOfDay,
        )
        if (shouldLock && isDeviceAdminActive(context)) {
            val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
            dpm.lockNow()
            return true
        }
        return false
    }

    fun shouldEnforceLock(
        isExplicitlyLocked: Boolean,
        usedTodayMinutes: Int,
        dailyLimitMinutes: Int,
        bedtimeEnabled: Boolean,
        bedtimeStart: String,
        bedtimeEnd: String,
        currentMinuteOfDay: Int,
    ): Boolean {
        if (isExplicitlyLocked) return true
        if (dailyLimitMinutes > 0 && usedTodayMinutes >= dailyLimitMinutes) return true
        if (bedtimeEnabled && isWithinTimeWindow(bedtimeStart, bedtimeEnd, currentMinuteOfDay)) {
            return true
        }
        return false
    }

    fun isWithinTimeWindow(startHhMm: String, endHhMm: String, currentMinuteOfDay: Int): Boolean {
        val start = parseMinutes(startHhMm) ?: return false
        val end = parseMinutes(endHhMm) ?: return false
        return if (start <= end) {
            currentMinuteOfDay in start until end
        } else {
            currentMinuteOfDay >= start || currentMinuteOfDay < end
        }
    }

    fun parseMinutes(hhMm: String): Int? {
        val parts = hhMm.split(":")
        if (parts.size != 2) return null
        val h = parts[0].toIntOrNull() ?: return null
        val m = parts[1].toIntOrNull() ?: return null
        if (h !in 0..23 || m !in 0..59) return null
        return h * 60 + m
    }
}
