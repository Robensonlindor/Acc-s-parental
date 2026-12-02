package com.parentalcontrol

import android.app.admin.DeviceAdminReceiver
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent

class ParentalDeviceAdminReceiver : DeviceAdminReceiver() {
    override fun onEnabled(context: Context, intent: Intent) {
        super.onEnabled(context, intent)
    }
}

/**
 * Enforces authorized Android parental-control mechanisms via DevicePolicyManager.
 * Note: Package suspension (setPackagesSuspended) requires Device Owner or Profile Owner
 * provisioning (e.g. via Managed Google Play / Family Link / QR provisioning on factory-reset device).
 * Standard Device Admin supports screen lock (lockNow) when authorized by the parent.
 */
class ParentalPolicyManager(private val context: Context) {

    private val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
    private val adminComponent = ComponentName(context, ParentalDeviceAdminReceiver::class.java)

    fun isAdminActive(): Boolean = dpm.isAdminActive(adminComponent)

    fun requestAdminActivation() {
        val intent = Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN).apply {
            putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, adminComponent)
            putExtra(
                DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                "Allows parents to enforce screen-time locks and scheduled bedtime limits."
            )
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }

    fun lockDeviceNow(): Boolean {
        if (!dpm.isAdminActive(adminComponent)) return false
        dpm.lockNow()
        return true
    }

    fun setPackagesSuspended(packages: Array<String>, suspended: Boolean): Boolean {
        if (!dpm.isDeviceOwnerApp(context.packageName) && !dpm.isProfileOwnerApp(context.packageName)) {
            return false
        }
        val failed = dpm.setPackagesSuspended(adminComponent, packages, suspended)
        return failed.isEmpty()
    }
}
