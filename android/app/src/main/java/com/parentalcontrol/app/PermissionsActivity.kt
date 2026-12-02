package com.parentalcontrol.app

import android.Manifest
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.widget.Button
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

class PermissionsActivity : AppCompatActivity() {

    private val notificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) {
        refreshStates()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_permissions)

        findViewById<Button>(R.id.btnGrantUsageAccess).setOnClickListener {
            startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
        }

        findViewById<Button>(R.id.btnEnableDeviceAdmin).setOnClickListener {
            val component = ComponentName(this, ParentalDeviceAdminReceiver::class.java)
            val intent = Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN).apply {
                putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, component)
                putExtra(
                    DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                    "Allows PARENTAL ACCESS guardians to enforce remote bedtime or screen-time locks."
                )
            }
            startActivity(intent)
        }

        findViewById<Button>(R.id.btnRequestNotifications).setOnClickListener {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }

        findViewById<Button>(R.id.btnBackMain).setOnClickListener {
            finish()
        }
    }

    override fun onResume() {
        super.onResume()
        refreshStates()
    }

    private fun refreshStates() {
        val usageOk = UsageStatsHelper.hasUsageStatsPermission(this)
        val adminOk = ParentalPolicyManager.isDeviceAdminActive(this)
        val notifOk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
        } else {
            true
        }

        findViewById<TextView>(R.id.tvUsageAccessState).text =
            "Usage Access (UsageStatsManager): ${if (usageOk) "GRANTED" else "OFF — Tap below to grant"}"

        findViewById<TextView>(R.id.tvDeviceAdminState).text =
            "Device Policy Lock (Device Admin): ${if (adminOk) "ACTIVE" else "OPTIONAL"} · Notifications: ${if (notifOk) "ON" else "OFF"}"
    }
}
