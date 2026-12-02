import React, { useEffect, useState } from 'react';
import {
  Battery,
  BatteryCharging,
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  HardDrive,
  MonitorPlay,
  Plus,
  QrCode,
  RefreshCw,
  Share2,
  ShieldBan,
  Smartphone,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { PairingLinkItem } from '../hooks/useRealtimeFirebase';
import { formatMinutes, formatRelativeTime } from '../lib/api';
import {
  decidePairingAction,
  deleteDeviceAction,
  deleteRestrictionAction,
  generatePairingAction,
  refreshDevicesAction,
  updateDeviceDetailsAction,
  upsertRestrictionAction,
  WorkspaceActionsContext,
} from '../lib/workspaceService';
import { AppRestriction, AppUsageItem, ChildDevice, PairingRequest } from '../types';
import { ConfirmDialog, useToast } from './FeedbackUi';

function pairingStatusLabel(status: PairingRequest['status']): { text: string; tone: string } {
  switch (status) {
    case 'awaiting_scan':
      return { text: 'AWAITING SCAN', tone: 'bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300' };
    case 'pending_authorization':
      return { text: 'WAITING FOR AUTHORIZATION', tone: 'bg-orange-100 dark:bg-orange-950/60 text-[#EA580C] dark:text-[#F97316]' };
    case 'approved':
      return { text: 'CONNECTED', tone: 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400' };
    case 'rejected':
      return { text: 'REJECTED', tone: 'bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-400' };
    case 'expired':
      return { text: 'EXPIRED', tone: 'bg-neutral-200 dark:bg-neutral-800 text-neutral-500' };
  }
}

export function ConnectedDevicesView({
  workspaceCtx,
  devices,
  onSelectDevice,
  onOpenPairing,
  onOpenLiveScreen,
}: {
  workspaceCtx: WorkspaceActionsContext;
  devices: ChildDevice[];
  onSelectDevice: (id: string) => void;
  onOpenPairing: () => void;
  onOpenLiveScreen: (id: string) => void;
}) {
  const { pushToast } = useToast();
  const [refreshingId, setRefreshingId] = useState<string | null>(null);

  const handleRefreshAll = async () => {
    if (devices.length === 0) return;
    setRefreshingId('all');
    try {
      const { pingedCount, offlineCount } = await refreshDevicesAction(workspaceCtx, devices);
      pushToast({
        type: 'info',
        title: 'Connectivity check complete',
        description: `${pingedCount} active socket${pingedCount === 1 ? '' : 's'} pinged · ${offlineCount} offline.`,
      });
    } catch (err) {
      pushToast({ type: 'error', title: 'Refresh failed', description: err instanceof Error ? err.message : 'Try again.' });
    } finally {
      setRefreshingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Connected Devices</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
            {devices.length} {devices.length === 1 ? 'device' : 'devices'} enrolled in your family Cloud Firestore workspace.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {devices.length > 0 && (
            <button
              type="button"
              disabled={refreshingId === 'all'}
              onClick={handleRefreshAll}
              className="min-h-[44px] px-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${refreshingId === 'all' ? 'animate-spin' : ''}`} />
              <span>Refresh Status</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenPairing}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add New Device</span>
          </button>
        </div>
      </div>

      {devices.length === 0 ? (
        <div className="p-10 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 text-center space-y-4">
          <Smartphone className="w-10 h-10 text-[#F97316] mx-auto" />
          <div className="space-y-1">
            <h2 className="text-lg font-semibold">No child devices paired yet</h2>
            <p className="text-sm text-neutral-500 max-w-md mx-auto">
              Generate an expiring one-time pairing URL or QR code to connect an Android phone or tablet to your family console.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onOpenPairing}
              className="min-h-[44px] px-5 rounded-xl bg-[#F97316] text-white text-sm font-semibold cursor-pointer"
            >
              Add New Device
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {devices.map((device) => {
            const online = device.online_status === 'online';
            const used = device.used_today_minutes || 0;
            const limit = device.daily_limit_minutes || 120;
            const pct = Math.min(100, Math.round((used / limit) * 100));

            return (
              <div
                key={device.id}
                className="p-5 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 flex flex-col justify-between gap-5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3.5 min-w-0">
                    {device.avatar_url ? (
                      <img
                        src={device.avatar_url}
                        alt={device.child_name}
                        referrerPolicy="no-referrer"
                        className="w-12 h-12 rounded-full object-cover shrink-0 border border-neutral-200 dark:border-neutral-700"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-full bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center shrink-0 font-bold text-[#F97316]">
                        {device.child_name.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <h2 className="font-semibold text-base truncate">{device.device_name}</h2>
                      <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
                        {device.child_name} · {device.device_model} · {device.android_version}
                      </p>
                    </div>
                  </div>

                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold tracking-wide shrink-0 ${
                      online
                        ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400'
                        : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400'
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${online ? 'bg-emerald-500' : 'bg-neutral-400'}`} />
                    <span>{online ? 'ONLINE' : 'OFFLINE'}</span>
                  </span>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-neutral-500">Screen time today</span>
                    <span className="font-mono tabular-nums font-medium">
                      {formatMinutes(used)} / {formatMinutes(limit)}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#F97316] transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs text-neutral-500 pt-2 border-t border-neutral-100 dark:border-neutral-800">
                  {device.telemetry_reported ? (
                    <>
                      <div className="flex items-center gap-3 font-mono tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          {device.is_charging ? <BatteryCharging className="w-3.5 h-3.5 text-[#F97316]" /> : <Battery className="w-3.5 h-3.5" />}
                          {device.battery_level}%
                        </span>
                        <span className="inline-flex items-center gap-1">
                          {device.internet_connected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
                          {device.network_type}
                        </span>
                      </div>
                      <span>{online ? 'Live sync' : 'Last reported'} {formatRelativeTime(device.last_sync_at)}</span>
                    </>
                  ) : (
                    <>
                      <span className="text-neutral-400">Awaiting first device telemetry sync</span>
                      <span>Paired {formatRelativeTime(device.last_sync_at)}</span>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectDevice(device.id)}
                    className="flex-1 min-h-[44px] px-3 rounded-xl border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-900 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span>Device Details</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenLiveScreen(device.id)}
                    className="min-h-[44px] px-3.5 rounded-xl bg-neutral-950 dark:bg-white text-white dark:text-neutral-950 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <MonitorPlay className="w-3.5 h-3.5" />
                    <span>Live Screen</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function DevicePairingView({
  workspaceCtx,
  familyName,
  pairingRequests,
  pairingLinks,
  onSyncPending,
}: {
  workspaceCtx: WorkspaceActionsContext;
  familyName?: string;
  pairingRequests: PairingRequest[];
  pairingLinks: PairingLinkItem[];
  onSyncPending?: () => Promise<void>;
}) {
  const { pushToast } = useToast();
  const [childName, setChildName] = useState('');
  const [selectedLinkId, setSelectedLinkId] = useState<string | null>(null);
  const [immediateQrMap, setImmediateQrMap] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [decidingId, setDecidingId] = useState<string | null>(null);

  const activeLink =
    pairingLinks.find((l) => l.id === selectedLinkId) ||
    pairingLinks[0] ||
    null;

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const request = await generatePairingAction(workspaceCtx, {
        childName,
        familyName,
      });
      setSelectedLinkId(request.id);
      if (request.qrDataUrl) {
        setImmediateQrMap((prev) => ({ ...prev, [request.id]: request.qrDataUrl }));
      }
      setChildName('');
      pushToast({
        type: 'success',
        title: 'Temporary pairing link generated',
        description: `Code ${request.oneTimeCode} is live and expires in 10 minutes.`,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Unable to generate pairing link',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleSyncQueue = async () => {
    if (!onSyncPending) return;
    setSyncingQueue(true);
    try {
      await onSyncPending();
      pushToast({ type: 'info', title: 'Pairing queue synchronized' });
    } finally {
      setSyncingQueue(false);
    }
  };

  const handleDecision = async (req: PairingRequest, decision: 'approve' | 'reject') => {
    setDecidingId(req.id);
    try {
      const { resolvedDevice } = await decidePairingAction(workspaceCtx, req, decision);
      if (decision === 'reject') {
        pushToast({ type: 'info', title: 'Pairing request rejected' });
      } else {
        pushToast({
          type: 'success',
          title: 'Device approved and paired',
          description: `${resolvedDevice} is now paired in real time.`,
        });
      }
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Authorization failed',
        description: err instanceof Error ? err.message : 'Unable to process request.',
      });
    } finally {
      setDecidingId(null);
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      pushToast({ type: 'success', title: 'Pairing URL copied to clipboard' });
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
    } catch {
      pushToast({ type: 'error', title: 'Clipboard access blocked', description: 'Copy the link manually from the input field.' });
    }
  };

  const handleShare = async (link: PairingLinkItem) => {
    const shareText = `Pair your child Android device to ${familyName || 'our Family Console'} using this 10-minute link or code ${link.oneTimeCode}: ${link.pairingUrl}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'PARENTAL ACCESS — Device Pairing',
          text: shareText,
          url: link.pairingUrl,
        });
        pushToast({ type: 'success', title: 'Pairing invite shared' });
        return;
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
      }
    }
    await handleCopy(link.id, link.pairingUrl);
  };

  const activeQr = activeLink ? activeLink.qrDataUrl || immediateQrMap[activeLink.id] || null : null;
  const activeBadge = activeLink ? pairingStatusLabel(activeLink.status) : null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Secure Device Pairing</h1>
        <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
          Generate temporary 10-minute pairing links and QR codes. Links contain zero permanent credentials and update in real time across page reloads.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Generate Pairing Card */}
        <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-5">
          <h2 className="font-semibold text-base">1. Generate Temporary Pairing Link</h2>
          <form onSubmit={handleGenerate} className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={childName}
              onChange={(e) => setChildName(e.target.value)}
              placeholder="Child's name (optional, e.g. Maya)"
              className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
            />
            <button
              type="submit"
              disabled={loading}
              className="min-h-[44px] px-5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] disabled:opacity-60 text-white text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              {loading ? 'Generating...' : 'Generate Device Link'}
            </button>
          </form>

          {pairingLinks.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-xs text-neutral-500">Active Links:</span>
              {pairingLinks.map((lnk) => (
                <button
                  key={lnk.id}
                  type="button"
                  onClick={() => setSelectedLinkId(lnk.id)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-mono cursor-pointer border ${
                    activeLink?.id === lnk.id
                      ? 'border-[#F97316] bg-orange-50 dark:bg-orange-950/30 text-[#EA580C] dark:text-[#F97316] font-semibold'
                      : 'border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400'
                  }`}
                >
                  {lnk.suggestedChildName || lnk.oneTimeCode}
                </button>
              ))}
            </div>
          )}

          {activeLink && (
            <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800 space-y-4">
              <div className="flex flex-col sm:flex-row items-center gap-5">
                {activeQr ? (
                  <img
                    src={activeQr}
                    alt="Device pairing QR code"
                    className="w-40 h-40 rounded-xl border border-neutral-200 bg-white p-2 shrink-0"
                  />
                ) : (
                  <div className="w-40 h-40 rounded-xl border border-neutral-200 dark:border-neutral-800 flex items-center justify-center shrink-0">
                    <QrCode className="w-10 h-10 text-neutral-400" />
                  </div>
                )}
                <div className="space-y-3 flex-1 min-w-0 w-full">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs text-neutral-500">One-Time Pairing Code</p>
                      <p className="text-2xl font-mono font-bold tracking-[0.2em] text-[#F97316]">
                        {activeLink.oneTimeCode}
                      </p>
                    </div>
                    {activeBadge && (
                      <span className={`px-2.5 py-1 rounded-lg text-[10px] font-bold tracking-wider ${activeBadge.tone}`}>
                        {activeBadge.text}
                      </span>
                    )}
                  </div>
                  <div>
                    <p className="text-xs text-neutral-500 mb-1">
                      Temporary Pairing URL (expires {formatRelativeTime(activeLink.expiresAt) === 'Just now' ? 'soon' : `at ${new Date(activeLink.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`})
                    </p>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={activeLink.pairingUrl}
                        aria-label="Temporary pairing URL"
                        className="flex-1 min-w-0 min-h-[40px] px-3 rounded-lg bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 font-mono text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => handleCopy(activeLink.id, activeLink.pairingUrl)}
                        className="min-h-[40px] px-3 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {copiedId === activeLink.id ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedId === activeLink.id ? 'Copied' : 'Copy Link'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleShare(activeLink)}
                        className="min-h-[40px] px-3 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        <span>Share Link</span>
                      </button>
                    </div>
                  </div>
                  <a
                    href={`/pair/${encodeURIComponent(activeLink.pairingToken)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#EA580C] dark:text-[#F97316] hover:underline"
                  >
                    <span>Open Child Enrollment Portal</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Pending & Recent Requests */}
        <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-base">2. Authorization Queue</h2>
            {onSyncPending ? (
              <button
                type="button"
                disabled={syncingQueue}
                onClick={handleSyncQueue}
                className="min-h-[36px] px-2.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingQueue ? 'animate-spin text-[#F97316]' : ''}`} />
                <span>Sync</span>
              </button>
            ) : (
              <QrCode className="w-4 h-4 text-neutral-400" />
            )}
          </div>

          {pairingRequests.length === 0 ? (
            <p className="text-sm text-neutral-500 py-8 text-center">
              No pairing requests yet. Generate a link to connect a device.
            </p>
          ) : (
            <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
              {pairingRequests.map((req) => {
                const badge = pairingStatusLabel(req.status);
                return (
                  <div key={req.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-semibold truncate">
                          {req.claimed_device_name || req.suggested_child_name || `Code ${req.one_time_code}`}
                        </p>
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold tracking-wider ${badge.tone}`}>
                          {badge.text}
                        </span>
                      </div>
                      <p className="text-xs text-neutral-500 font-mono">
                        {req.claimed_device_model ? `${req.claimed_device_model} · ` : ''}
                        Code {req.one_time_code}
                      </p>
                    </div>

                    {req.status === 'pending_authorization' && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={decidingId === req.id}
                          onClick={() => handleDecision(req, 'reject')}
                          className="min-h-[40px] px-3 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                        <button
                          type="button"
                          disabled={decidingId === req.id}
                          onClick={() => handleDecision(req, 'approve')}
                          className="min-h-[40px] px-3.5 rounded-xl bg-[#F97316] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{decidingId === req.id ? 'Saving...' : 'Approve'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function DeviceDetailsView({
  workspaceCtx,
  device,
  restrictions,
  appUsage,
  onBack,
  onOpenLiveScreen,
  onDeleted,
}: {
  workspaceCtx: WorkspaceActionsContext;
  device: ChildDevice | null;
  restrictions: AppRestriction[];
  appUsage: AppUsageItem[];
  onBack: () => void;
  onOpenLiveScreen: (id: string) => void;
  onDeleted: () => void;
}) {
  const { pushToast } = useToast();
  const [newAppName, setNewAppName] = useState('');
  const [newPackageName, setNewPackageName] = useState('');
  const [newStatus, setNewStatus] = useState<'allowed' | 'blocked' | 'limited'>('blocked');
  const [newLimit, setNewLimit] = useState('30');
  const [editDeviceName, setEditDeviceName] = useState(device?.device_name || '');
  const [editChildName, setEditChildName] = useState(device?.child_name || '');
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [confirmUnpair, setConfirmUnpair] = useState(false);
  const [deletingDevice, setDeletingDevice] = useState(false);

  useEffect(() => {
    if (!device) return;
    setEditDeviceName(device.device_name);
    setEditChildName(device.child_name);
  }, [device?.id, device?.device_name, device?.child_name]);

  if (!device) {
    return (
      <div className="p-8 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-3">
        <p className="text-sm font-semibold">Device not found or already removed</p>
        <button type="button" onClick={onBack} className="text-xs font-semibold text-[#F97316] cursor-pointer">
          ← Back to Connected Devices
        </button>
      </div>
    );
  }

  const updateRestriction = async (
    packageName: string,
    appName: string,
    status: 'allowed' | 'blocked' | 'limited',
    dailyLimitMinutes: number | null,
    ageRating = 12
  ) => {
    try {
      await upsertRestrictionAction(workspaceCtx, {
        deviceId: device.id,
        packageName,
        appName,
        status,
        dailyLimitMinutes,
        ageRating,
      });
      pushToast({ type: 'success', title: `${appName} marked ${status}` });
    } catch (err) {
      pushToast({ type: 'error', title: 'Update failed', description: err instanceof Error ? err.message : 'Try again.' });
    }
  };

  const handleDeleteRestriction = async (item: AppRestriction) => {
    try {
      await deleteRestrictionAction(workspaceCtx, { deviceId: device.id, restrictionId: item.id });
      pushToast({ type: 'info', title: `Removed policy for ${item.app_name}` });
    } catch (err) {
      pushToast({ type: 'error', title: 'Delete failed', description: err instanceof Error ? err.message : 'Try again.' });
    }
  };

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAppName.trim() || !newPackageName.trim()) return;
    setSaving(true);
    try {
      await updateRestriction(
        newPackageName.trim(),
        newAppName.trim(),
        newStatus,
        newStatus === 'limited' ? Number(newLimit) || 30 : null
      );
      setNewAppName('');
      setNewPackageName('');
    } finally {
      setSaving(false);
    }
  };

  const handleAgeRatingChange = async (rating: number) => {
    try {
      await updateDeviceDetailsAction(workspaceCtx, {
        deviceId: device.id,
        ageRatingLimit: rating,
      });
      pushToast({ type: 'success', title: `Age rating limit set to ${rating}+` });
    } catch (err) {
      pushToast({ type: 'error', title: 'Update failed', description: err instanceof Error ? err.message : 'Try again.' });
    }
  };

  const handleSaveIdentity = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await updateDeviceDetailsAction(workspaceCtx, {
        deviceId: device.id,
        deviceName: editDeviceName,
        childName: editChildName,
      });
      pushToast({ type: 'success', title: 'Device profile updated' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Update failed', description: err instanceof Error ? err.message : 'Try again.' });
    } finally {
      setSaving(false);
    }
  };

  const handleRefreshStatus = async () => {
    setRefreshing(true);
    try {
      const { pingedCount } = await refreshDevicesAction(workspaceCtx, [device]);
      pushToast({
        type: 'info',
        title: pingedCount > 0 ? 'Heartbeat ping sent to device' : 'Device is currently offline',
        description: pingedCount > 0 ? 'Updated telemetry received when device responds.' : 'Marked offline until device reconnects.',
      });
    } catch (err) {
      pushToast({ type: 'error', title: 'Refresh failed', description: err instanceof Error ? err.message : 'Try again.' });
    } finally {
      setRefreshing(false);
    }
  };

  const handleConfirmDelete = async () => {
    setDeletingDevice(true);
    try {
      await deleteDeviceAction(workspaceCtx, device.id);
      pushToast({ type: 'success', title: 'Device removed', description: `${device.device_name} was unpaired.` });
      setConfirmUnpair(false);
      onDeleted();
    } catch (err) {
      pushToast({ type: 'error', title: 'Remove failed', description: err instanceof Error ? err.message : 'Try again.' });
    } finally {
      setDeletingDevice(false);
    }
  };

  const hasTelemetry = Boolean(device.telemetry_reported);
  const availGb = ((device.available_storage_mb || 0) / 1024).toFixed(1);
  const totalGb = ((device.total_storage_mb || 0) / 1024).toFixed(0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <button type="button" onClick={onBack} className="text-xs font-semibold text-[#F97316] hover:underline mb-1 cursor-pointer">
            ← All Devices
          </button>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-bold tracking-tight">{device.device_name}</h1>
            <span
              className={`px-2.5 py-0.5 rounded-lg text-[11px] font-bold tracking-wider ${
                device.online_status === 'online'
                  ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400'
                  : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500'
              }`}
            >
              {device.online_status.toUpperCase()}
            </span>
          </div>
          <p className="text-xs text-neutral-500 mt-0.5">
            {device.child_name} · {device.device_model} · {device.android_version}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={refreshing}
            onClick={handleRefreshStatus}
            className="min-h-[44px] px-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh Status</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenLiveScreen(device.id)}
            className="min-h-[44px] px-4 rounded-xl bg-[#F97316] text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <MonitorPlay className="w-4 h-4" />
            <span>Request Live Screen</span>
          </button>
          <button
            type="button"
            onClick={() => setConfirmUnpair(true)}
            className="min-h-[44px] px-3.5 rounded-xl border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
            <span>Remove Device</span>
          </button>
        </div>
      </div>

      {/* Hardware & Telemetry Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800">
          <p className="text-xs text-neutral-500">Status</p>
          <p className="text-lg font-bold mt-1 uppercase">{device.online_status}</p>
          <p className="text-xs text-neutral-400 mt-0.5">
            {hasTelemetry
              ? `${device.online_status === 'online' ? 'Live' : 'Last reported'} ${formatRelativeTime(device.last_sync_at)}`
              : 'Awaiting first sync'}
          </p>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800">
          <p className="text-xs text-neutral-500">Battery</p>
          <p className="text-lg font-bold font-mono tabular-nums mt-1">
            {hasTelemetry ? `${device.battery_level}%` : 'Not reported'}
          </p>
          <p className="text-xs text-neutral-400 mt-0.5">
            {hasTelemetry ? (device.is_charging ? 'Charging' : 'On battery') : 'Waiting for device sync'}
          </p>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800">
          <p className="text-xs text-neutral-500">Internet</p>
          <p className="text-lg font-bold mt-1">{hasTelemetry ? device.network_type : 'Unknown'}</p>
          <p className="text-xs text-neutral-400 mt-0.5">
            {hasTelemetry ? (device.internet_connected ? 'Connected' : 'Disconnected') : 'No telemetry yet'}
          </p>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800">
          <p className="text-xs text-neutral-500 inline-flex items-center gap-1">
            <HardDrive className="w-3.5 h-3.5" /> Available Storage
          </p>
          <p className="text-lg font-bold font-mono tabular-nums mt-1">
            {hasTelemetry && device.available_storage_mb > 0 ? `${availGb} GB` : 'Not reported'}
          </p>
          <p className="text-xs text-neutral-400 mt-0.5">
            {hasTelemetry && device.total_storage_mb > 0 ? `of ${totalGb} GB total` : 'Reported by Android agent'}
          </p>
        </div>
      </div>

      {/* Edit Device Label */}
      <form
        onSubmit={handleSaveIdentity}
        className="p-5 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row items-end gap-3"
      >
        <div className="w-full sm:flex-1 space-y-1">
          <label className="text-xs font-medium text-neutral-500">Device Name</label>
          <input
            type="text"
            required
            value={editDeviceName}
            onChange={(e) => setEditDeviceName(e.target.value)}
            className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-sm"
          />
        </div>
        <div className="w-full sm:flex-1 space-y-1">
          <label className="text-xs font-medium text-neutral-500">Child Name</label>
          <input
            type="text"
            required
            value={editChildName}
            onChange={(e) => setEditChildName(e.target.value)}
            className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-sm"
          />
        </div>
        <button
          type="submit"
          disabled={saving}
          className="w-full sm:w-auto min-h-[42px] px-5 rounded-xl bg-neutral-950 dark:bg-white text-white dark:text-neutral-950 text-xs font-semibold cursor-pointer disabled:opacity-60"
        >
          {saving ? 'Saving...' : 'Save Label'}
        </button>
      </form>

      {/* Age-Appropriate Filter & App Management */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold text-base">Application Management & Restrictions</h2>
              <p className="text-xs text-neutral-500">
                Configure approved, daily-limited, or blocked Android packages.
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="text-neutral-500">Age Rating Limit:</span>
              <select
                value={device.age_rating_limit}
                onChange={(e) => handleAgeRatingChange(Number(e.target.value))}
                className="min-h-[40px] px-2.5 rounded-lg bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 font-semibold"
              >
                <option value={4}>4+ (Early Childhood)</option>
                <option value={9}>9+ (Kids)</option>
                <option value={12}>12+ (Pre-Teen)</option>
                <option value={16}>16+ (Teen)</option>
                <option value={18}>18+ (Unrestricted)</option>
              </select>
            </div>
          </div>

          {restrictions.length === 0 ? (
            <p className="text-xs text-neutral-500 py-6 text-center">
              No package policies configured yet. Add one on the right.
            </p>
          ) : (
            <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
              {restrictions.map((item) => (
                <div key={item.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{item.app_name}</p>
                    <p className="text-xs text-neutral-500 font-mono truncate">
                      {item.package_name} · {item.age_rating}+ · Updated {formatRelativeTime(item.updated_at)}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {(['allowed', 'limited', 'blocked'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() =>
                          updateRestriction(
                            item.package_name,
                            item.app_name,
                            st,
                            st === 'limited' ? item.daily_limit_minutes || 30 : null,
                            item.age_rating
                          )
                        }
                        className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold capitalize transition-colors cursor-pointer ${
                          item.status === st
                            ? st === 'blocked'
                              ? 'bg-red-600 text-white'
                              : st === 'limited'
                              ? 'bg-[#F97316] text-white'
                              : 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-900'
                            : 'bg-neutral-100 dark:bg-neutral-900 text-neutral-600 dark:text-neutral-400'
                        }`}
                      >
                        {st}
                        {st === 'limited' && item.status === 'limited' && item.daily_limit_minutes
                          ? ` (${item.daily_limit_minutes}m)`
                          : ''}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => handleDeleteRestriction(item)}
                      aria-label={`Delete policy for ${item.app_name}`}
                      className="min-h-[38px] min-w-[38px] rounded-lg border border-neutral-200 dark:border-neutral-800 text-neutral-400 hover:text-red-600 flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Add Custom Package Restriction + Usage Snapshot */}
        <div className="space-y-4">
          <form
            onSubmit={handleAddRule}
            className="p-5 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-3"
          >
            <div className="flex items-center gap-2">
              <ShieldBan className="w-4 h-4 text-[#F97316]" />
              <h3 className="font-semibold text-sm">Add Package Policy</h3>
            </div>
            <input
              type="text"
              required
              value={newAppName}
              onChange={(e) => setNewAppName(e.target.value)}
              placeholder="App Name (e.g. Instagram)"
              className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-sm"
            />
            <input
              type="text"
              required
              value={newPackageName}
              onChange={(e) => setNewPackageName(e.target.value)}
              placeholder="com.instagram.android"
              className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 font-mono text-xs"
            />
            <div className="flex gap-2">
              <select
                value={newStatus}
                onChange={(e) => setNewStatus(e.target.value as typeof newStatus)}
                className="flex-1 min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-sm"
              >
                <option value="blocked">Block</option>
                <option value="limited">Daily Limit</option>
                <option value="allowed">Approve</option>
              </select>
              {newStatus === 'limited' && (
                <input
                  type="number"
                  min={5}
                  max={480}
                  value={newLimit}
                  onChange={(e) => setNewLimit(e.target.value)}
                  className="w-24 min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 font-mono text-sm"
                />
              )}
            </div>
            <button
              type="submit"
              disabled={saving}
              className="w-full min-h-[44px] rounded-xl bg-[#F97316] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Policy'}
            </button>
          </form>

          <div className="p-5 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-3">
            <h3 className="font-semibold text-sm">Today's App Activity</h3>
            {appUsage.length === 0 ? (
              <p className="text-xs text-neutral-500">No app activity reported yet.</p>
            ) : (
              <div className="space-y-2.5">
                {appUsage.slice(0, 6).map((u) => (
                  <div key={u.package_name} className="flex items-center justify-between text-xs">
                    <span className="font-medium truncate">{u.app_name}</span>
                    <span className="font-mono tabular-nums text-neutral-500">{formatMinutes(u.daily_minutes)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmUnpair}
        title={`Remove ${device.device_name}?`}
        description="This will remove the child device, screen-time rules, and app policies from your family Cloud Firestore workspace."
        confirmLabel="Remove Device"
        destructive
        loading={deletingDevice}
        onCancel={() => setConfirmUnpair(false)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
