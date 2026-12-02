import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Eye, Lock, MonitorUp, Shield, Smartphone, Wifi, XCircle } from 'lucide-react';
import { apiRequest, buildWebSocketUrl } from '../lib/api';
import { PaLogoBadge } from './BrandMark';

interface ChildCompanionProps {
  initialToken?: string;
  onExitToParent: () => void;
}

export function ChildCompanionView({ initialToken, onExitToParent }: ChildCompanionProps) {
  const [pairingToken, setPairingToken] = useState(initialToken || '');
  const [oneTimeCode, setOneTimeCode] = useState('');
  const [deviceName, setDeviceName] = useState('');
  const [deviceModel, setDeviceModel] = useState('');
  const [androidVersion, setAndroidVersion] = useState('');

  const [step, setStep] = useState<'inspect' | 'pending' | 'connected' | 'rejected' | 'expired'>('inspect');
  const [familyName, setFamilyName] = useState<string>('');
  const [suggestedName, setSuggestedName] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [deviceToken, setDeviceToken] = useState<string | null>(null);
  const [rules, setRules] = useState<Record<string, unknown> | null>(null);
  const [pendingShareRequest, setPendingShareRequest] = useState<{
    sessionId: string;
    parentName: string;
    qualityPreset: string;
  } | null>(null);
  const [isSharingScreen, setIsSharingScreen] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    if (typeof navigator === 'undefined') return;
    const ua = navigator.userAgent || '';
    const androidMatch = ua.match(/Android\s+([0-9.]+)/i);
    if (!androidVersion) {
      setAndroidVersion(androidMatch ? `Android ${androidMatch[1]}` : 'Android Device');
    }
    if (!deviceModel) {
      const buildMatch = ua.match(/;\s*([^;)]+)\s+Build\//i);
      setDeviceModel(buildMatch ? buildMatch[1].trim() : navigator.platform || 'Mobile Device');
    }
  }, []);

  useEffect(() => {
    if (!initialToken) return;
    apiRequest<{
      id: string;
      status: string;
      familyName: string;
      suggestedChildName: string | null;
    }>(`/api/pairing/public/${encodeURIComponent(initialToken)}`)
      .then((res) => {
        setFamilyName(res.familyName);
        if (res.suggestedChildName) {
          setSuggestedName(res.suggestedChildName);
          setDeviceName(`${res.suggestedChildName}'s Device`);
        }
        if (res.status === 'expired') setStep('expired');
        if (res.status === 'rejected') setStep('rejected');
      })
      .catch(() => {
        setStep('expired');
      });
  }, [initialToken]);

  // Connect pairing WebSocket while waiting for approval
  useEffect(() => {
    if (step !== 'pending' || !pairingToken) return;
    const ws = new WebSocket(buildWebSocketUrl({ pairingToken }));
    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data) as {
          type: string;
          payload: { status?: string; deviceId?: string; deviceToken?: string; deviceName?: string };
        };
        if (msg.type === 'pairing:decided') {
          if (msg.payload.status === 'approved' && msg.payload.deviceId && msg.payload.deviceToken) {
            setDeviceId(msg.payload.deviceId);
            setDeviceToken(msg.payload.deviceToken);
            setStep('connected');
          } else {
            setStep('rejected');
          }
        }
      } catch {
        // ignore
      }
    };
    const expiryCheck = window.setInterval(() => {
      void apiRequest<{ status: string }>(`/api/pairing/public/${encodeURIComponent(pairingToken)}`)
        .then((res) => {
          if (res.status === 'expired') setStep('expired');
          if (res.status === 'rejected') setStep('rejected');
        })
        .catch(() => {});
    }, 8000);
    return () => {
      window.clearInterval(expiryCheck);
      ws.close();
    };
  }, [step, pairingToken]);

  const stopLocalMedia = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    pcRef.current?.close();
    pcRef.current = null;
    pendingCandidatesRef.current = [];
    setIsSharingScreen(false);
  };

  // Connect live device WebSocket once approved
  useEffect(() => {
    if (step !== 'connected' || !deviceToken || !deviceId) return;
    const ws = new WebSocket(buildWebSocketUrl({ deviceToken }));
    wsRef.current = ws;

    const sendTelemetry = async () => {
      const payload: Record<string, unknown> = {
        internetConnected: navigator.onLine,
      };

      try {
        const nav = navigator as Navigator & {
          getBattery?: () => Promise<{ level: number; charging: boolean }>;
          connection?: { effectiveType?: string; type?: string };
        };
        if (nav.getBattery) {
          const b = await nav.getBattery();
          payload.batteryLevel = Math.round(b.level * 100);
          payload.isCharging = b.charging;
        }
        if (nav.connection) {
          const netType = nav.connection.type || nav.connection.effectiveType;
          if (netType) payload.networkType = netType.toUpperCase();
        }
        if (navigator.storage?.estimate) {
          const est = await navigator.storage.estimate();
          if (typeof est.quota === 'number' && est.quota > 0) {
            const totalMb = Math.round(est.quota / (1024 * 1024));
            const usedMb = Math.round((est.usage || 0) / (1024 * 1024));
            payload.totalStorageMb = totalMb;
            payload.availableStorageMb = Math.max(0, totalMb - usedMb);
          }
        }
      } catch {
        // Browser API unavailable; only send measured values
      }

      try {
        const syncRes = await apiRequest<{ rules: Record<string, unknown> }>('/api/device-agent/sync', {
          method: 'POST',
          tokenOverride: deviceToken,
          body: payload,
        });
        setRules(syncRes.rules);
      } catch {
        // ignore transient sync error
      }
    };

    void sendTelemetry();
    const timer = window.setInterval(sendTelemetry, 20000);

    ws.onmessage = async (evt) => {
      try {
        const msg = JSON.parse(evt.data) as {
          type: string;
          payload: Record<string, unknown>;
        };
        if (msg.type === 'device:ping') {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'device:pong' }));
          }
          void sendTelemetry();
        } else if (msg.type === 'screen_share:requested') {
          setPendingShareRequest({
            sessionId: String(msg.payload.sessionId),
            parentName: String(msg.payload.parentName || 'Parent'),
            qualityPreset: String(msg.payload.qualityPreset || 'auto'),
          });
        } else if (msg.type === 'screen_share:stopped') {
          stopLocalMedia();
          setPendingShareRequest(null);
        } else if (msg.type === 'policy:screen_time_updated') {
          setRules(msg.payload);
        } else if (msg.type === 'webrtc:signal' && pcRef.current) {
          const sig = msg.payload.signal as { type?: string; sdp?: string; candidate?: RTCIceCandidateInit };
          if (sig.type === 'answer' && sig.sdp) {
            await pcRef.current.setRemoteDescription(new RTCSessionDescription({ type: 'answer', sdp: sig.sdp }));
            for (const queued of pendingCandidatesRef.current) {
              await pcRef.current.addIceCandidate(new RTCIceCandidate(queued)).catch(() => {});
            }
            pendingCandidatesRef.current = [];
          } else if (sig.candidate) {
            if (pcRef.current.remoteDescription) {
              await pcRef.current.addIceCandidate(new RTCIceCandidate(sig.candidate));
            } else {
              pendingCandidatesRef.current.push(sig.candidate);
            }
          }
        }
      } catch {
        // ignore
      }
    };

    return () => {
      window.clearInterval(timer);
      stopLocalMedia();
      ws.close();
    };
  }, [step, deviceToken, deviceId]);

  const handleRegisterAttempt = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/api/pairing/claim', {
        method: 'POST',
        body: {
          pairingToken: pairingToken || undefined,
          oneTimeCode: !pairingToken ? oneTimeCode : undefined,
          deviceName,
          deviceModel,
          androidVersion,
        },
      });
      setStep('pending');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to register pairing attempt');
    }
  };

  const handleConsentResponse = async (accepted: boolean) => {
    if (!pendingShareRequest || !deviceToken || !deviceId) return;
    const reqInfo = pendingShareRequest;
    setPendingShareRequest(null);

    if (!accepted) {
      await apiRequest(`/api/screen-share/${reqInfo.sessionId}/respond`, {
        method: 'POST',
        tokenOverride: deviceToken,
        body: { accepted: false },
      });
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 24, max: 30 },
        },
        audio: false,
      });
      streamRef.current = stream;

      const pc = new RTCPeerConnection({
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      });
      pcRef.current = pc;

      stream.getTracks().forEach((track) => {
        pc.addTrack(track, stream);
        track.onended = () => {
          stopLocalMedia();
        };
      });

      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === 'failed') {
          stopLocalMedia();
          setError('Screen stream ICE connection failed.');
        }
      };

      pc.onicecandidate = (event) => {
        if (event.candidate && wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: 'webrtc:signal',
              sessionId: reqInfo.sessionId,
              signal: { candidate: event.candidate.toJSON() },
            })
          );
        }
      };

      await apiRequest(`/api/screen-share/${reqInfo.sessionId}/respond`, {
        method: 'POST',
        tokenOverride: deviceToken,
        body: { accepted: true },
      });

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      wsRef.current?.send(
        JSON.stringify({
          type: 'webrtc:signal',
          sessionId: reqInfo.sessionId,
          signal: { type: 'offer', sdp: offer.sdp },
        })
      );
      setIsSharingScreen(true);
    } catch (err) {
      await apiRequest(`/api/screen-share/${reqInfo.sessionId}/respond`, {
        method: 'POST',
        tokenOverride: deviceToken,
        body: { accepted: false },
      });
      setError(err instanceof Error ? err.message : 'Screen capture permission declined');
    }
  };

  return (
    <div className="min-h-screen bg-neutral-50 dark:bg-[#111111] text-neutral-900 dark:text-neutral-100 flex flex-col items-center justify-center p-5">
      <div className="w-full max-w-lg bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 rounded-2xl p-6 sm:p-8 space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <PaLogoBadge size="md" />
            <div>
              <h1 className="font-display font-bold text-lg">
                PARENTAL <span className="text-[#F97316]">ACCESS</span> Companion
              </h1>
              <p className="text-xs text-neutral-500">
                {familyName ? `Invited by ${familyName}` : 'Android Child Enrollment'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onExitToParent}
            className="min-h-[44px] px-3 text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:hover:text-white cursor-pointer"
          >
            Parent Login
          </button>
        </div>

        {error && (
          <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        {step === 'inspect' && (
          <form onSubmit={handleRegisterAttempt} className="space-y-4">
            <div className="p-4 rounded-xl bg-neutral-50 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-600 dark:text-neutral-300 space-y-2">
              <p className="font-semibold text-neutral-900 dark:text-white">Transparent Permission Disclosure</p>
              <p>
                Connecting this device allows your parent guardian to manage daily screen-time limits, bedtime schedules, and app limits. Screen sharing only starts after you explicitly accept a visible system dialog. No private messages or keystrokes are collected.
              </p>
            </div>

            {!initialToken && (
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  6-Digit One-Time Pairing Code
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={oneTimeCode}
                  onChange={(e) => setOneTimeCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="123456"
                  className="w-full min-h-[48px] px-4 rounded-xl bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 font-mono text-lg tracking-widest text-center focus:outline-none focus:ring-2 focus:ring-[#F97316]"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                Device Name {suggestedName ? `(Suggested for ${suggestedName})` : ''}
              </label>
              <input
                type="text"
                required
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                placeholder="e.g. Maya's Pixel 8a"
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">Device Model</label>
                <input
                  type="text"
                  required
                  value={deviceModel}
                  onChange={(e) => setDeviceModel(e.target.value)}
                  className="w-full min-h-[46px] px-3.5 rounded-xl bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">Android Version</label>
                <input
                  type="text"
                  required
                  value={androidVersion}
                  onChange={(e) => setAndroidVersion(e.target.value)}
                  className="w-full min-h-[46px] px-3.5 rounded-xl bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full min-h-[48px] rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white font-semibold text-sm cursor-pointer"
            >
              Request Family Authorization
            </button>
          </form>
        )}

        {step === 'pending' && (
          <div className="py-6 text-center space-y-3">
            <Shield className="w-12 h-12 text-[#F97316] mx-auto" />
            <h2 className="text-lg font-bold">Awaiting Parent Approval</h2>
            <p className="text-sm text-neutral-500 dark:text-neutral-400">
              Your connection request has been sent to the Admin Dashboard. Keep this screen open — it connects automatically once approved.
            </p>
          </div>
        )}

        {step === 'connected' && (
          <div className="space-y-5">
            <div className="flex items-center justify-between p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900">
              <div className="flex items-center gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <p className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                    Protected & Connected
                  </p>
                  <p className="text-xs text-emerald-700 dark:text-emerald-400">
                    {deviceName} · Live telemetry active
                  </p>
                </div>
              </div>
              <Wifi className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            </div>

            {isSharingScreen && (
              <div className="p-4 rounded-xl bg-[#F97316] text-white flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <Eye className="w-5 h-5" />
                  <div>
                    <p className="text-sm font-semibold">Screen Sharing Active</p>
                    <p className="text-xs text-white/90">Your parent can currently view this screen</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={stopLocalMedia}
                  className="min-h-[40px] px-3 rounded-lg bg-black/25 hover:bg-black/40 text-xs font-semibold cursor-pointer"
                >
                  Stop Sharing
                </button>
              </div>
            )}

            {rules && (
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800">
                  <p className="text-xs text-neutral-500">Daily Limit</p>
                  <p className="font-mono font-semibold text-lg mt-0.5">{String(rules.daily_limit_minutes)}m</p>
                </div>
                <div className="p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800">
                  <p className="text-xs text-neutral-500">Bedtime</p>
                  <p className="font-mono font-semibold text-lg mt-0.5">
                    {String(rules.bedtime_start)} – {String(rules.bedtime_end)}
                  </p>
                </div>
              </div>
            )}

            {Boolean(rules?.is_device_locked) && (
              <div className="p-4 rounded-xl bg-neutral-900 text-white flex items-center gap-3">
                <Lock className="w-5 h-5 text-[#F97316]" />
                <p className="text-sm">Device is currently locked by parent schedule.</p>
              </div>
            )}

            {pendingShareRequest && (
              <div className="p-4 rounded-xl border-2 border-[#F97316] bg-orange-50 dark:bg-orange-950/20 space-y-3">
                <div className="flex items-center gap-2.5 text-[#EA580C] dark:text-[#F97316]">
                  <MonitorUp className="w-5 h-5" />
                  <h3 className="font-semibold text-sm">Screen Sharing Permission Request</h3>
                </div>
                <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                  <strong>{pendingShareRequest.parentName}</strong> requested a visible screen-sharing session ({pendingShareRequest.qualityPreset}). Android MediaProjection will display an active indicator while sharing.
                </p>
                <div className="flex gap-2.5">
                  <button
                    type="button"
                    onClick={() => handleConsentResponse(false)}
                    className="flex-1 min-h-[44px] rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-semibold cursor-pointer"
                  >
                    Decline
                  </button>
                  <button
                    type="button"
                    onClick={() => handleConsentResponse(true)}
                    className="flex-1 min-h-[44px] rounded-xl bg-[#F97316] text-white text-xs font-semibold cursor-pointer"
                  >
                    Allow & Share Screen
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {(step === 'rejected' || step === 'expired') && (
          <div className="py-6 text-center space-y-3">
            <XCircle className="w-12 h-12 text-red-500 mx-auto" />
            <h2 className="text-lg font-bold">
              {step === 'expired' ? 'Pairing Link Expired' : 'Request Declined'}
            </h2>
            <p className="text-sm text-neutral-500">
              {step === 'expired'
                ? 'Temporary pairing links expire after 10 minutes. Request a fresh link from the parent dashboard.'
                : 'The parent administrator rejected this pairing request.'}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
