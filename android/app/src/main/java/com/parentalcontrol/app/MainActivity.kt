package com.parentalcontrol.app

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.concurrent.TimeUnit

class MainActivity : AppCompatActivity() {

    private lateinit var client: FirebaseAgentClient
    private var deepLinkToken: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        client = FirebaseAgentClient(this)
        val cfg = client.getConfig()

        val etServerUrl = findViewById<EditText>(R.id.etServerUrl)
        val etPairingCode = findViewById<EditText>(R.id.etPairingCode)
        val etDeviceName = findViewById<EditText>(R.id.etDeviceName)
        val tvSyncStatus = findViewById<TextView>(R.id.tvSyncStatus)
        val tvPolicySummary = findViewById<TextView>(R.id.tvPolicySummary)

        etServerUrl.setText(cfg.serverUrl)
        etDeviceName.setText(cfg.deviceName ?: "${Build.MANUFACTURER} ${Build.MODEL}")
        handleIntentDeepLink(intent)

        if (!cfg.deviceToken.isNullOrBlank()) {
            tvSyncStatus.text = getString(R.string.sync_status_live)
            tvPolicySummary.text = "Paired device: ${cfg.deviceName ?: cfg.deviceId}. Background sync enabled."
        }

        findViewById<Button>(R.id.btnPermissions).setOnClickListener {
            startActivity(Intent(this, PermissionsActivity::class.java))
        }

        findViewById<Button>(R.id.btnPairDevice).setOnClickListener {
            val serverUrl = etServerUrl.text.toString().trim()
            val code = etPairingCode.text.toString().trim()
            val name = etDeviceName.text.toString().trim().ifEmpty { "${Build.MODEL} Android" }

            if (deepLinkToken.isNullOrBlank() && code.length != 6) {
                Toast.makeText(this, "Enter the 6-digit pairing code", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }

            client.saveServerUrl(serverUrl)
            tvSyncStatus.text = "Connecting..."

            CoroutineScope(Dispatchers.IO).launch {
                val res = client.claimPairing(
                    pairingToken = deepLinkToken,
                    oneTimeCode = if (deepLinkToken.isNullOrBlank()) code else null,
                    deviceName = name,
                    deviceModel = "${Build.MANUFACTURER} ${Build.MODEL}",
                    androidVersion = "Android ${Build.VERSION.RELEASE}",
                )
                withContext(Dispatchers.Main) {
                    if (res.ok) {
                        tvSyncStatus.text = "Awaiting Guardian Approval"
                        tvPolicySummary.text = "Request submitted. Approve this device on the PARENTAL ACCESS console."
                    } else {
                        tvSyncStatus.text = getString(R.string.sync_status_awaiting)
                        Toast.makeText(this@MainActivity, res.message ?: "Pairing error", Toast.LENGTH_LONG).show()
                    }
                }
            }
        }

        findViewById<Button>(R.id.btnSyncNow).setOnClickListener {
            WorkManager.getInstance(this)
                .enqueue(OneTimeWorkRequestBuilder<DeviceSyncWorker>().build())
            Toast.makeText(this, "Telemetry sync queued", Toast.LENGTH_SHORT).show()
        }

        scheduleBackgroundSync()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntentDeepLink(intent)
    }

    private fun handleIntentDeepLink(intent: Intent?) {
        val data = intent?.data ?: return
        val token = data.getQueryParameter("token")
        if (!token.isNullOrBlank()) {
            deepLinkToken = token
            findViewById<TextView>(R.id.tvPolicySummary)?.text =
                "Deep link token loaded. Tap Connect Device to request guardian approval."
        }
    }

    private fun scheduleBackgroundSync() {
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()
        val request = PeriodicWorkRequestBuilder<DeviceSyncWorker>(15, TimeUnit.MINUTES)
            .setConstraints(constraints)
            .build()
        WorkManager.getInstance(this).enqueueUniquePeriodicWork(
            "pa_device_sync_worker",
            ExistingPeriodicWorkPolicy.KEEP,
            request,
        )
    }
}
