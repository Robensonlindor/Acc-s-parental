package com.parentalcontrol.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

class ParentalFirebaseMessagingService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        getSharedPreferences("parental_access_agent", Context.MODE_PRIVATE)
            .edit()
            .putString("fcm_token", token)
            .apply()
        WorkManager.getInstance(applicationContext)
            .enqueue(OneTimeWorkRequestBuilder<DeviceSyncWorker>().build())
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val data = message.data
        val eventType = data["eventType"] ?: ""

        if (eventType == "policy_updated" || eventType == "device_locked") {
            WorkManager.getInstance(applicationContext)
                .enqueue(OneTimeWorkRequestBuilder<DeviceSyncWorker>().build())
        }

        val title = message.notification?.title ?: data["title"] ?: "PARENTAL ACCESS"
        val body = message.notification?.body ?: data["message"] ?: "Family supervision update received."
        showNotification(title, body)
    }

    private fun showNotification(title: String, body: String) {
        val channelId = "pa_family_alerts"
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                channelId,
                "PARENTAL ACCESS Alerts",
                NotificationManager.IMPORTANCE_HIGH,
            )
            nm.createNotificationChannel(channel)
        }
        val notification = NotificationCompat.Builder(this, channelId)
            .setSmallIcon(android.R.drawable.ic_lock_lock)
            .setContentTitle(title)
            .setContentText(body)
            .setAutoCancel(true)
            .build()
        nm.notify((System.currentTimeMillis() % 10000).toInt(), notification)
    }
}
