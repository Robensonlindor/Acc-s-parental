package com.parentalcontrol

import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjection
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import org.webrtc.*

/**
 * WebRTC PeerConnection & ScreenCapturerAndroid streamer with adaptive bitrate presets
 * and encrypted DTLS-SRTP media transport over WebSocket SDP/ICE signaling.
 */
class WebRTCScreenStreamer(
    private val context: Context,
    private val resultData: Intent,
    private val sessionId: String,
    private val signalingUrl: String,
    private val deviceToken: String,
    private val qualityPreset: String
) {
    private val eglBase = EglBase.create()
    private val client = OkHttpClient()
    private var webSocket: WebSocket? = null
    private var peerConnectionFactory: PeerConnectionFactory? = null
    private var peerConnection: PeerConnection? = null
    private var videoCapturer: VideoCapturer? = null
    private var surfaceTextureHelper: SurfaceTextureHelper? = null

    fun start() {
        PeerConnectionFactory.initialize(
            PeerConnectionFactory.InitializationOptions.builder(context)
                .setEnableInternalTracer(false)
                .createInitializationOptions()
        )

        peerConnectionFactory = PeerConnectionFactory.builder()
            .setVideoEncoderFactory(DefaultVideoEncoderFactory(eglBase.eglBaseContext, true, true))
            .setVideoDecoderFactory(DefaultVideoDecoderFactory(eglBase.eglBaseContext))
            .createPeerConnectionFactory()

        val iceServers = listOf(
            PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer()
        )
        val rtcConfig = PeerConnection.RTCConfiguration(iceServers).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
        }

        peerConnection = peerConnectionFactory?.createPeerConnection(rtcConfig, object : PeerConnection.Observer {
            override fun onIceCandidate(candidate: IceCandidate) {
                val payload = JSONObject().apply {
                    put("type", "webrtc:signal")
                    put("sessionId", sessionId)
                    put("signal", JSONObject().apply {
                        put("candidate", JSONObject().apply {
                            put("candidate", candidate.sdp)
                            put("sdpMid", candidate.sdpMid)
                            put("sdpMLineIndex", candidate.sdpMLineIndex)
                        })
                    })
                }
                webSocket?.send(payload.toString())
            }

            override fun onSignalingChange(state: PeerConnection.SignalingState?) {}
            override fun onIceConnectionChange(state: PeerConnection.IceConnectionState?) {}
            override fun onIceConnectionReceivingChange(receiving: Boolean) {}
            override fun onIceGatheringChange(state: PeerConnection.IceGatheringState?) {}
            override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) {}
            override fun onAddStream(stream: MediaStream?) {}
            override fun onRemoveStream(stream: MediaStream?) {}
            override fun onDataChannel(channel: DataChannel?) {}
            override fun onRenegotiationNeeded() {}
            override fun onTrack(transceiver: RtpTransceiver?) {}
        })

        videoCapturer = ScreenCapturerAndroid(resultData, object : MediaProjection.Callback() {
            override fun onStop() {
                stop()
            }
        })

        val (width, height, fps, maxBitrateBps) = when (qualityPreset) {
            "360p" -> listOf(360, 640, 15, 450_000)
            "480p" -> listOf(480, 854, 24, 900_000)
            "720p" -> listOf(720, 1280, 30, 1_800_000)
            else -> listOf(720, 1280, 24, 1_200_000)
        }

        val videoSource = peerConnectionFactory!!.createVideoSource(videoCapturer!!.isScreencast)
        surfaceTextureHelper = SurfaceTextureHelper.create("ScreenCaptureThread", eglBase.eglBaseContext)
        videoCapturer?.initialize(surfaceTextureHelper, context, videoSource.capturerObserver)
        videoCapturer?.startCapture(width, height, fps)

        val videoTrack = peerConnectionFactory!!.createVideoTrack("ARDAMSv0", videoSource)
        val sender = peerConnection?.addTrack(videoTrack, listOf("screen-stream"))
        sender?.let {
            val params = it.parameters
            params.encodings.forEach { enc ->
                enc.maxBitrateBps = maxBitrateBps
            }
            it.parameters = params
        }

        connectSignalingAndCreateOffer()
    }

    private fun connectSignalingAndCreateOffer() {
        val wsUrl = "$signalingUrl?deviceToken=$deviceToken"
        val request = Request.Builder().url(wsUrl).build()
        webSocket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                peerConnection?.createOffer(object : SdpObserver {
                    override fun onCreateSuccess(sdp: SessionDescription) {
                        peerConnection?.setLocalDescription(this, sdp)
                        val msg = JSONObject().apply {
                            put("type", "webrtc:signal")
                            put("sessionId", sessionId)
                            put("signal", JSONObject().apply {
                                put("type", "offer")
                                put("sdp", sdp.description)
                            })
                        }
                        ws.send(msg.toString())
                    }

                    override fun onSetSuccess() {}
                    override fun onCreateFailure(err: String?) {}
                    override fun onSetFailure(err: String?) {}
                }, MediaConstraints())
            }

            override fun onMessage(ws: WebSocket, text: String) {
                val json = JSONObject(text)
                if (json.optString("type") == "webrtc:signal") {
                    val signal = json.optJSONObject("payload")?.optJSONObject("signal") ?: return
                    if (signal.optString("type") == "answer") {
                        val sdp = SessionDescription(SessionDescription.Type.ANSWER, signal.optString("sdp"))
                        peerConnection?.setRemoteDescription(object : SdpObserver {
                            override fun onCreateSuccess(p0: SessionDescription?) {}
                            override fun onSetSuccess() {}
                            override fun onCreateFailure(p0: String?) {}
                            override fun onSetFailure(p0: String?) {}
                        }, sdp)
                    } else if (signal.has("candidate")) {
                        val cand = signal.getJSONObject("candidate")
                        peerConnection?.addIceCandidate(
                            IceCandidate(
                                cand.optString("sdpMid"),
                                cand.optInt("sdpMLineIndex"),
                                cand.optString("candidate")
                            )
                        )
                    }
                }
            }
        })
    }

    fun stop() {
        try {
            videoCapturer?.stopCapture()
        } catch (_: Exception) {
        }
        videoCapturer?.dispose()
        surfaceTextureHelper?.dispose()
        peerConnection?.close()
        peerConnectionFactory?.dispose()
        webSocket?.close(1000, "Session stopped")
        eglBase.release()
    }
}
