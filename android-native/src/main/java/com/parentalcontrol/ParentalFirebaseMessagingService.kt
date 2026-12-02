package com.parentalcontrol

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * Handles high-priority Firebase Cloud Messaging events pushed from Cloud Functions
 * or backend alerts (pairing decisions, policy updates, and consent-based screen-share requests).
 */
class ParentalFirebaseMessagingService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_FCM_TOKEN, token)
            .apply()
    }

    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        super.onMessageReceived(remoteMessage)
        val eventType = remoteMessage.data["eventType"] ?: "system"
        val title = remoteMessage.notification?.title ?: remoteMessage.data["title"] ?: "Family Alert"
        val body = remoteMessage.notification?.body ?: remoteMessage.data["body"] ?: ""

        if (eventType == "policy_update") {
            WorkManager.getInstance(applicationContext)
                .enqueue(OneTimeWorkRequestBuilder<DeviceSyncWorker>().build())
        }

        if (eventType == "screen_share_request") {
            val broadcast = Intent("com.parentalcontrol.SCREEN_SHARE_REQUESTED").apply {
                setPackage(packageName)
                putExtra("sessionId", remoteMessage.data["sessionId"] ?: "")
                putExtra("qualityPreset", remoteMessage.data["qualityPreset"] ?: "auto")
            }
            sendBroadcast(broadcast)
        }

        showVisibleNotification(title, body)
    }

    private fun showVisibleNotification(title: String, body: String) {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Family Protection Alerts",
            NotificationManager.IMPORTANCE_HIGH
        )
        manager.createNotificationChannel(channel)

        val notif = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(title)
            .setContentText(body)
            .setAutoCancel(true)
            .build()

        manager.notify(System.currentTimeMillis().toInt(), notif)
    }

    companion object {
        const val CHANNEL_ID = "parental_alerts_channel"
        const val PREFS_NAME = "parental_control_prefs"
        const val KEY_FCM_TOKEN = "fcm_token"
    }
}
