package com.parentalcontrol

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray

/**
 * React Native NativeModule implementing the bridge contract in mobile/src/services/nativeBridge.ts.
 */
class ParentalControlModule(
    private val reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

    private var pendingProjectionPromise: Promise? = null
    private var pendingSessionId: String? = null
    private var pendingSignalingUrl: String? = null
    private var pendingQuality: String = "auto"

    private val activityEventListener: ActivityEventListener = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity?, requestCode: Int, resultCode: Int, data: Intent?) {
            if (requestCode != REQUEST_MEDIA_PROJECTION) return
            val promise = pendingProjectionPromise
            pendingProjectionPromise = null
            if (promise == null) return

            if (resultCode == Activity.RESULT_OK && data != null && pendingSessionId != null && pendingSignalingUrl != null) {
                val serviceIntent = Intent(reactContext, MediaProjectionService::class.java).apply {
                    putExtra(MediaProjectionService.EXTRA_RESULT_CODE, resultCode)
                    putExtra(MediaProjectionService.EXTRA_RESULT_DATA, data)
                    putExtra(MediaProjectionService.EXTRA_SESSION_ID, pendingSessionId)
                    putExtra(MediaProjectionService.EXTRA_SIGNALING_URL, pendingSignalingUrl)
                    putExtra(MediaProjectionService.EXTRA_QUALITY, pendingQuality)
                }
                ContextCompat.startForegroundService(reactContext, serviceIntent)
                promise.resolve(true)
            } else {
                promise.resolve(false)
            }
        }
    }

    init {
        reactContext.addActivityEventListener(activityEventListener)
    }

    override fun getName(): String = "ParentalControlModule"

    @ReactMethod
    fun hasUsageStatsPermission(promise: Promise) {
        promise.resolve(UsageStatsHelper.hasUsageStatsPermission(reactContext))
    }

    @ReactMethod
    fun openUsageAccessSettings(promise: Promise) {
        UsageStatsHelper.openUsageAccessSettings(reactContext)
        promise.resolve(null)
    }

    @ReactMethod
    fun queryDailyAppUsage(promise: Promise) {
        val entries = UsageStatsHelper.queryDailyAppUsage(reactContext)
        val array = Arguments.createArray()
        for (entry in entries) {
            val map = Arguments.createMap().apply {
                putString("packageName", entry.packageName)
                putString("appName", entry.appName)
                putInt("totalTimeMinutes", entry.totalTimeMinutes)
                putDouble("lastUsedTimestamp", entry.lastUsedTimestamp.toDouble())
            }
            array.pushMap(map)
        }
        promise.resolve(array)
    }

    @ReactMethod
    fun requestMediaProjectionScreenShare(
        sessionId: String,
        signalingUrl: String,
        deviceToken: String,
        quality: String,
        promise: Promise
    ) {
        val activity = currentActivity
        if (activity == null) {
            promise.reject("NO_ACTIVITY", "Foreground Activity required for MediaProjection consent prompt.")
            return
        }

        reactContext.getSharedPreferences(DeviceSyncWorker.PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(DeviceSyncWorker.KEY_DEVICE_TOKEN, deviceToken)
            .apply()

        val mpm = reactContext.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        pendingProjectionPromise = promise
        pendingSessionId = sessionId
        pendingSignalingUrl = signalingUrl
        pendingQuality = quality
        activity.startActivityForResult(mpm.createScreenCaptureIntent(), REQUEST_MEDIA_PROJECTION)
    }

    @ReactMethod
    fun stopMediaProjectionScreenShare(promise: Promise) {
        val stopIntent = Intent(reactContext, MediaProjectionService::class.java).apply {
            action = MediaProjectionService.ACTION_STOP_SHARE
        }
        reactContext.startService(stopIntent)
        promise.resolve(null)
    }

    @ReactMethod
    fun isDeviceAdminActive(promise: Promise) {
        promise.resolve(ParentalDeviceAdminReceiver.isAdminActive(reactContext))
    }

    @ReactMethod
    fun requestDeviceAdminActivation(promise: Promise) {
        ParentalDeviceAdminReceiver.requestActivation(reactContext)
        promise.resolve(null)
    }

    @ReactMethod
    fun lockDeviceNow(promise: Promise) {
        promise.resolve(ParentalDeviceAdminReceiver.lockDeviceNow(reactContext))
    }

    @ReactMethod
    fun setSuspendedPackages(packages: ReadableArray, suspended: Boolean, promise: Promise) {
        val pkgList = mutableListOf<String>()
        for (i in 0 until packages.size()) {
            packages.getString(i)?.let { pkgList.add(it) }
        }
        promise.resolve(
            ParentalDeviceAdminReceiver.setSuspendedPackages(
                reactContext,
                pkgList.toTypedArray(),
                suspended
            )
        )
    }

    companion object {
        private const val REQUEST_MEDIA_PROJECTION = 9104
    }
}
