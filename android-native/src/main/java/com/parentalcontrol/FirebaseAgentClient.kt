package com.parentalcontrol

import android.content.Context
import android.util.Log
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import com.google.firebase.FirebaseApp
import com.google.firebase.appcheck.FirebaseAppCheck
import com.google.firebase.appcheck.playintegrity.PlayIntegrityAppCheckProviderFactory
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.functions.FirebaseFunctions
import kotlinx.coroutines.tasks.await
import java.util.concurrent.TimeUnit

/**
 * Central Android Firebase agent helper.
 * Connects to the provisioned Firebase project (via google-services.json)
 * and named Cloud Firestore database without storing any server secrets in APK.
 */
object FirebaseAgentClient {
    private const val TAG = "FirebaseAgentClient"
    const val FIRESTORE_DATABASE_ID = "ai-studio-parentalcontrols-091faf8b-bc65-467f-95cc-e4aea5387cd9"
    private const val SYNC_WORK_NAME = "parental_telemetry_periodic_sync"

    @Volatile
    private var initialized = false

    fun ensureInitialized(context: Context) {
        if (initialized) return
        synchronized(this) {
            if (initialized) return
            if (FirebaseApp.getApps(context).isEmpty()) {
                FirebaseApp.initializeApp(context.applicationContext)
            }
            try {
                val appCheck = FirebaseAppCheck.getInstance()
                appCheck.installAppCheckProviderFactory(PlayIntegrityAppCheckProviderFactory.getInstance())
            } catch (err: Exception) {
                Log.w(TAG, "Play Integrity App Check setup skipped: ${err.message}")
            }
            initialized = true
        }
    }

    fun auth(context: Context): FirebaseAuth {
        ensureInitialized(context)
        return FirebaseAuth.getInstance()
    }

    fun firestore(context: Context): FirebaseFirestore {
        ensureInitialized(context)
        val app = FirebaseApp.getInstance()
        return FirebaseFirestore.getInstance(app, FIRESTORE_DATABASE_ID)
    }

    fun functions(context: Context): FirebaseFunctions {
        ensureInitialized(context)
        return FirebaseFunctions.getInstance("us-central1")
    }

    suspend fun syncTelemetryViaCloudFunction(
        context: Context,
        deviceId: String,
        batteryLevel: Int,
        isCharging: Boolean,
        networkType: String,
        internetConnected: Boolean,
        usedTodayMinutes: Int
    ): Boolean {
        val currentUser = auth(context).currentUser ?: return false
        if (!currentUser.isEmailVerified) return false

        val payload = hashMapOf(
            "deviceId" to deviceId,
            "batteryLevel" to batteryLevel.coerceIn(0, 100),
            "isCharging" to isCharging,
            "networkType" to networkType.take(40),
            "internetConnected" to internetConnected,
            "usedTodayMinutes" to usedTodayMinutes.coerceIn(0, 1440)
        )

        return try {
            functions(context)
                .getHttpsCallable("syncDeviceTelemetry")
                .call(payload)
                .await()
            true
        } catch (err: Exception) {
            Log.e(TAG, "Cloud Function telemetry sync failed: ${err.message}")
            false
        }
    }

    /**
     * Schedules battery-friendly background WorkManager synchronization respecting Android Doze mode.
     */
    fun scheduleBackgroundSync(context: Context, deviceId: String) {
        ensureInitialized(context)
        val prefs = context.getSharedPreferences("parental_agent_prefs", Context.MODE_PRIVATE)
        prefs.edit().putString("paired_device_id", deviceId).apply()

        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .setRequiresBatteryNotLow(true)
            .build()

        val request = PeriodicWorkRequestBuilder<TelemetrySyncWorker>(15, TimeUnit.MINUTES)
            .setConstraints(constraints)
            .build()

        WorkManager.getInstance(context).enqueueUniquePeriodicWork(
            SYNC_WORK_NAME,
            ExistingPeriodicWorkPolicy.UPDATE,
            request
        )
    }
}
