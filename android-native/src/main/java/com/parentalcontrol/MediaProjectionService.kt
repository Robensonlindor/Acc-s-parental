package com.parentalcontrol

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.projection.MediaProjection
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import org.webrtc.DataChannel
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.ScreenCapturerAndroid
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoCapturer
import org.webrtc.VideoTrack
import java.util.concurrent.TimeUnit

/**
 * Visible Android Foreground Service for MediaProjection WebRTC screen streaming.
 * Enforces Android 14+ foregroundServiceType="mediaProjection" with a persistent notification
 * and an explicit user Stop action so hidden capture is impossible.
 */
class MediaProjectionService : Service() {

    private var eglBase: EglBase? = null
    private var peerConnectionFactory: PeerConnectionFactory? = null
    private var peerConnection: PeerConnection? = null
    private var videoCapturer: VideoCapturer? = null
    private var surfaceTextureHelper: SurfaceTextureHelper? = null
    private var localVideoTrack: VideoTrack? = null
    private var signalingSocket: WebSocket? = null
    private var activeSessionId: String? = null
    private val pendingIceCandidates = mutableListOf<IceCandidate>()
    private val httpClient = OkHttpClient.Builder()
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .build()

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP_SHARE) {
            stopScreenSharing()
            stopSelf()
            return START_NOT_STICKY
        }

        val resultCode = intent?.getIntExtra(EXTRA_RESULT_CODE, -1) ?: -1
        val resultData: Intent? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent?.getParcelableExtra(EXTRA_RESULT_DATA, Intent::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent?.getParcelableExtra(EXTRA_RESULT_DATA)
        }
        val sessionId = intent?.getStringExtra(EXTRA_SESSION_ID) ?: return START_NOT_STICKY
        val signalingUrl = intent.getStringExtra(EXTRA_SIGNALING_URL) ?: return START_NOT_STICKY
        val quality = intent.getStringExtra(EXTRA_QUALITY) ?: "auto"

        if (resultData == null || resultCode != android.app.Activity.RESULT_OK) {
            stopSelf()
            return START_NOT_STICKY
        }

        createNotificationChannel()
        val notification = buildForegroundNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        activeSessionId = sessionId
        startWebRtcStream(resultData, sessionId, signalingUrl, quality)
        return START_NOT_STICKY
    }

    private fun startWebRtcStream(
        projectionIntent: Intent,
        sessionId: String,
        signalingUrl: String,
        quality: String
    ) {
        eglBase = EglBase.create()
        PeerConnectionFactory.initialize(
            PeerConnectionFactory.InitializationOptions.builder(applicationContext)
                .createInitializationOptions()
        )

        val encoderFactory = DefaultVideoEncoderFactory(eglBase!!.eglBaseContext, true, true)
        val decoderFactory = DefaultVideoDecoderFactory(eglBase!!.eglBaseContext)
        peerConnectionFactory = PeerConnectionFactory.builder()
            .setVideoEncoderFactory(encoderFactory)
            .setVideoDecoderFactory(decoderFactory)
            .createPeerConnectionFactory()

        val (width, height, fps) = when (quality) {
            "720p" -> Triple(720, 1280, 24)
            "480p" -> Triple(480, 854, 20)
            "360p" -> Triple(360, 640, 15)
            else -> Triple(720, 1280, 20)
        }

        videoCapturer = ScreenCapturerAndroid(
            projectionIntent,
            object : MediaProjection.Callback() {
                override fun onStop() {
                    stopScreenSharing()
                    stopSelf()
                }
            }
        )

        surfaceTextureHelper = SurfaceTextureHelper.create("ScreenCaptureThread", eglBase!!.eglBaseContext)
        val videoSource = peerConnectionFactory!!.createVideoSource(true)
        videoCapturer!!.initialize(surfaceTextureHelper, applicationContext, videoSource.capturerObserver)
        videoCapturer!!.startCapture(width, height, fps)

        localVideoTrack = peerConnectionFactory!!.createVideoTrack("SCREEN_VIDEO", videoSource)
        localVideoTrack?.setEnabled(true)

        val iceServers = listOf(
            PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer()
        )
        val rtcConfig = PeerConnection.RTCConfiguration(iceServers)

        peerConnection = peerConnectionFactory!!.createPeerConnection(
            rtcConfig,
            object : PeerConnection.Observer {
                override fun onSignalingChange(state: PeerConnection.SignalingState?) {}
                override fun onIceConnectionChange(state: PeerConnection.IceConnectionState?) {
                    if (state == PeerConnection.IceConnectionState.FAILED ||
                        state == PeerConnection.IceConnectionState.CLOSED
                    ) {
                        stopScreenSharing()
                        stopSelf()
                    }
                }
                override fun onIceConnectionReceivingChange(receiving: Boolean) {}
                override fun onIceGatheringChange(state: PeerConnection.IceGatheringState?) {}
                override fun onIceCandidate(candidate: IceCandidate?) {
                    candidate?.let { sendIceCandidate(sessionId, it) }
                }
                override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) {}
                override fun onAddStream(stream: MediaStream?) {}
                override fun onRemoveStream(stream: MediaStream?) {}
                override fun onDataChannel(channel: DataChannel?) {}
                override fun onRenegotiationNeeded() {}
                override fun onAddTrack(receiver: RtpReceiver?, streams: Array<out MediaStream>?) {}
            }
        )

        localVideoTrack?.let { peerConnection?.addTrack(it, listOf("SCREEN_STREAM")) }

        connectSignalingAndCreateOffer(sessionId, signalingUrl)
    }

    private fun connectSignalingAndCreateOffer(sessionId: String, signalingUrl: String) {
        val request = Request.Builder().url(signalingUrl).build()
        signalingSocket = httpClient.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                createAndSendOffer(sessionId)
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                try {
                    val envelope = JSONObject(text)
                    val type = envelope.optString("type")
                    if (type == "screen_share:stopped") {
                        stopScreenSharing()
                        stopSelf()
                        return
                    }
                    if (type == "webrtc:signal") {
                        val payload = envelope.optJSONObject("payload") ?: return
                        if (payload.optString("sessionId") != sessionId) return
                        val signal = payload.optJSONObject("signal") ?: return
                        val sigType = signal.optString("type")
                        if (sigType == "answer") {
                            val sdp = signal.optString("sdp")
                            val answer = SessionDescription(SessionDescription.Type.ANSWER, sdp)
                            peerConnection?.setRemoteDescription(object : SimpleSdpObserver() {
                                override fun onSetSuccess() {
                                    synchronized(pendingIceCandidates) {
                                        for (cand in pendingIceCandidates) {
                                            peerConnection?.addIceCandidate(cand)
                                        }
                                        pendingIceCandidates.clear()
                                    }
                                }
                            }, answer)
                        } else if (signal.has("candidate")) {
                            val candObj = signal.optJSONObject("candidate") ?: return
                            val candidate = IceCandidate(
                                candObj.optString("sdpMid"),
                                candObj.optInt("sdpMLineIndex"),
                                candObj.optString("candidate")
                            )
                            val pc = peerConnection
                            if (pc != null && pc.remoteDescription != null) {
                                pc.addIceCandidate(candidate)
                            } else {
                                synchronized(pendingIceCandidates) {
                                    pendingIceCandidates.add(candidate)
                                }
                            }
                        }
                    }
                } catch (_: Exception) {
                    // ignore malformed signaling frames
                }
            }
        })
    }

    private fun createAndSendOffer(sessionId: String) {
        val constraints = MediaConstraints()
        peerConnection?.createOffer(object : SimpleSdpObserver() {
            override fun onCreateSuccess(sdp: SessionDescription?) {
                if (sdp == null) return
                peerConnection?.setLocalDescription(SimpleSdpObserver(), sdp)
                val msg = JSONObject().apply {
                    put("type", "webrtc:signal")
                    put("sessionId", sessionId)
                    put("signal", JSONObject().apply {
                        put("type", "offer")
                        put("sdp", sdp.description)
                    })
                }
                signalingSocket?.send(msg.toString())
            }
        }, constraints)
    }

    private fun sendIceCandidate(sessionId: String, candidate: IceCandidate) {
        val msg = JSONObject().apply {
            put("type", "webrtc:signal")
            put("sessionId", sessionId)
            put("signal", JSONObject().apply {
                put("candidate", JSONObject().apply {
                    put("sdpMid", candidate.sdpMid)
                    put("sdpMLineIndex", candidate.sdpMLineIndex)
                    put("candidate", candidate.sdp)
                })
            })
        }
        signalingSocket?.send(msg.toString())
    }

    private fun stopScreenSharing() {
        try {
            videoCapturer?.stopCapture()
        } catch (_: Exception) {
        }
        videoCapturer?.dispose()
        videoCapturer = null
        surfaceTextureHelper?.dispose()
        surfaceTextureHelper = null
        localVideoTrack?.dispose()
        localVideoTrack = null
        peerConnection?.close()
        peerConnection?.dispose()
        peerConnection = null
        peerConnectionFactory?.dispose()
        peerConnectionFactory = null
        eglBase?.release()
        eglBase = null
        signalingSocket?.close(1000, "Session stopped")
        signalingSocket = null
        activeSessionId = null
    }

    override fun onDestroy() {
        stopScreenSharing()
        super.onDestroy()
    }

    private fun createNotificationChannel() {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Screen Sharing Indicator",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Visible indicator whenever a guardian is viewing your screen."
        }
        manager.createNotificationChannel(channel)
    }

    private fun buildForegroundNotification(): Notification {
        val stopIntent = Intent(this, MediaProjectionService::class.java).apply {
            action = ACTION_STOP_SHARE
        }
        val stopPendingIntent = PendingIntent.getService(
            this,
            0,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Screen Sharing Active")
            .setContentText("Your parent guardian can view your screen. Tap Stop to end.")
            .setSmallIcon(android.R.drawable.ic_menu_view)
            .setOngoing(true)
            .addAction(android.R.drawable.ic_media_pause, "Stop Sharing", stopPendingIntent)
            .build()
    }

    private open class SimpleSdpObserver : SdpObserver {
        override fun onCreateSuccess(sdp: SessionDescription?) {}
        override fun onSetSuccess() {}
        override fun onCreateFailure(error: String?) {}
        override fun onSetFailure(error: String?) {}
    }

    companion object {
        const val CHANNEL_ID = "parental_screen_share_channel"
        const val NOTIFICATION_ID = 4201
        const val ACTION_STOP_SHARE = "com.parentalcontrol.ACTION_STOP_SHARE"
        const val EXTRA_RESULT_CODE = "result_code"
        const val EXTRA_RESULT_DATA = "result_data"
        const val EXTRA_SESSION_ID = "session_id"
        const val EXTRA_SIGNALING_URL = "signaling_url"
        const val EXTRA_QUALITY = "quality"
    }
}
