import React, { useEffect, useRef, useState } from 'react';
import { Activity, MonitorPlay, ShieldAlert, Square, Wifi } from 'lucide-react';
import { formatRelativeTime } from '../lib/api';
import { updateScreenShareSessionDoc } from '../lib/firestoreService';
import {
  requestScreenShareAction,
  stopScreenShareAction,
  WorkspaceActionsContext,
} from '../lib/workspaceService';
import { ChildDevice, ScreenShareSession } from '../types';
import { useToast } from './FeedbackUi';

interface LiveScreenViewProps {
  workspaceCtx: WorkspaceActionsContext;
  devices: ChildDevice[];
  sessions: ScreenShareSession[];
  selectedDeviceId: string | null;
  onSelectDevice: (id: string) => void;
  wsRef: React.MutableRefObject<WebSocket | null>;
  incomingSignal: { deviceId: string; sessionId: string; signal: { type?: string; sdp?: string; candidate?: RTCIceCandidateInit } } | null;
  sessionEvent: { sessionId: string; deviceId: string; status: string } | null;
}

export function LiveScreenView({
  workspaceCtx,
  devices,
  sessions,
  selectedDeviceId,
  onSelectDevice,
  wsRef,
  incomingSignal,
  sessionEvent,
}: LiveScreenViewProps) {
  const { pushToast } = useToast();
  const [quality, setQuality] = useState<'auto' | '720p' | '480p' | '360p'>('auto');
  const [activeSession, setActiveSession] = useState<ScreenShareSession | null>(null);
  const [connectionState, setConnectionState] = useState<string>('idle');
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [bitrateKbps, setBitrateKbps] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const prevBytesRef = useRef<{ bytes: number; ts: number } | null>(null);

  const activeDevice = devices.find((d) => d.id === selectedDeviceId) || devices[0] || null;

  const cleanupPeer = () => {
    pcRef.current?.close();
    pcRef.current = null;
    pendingCandidatesRef.current = [];
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    prevBytesRef.current = null;
    setLatencyMs(null);
    setBitrateKbps(null);
  };

  useEffect(() => {
    return () => cleanupPeer();
  }, []);

  // Handle session status push from WebSocket
  useEffect(() => {
    if (!sessionEvent || !activeSession || sessionEvent.sessionId !== activeSession.id) return;
    if (sessionEvent.status === 'rejected') {
      setActiveSession({ ...activeSession, status: 'rejected' });
      setConnectionState('declined');
      cleanupPeer();
      if (workspaceCtx.mode === 'firebase') {
        void updateScreenShareSessionDoc({ sessionId: activeSession.id, status: 'rejected' }).catch(() => {});
      }
    } else if (sessionEvent.status === 'ended') {
      setActiveSession({ ...activeSession, status: 'ended' });
      setConnectionState('ended');
      cleanupPeer();
      if (workspaceCtx.mode === 'firebase') {
        void updateScreenShareSessionDoc({ sessionId: activeSession.id, status: 'ended' }).catch(() => {});
      }
    } else if (sessionEvent.status === 'active') {
      setActiveSession({ ...activeSession, status: 'active' });
      setConnectionState('connecting');
      if (workspaceCtx.mode === 'firebase') {
        void updateScreenShareSessionDoc({ sessionId: activeSession.id, status: 'active' }).catch(() => {});
      }
    }
  }, [sessionEvent]);

  // Handle incoming WebRTC SDP offer & ICE candidates from child device
  useEffect(() => {
    if (!incomingSignal || !activeSession || incomingSignal.sessionId !== activeSession.id) return;
    const sig = incomingSignal.signal;

    const handleSignal = async () => {
      try {
        if (!pcRef.current) {
          const pc = new RTCPeerConnection({
            iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
          });
          pcRef.current = pc;

          pc.ontrack = (evt) => {
            if (videoRef.current && evt.streams[0]) {
              videoRef.current.srcObject = evt.streams[0];
              setConnectionState('connected');
            }
          };

          pc.onconnectionstatechange = () => {
            if (pc.connectionState === 'connected') {
              setConnectionState('connected');
            } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
              setError('WebRTC peer connection closed or failed.');
              setConnectionState('ended');
              if (activeSession) {
                void stopScreenShareAction(workspaceCtx, {
                  sessionId: activeSession.id,
                  endReason: `WebRTC ${pc.connectionState}`,
                }).catch(() => {});
              }
              cleanupPeer();
              setActiveSession(null);
            }
          };

          pc.oniceconnectionstatechange = () => {
            if (pc.iceConnectionState === 'failed') {
              setError('ICE connectivity failed between console and device (NAT/firewall restriction).');
              setConnectionState('ended');
              if (activeSession) {
                void stopScreenShareAction(workspaceCtx, {
                  sessionId: activeSession.id,
                  endReason: 'ICE connection failed',
                }).catch(() => {});
              }
              cleanupPeer();
              setActiveSession(null);
            }
          };

          pc.onicecandidate = (evt) => {
            if (evt.candidate && wsRef.current?.readyState === WebSocket.OPEN && activeDevice) {
              wsRef.current.send(
                JSON.stringify({
                  type: 'webrtc:signal',
                  targetDeviceId: activeDevice.id,
                  sessionId: activeSession.id,
                  signal: { candidate: evt.candidate.toJSON() },
                })
              );
            }
          };
        }

        const pc = pcRef.current;
        if (sig.type === 'offer' && sig.sdp) {
          await pc.setRemoteDescription(new RTCSessionDescription({ type: 'offer', sdp: sig.sdp }));
          for (const queued of pendingCandidatesRef.current) {
            await pc.addIceCandidate(new RTCIceCandidate(queued)).catch(() => {});
          }
          pendingCandidatesRef.current = [];
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          if (wsRef.current?.readyState === WebSocket.OPEN && activeDevice) {
            wsRef.current.send(
              JSON.stringify({
                type: 'webrtc:signal',
                targetDeviceId: activeDevice.id,
                sessionId: activeSession.id,
                signal: { type: 'answer', sdp: answer.sdp },
              })
            );
          }
        } else if (sig.candidate) {
          if (pc.remoteDescription) {
            await pc.addIceCandidate(new RTCIceCandidate(sig.candidate));
          } else {
            pendingCandidatesRef.current.push(sig.candidate);
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'WebRTC signaling error');
      }
    };

    void handleSignal();
  }, [incomingSignal, activeSession, activeDevice, wsRef, workspaceCtx]);

  // Poll real WebRTC RTCPeerConnection.getStats() for latency and adaptive bitrate
  useEffect(() => {
    if (connectionState !== 'connected' || !pcRef.current) return;
    const timer = window.setInterval(async () => {
      if (!pcRef.current) return;
      try {
        const stats = await pcRef.current.getStats();
        let rttMs: number | null = null;
        let bytesReceived = 0;

        stats.forEach((report) => {
          if (report.type === 'candidate-pair' && report.state === 'succeeded' && typeof report.currentRoundTripTime === 'number') {
            rttMs = Math.round(report.currentRoundTripTime * 1000);
          }
          if (report.type === 'inbound-rtp' && report.kind === 'video' && typeof report.bytesReceived === 'number') {
            bytesReceived = report.bytesReceived;
          }
        });

        if (rttMs !== null) setLatencyMs(rttMs);
        const now = Date.now();
        let nextKbps: number | undefined;
        if (prevBytesRef.current && bytesReceived > prevBytesRef.current.bytes) {
          const dt = (now - prevBytesRef.current.ts) / 1000;
          nextKbps = Math.round(((bytesReceived - prevBytesRef.current.bytes) * 8) / dt / 1000);
          setBitrateKbps(nextKbps);
        }
        prevBytesRef.current = { bytes: bytesReceived, ts: now };

        if (workspaceCtx.mode === 'firebase' && activeSession && (rttMs !== null || nextKbps !== undefined)) {
          void updateScreenShareSessionDoc({
            sessionId: activeSession.id,
            status: 'active',
            latencyMs: rttMs ?? undefined,
            bitrateKbps: nextKbps,
          }).catch(() => {});
        }
      } catch {
        // ignore stats read error
      }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [connectionState, activeSession?.id, workspaceCtx.mode]);

  const handleRequestSession = async () => {
    if (!activeDevice) return;
    setError(null);
    setBusy(true);
    cleanupPeer();
    try {
      const session = await requestScreenShareAction(workspaceCtx, {
        deviceId: activeDevice.id,
        deviceName: activeDevice.device_name,
        qualityPreset: quality,
      });
      setActiveSession(session);
      setConnectionState('awaiting_consent');
      pushToast({
        type: 'info',
        title: 'Consent prompt sent',
        description: `Waiting for ${activeDevice.device_name} to approve screen sharing.`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to request screen share');
      pushToast({ type: 'error', title: 'Screen share request failed' });
    } finally {
      setBusy(false);
    }
  };

  const handleStopSession = async () => {
    if (!activeSession) return;
    setBusy(true);
    try {
      await stopScreenShareAction(workspaceCtx, {
        sessionId: activeSession.id,
        latencyMs: latencyMs ?? undefined,
        bitrateKbps: bitrateKbps ?? undefined,
      });
      pushToast({ type: 'info', title: 'Screen sharing session ended' });
    } finally {
      cleanupPeer();
      setActiveSession(null);
      setConnectionState('idle');
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Live Screen Monitoring</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
            Encrypted WebRTC screen streaming initiated only after Android MediaProjection consent.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={activeDevice?.id || ''}
            onChange={(e) => onSelectDevice(e.target.value)}
            className="min-h-[44px] px-3 rounded-xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[#F97316]"
          >
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.device_name} ({d.online_status})
              </option>
            ))}
          </select>

          <select
            value={quality}
            onChange={(e) => setQuality(e.target.value as typeof quality)}
            aria-label="Adaptive stream quality"
            className="min-h-[44px] px-3 rounded-xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[#F97316]"
          >
            <option value="auto">Adaptive (Auto)</option>
            <option value="720p">720p HD</option>
            <option value="480p">480p Balanced</option>
            <option value="360p">360p Low Bandwidth</option>
          </select>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Viewport & Video Stream */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-[#111111] border border-neutral-800 rounded-2xl overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-neutral-800 flex items-center justify-between text-xs text-neutral-300">
            <div className="flex items-center gap-2">
              <span
                className={`w-2 h-2 rounded-full ${
                  connectionState === 'connected'
                    ? 'bg-emerald-500'
                    : connectionState === 'awaiting_consent' || connectionState === 'connecting'
                    ? 'bg-[#F97316]'
                    : 'bg-neutral-600'
                }`}
              />
              <span className="font-bold tracking-wider uppercase">
                {connectionState === 'connected'
                  ? 'SCREEN SHARING ACTIVE'
                  : connectionState === 'awaiting_consent'
                  ? 'WAITING FOR AUTHORIZATION'
                  : connectionState === 'connecting'
                  ? 'CONNECTING'
                  : connectionState === 'declined'
                  ? 'DECLINED'
                  : connectionState === 'ended'
                  ? 'SESSION ENDED'
                  : 'IDLE'}
              </span>
              {activeDevice && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-neutral-400">{activeDevice.device_name}</span>
                </>
              )}
            </div>
            <div className="flex items-center gap-4 font-mono tabular-nums text-neutral-400">
              <span>RTT: {latencyMs !== null ? `${latencyMs}ms` : '—'}</span>
              <span>Rate: {bitrateKbps !== null ? `${bitrateKbps} kbps` : '—'}</span>
            </div>
          </div>

          <div className="relative aspect-video bg-neutral-950 flex items-center justify-center">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-contain ${connectionState === 'connected' ? 'block' : 'hidden'}`}
            />
            {connectionState !== 'connected' && (
              <div className="p-8 text-center max-w-md space-y-3">
                <MonitorPlay className="w-10 h-10 text-[#F97316] mx-auto" />
                <p className="text-sm font-semibold text-white">
                  {connectionState === 'awaiting_consent'
                    ? 'Waiting for device-side authorization'
                    : connectionState === 'declined'
                    ? 'Screen sharing declined on device'
                    : connectionState === 'ended'
                    ? 'Screen sharing session ended'
                    : 'No active screen stream'}
                </p>
                <p className="text-xs text-neutral-400 leading-relaxed">
                  {connectionState === 'awaiting_consent'
                    ? 'The child device must tap "Allow & Share Screen" in the visible Android MediaProjection dialog before frames are transmitted.'
                    : 'Request a session below. The connected Android child device receives a live prompt and must approve visible MediaProjection sharing before streaming begins.'}
                </p>
              </div>
            )}
          </div>

          <div className="p-4 border-t border-neutral-800 flex flex-wrap items-center justify-between gap-3 bg-[#141417]">
            <div className="flex items-center gap-2 text-xs text-neutral-400">
              <Wifi className="w-4 h-4 text-[#F97316]" />
              <span>DTLS-SRTP Encrypted · Quality: {quality.toUpperCase()}</span>
            </div>
            {connectionState === 'idle' || connectionState === 'ended' || connectionState === 'declined' ? (
              <button
                type="button"
                disabled={!activeDevice || busy}
                onClick={handleRequestSession}
                className="min-h-[44px] px-5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] disabled:opacity-40 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                {busy ? 'Sending Request...' : 'Request Screen Share'}
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={handleStopSession}
                className="min-h-[44px] px-5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>Stop Session</span>
              </button>
            )}
          </div>
        </div>

        {/* Compliance & Stream Diagnostics Panel */}
        <div className="space-y-4">
          <div className="p-5 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-3">
            <div className="flex items-center gap-2 text-[#F97316]">
              <ShieldAlert className="w-5 h-5" />
              <h2 className="font-semibold text-sm text-neutral-900 dark:text-white">Android MediaProjection Rules</h2>
            </div>
            <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
              Screen capture strictly uses Android MediaProjection with a foreground service notification. The child sees an active system indicator and can stop sharing at any time.
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-3">
            <div className="flex items-center gap-2 text-neutral-900 dark:text-white">
              <Activity className="w-4 h-4 text-[#F97316]" />
              <h2 className="font-semibold text-sm">Session Telemetry</h2>
            </div>
            <dl className="space-y-2.5 text-xs">
              <div className="flex justify-between py-1.5 border-b border-neutral-100 dark:border-neutral-800">
                <dt className="text-neutral-500">Signaling Transport</dt>
                <dd className="font-mono">WSS / SDP-ICE</dd>
              </div>
              <div className="flex justify-between py-1.5 border-b border-neutral-100 dark:border-neutral-800">
                <dt className="text-neutral-500">Target Preset</dt>
                <dd className="font-mono uppercase">{quality}</dd>
              </div>
              <div className="flex justify-between py-1.5 border-b border-neutral-100 dark:border-neutral-800">
                <dt className="text-neutral-500">Round-Trip Latency</dt>
                <dd className="font-mono tabular-nums">{latencyMs !== null ? `${latencyMs} ms` : 'Pending'}</dd>
              </div>
              <div className="flex justify-between py-1.5">
                <dt className="text-neutral-500">Video Bitrate</dt>
                <dd className="font-mono tabular-nums">{bitrateKbps !== null ? `${bitrateKbps} kbps` : 'Pending'}</dd>
              </div>
            </dl>
          </div>

          {sessions.length > 0 && (
            <div className="p-5 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-3">
              <h2 className="font-semibold text-sm">Recent Sessions (Firestore)</h2>
              <div className="space-y-2 text-xs">
                {sessions.slice(0, 4).map((s) => (
                  <div key={s.id} className="flex items-center justify-between py-1 border-b border-neutral-100 dark:border-neutral-800 last:border-0">
                    <span className="font-mono uppercase text-neutral-600 dark:text-neutral-300">
                      {s.status} ({s.quality_preset})
                    </span>
                    <span className="text-neutral-400 font-mono">{formatRelativeTime(s.created_at)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
