import { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  doc,
  onSnapshot,
  query,
  Timestamp,
  Unsubscribe,
  where,
} from 'firebase/firestore';
import QRCode from 'qrcode';
import { auth, db, handleFirestoreError, OperationType, testConnection } from '../lib/firebase';
import { defaultEmailSettings, ScreenTimeRuleDoc, WorkspaceSnapshot } from '../lib/firestoreService';
import { WorkspaceMode } from '../lib/workspaceService';
import {
  AppLanguage,
  AppRestriction,
  AppUsageItem,
  AuditLogRecord,
  AuthorizedGuardian,
  ChildDevice,
  DeviceNotification,
  EmailDeliveryLog,
  EmailEventType,
  EmailSettings,
  PairingRequest,
  ParentUser,
  ScreenShareSession,
  SessionRecord,
} from '../types';

export function useAuth(verifiedTick = 0): {
  ready: boolean;
  firebaseUser: FirebaseUser | null;
} {
  const [ready, setReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFirebaseUser(u);
      setReady(true);
    });
    return () => unsub();
  }, [verifiedTick]);

  return { ready, firebaseUser };
}

export function useDebouncedValue<T>(value: T, delayMs = 240): T {
  const [debounced, setDebounced] = useState<T>(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}

export function useNetworkStatus(): { online: boolean; reconnecting: boolean } {
  const [browserOnline, setBrowserOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [firestoreOffline, setFirestoreOffline] = useState(false);

  useEffect(() => {
    const onOnline = () => {
      setBrowserOnline(true);
      void testConnection().then((r) => setFirestoreOffline(r.offline));
    };
    const onOffline = () => setBrowserOnline(false);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    const interval = setInterval(() => {
      if (navigator.onLine) {
        void testConnection().then((r) => setFirestoreOffline(r.offline));
      }
    }, 45_000);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      clearInterval(interval);
    };
  }, []);

  return {
    online: browserOnline && !firestoreOffline,
    reconnecting: !browserOnline || firestoreOffline,
  };
}

export interface RealtimeHookOptions {
  mode: WorkspaceMode;
  parentId: string;
  enabled?: boolean;
  backendSnapshot?: WorkspaceSnapshot;
}

export interface RealtimeHookResult<T> {
  data: T;
  loading: boolean;
  empty: boolean;
  error: string | null;
  isLive: boolean;
  lastUpdatedAt: string | null;
}

export interface PairingLinkItem {
  id: string;
  oneTimeCode: string;
  pairingToken: string;
  pairingUrl: string;
  qrDataUrl: string | null;
  suggestedChildName: string | null;
  claimedDeviceName: string | null;
  claimedDeviceModel: string | null;
  claimedAndroidVersion: string | null;
  status: PairingRequest['status'];
  approvedDeviceId: string | null;
  expiresAt: string;
  expiresAtMs: number;
  createdAt: string;
}

function tsToIso(ts: unknown): string {
  if (ts instanceof Timestamp) return ts.toDate().toISOString();
  if (ts && typeof ts === 'object' && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
    return (ts as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof ts === 'string' && ts) return ts;
  return new Date().toISOString();
}

function buildPublicPairingUrl(token: string): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/pair/${encodeURIComponent(token)}`;
  }
  return `/pair/${encodeURIComponent(token)}`;
}

// ============================================================================
// Ref-Counted Shared Firestore Listener Registry (Prevents Duplicate Listeners)
// ============================================================================

interface StoreEntry<T> {
  value: T;
  signature: string;
  loading: boolean;
  error: string | null;
  lastUpdatedAt: string | null;
  subscribers: Set<(snapshot: StoreSnapshot<T>) => void>;
  unsub: Unsubscribe | null;
}

interface StoreSnapshot<T> {
  value: T;
  loading: boolean;
  error: string | null;
  lastUpdatedAt: string | null;
}

const registry = new Map<string, StoreEntry<unknown>>();

function getOrSubscribeStore<T>(
  key: string,
  initialValue: T,
  attach: (
    next: (value: T, signature: string) => void,
    fail: (err: unknown, op: OperationType, path: string) => void
  ) => Unsubscribe,
  onUpdate: (snap: StoreSnapshot<T>) => void
): () => void {
  let entry = registry.get(key) as StoreEntry<T> | undefined;
  if (!entry) {
    entry = {
      value: initialValue,
      signature: '',
      loading: true,
      error: null,
      lastUpdatedAt: null,
      subscribers: new Set(),
      unsub: null,
    };
    registry.set(key, entry as StoreEntry<unknown>);

    const next = (val: T, signature: string) => {
      if (!entry) return;
      if (!entry.loading && entry.error === null && entry.signature === signature) {
        return;
      }
      entry.value = val;
      entry.signature = signature;
      entry.loading = false;
      entry.error = null;
      entry.lastUpdatedAt = new Date().toISOString();
      const snapshot: StoreSnapshot<T> = {
        value: val,
        loading: false,
        error: null,
        lastUpdatedAt: entry.lastUpdatedAt,
      };
      entry.subscribers.forEach((cb) => cb(snapshot));
    };

    const fail = (err: unknown, op: OperationType, path: string) => {
      if (!entry) return;
      const msg = err instanceof Error ? err.message : String(err);
      try {
        handleFirestoreError(err, op, path);
      } catch {
        // ErrorBoundary / console already logged structured Firestore context; keep UI resilient
      }
      entry.loading = false;
      entry.error = msg;
      const snapshot: StoreSnapshot<T> = {
        value: entry.value,
        loading: false,
        error: msg,
        lastUpdatedAt: entry.lastUpdatedAt,
      };
      entry.subscribers.forEach((cb) => cb(snapshot));
    };

    entry.unsub = attach(next, fail);
  }

  entry.subscribers.add(onUpdate);
  onUpdate({
    value: entry.value,
    loading: entry.loading,
    error: entry.error,
    lastUpdatedAt: entry.lastUpdatedAt,
  });

  return () => {
    const current = registry.get(key) as StoreEntry<T> | undefined;
    if (!current) return;
    current.subscribers.delete(onUpdate);
    if (current.subscribers.size === 0) {
      current.unsub?.();
      current.unsub = null;
      registry.delete(key);
    }
  };
}

function useSharedFirestoreCollection<T>(
  enabled: boolean,
  key: string,
  initialValue: T,
  attach: (
    next: (value: T, signature: string) => void,
    fail: (err: unknown, op: OperationType, path: string) => void
  ) => Unsubscribe
): StoreSnapshot<T> {
  const [snap, setSnap] = useState<StoreSnapshot<T>>({
    value: initialValue,
    loading: enabled,
    error: null,
    lastUpdatedAt: null,
  });
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled) {
      setSnap((prev) =>
        prev.loading ? { ...prev, loading: false, error: null } : prev
      );
      return;
    }

    setSnap((prev) => ({ ...prev, loading: true, error: null }));
    const detach = getOrSubscribeStore<T>(key, initialValue, attach, (nextSnap) => {
      if (mountedRef.current) {
        setSnap(nextSnap);
      }
    });
    return () => {
      detach();
    };
  }, [enabled, key]);

  return snap;
}

// ============================================================================
// Raw Shared Collection Listeners
// ============================================================================

interface RawDeviceRecord {
  id: string;
  device_name: string;
  child_name: string;
  avatar_url: string | null;
  device_model: string;
  android_version: string;
  battery_level: number;
  is_charging: number;
  network_type: string;
  internet_connected: number;
  online_status: ChildDevice['online_status'];
  available_storage_mb: number;
  total_storage_mb: number;
  age_rating_limit: number;
  telemetry_reported: boolean;
  last_sync_at: string;
  created_at: string;
}

function useRawDevicesCollection(opts: RealtimeHookOptions): StoreSnapshot<RawDeviceRecord[]> {
  const active = opts.mode === 'firebase' && Boolean(opts.parentId) && opts.enabled !== false;
  return useSharedFirestoreCollection<RawDeviceRecord[]>(
    active,
    `child_devices:${opts.parentId}`,
    [],
    (next, fail) =>
      onSnapshot(
        query(collection(db, 'child_devices'), where('parentId', '==', opts.parentId)),
        (snap) => {
          const rows = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: d.id,
                device_name: String(data.deviceName || 'Android Device'),
                child_name: String(data.childName || 'Child'),
                avatar_url: (data.avatarUrl as string | undefined) ?? null,
                device_model: String(data.deviceModel || 'Android Device'),
                android_version: String(data.androidVersion || 'Android 14'),
                battery_level: Number(data.batteryLevel ?? 0),
                is_charging: data.isCharging ? 1 : 0,
                network_type: String(data.networkType || 'Unknown'),
                internet_connected: data.internetConnected ? 1 : 0,
                online_status: (data.onlineStatus as ChildDevice['online_status']) || 'offline',
                available_storage_mb: Number(data.availableStorageMb ?? 0),
                total_storage_mb: Number(data.totalStorageMb ?? 0),
                age_rating_limit: Number(data.ageRatingLimit ?? 12),
                telemetry_reported: Boolean(data.telemetryReported),
                last_sync_at: tsToIso(data.lastSyncAt || data.updatedAt),
                created_at: tsToIso(data.createdAt),
              };
            })
            .sort((a, b) => a.created_at.localeCompare(b.created_at));
          next(rows, JSON.stringify(rows));
        },
        (err) => fail(err, OperationType.LIST, 'child_devices')
      )
  );
}

interface RawPairingDoc extends PairingLinkItem {}

function useRawPairingCollection(opts: RealtimeHookOptions): StoreSnapshot<RawPairingDoc[]> {
  const active = opts.mode === 'firebase' && Boolean(opts.parentId) && opts.enabled !== false;
  return useSharedFirestoreCollection<RawPairingDoc[]>(
    active,
    `device_pairing_requests:${opts.parentId}`,
    [],
    (next, fail) =>
      onSnapshot(
        query(collection(db, 'device_pairing_requests'), where('parentId', '==', opts.parentId)),
        (snap) => {
          const now = Date.now();
          const rows: RawPairingDoc[] = snap.docs
            .map((d) => {
              const data = d.data();
              const expiresAtMs = Number(data.expiresAtMs || now);
              const isExpired =
                expiresAtMs < now &&
                (data.status === 'awaiting_scan' || data.status === 'pending_authorization');
              const pairingToken = String(data.pairingToken || '');
              const pairingUrl =
                typeof data.pairingUrl === 'string' && data.pairingUrl
                  ? data.pairingUrl
                  : pairingToken
                  ? buildPublicPairingUrl(pairingToken)
                  : '';
              return {
                id: d.id,
                oneTimeCode: String(data.oneTimeCode || ''),
                pairingToken,
                pairingUrl,
                qrDataUrl: null,
                suggestedChildName: (data.suggestedChildName as string | undefined) ?? null,
                claimedDeviceName: (data.claimedDeviceName as string | undefined) ?? null,
                claimedDeviceModel: (data.claimedDeviceModel as string | undefined) ?? null,
                claimedAndroidVersion: (data.claimedAndroidVersion as string | undefined) ?? null,
                status: (isExpired ? 'expired' : data.status) as PairingRequest['status'],
                approvedDeviceId: (data.approvedDeviceId as string | undefined) ?? null,
                expiresAt: new Date(expiresAtMs).toISOString(),
                expiresAtMs,
                createdAt: tsToIso(data.createdAt),
              };
            })
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          next(rows, JSON.stringify(rows));
        },
        (err) => fail(err, OperationType.LIST, 'device_pairing_requests')
      )
  );
}

// ============================================================================
// 1. useRealtimeDevices()
// ============================================================================

export function useRealtimeDevices(opts: RealtimeHookOptions): RealtimeHookResult<ChildDevice[]> {
  const rawDevices = useRawDevicesCollection(opts);
  const rulesResult = useRealtimeScreenTime(opts);

  const devices = useMemo<ChildDevice[]>(() => {
    if (opts.mode !== 'firebase') {
      return opts.backendSnapshot?.devices || [];
    }
    return rawDevices.value.map((d) => {
      const rule = rulesResult.data[d.id];
      return {
        id: d.id,
        device_name: d.device_name,
        child_name: d.child_name,
        avatar_url: d.avatar_url,
        device_model: d.device_model,
        android_version: d.android_version,
        battery_level: d.battery_level,
        is_charging: d.is_charging,
        network_type: d.network_type,
        internet_connected: d.internet_connected,
        online_status: d.online_status,
        available_storage_mb: d.available_storage_mb,
        total_storage_mb: d.total_storage_mb,
        age_rating_limit: d.age_rating_limit,
        telemetry_reported: d.telemetry_reported,
        last_sync_at: d.last_sync_at,
        daily_limit_minutes: rule?.dailyLimitMinutes ?? 120,
        used_today_minutes: rule?.usedTodayMinutes ?? 0,
        bedtime_enabled: rule ? (rule.bedtimeEnabled ? 1 : 0) : 1,
        bedtime_start: rule?.bedtimeStart ?? '21:00',
        bedtime_end: rule?.bedtimeEnd ?? '07:00',
        school_time_enabled: rule ? (rule.schoolTimeEnabled ? 1 : 0) : 1,
        school_time_start: rule?.schoolTimeStart ?? '08:30',
        school_time_end: rule?.schoolTimeEnd ?? '15:00',
        break_reminder_minutes: rule?.breakReminderMinutes ?? 45,
        is_device_locked: rule ? (rule.isDeviceLocked ? 1 : 0) : 0,
      };
    });
  }, [opts.mode, opts.backendSnapshot?.devices, rawDevices.value, rulesResult.data]);

  return {
    data: devices,
    loading: opts.mode === 'firebase' ? rawDevices.loading : false,
    empty: devices.length === 0,
    error: opts.mode === 'firebase' ? rawDevices.error || rulesResult.error : null,
    isLive: opts.mode === 'firebase' ? !rawDevices.error : true,
    lastUpdatedAt: opts.mode === 'firebase' ? rawDevices.lastUpdatedAt : null,
  };
}

// ============================================================================
// 2. useRealtimePairingRequests()
// ============================================================================

export function useRealtimePairingRequests(
  opts: RealtimeHookOptions
): RealtimeHookResult<PairingRequest[]> {
  const rawPairings = useRawPairingCollection(opts);

  const requests = useMemo<PairingRequest[]>(() => {
    if (opts.mode !== 'firebase') {
      return opts.backendSnapshot?.pairingRequests || [];
    }
    return rawPairings.value.map((r) => ({
      id: r.id,
      one_time_code: r.oneTimeCode,
      pairing_token: r.pairingToken,
      pairing_url: r.pairingUrl,
      suggested_child_name: r.suggestedChildName,
      claimed_device_name: r.claimedDeviceName,
      claimed_device_model: r.claimedDeviceModel,
      claimed_android_version: r.claimedAndroidVersion,
      status: r.status,
      approved_device_id: r.approvedDeviceId,
      expires_at: r.expiresAt,
      created_at: r.createdAt,
    }));
  }, [opts.mode, opts.backendSnapshot?.pairingRequests, rawPairings.value]);

  return {
    data: requests,
    loading: opts.mode === 'firebase' ? rawPairings.loading : false,
    empty: requests.length === 0,
    error: opts.mode === 'firebase' ? rawPairings.error : null,
    isLive: opts.mode === 'firebase' ? !rawPairings.error : true,
    lastUpdatedAt: opts.mode === 'firebase' ? rawPairings.lastUpdatedAt : null,
  };
}

// ============================================================================
// 3. useRealtimePairingLinks()
// ============================================================================

const qrCache = new Map<string, string>();

export function useRealtimePairingLinks(
  opts: RealtimeHookOptions
): RealtimeHookResult<PairingLinkItem[]> {
  const rawPairings = useRawPairingCollection(opts);
  const [qrMap, setQrMap] = useState<Record<string, string>>({});
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const baseLinks = useMemo<PairingLinkItem[]>(() => {
    const now = Date.now();
    if (opts.mode !== 'firebase') {
      return (opts.backendSnapshot?.pairingRequests || [])
        .map((r) => {
          const expiresAtMs = new Date(r.expires_at).getTime();
          const token = r.pairing_token || '';
          const url = r.pairing_url || (token ? buildPublicPairingUrl(token) : '');
          return {
            id: r.id,
            oneTimeCode: r.one_time_code,
            pairingToken: token,
            pairingUrl: url,
            qrDataUrl: url ? qrCache.get(url) || null : null,
            suggestedChildName: r.suggested_child_name ?? null,
            claimedDeviceName: r.claimed_device_name ?? null,
            claimedDeviceModel: r.claimed_device_model ?? null,
            claimedAndroidVersion: r.claimed_android_version ?? null,
            status:
              expiresAtMs < now &&
              (r.status === 'awaiting_scan' || r.status === 'pending_authorization')
                ? 'expired'
                : r.status,
            approvedDeviceId: r.approved_device_id ?? null,
            expiresAt: r.expires_at,
            expiresAtMs,
            createdAt: r.created_at,
          };
        })
        .filter((item) => item.pairingUrl && (item.status === 'awaiting_scan' || item.status === 'pending_authorization'));
    }

    return rawPairings.value
      .filter((item) => item.pairingUrl && (item.status === 'awaiting_scan' || item.status === 'pending_authorization'))
      .map((item) => ({
        ...item,
        qrDataUrl: qrCache.get(item.pairingUrl) || null,
      }));
  }, [opts.mode, opts.backendSnapshot?.pairingRequests, rawPairings.value]);

  useEffect(() => {
    const missingUrls = baseLinks
      .map((l) => l.pairingUrl)
      .filter((u) => Boolean(u) && !qrCache.has(u));
    if (missingUrls.length === 0) return;

    let cancelled = false;
    void Promise.all(
      missingUrls.map(async (url) => {
        try {
          const dataUrl = await QRCode.toDataURL(url, {
            width: 240,
            margin: 1,
            color: { dark: '#111111', light: '#FFFFFF' },
          });
          qrCache.set(url, dataUrl);
          return [url, dataUrl] as const;
        } catch {
          return null;
        }
      })
    ).then((pairs) => {
      if (cancelled || !mountedRef.current) return;
      const additions: Record<string, string> = {};
      for (const p of pairs) {
        if (p) additions[p[0]] = p[1];
      }
      if (Object.keys(additions).length > 0) {
        setQrMap((prev) => ({ ...prev, ...additions }));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [baseLinks]);

  const links = useMemo<PairingLinkItem[]>(() => {
    return baseLinks.map((l) => ({
      ...l,
      qrDataUrl: l.qrDataUrl || qrMap[l.pairingUrl] || null,
    }));
  }, [baseLinks, qrMap]);

  return {
    data: links,
    loading: opts.mode === 'firebase' ? rawPairings.loading : false,
    empty: links.length === 0,
    error: opts.mode === 'firebase' ? rawPairings.error : null,
    isLive: opts.mode === 'firebase' ? !rawPairings.error : true,
    lastUpdatedAt: opts.mode === 'firebase' ? rawPairings.lastUpdatedAt : null,
  };
}

// ============================================================================
// 4. useRealtimeDeviceStatus()
// ============================================================================

export function useRealtimeDeviceStatus(
  opts: RealtimeHookOptions,
  deviceId: string | null | undefined
): RealtimeHookResult<ChildDevice | null> {
  const devicesResult = useRealtimeDevices(opts);

  const device = useMemo(() => {
    if (!deviceId) return null;
    return devicesResult.data.find((d) => d.id === deviceId) || null;
  }, [devicesResult.data, deviceId]);

  return {
    data: device,
    loading: devicesResult.loading,
    empty: !device,
    error: devicesResult.error,
    isLive: devicesResult.isLive,
    lastUpdatedAt: devicesResult.lastUpdatedAt,
  };
}

// ============================================================================
// 5. useRealtimeDeviceActivity()
// ============================================================================

export interface DeviceActivitySummary {
  weeklyTotals: Array<{ day_label: string; total_minutes: number }>;
  weeklyByDevice: Record<string, Array<{ day_label: string; day_order: number; minutes: number }>>;
}

export function useRealtimeDeviceActivity(
  opts: RealtimeHookOptions,
  deviceId?: string | null
): RealtimeHookResult<DeviceActivitySummary> {
  const active = opts.mode === 'firebase' && Boolean(opts.parentId) && opts.enabled !== false;
  const rawActivity = useSharedFirestoreCollection<
    Array<{ deviceId: string; dayLabel: string; dayOrder: number; minutes: number }>
  >(
    active,
    `device_activity:${opts.parentId}`,
    [],
    (next, fail) =>
      onSnapshot(
        query(collection(db, 'device_activity'), where('parentId', '==', opts.parentId)),
        (snap) => {
          const rows = snap.docs.map((d) => {
            const data = d.data();
            return {
              deviceId: String(data.deviceId || ''),
              dayLabel: String(data.dayLabel || 'Mon'),
              dayOrder: Number(data.dayOrder || 1),
              minutes: Number(data.minutes || 0),
            };
          });
          next(rows, JSON.stringify(rows));
        },
        (err) => fail(err, OperationType.LIST, 'device_activity')
      )
  );

  const summary = useMemo<DeviceActivitySummary>(() => {
    if (opts.mode !== 'firebase') {
      return {
        weeklyTotals: opts.backendSnapshot?.weeklyTotals || [],
        weeklyByDevice: opts.backendSnapshot?.weeklyByDevice || {},
      };
    }

    const filtered = deviceId
      ? rawActivity.value.filter((a) => a.deviceId === deviceId)
      : rawActivity.value;

    const dayTotalsMap = new Map<string, { order: number; minutes: number }>();
    const byDev: Record<string, Array<{ day_label: string; day_order: number; minutes: number }>> = {};

    for (const item of filtered) {
      const existing = dayTotalsMap.get(item.dayLabel) || { order: item.dayOrder, minutes: 0 };
      dayTotalsMap.set(item.dayLabel, { order: item.dayOrder, minutes: existing.minutes + item.minutes });
      if (!byDev[item.deviceId]) byDev[item.deviceId] = [];
      byDev[item.deviceId].push({
        day_label: item.dayLabel,
        day_order: item.dayOrder,
        minutes: item.minutes,
      });
    }

    Object.values(byDev).forEach((arr) => arr.sort((a, b) => a.day_order - b.day_order));
    const weeklyTotals = Array.from(dayTotalsMap.entries())
      .map(([day_label, v]) => ({ day_label, order: v.order, total_minutes: v.minutes }))
      .sort((a, b) => a.order - b.order)
      .map(({ day_label, total_minutes }) => ({ day_label, total_minutes }));

    return { weeklyTotals, weeklyByDevice: byDev };
  }, [opts.mode, opts.backendSnapshot?.weeklyTotals, opts.backendSnapshot?.weeklyByDevice, rawActivity.value, deviceId]);

  return {
    data: summary,
    loading: opts.mode === 'firebase' ? rawActivity.loading : false,
    empty: summary.weeklyTotals.length === 0,
    error: opts.mode === 'firebase' ? rawActivity.error : null,
    isLive: opts.mode === 'firebase' ? !rawActivity.error : true,
    lastUpdatedAt: opts.mode === 'firebase' ? rawActivity.lastUpdatedAt : null,
  };
}

// ============================================================================
// 6. useRealtimeAppUsage()
// ============================================================================

export function useRealtimeAppUsage(
  opts: RealtimeHookOptions,
  deviceId?: string | null
): RealtimeHookResult<AppUsageItem[]> {
  const active = opts.mode === 'firebase' && Boolean(opts.parentId) && opts.enabled !== false;
  const rawDevices = useRawDevicesCollection(opts);
  const rawUsage = useSharedFirestoreCollection<AppUsageItem[]>(
    active,
    `app_usage:${opts.parentId}`,
    [],
    (next, fail) =>
      onSnapshot(
        query(collection(db, 'app_usage'), where('parentId', '==', opts.parentId)),
        (snap) => {
          const rows: AppUsageItem[] = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: d.id,
                device_id: String(data.deviceId || ''),
                package_name: String(data.packageName || ''),
                app_name: String(data.appName || ''),
                category: String(data.category || 'Other'),
                icon_color: String(data.iconColor || '#F97316'),
                daily_minutes: Number(data.dailyMinutes ?? 0),
                weekly_minutes: Number(data.weeklyMinutes ?? 0),
                last_used_at: tsToIso(data.updatedAt),
              };
            })
            .sort((a, b) => b.daily_minutes - a.daily_minutes);
          next(rows, JSON.stringify(rows));
        },
        (err) => fail(err, OperationType.LIST, 'app_usage')
      )
  );

  const items = useMemo<AppUsageItem[]>(() => {
    if (opts.mode !== 'firebase') {
      const list = opts.backendSnapshot?.appUsage || [];
      return deviceId ? list.filter((a) => a.device_id === deviceId) : list;
    }

    const deviceMap = new Map<string, { device_name: string; child_name: string }>();
    for (const d of rawDevices.value) {
      deviceMap.set(d.id, { device_name: d.device_name, child_name: d.child_name });
    }

    const enriched = rawUsage.value.map((item) => {
      const owner = deviceMap.get(item.device_id);
      return {
        ...item,
        child_name: owner?.child_name,
        device_name: owner?.device_name,
      };
    });
    return deviceId ? enriched.filter((a) => a.device_id === deviceId) : enriched;
  }, [opts.mode, opts.backendSnapshot?.appUsage, rawDevices.value, rawUsage.value, deviceId]);

  return {
    data: items,
    loading: opts.mode === 'firebase' ? rawUsage.loading : false,
    empty: items.length === 0,
    error: opts.mode === 'firebase' ? rawUsage.error : null,
    isLive: opts.mode === 'firebase' ? !rawUsage.error : true,
    lastUpdatedAt: opts.mode === 'firebase' ? rawUsage.lastUpdatedAt : null,
  };
}

// ============================================================================
// 7. useRealtimeNotifications()
// ============================================================================

export function useRealtimeNotifications(
  opts: RealtimeHookOptions
): RealtimeHookResult<DeviceNotification[]> {
  const active = opts.mode === 'firebase' && Boolean(opts.parentId) && opts.enabled !== false;
  const rawNotifs = useSharedFirestoreCollection<DeviceNotification[]>(
    active,
    `notifications:${opts.parentId}`,
    [],
    (next, fail) =>
      onSnapshot(
        query(collection(db, 'notifications'), where('parentId', '==', opts.parentId)),
        (snap) => {
          const rows: DeviceNotification[] = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: d.id,
                device_id: (data.deviceId as string | undefined) ?? null,
                event_type: String(data.eventType || 'system'),
                severity: (data.severity as DeviceNotification['severity']) || 'info',
                title: String(data.title || 'Alert'),
                message: String(data.message || ''),
                is_read: data.isRead ? 1 : 0,
                created_at: tsToIso(data.createdAt),
              };
            })
            .sort((a, b) => b.created_at.localeCompare(a.created_at));
          next(rows, JSON.stringify(rows));
        },
        (err) => fail(err, OperationType.LIST, 'notifications')
      )
  );

  const notifications =
    opts.mode === 'firebase' ? rawNotifs.value : opts.backendSnapshot?.notifications || [];

  return {
    data: notifications,
    loading: opts.mode === 'firebase' ? rawNotifs.loading : false,
    empty: notifications.length === 0,
    error: opts.mode === 'firebase' ? rawNotifs.error : null,
    isLive: opts.mode === 'firebase' ? !rawNotifs.error : true,
    lastUpdatedAt: opts.mode === 'firebase' ? rawNotifs.lastUpdatedAt : null,
  };
}

// ============================================================================
// 8. useRealtimeScreenTime()
// ============================================================================

export function useRealtimeScreenTime(
  opts: RealtimeHookOptions,
  deviceId?: string | null
): RealtimeHookResult<Record<string, ScreenTimeRuleDoc>> {
  const active = opts.mode === 'firebase' && Boolean(opts.parentId) && opts.enabled !== false;
  const rawRules = useSharedFirestoreCollection<Record<string, ScreenTimeRuleDoc>>(
    active,
    `screen_time_rules:${opts.parentId}`,
    {},
    (next, fail) =>
      onSnapshot(
        query(collection(db, 'screen_time_rules'), where('parentId', '==', opts.parentId)),
        (snap) => {
          const mapped: Record<string, ScreenTimeRuleDoc> = {};
          snap.docs.forEach((d) => {
            const data = d.data();
            const devId = String(data.deviceId || d.id);
            mapped[devId] = {
              id: d.id,
              deviceId: devId,
              dailyLimitMinutes: Number(data.dailyLimitMinutes ?? 120),
              usedTodayMinutes: Number(data.usedTodayMinutes ?? 0),
              bedtimeEnabled: Boolean(data.bedtimeEnabled),
              bedtimeStart: String(data.bedtimeStart || '21:00'),
              bedtimeEnd: String(data.bedtimeEnd || '07:00'),
              schoolTimeEnabled: Boolean(data.schoolTimeEnabled),
              schoolTimeStart: String(data.schoolTimeStart || '08:30'),
              schoolTimeEnd: String(data.schoolTimeEnd || '15:00'),
              breakReminderMinutes: Number(data.breakReminderMinutes ?? 45),
              isDeviceLocked: Boolean(data.isDeviceLocked),
            };
          });
          next(mapped, JSON.stringify(mapped));
        },
        (err) => fail(err, OperationType.LIST, 'screen_time_rules')
      )
  );

  const rules = useMemo<Record<string, ScreenTimeRuleDoc>>(() => {
    const source = opts.mode === 'firebase' ? rawRules.value : opts.backendSnapshot?.rulesByDevice || {};
    if (!deviceId) return source;
    return source[deviceId] ? { [deviceId]: source[deviceId] } : {};
  }, [opts.mode, opts.backendSnapshot?.rulesByDevice, rawRules.value, deviceId]);

  return {
    data: rules,
    loading: opts.mode === 'firebase' ? rawRules.loading : false,
    empty: Object.keys(rules).length === 0,
    error: opts.mode === 'firebase' ? rawRules.error : null,
    isLive: opts.mode === 'firebase' ? !rawRules.error : true,
    lastUpdatedAt: opts.mode === 'firebase' ? rawRules.lastUpdatedAt : null,
  };
}

// ============================================================================
// 9. useRealtimeScreenSharing()
// ============================================================================

export function useRealtimeScreenSharing(
  opts: RealtimeHookOptions,
  deviceId?: string | null
): RealtimeHookResult<ScreenShareSession[]> {
  const active = opts.mode === 'firebase' && Boolean(opts.parentId) && opts.enabled !== false;
  const rawSessions = useSharedFirestoreCollection<ScreenShareSession[]>(
    active,
    `screen_sharing_sessions:${opts.parentId}`,
    [],
    (next, fail) =>
      onSnapshot(
        query(collection(db, 'screen_sharing_sessions'), where('parentId', '==', opts.parentId)),
        (snap) => {
          const rows: ScreenShareSession[] = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: d.id,
                device_id: String(data.deviceId || ''),
                status: (data.status as ScreenShareSession['status']) || 'ended',
                quality_preset: (data.qualityPreset as ScreenShareSession['quality_preset']) || 'auto',
                latency_ms: typeof data.latencyMs === 'number' ? data.latencyMs : null,
                bitrate_kbps: typeof data.bitrateKbps === 'number' ? data.bitrateKbps : null,
                end_reason: (data.endReason as string | undefined) ?? null,
                created_at: tsToIso(data.createdAt),
              };
            })
            .sort((a, b) => b.created_at.localeCompare(a.created_at));
          next(rows, JSON.stringify(rows));
        },
        (err) => fail(err, OperationType.LIST, 'screen_sharing_sessions')
      )
  );

  const sessions = useMemo<ScreenShareSession[]>(() => {
    const source =
      opts.mode === 'firebase' ? rawSessions.value : opts.backendSnapshot?.screenSharingSessions || [];
    return deviceId ? source.filter((s) => s.device_id === deviceId) : source;
  }, [opts.mode, opts.backendSnapshot?.screenSharingSessions, rawSessions.value, deviceId]);

  return {
    data: sessions,
    loading: opts.mode === 'firebase' ? rawSessions.loading : false,
    empty: sessions.length === 0,
    error: opts.mode === 'firebase' ? rawSessions.error : null,
    isLive: opts.mode === 'firebase' ? !rawSessions.error : true,
    lastUpdatedAt: opts.mode === 'firebase' ? rawSessions.lastUpdatedAt : null,
  };
}

// ============================================================================
// Supporting Real-Time Hooks (Restrictions, Sessions, Security Logs, Profile)
// ============================================================================

export function useRealtimeRestrictions(
  opts: RealtimeHookOptions,
  deviceId?: string | null
): RealtimeHookResult<AppRestriction[]> {
  const active = opts.mode === 'firebase' && Boolean(opts.parentId) && opts.enabled !== false;
  const rawRest = useSharedFirestoreCollection<AppRestriction[]>(
    active,
    `application_restrictions:${opts.parentId}`,
    [],
    (next, fail) =>
      onSnapshot(
        query(collection(db, 'application_restrictions'), where('parentId', '==', opts.parentId)),
        (snap) => {
          const rows: AppRestriction[] = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: d.id,
                device_id: String(data.deviceId || ''),
                package_name: String(data.packageName || ''),
                app_name: String(data.appName || ''),
                status: (data.status as AppRestriction['status']) || 'allowed',
                daily_limit_minutes:
                  typeof data.dailyLimitMinutes === 'number' ? data.dailyLimitMinutes : null,
                schedule_window: null,
                age_rating: Number(data.ageRating ?? 12),
                updated_at: tsToIso(data.updatedAt),
              };
            })
            .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
          next(rows, JSON.stringify(rows));
        },
        (err) => fail(err, OperationType.LIST, 'application_restrictions')
      )
  );

  const items = useMemo(() => {
    const source = opts.mode === 'firebase' ? rawRest.value : opts.backendSnapshot?.restrictions || [];
    return deviceId ? source.filter((r) => r.device_id === deviceId) : source;
  }, [opts.mode, opts.backendSnapshot?.restrictions, rawRest.value, deviceId]);

  return {
    data: items,
    loading: opts.mode === 'firebase' ? rawRest.loading : false,
    empty: items.length === 0,
    error: opts.mode === 'firebase' ? rawRest.error : null,
    isLive: opts.mode === 'firebase' ? !rawRest.error : true,
    lastUpdatedAt: opts.mode === 'firebase' ? rawRest.lastUpdatedAt : null,
  };
}

export function useRealtimeSessions(opts: RealtimeHookOptions): RealtimeHookResult<SessionRecord[]> {
  const active = opts.mode === 'firebase' && Boolean(opts.parentId) && opts.enabled !== false;
  const rawSessions = useSharedFirestoreCollection<SessionRecord[]>(
    active,
    `device_sessions:${opts.parentId}`,
    [],
    (next, fail) =>
      onSnapshot(
        query(collection(db, 'device_sessions'), where('parentId', '==', opts.parentId)),
        (snap) => {
          const rows: SessionRecord[] = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: d.id,
                child_device_id: (data.deviceId as string | undefined) ?? null,
                session_type: String(data.sessionType || 'admin_web'),
                device_label: String(data.deviceLabel || 'Console Session'),
                ip_address: null,
                revoked_at: data.status === 'revoked' ? tsToIso(data.updatedAt) : null,
                expires_at: new Date(Date.now() + 30 * 86400_000).toISOString(),
                last_active_at: tsToIso(data.updatedAt),
                isCurrent: data.sessionType === 'admin_web' && data.status === 'active',
              };
            })
            .sort((a, b) => b.last_active_at.localeCompare(a.last_active_at));
          next(rows, JSON.stringify(rows));
        },
        (err) => fail(err, OperationType.LIST, 'device_sessions')
      )
  );

  const list = opts.mode === 'firebase' ? rawSessions.value : opts.backendSnapshot?.sessions || [];
  return {
    data: list,
    loading: opts.mode === 'firebase' ? rawSessions.loading : false,
    empty: list.length === 0,
    error: opts.mode === 'firebase' ? rawSessions.error : null,
    isLive: opts.mode === 'firebase' ? !rawSessions.error : true,
    lastUpdatedAt: opts.mode === 'firebase' ? rawSessions.lastUpdatedAt : null,
  };
}

export function useRealtimeSecurityLogs(opts: RealtimeHookOptions): RealtimeHookResult<AuditLogRecord[]> {
  const active = opts.mode === 'firebase' && Boolean(opts.parentId) && opts.enabled !== false;
  const rawLogs = useSharedFirestoreCollection<AuditLogRecord[]>(
    active,
    `security_logs:${opts.parentId}`,
    [],
    (next, fail) =>
      onSnapshot(
        query(collection(db, 'security_logs'), where('parentId', '==', opts.parentId)),
        (snap) => {
          const rows: AuditLogRecord[] = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: d.id,
                actor_email: (data.actorEmail as string | undefined) ?? null,
                action: String(data.action || ''),
                resource_type: String(data.resourceType || ''),
                resource_id: (data.resourceId as string | undefined) ?? null,
                ip_address: null,
                metadata: String(data.details || ''),
                created_at: tsToIso(data.createdAt),
              };
            })
            .sort((a, b) => b.created_at.localeCompare(a.created_at));
          next(rows, JSON.stringify(rows));
        },
        (err) => fail(err, OperationType.LIST, 'security_logs')
      )
  );

  const list = opts.mode === 'firebase' ? rawLogs.value : opts.backendSnapshot?.securityLogs || [];
  return {
    data: list,
    loading: opts.mode === 'firebase' ? rawLogs.loading : false,
    empty: list.length === 0,
    error: opts.mode === 'firebase' ? rawLogs.error : null,
    isLive: opts.mode === 'firebase' ? !rawLogs.error : true,
    lastUpdatedAt: opts.mode === 'firebase' ? rawLogs.lastUpdatedAt : null,
  };
}

export function useRealtimeParentProfile(
  opts: RealtimeHookOptions,
  fallbackUser: ParentUser | null
): RealtimeHookResult<ParentUser | null> {
  const active = opts.mode === 'firebase' && Boolean(opts.parentId) && opts.enabled !== false;

  const userSnap = useSharedFirestoreCollection<Record<string, unknown> | null>(
    active,
    `users:${opts.parentId}`,
    null,
    (next, fail) =>
      onSnapshot(
        doc(db, 'users', opts.parentId),
        (snap) => {
          const data = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
          next(data, JSON.stringify(data));
        },
        (err) => fail(err, OperationType.GET, `users/${opts.parentId}`)
      )
  );

  const accountSnap = useSharedFirestoreCollection<Record<string, unknown> | null>(
    active,
    `parent_accounts:${opts.parentId}`,
    null,
    (next, fail) =>
      onSnapshot(
        doc(db, 'parent_accounts', opts.parentId),
        (snap) => {
          const data = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
          next(data, JSON.stringify(data));
        },
        (err) => fail(err, OperationType.GET, `parent_accounts/${opts.parentId}`)
      )
  );

  const profile = useMemo<ParentUser | null>(() => {
    if (opts.mode !== 'firebase') {
      return opts.backendSnapshot?.userProfile || fallbackUser;
    }
    const rawUser = userSnap.value;
    const rawAccount = accountSnap.value;
    if (!rawUser) return fallbackUser;
    return {
      id: opts.parentId,
      email: String(rawUser.email || fallbackUser?.email || ''),
      fullName: String(rawUser.fullName || fallbackUser?.fullName || 'Parent Guardian'),
      avatarUrl: (rawUser.avatarUrl as string | undefined) ?? fallbackUser?.avatarUrl ?? null,
      role: String(rawUser.role || 'parent_admin'),
      familyName: String(rawAccount?.familyName || fallbackUser?.familyName || 'Family Console'),
      themePreference: (rawUser.themePreference as ParentUser['themePreference']) || 'light',
      twoFactorEnabled: Boolean(rawAccount?.twoFactorEnabled),
      lastLoginAt: tsToIso(rawUser.updatedAt),
      fcmRegistered: Boolean(rawUser.fcmToken),
      languagePreference: (rawUser.languagePreference as AppLanguage) || fallbackUser?.languagePreference || 'en',
      soundEnabled: typeof rawUser.soundEnabled === 'boolean' ? rawUser.soundEnabled : true,
      autoSyncEnabled: typeof rawUser.autoSyncEnabled === 'boolean' ? rawUser.autoSyncEnabled : true,
      syncIntervalSeconds:
        typeof rawUser.syncIntervalSeconds === 'number' ? rawUser.syncIntervalSeconds : 30,
      pushNotificationsEnabled:
        typeof rawUser.pushNotificationsEnabled === 'boolean' ? rawUser.pushNotificationsEnabled : true,
      privacyRetentionDays:
        typeof rawUser.privacyRetentionDays === 'number' ? rawUser.privacyRetentionDays : 90,
      locationCheckInEnabled: Boolean(rawUser.locationCheckInEnabled),
    };
  }, [opts.mode, opts.parentId, opts.backendSnapshot?.userProfile, fallbackUser, userSnap.value, accountSnap.value]);

  return {
    data: profile,
    loading: opts.mode === 'firebase' ? userSnap.loading || accountSnap.loading : false,
    empty: !profile,
    error: opts.mode === 'firebase' ? userSnap.error || accountSnap.error : null,
    isLive: opts.mode === 'firebase' ? !userSnap.error && !accountSnap.error : true,
    lastUpdatedAt: opts.mode === 'firebase' ? userSnap.lastUpdatedAt : null,
  };
}

// ============================================================================
// 10. useRealtimeEmailSettings() & 11. useRealtimeEmailLogs()
// ============================================================================

export function useRealtimeEmailSettings(
  opts: RealtimeHookOptions,
  fallbackEmail: string
): RealtimeHookResult<EmailSettings> {
  const active = opts.mode === 'firebase' && Boolean(opts.parentId) && opts.enabled !== false;
  const fallback = useMemo(
    () => defaultEmailSettings(opts.parentId || 'local', fallbackEmail, opts.mode === 'firebase'),
    [opts.parentId, fallbackEmail, opts.mode]
  );

  const rawSettings = useSharedFirestoreCollection<EmailSettings | null>(
    active,
    `email_settings:${opts.parentId}`,
    null,
    (next, fail) =>
      onSnapshot(
        doc(db, 'email_settings', opts.parentId),
        (snap) => {
          if (!snap.exists()) {
            next(null, 'null');
            return;
          }
          const data = snap.data();
          const mapped: EmailSettings = {
            parentId: opts.parentId,
            notificationEmail: String(data.notificationEmail || fallbackEmail || ''),
            emailVerified: Boolean(data.emailVerified),
            verificationStatus:
              (data.verificationStatus as EmailSettings['verificationStatus']) || 'unverified',
            enabled: data.enabled !== false,
            gmailAuthorized: Boolean(data.gmailAuthorized),
            digestMode: (data.digestMode as EmailSettings['digestMode']) || 'instant',
            notifyPairingRequested: data.notifyPairingRequested !== false,
            notifyDeviceConnected: data.notifyDeviceConnected !== false,
            notifyDeviceDisconnected: data.notifyDeviceDisconnected !== false,
            notifySecurityAlert: data.notifySecurityAlert !== false,
            notifyScreenTimeLimit: data.notifyScreenTimeLimit !== false,
            notifyParentalAlert: data.notifyParentalAlert !== false,
            notifyAccountRegistered: data.notifyAccountRegistered !== false,
            notifyPasswordReset: data.notifyPasswordReset !== false,
            notifySecurityChange: data.notifySecurityChange !== false,
            updatedAt: tsToIso(data.updatedAt),
          };
          next(mapped, JSON.stringify(mapped));
        },
        (err) => fail(err, OperationType.GET, `email_settings/${opts.parentId}`)
      )
  );

  const resolved = useMemo<EmailSettings>(() => {
    if (opts.mode !== 'firebase') {
      return opts.backendSnapshot?.emailSettings || fallback;
    }
    return rawSettings.value || fallback;
  }, [opts.mode, opts.backendSnapshot?.emailSettings, rawSettings.value, fallback]);

  return {
    data: resolved,
    loading: opts.mode === 'firebase' ? rawSettings.loading : false,
    empty: false,
    error: opts.mode === 'firebase' ? rawSettings.error : null,
    isLive: opts.mode === 'firebase' ? !rawSettings.error : true,
    lastUpdatedAt: opts.mode === 'firebase' ? rawSettings.lastUpdatedAt : null,
  };
}

export function useRealtimeEmailLogs(
  opts: RealtimeHookOptions
): RealtimeHookResult<EmailDeliveryLog[]> {
  const active = opts.mode === 'firebase' && Boolean(opts.parentId) && opts.enabled !== false;
  const rawLogs = useSharedFirestoreCollection<EmailDeliveryLog[]>(
    active,
    `email_delivery_logs:${opts.parentId}`,
    [],
    (next, fail) =>
      onSnapshot(
        query(collection(db, 'email_delivery_logs'), where('parentId', '==', opts.parentId)),
        (snap) => {
          const rows: EmailDeliveryLog[] = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: d.id,
                parentId: String(data.parentId || opts.parentId),
                recipientEmail: String(data.recipientEmail || ''),
                eventType: (data.eventType as EmailEventType) || 'test_email',
                eventKey: String(data.eventKey || d.id),
                subject: String(data.subject || ''),
                status: (data.status as EmailDeliveryLog['status']) || 'pending',
                attempts: Number(data.attempts ?? 0),
                provider: (data.provider as EmailDeliveryLog['provider']) || 'cloud_functions_gmail',
                providerMessageId: (data.providerMessageId as string | undefined) ?? null,
                errorMessage: (data.errorMessage as string | undefined) ?? null,
                deviceId: (data.deviceId as string | undefined) ?? null,
                createdAt: tsToIso(data.createdAt),
                updatedAt: tsToIso(data.updatedAt),
              };
            })
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          next(rows, JSON.stringify(rows));
        },
        (err) => fail(err, OperationType.LIST, 'email_delivery_logs')
      )
  );

  const list = opts.mode === 'firebase' ? rawLogs.value : opts.backendSnapshot?.emailLogs || [];
  return {
    data: list,
    loading: opts.mode === 'firebase' ? rawLogs.loading : false,
    empty: list.length === 0,
    error: opts.mode === 'firebase' ? rawLogs.error : null,
    isLive: opts.mode === 'firebase' ? !rawLogs.error : true,
    lastUpdatedAt: opts.mode === 'firebase' ? rawLogs.lastUpdatedAt : null,
  };
}

// ============================================================================
// 12. useRealtimeFamily() & 13. useRealtimeSettings()
// ============================================================================

export function useRealtimeFamily(
  opts: RealtimeHookOptions
): RealtimeHookResult<AuthorizedGuardian[]> {
  const active = opts.mode === 'firebase' && Boolean(opts.parentId) && opts.enabled !== false;
  const rawGuardians = useSharedFirestoreCollection<AuthorizedGuardian[]>(
    active,
    `authorized_guardians:${opts.parentId}`,
    [],
    (next, fail) =>
      onSnapshot(
        query(collection(db, 'authorized_guardians'), where('parentId', '==', opts.parentId)),
        (snap) => {
          const rows: AuthorizedGuardian[] = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: d.id,
                parentId: String(data.parentId || opts.parentId),
                name: String(data.name || ''),
                email: String(data.email || ''),
                role: (data.role as AuthorizedGuardian['role']) || 'guardian',
                permissions:
                  (data.permissions as AuthorizedGuardian['permissions']) || 'view_and_limits',
                status: (data.status as AuthorizedGuardian['status']) || 'active',
                createdAt: tsToIso(data.createdAt),
                updatedAt: tsToIso(data.updatedAt),
              };
            })
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          next(rows, JSON.stringify(rows));
        },
        (err) => fail(err, OperationType.LIST, 'authorized_guardians')
      )
  );

  const list = opts.mode === 'firebase' ? rawGuardians.value : opts.backendSnapshot?.guardians || [];
  return {
    data: list,
    loading: opts.mode === 'firebase' ? rawGuardians.loading : false,
    empty: list.length === 0,
    error: opts.mode === 'firebase' ? rawGuardians.error : null,
    isLive: opts.mode === 'firebase' ? !rawGuardians.error : true,
    lastUpdatedAt: opts.mode === 'firebase' ? rawGuardians.lastUpdatedAt : null,
  };
}

export function useRealtimeSettings(
  opts: RealtimeHookOptions,
  fallbackUser: ParentUser | null
) {
  const profile = useRealtimeParentProfile(opts, fallbackUser);
  const emailSettings = useRealtimeEmailSettings(opts, fallbackUser?.email || '');
  const guardians = useRealtimeFamily(opts);

  return {
    profile: profile.data || fallbackUser,
    emailSettings: emailSettings.data,
    guardians: guardians.data,
    loading: profile.loading || emailSettings.loading || guardians.loading,
    error: profile.error || emailSettings.error || guardians.error,
    isLive: profile.isLive && emailSettings.isLive && guardians.isLive,
  };
}
