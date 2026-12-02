import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { signOut } from 'firebase/auth';
import {
  Activity,
  AppWindow,
  Battery,
  BatteryCharging,
  Bell,
  Check,
  Clock,
  Home,
  Lock,
  MonitorPlay,
  Moon,
  Plus,
  QrCode,
  RefreshCw,
  Settings,
  Smartphone,
  Sun,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  useAuth,
  useNetworkStatus,
  useRealtimeAppUsage,
  useRealtimeDeviceActivity,
  useRealtimeDevices,
  useRealtimeDeviceStatus,
  useRealtimeEmailLogs,
  useRealtimeEmailSettings,
  useRealtimeFamily,
  useRealtimeNotifications,
  useRealtimePairingLinks,
  useRealtimePairingRequests,
  useRealtimeParentProfile,
  useRealtimeRestrictions,
  useRealtimeScreenSharing,
  useRealtimeScreenTime,
  useRealtimeSecurityLogs,
  useRealtimeSessions,
} from './hooks/useRealtimeFirebase';
import { apiRequest, buildWebSocketUrl, formatMinutes, formatRelativeTime, getAuthToken, setAuthToken } from './lib/api';
import { auth, clearGmailAccessToken } from './lib/firebase';
import {
  ensureParentWorkspace,
  markPairingClaimedInFirestore,
  reconcilePendingPairingsInFirestore,
  refreshDeviceStatusDoc,
  syncChildTelemetryToFirestore,
  updateScreenShareSessionDoc,
  WorkspaceSnapshot,
} from './lib/firestoreService';
import { playAlertChime, t } from './lib/i18n';
import {
  decidePairingAction,
  fetchBackendWorkspaceSnapshot,
  refreshDevicesAction,
  updateProfileAction,
  WorkspaceActionsContext,
} from './lib/workspaceService';
import { PageId, PairingRequest, ParentUser, SettingsTabId } from './types';
import { AuthScreen, EmailVerificationGate, SplashScreen } from './components/AuthViews';
import { BrandWordmark, PaLogoBadge } from './components/BrandMark';
import { ChildCompanionView } from './components/ChildCompanionView';
import { useToast } from './components/FeedbackUi';

const ConnectedDevicesView = lazy(() =>
  import('./components/DevicesAndPairingViews').then((m) => ({ default: m.ConnectedDevicesView }))
);
const DevicePairingView = lazy(() =>
  import('./components/DevicesAndPairingViews').then((m) => ({ default: m.DevicePairingView }))
);
const DeviceDetailsView = lazy(() =>
  import('./components/DevicesAndPairingViews').then((m) => ({ default: m.DeviceDetailsView }))
);
const LiveScreenView = lazy(() =>
  import('./components/LiveScreenView').then((m) => ({ default: m.LiveScreenView }))
);
const AppUsageView = lazy(() =>
  import('./components/ActivityAndScreenTimeViews').then((m) => ({ default: m.AppUsageView }))
);
const ScreenTimeView = lazy(() =>
  import('./components/ActivityAndScreenTimeViews').then((m) => ({ default: m.ScreenTimeView }))
);
const NotificationsView = lazy(() =>
  import('./components/SecurityAndProfileViews').then((m) => ({ default: m.NotificationsView }))
);
const SettingsCenterView = lazy(() =>
  import('./components/SettingsCenterView').then((m) => ({ default: m.SettingsCenterView }))
);

const EMPTY_WORKSPACE: WorkspaceSnapshot = {
  userProfile: null,
  devices: [],
  rulesByDevice: {},
  pairingRequests: [],
  sessions: [],
  weeklyTotals: [],
  weeklyByDevice: {},
  appUsage: [],
  restrictions: [],
  notifications: [],
  screenSharingSessions: [],
  securityLogs: [],
  emailSettings: null,
  emailLogs: [],
  guardians: [],
};

function ViewFallback() {
  return (
    <div className="p-8 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500">
      Loading view...
    </div>
  );
}

export default function App() {
  const { pushToast } = useToast();
  const networkOnline = useNetworkStatus();
  const initialPath = typeof window !== 'undefined' ? window.location.pathname : '/';
  const pairMatch = initialPath.match(/^\/pair(?:\/([^/]+))?/);

  const [companionMode, setCompanionMode] = useState<{ active: boolean; token?: string }>({
    active: Boolean(pairMatch),
    token: pairMatch?.[1] ? decodeURIComponent(pairMatch[1]) : undefined,
  });

  const [showSplash, setShowSplash] = useState(() => !pairMatch && !getAuthToken());
  const [backendToken, setBackendToken] = useState<string | null>(() => getAuthToken());
  const [verifiedTick, setVerifiedTick] = useState(0);
  const authState = useAuth(verifiedTick);
  const authReady = authState.ready;
  const firebaseUser = authState.firebaseUser;

  const bootstrapPrefRef = useRef<{
    fullName?: string;
    familyName?: string;
  }>({});

  const [backendWorkspace, setBackendWorkspace] = useState<WorkspaceSnapshot>(EMPTY_WORKSPACE);
  const [fallbackUser, setFallbackUser] = useState<ParentUser | null>(null);
  const [isDark, setIsDark] = useState(false);

  const [page, setPage] = useState<PageId>('dashboard');
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>('account');
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [refreshingDashboard, setRefreshingDashboard] = useState(false);
  const [hoveredDay, setHoveredDay] = useState<string | null>(null);

  const [incomingSignal, setIncomingSignal] = useState<{
    deviceId: string;
    sessionId: string;
    signal: { type?: string; sdp?: string; candidate?: RTCIceCandidateInit };
  } | null>(null);
  const [screenShareEvent, setScreenShareEvent] = useState<{
    sessionId: string;
    deviceId: string;
    status: string;
  } | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const soundEnabledRef = useRef(true);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  useEffect(() => {
    if (!authReady) return;
    if (firebaseUser) {
      setShowSplash(false);
    } else if (!backendToken) {
      setBackendWorkspace(EMPTY_WORKSPACE);
      setFallbackUser(null);
    }
  }, [authReady, firebaseUser, backendToken]);

  const navigateTo = useCallback((target: PageId, opts?: { deviceId?: string; tab?: SettingsTabId }) => {
    if (opts?.deviceId) setSelectedDeviceId(opts.deviceId);
    if (target === 'email-settings') {
      setSettingsTab('email');
      setPage('settings');
      return;
    }
    if (target === 'security') {
      setSettingsTab('security');
      setPage('settings');
      return;
    }
    if (target === 'profile') {
      setSettingsTab('account');
      setPage('settings');
      return;
    }
    if (target === 'settings') {
      if (opts?.tab) setSettingsTab(opts.tab);
      setPage('settings');
      return;
    }
    setPage(target);
  }, []);

  const refreshBackendSnapshot = useCallback(async () => {
    const snap = await fetchBackendWorkspaceSnapshot();
    setBackendWorkspace(snap);
    if (snap.userProfile) {
      setFallbackUser(snap.userProfile);
      if (snap.userProfile.themePreference === 'dark') {
        setIsDark(true);
      } else if (snap.userProfile.themePreference === 'light') {
        setIsDark(false);
      }
    }
    if (snap.devices.length > 0) {
      setSelectedDeviceId((prev) =>
        prev && snap.devices.some((d) => d.id === prev) ? prev : snap.devices[0].id
      );
    }
  }, []);

  const isFirebaseActive = Boolean(firebaseUser && firebaseUser.emailVerified);
  const isBackendActive = Boolean(!firebaseUser && backendToken);

  // Sync Backend Workspace Snapshot when signed in via Email/Password session
  useEffect(() => {
    if (!authReady || !isBackendActive) return;
    let cancelled = false;
    void refreshBackendSnapshot().catch(() => {
      if (!cancelled) {
        setAuthToken(null);
        setBackendToken(null);
        setBackendWorkspace(EMPTY_WORKSPACE);
        setFallbackUser(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [authReady, isBackendActive, backendToken, refreshBackendSnapshot]);

  // Bootstrap Firestore profile & reconcile pending pairing requests when signed in via Firebase
  useEffect(() => {
    if (!authReady || !isFirebaseActive || !firebaseUser) return;

    let cancelled = false;
    const startSync = async () => {
      const profile = await ensureParentWorkspace(firebaseUser, bootstrapPrefRef.current);
      if (cancelled) return;
      setFallbackUser(profile);
      if (profile.themePreference === 'dark') {
        setIsDark(true);
      }
      await reconcilePendingPairingsInFirestore(firebaseUser.uid);
    };

    void startSync();

    return () => {
      cancelled = true;
    };
  }, [authReady, isFirebaseActive, firebaseUser?.uid, verifiedTick]);

  // Authenticated Real-Time WebSocket (supports BOTH Firebase ID token AND Backend session token)
  useEffect(() => {
    if (!authReady || (!isFirebaseActive && !isBackendActive)) return;

    let closed = false;
    let ws: WebSocket | null = null;

    const connectWs = async () => {
      let wsUrl = '';
      if (isFirebaseActive && firebaseUser) {
        const idToken = await firebaseUser.getIdToken();
        wsUrl = buildWebSocketUrl({ firebaseToken: idToken });
      } else if (backendToken) {
        wsUrl = buildWebSocketUrl({ token: backendToken });
      }
      if (!wsUrl || closed) return;

      ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (isFirebaseActive && firebaseUser) {
          void reconcilePendingPairingsInFirestore(firebaseUser.uid);
        }
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data) as { type: string; payload: Record<string, unknown> };
          if (isBackendActive) {
            if (
              [
                'pairing:claimed',
                'device:paired',
                'device:telemetry',
                'device:status',
                'notification:new',
                'workspace:updated',
              ].includes(msg.type)
            ) {
              void refreshBackendSnapshot().catch(() => {});
            }
            if (msg.type === 'pairing:claimed') {
              const p = msg.payload;
              playAlertChime(soundEnabledRef.current);
              pushToast({
                type: 'info',
                title: 'New device connection attempt',
                description: `${String(p.claimed_device_name || 'Android Device')} requested approval.`,
              });
            } else if (msg.type === 'notification:new') {
              playAlertChime(soundEnabledRef.current);
              pushToast({
                type: 'info',
                title: String(msg.payload.title || 'New alert'),
                description: String(msg.payload.message || ''),
              });
            }
          } else if (isFirebaseActive && firebaseUser) {
            if (msg.type === 'pairing:claimed') {
              const p = msg.payload;
              if (p.id && p.parent_id) {
                void markPairingClaimedInFirestore({
                  requestId: String(p.id),
                  parentId: String(p.parent_id),
                  deviceName: String(p.claimed_device_name || 'Android Device'),
                  deviceModel: String(p.claimed_device_model || 'Android Phone'),
                  androidVersion: String(p.claimed_android_version || 'Android 14'),
                });
                playAlertChime(soundEnabledRef.current);
                pushToast({
                  type: 'info',
                  title: 'New device connection attempt',
                  description: `${String(p.claimed_device_name || 'Android Device')} requested approval.`,
                });
              }
            } else if (msg.type === 'device:telemetry') {
              const d = msg.payload;
              if (d.id && d.parent_id) {
                void syncChildTelemetryToFirestore({
                  parentId: String(d.parent_id),
                  deviceId: String(d.id),
                  batteryLevel: typeof d.battery_level === 'number' ? d.battery_level : undefined,
                  isCharging: Boolean(d.is_charging),
                  networkType: typeof d.network_type === 'string' ? d.network_type : undefined,
                  internetConnected: Boolean(d.internet_connected),
                  availableStorageMb:
                    typeof d.available_storage_mb === 'number' ? d.available_storage_mb : undefined,
                });
              }
            } else if (msg.type === 'device:status') {
              const d = msg.payload;
              if (d.deviceId) {
                void refreshDeviceStatusDoc({
                  deviceId: String(d.deviceId),
                  parentId: firebaseUser.uid,
                  onlineStatus: d.online_status === 'offline' ? 'offline' : 'online',
                }).catch(() => {});
              }
            }
          }

          if (msg.type === 'webrtc:signal') {
            setIncomingSignal(
              msg.payload as {
                deviceId: string;
                sessionId: string;
                signal: { type?: string; sdp?: string; candidate?: RTCIceCandidateInit };
              }
            );
          } else if (msg.type === 'screen_share:responded' || msg.type === 'screen_share:stopped') {
            const ev = msg.payload as { sessionId: string; deviceId: string; status: string };
            setScreenShareEvent(ev);
            if (isBackendActive) {
              void refreshBackendSnapshot().catch(() => {});
            } else if (
              isFirebaseActive &&
              ev.sessionId &&
              (ev.status === 'active' || ev.status === 'rejected' || ev.status === 'ended')
            ) {
              void updateScreenShareSessionDoc({
                sessionId: ev.sessionId,
                status: ev.status,
              }).catch(() => {});
            }
          }
        } catch {
          // ignore malformed WS frames
        }
      };
    };

    void connectWs();

    return () => {
      closed = true;
      ws?.close();
      wsRef.current = null;
    };
  }, [authReady, isFirebaseActive, isBackendActive, firebaseUser?.uid, backendToken, pushToast, refreshBackendSnapshot]);

  const activeParentId = isFirebaseActive
    ? firebaseUser?.uid || ''
    : backendWorkspace.userProfile?.id || fallbackUser?.id || '';

  const realtimeOpts = useMemo(
    () => ({
      mode: (isFirebaseActive ? 'firebase' : 'backend') as 'firebase' | 'backend',
      parentId: activeParentId,
      enabled: Boolean(authReady && (isFirebaseActive || isBackendActive) && activeParentId),
      backendSnapshot: backendWorkspace,
    }),
    [isFirebaseActive, isBackendActive, authReady, activeParentId, backendWorkspace]
  );

  const profileHook = useRealtimeParentProfile(realtimeOpts, fallbackUser);
  const devicesHook = useRealtimeDevices(realtimeOpts);
  const pairingRequestsHook = useRealtimePairingRequests(realtimeOpts);
  const pairingLinksHook = useRealtimePairingLinks(realtimeOpts);
  const selectedDeviceStatusHook = useRealtimeDeviceStatus(realtimeOpts, selectedDeviceId);
  const activityHook = useRealtimeDeviceActivity(realtimeOpts);
  const appUsageHook = useRealtimeAppUsage(realtimeOpts);
  const notificationsHook = useRealtimeNotifications(realtimeOpts);
  const screenTimeHook = useRealtimeScreenTime(realtimeOpts);
  const screenSharingHook = useRealtimeScreenSharing(realtimeOpts);
  const restrictionsHook = useRealtimeRestrictions(realtimeOpts);
  const sessionsHook = useRealtimeSessions(realtimeOpts);
  const securityLogsHook = useRealtimeSecurityLogs(realtimeOpts);
  const emailSettingsHook = useRealtimeEmailSettings(
    realtimeOpts,
    fallbackUser?.email || firebaseUser?.email || ''
  );
  const emailLogsHook = useRealtimeEmailLogs(realtimeOpts);
  const familyHook = useRealtimeFamily(realtimeOpts);

  const user = profileHook.data || fallbackUser;
  const devices = devicesHook.data;
  const pairingRequests = pairingRequestsHook.data;
  const pairingLinks = pairingLinksHook.data;
  const notifications = notificationsHook.data;
  const topApps = appUsageHook.data;
  const weeklyTotals = activityHook.data.weeklyTotals;

  useEffect(() => {
    soundEnabledRef.current = user?.soundEnabled ?? true;
  }, [user?.soundEnabled]);

  useEffect(() => {
    if (devices.length === 0) return;
    setSelectedDeviceId((prev) =>
      prev && devices.some((d) => d.id === prev) ? prev : devices[0].id
    );
  }, [devices]);

  const workspaceCtx: WorkspaceActionsContext = useMemo(
    () => ({
      mode: isFirebaseActive ? 'firebase' : 'backend',
      parentId: user?.id || firebaseUser?.uid || '',
      actorEmail: user?.email || firebaseUser?.email || null,
      onRefreshBackend: isBackendActive ? refreshBackendSnapshot : undefined,
    }),
    [isFirebaseActive, isBackendActive, user?.id, user?.email, firebaseUser?.uid, firebaseUser?.email, refreshBackendSnapshot]
  );

  // Automatic background telemetry reconciliation based on user sync interval
  useEffect(() => {
    if (!networkOnline || !workspaceCtx.parentId) return;
    if (user && user.autoSyncEnabled === false) return;
    const intervalMs = Math.max(15, user?.syncIntervalSeconds ?? 30) * 1000;
    const timer = window.setInterval(() => {
      if (isBackendActive) {
        void refreshBackendSnapshot().catch(() => {});
      } else if (isFirebaseActive && firebaseUser) {
        void reconcilePendingPairingsInFirestore(firebaseUser.uid).catch(() => {});
      }
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [networkOnline, workspaceCtx.parentId, user?.autoSyncEnabled, user?.syncIntervalSeconds, isBackendActive, isFirebaseActive, firebaseUser, refreshBackendSnapshot]);

  const handleToggleTheme = useCallback(() => {
    const next = !isDark;
    setIsDark(next);
    if (workspaceCtx.parentId) {
      void updateProfileAction(workspaceCtx, {
        themePreference: next ? 'dark' : 'light',
      }).catch(() => {});
    }
  }, [isDark, workspaceCtx]);

  const handleLogout = async () => {
    try {
      if (isBackendActive && backendToken) {
        await apiRequest('/api/auth/logout', { method: 'POST', tokenOverride: backendToken }).catch(() => {});
      }
      if (auth.currentUser) {
        await signOut(auth);
      }
    } finally {
      clearGmailAccessToken();
      wsRef.current?.close();
      wsRef.current = null;
      setAuthToken(null);
      setBackendToken(null);
      setBackendWorkspace(EMPTY_WORKSPACE);
      setFallbackUser(null);
      setPage('dashboard');
      pushToast({ type: 'info', title: 'Signed out cleanly' });
    }
  };

  const unreadCount = useMemo(() => notifications.filter((n) => !n.is_read).length, [notifications]);
  const pendingPairings = useMemo(
    () => pairingRequests.filter((r) => r.status === 'pending_authorization'),
    [pairingRequests]
  );

  const selectedDevice = selectedDeviceStatusHook.data;

  const selectedDeviceRestrictions = useMemo(
    () => restrictionsHook.data.filter((r) => r.device_id === selectedDeviceId),
    [restrictionsHook.data, selectedDeviceId]
  );

  const selectedDeviceApps = useMemo(
    () => topApps.filter((a) => a.device_id === selectedDeviceId),
    [topApps, selectedDeviceId]
  );

  const decidePairing = async (req: PairingRequest, decision: 'approve' | 'reject') => {
    if (!workspaceCtx.parentId) return;
    try {
      const { resolvedDevice } = await decidePairingAction(workspaceCtx, req, decision);
      if (decision === 'reject') {
        pushToast({ type: 'info', title: 'Pairing request rejected' });
      } else {
        pushToast({ type: 'success', title: 'Device approved and connected', description: resolvedDevice });
      }
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Authorization failed',
        description: err instanceof Error ? err.message : 'Unable to process request.',
      });
    }
  };

  const handleRefreshDashboard = async () => {
    if (!workspaceCtx.parentId) return;
    setRefreshingDashboard(true);
    try {
      if (devices.length === 0) {
        if (isFirebaseActive && firebaseUser) {
          await reconcilePendingPairingsInFirestore(firebaseUser.uid);
        } else if (isBackendActive) {
          await refreshBackendSnapshot().catch(() => {});
        }
        pushToast({ type: 'info', title: 'Workspace synchronized' });
      } else {
        const { pingedCount, offlineCount } = await refreshDevicesAction(workspaceCtx, devices);
        pushToast({
          type: 'info',
          title: 'Connectivity check complete',
          description: `${pingedCount} active socket${pingedCount === 1 ? '' : 's'} pinged · ${offlineCount} offline.`,
        });
      }
    } catch (err) {
      pushToast({ type: 'error', title: 'Refresh failed', description: err instanceof Error ? err.message : 'Try again.' });
    } finally {
      setRefreshingDashboard(false);
    }
  };

  if (companionMode.active) {
    return (
      <ChildCompanionView
        initialToken={companionMode.token}
        onExitToParent={() => {
          window.history.replaceState({}, '', '/');
          setCompanionMode({ active: false });
        }}
      />
    );
  }

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#111111] text-white text-sm gap-3">
        <PaLogoBadge size="sm" />
        <span>Connecting to PARENTAL ACCESS...</span>
      </div>
    );
  }

  const isAuthenticated = Boolean(firebaseUser || backendToken);

  if (showSplash && !isAuthenticated) {
    return <SplashScreen onContinue={() => setShowSplash(false)} />;
  }

  if (!isAuthenticated) {
    return (
      <AuthScreen
        initialMode="login"
        onBootstrapPreference={(prefs) => {
          bootstrapPrefRef.current = prefs;
        }}
        onBackendAuthSuccess={(loggedInUser, token) => {
          setShowSplash(false);
          setFallbackUser(loggedInUser);
          setBackendToken(token);
        }}
        onOpenPairCode={() => setCompanionMode({ active: true })}
      />
    );
  }

  if (firebaseUser && !firebaseUser.emailVerified) {
    return (
      <EmailVerificationGate
        firebaseUser={firebaseUser}
        onVerified={() => setVerifiedTick((tick) => tick + 1)}
        onSignOut={handleLogout}
      />
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-neutral-50 dark:bg-[#111111] text-neutral-600 dark:text-neutral-300 text-sm gap-3">
        <PaLogoBadge size="sm" />
        <span>Loading real-time PARENTAL ACCESS workspace...</span>
      </div>
    );
  }

  const lang = user.languagePreference || 'en';
  const onlineCount = devices.filter((d) => d.online_status === 'online').length;
  const totalUsedMinutes = devices.reduce((acc, d) => acc + (d.used_today_minutes || 0), 0);
  const maxWeeklyMinutes = Math.max(60, ...weeklyTotals.map((w) => w.total_minutes));

  const bottomTabActive = (tab: 'home' | 'devices' | 'activity' | 'settings') => {
    if (tab === 'home') return page === 'dashboard';
    if (tab === 'devices') return ['devices', 'pairing', 'device-details', 'live-screen'].includes(page);
    if (tab === 'activity') return ['app-usage', 'screen-time', 'notifications'].includes(page);
    return ['settings', 'security', 'email-settings', 'profile'].includes(page);
  };

  return (
    <div className="min-h-screen bg-[#FAFAFA] dark:bg-[#111111] text-neutral-900 dark:text-neutral-100 flex flex-col lg:flex-row">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-white dark:bg-[#141417] border-r border-neutral-200 dark:border-neutral-800 sticky top-0 h-screen">
        <div className="h-16 px-5 flex items-center border-b border-neutral-200 dark:border-neutral-800">
          <BrandWordmark subtitle={user.familyName} />
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {(
            [
              ['dashboard', t(lang, 'nav.dashboard'), Home],
              ['devices', t(lang, 'nav.devices'), Smartphone],
              ['pairing', t(lang, 'nav.pairing'), QrCode],
              ['live-screen', t(lang, 'nav.liveScreen'), MonitorPlay],
              ['app-usage', t(lang, 'nav.appUsage'), AppWindow],
              ['screen-time', t(lang, 'nav.screenTime'), Clock],
              ['notifications', `${t(lang, 'nav.notifications')}${unreadCount > 0 ? ` (${unreadCount})` : ''}`, Bell],
              ['settings', t(lang, 'nav.settings'), Settings],
            ] as const
          ).map(([id, label, Icon]) => {
            const active =
              page === id ||
              (id === 'devices' && page === 'device-details') ||
              (id === 'settings' && ['settings', 'profile', 'security', 'email-settings'].includes(page));
            return (
              <button
                key={id}
                type="button"
                onClick={() => navigateTo(id)}
                className={`w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#F97316] text-white shadow-sm shadow-[#F97316]/25'
                    : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-950 dark:hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-neutral-200 dark:border-neutral-800 space-y-2.5">
          <button
            type="button"
            onClick={handleToggleTheme}
            className="w-full min-h-[42px] px-3 rounded-xl border border-neutral-200 dark:border-neutral-800 text-xs font-semibold flex items-center justify-center gap-2 hover:border-[#F97316] cursor-pointer"
          >
            {isDark ? <Sun className="w-4 h-4 text-[#F97316]" /> : <Moon className="w-4 h-4 text-[#F97316]" />}
            <span>{isDark ? 'Light Mode' : 'Dark Mode'}</span>
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract (<= 56px) */}
        <header className="sticky top-0 z-30 h-14 bg-white/90 dark:bg-[#141417]/90 backdrop-blur-md border-b border-neutral-200 dark:border-neutral-800 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="lg:hidden shrink-0">
              <PaLogoBadge size="sm" />
            </div>
            <div className="min-w-0">
              <span className="font-display font-bold text-sm sm:text-base truncate block">
                <span className="lg:hidden">PARENTAL <span className="text-[#F97316]">ACCESS</span> · </span>
                {user.familyName}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <span
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                networkOnline
                  ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400'
                  : 'border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300'
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${networkOnline ? 'bg-emerald-500' : 'bg-amber-500'}`} />
              <span>{networkOnline ? t(lang, 'header.live') : t(lang, 'header.reconnecting')}</span>
            </span>

            <button
              type="button"
              disabled={refreshingDashboard}
              onClick={handleRefreshDashboard}
              aria-label="Refresh device sync"
              className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${refreshingDashboard ? 'animate-spin text-[#F97316]' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => navigateTo('notifications')}
              aria-label="Open notifications"
              className="relative min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center hover:bg-neutral-100 dark:hover:bg-neutral-900 cursor-pointer"
            >
              <Bell className="w-5 h-5" />
              {unreadCount > 0 && (
                <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[#F97316]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => navigateTo('pairing')}
              className="min-h-[40px] px-3.5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer shadow-sm shadow-[#F97316]/20"
            >
              <Plus className="w-4 h-4" />
              <span>{t(lang, 'header.addDevice')}</span>
            </button>
          </div>
        </header>

        {/* Scrollable Viewport */}
        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-10 max-w-6xl w-full mx-auto">
          {page === 'dashboard' && (
            <div className="space-y-6">
              {/* Guardian Welcome Banner */}
              <div className="p-5 sm:p-6 rounded-2xl bg-[#111111] text-white border border-neutral-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-center gap-4 min-w-0">
                  {user.avatarUrl ? (
                    <img
                      src={user.avatarUrl}
                      alt={user.fullName}
                      referrerPolicy="no-referrer"
                      className="w-12 h-12 rounded-2xl object-cover border border-[#F97316]/40 shrink-0"
                    />
                  ) : (
                    <PaLogoBadge size="lg" />
                  )}
                  <div className="min-w-0">
                    <p className="text-[11px] font-mono uppercase tracking-wider text-[#F97316]">
                      PARENTAL ACCESS · {user.familyName}
                    </p>
                    <h1 className="text-xl sm:text-2xl font-bold tracking-tight truncate">
                      {t(lang, 'dash.title')}
                    </h1>
                    <p className="text-xs text-neutral-400 mt-0.5 line-clamp-1">
                      {t(lang, 'dash.subtitle')}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => navigateTo('settings')}
                    className="min-h-[42px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-semibold cursor-pointer"
                  >
                    {t(lang, 'nav.settings')}
                  </button>
                  <button
                    type="button"
                    onClick={() => navigateTo('live-screen')}
                    className="min-h-[42px] px-4 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-xs font-semibold cursor-pointer"
                  >
                    {t(lang, 'nav.liveScreen')}
                  </button>
                </div>
              </div>

              {/* 4-Column KPI Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800">
                  <p className="text-xs text-neutral-500">{t(lang, 'dash.connectedDevices')}</p>
                  <p className="text-2xl font-bold font-mono tabular-nums mt-1">{devices.length}</p>
                  <p className="text-xs text-neutral-400 mt-1">
                    {onlineCount} online · {devices.length - onlineCount} offline
                  </p>
                </div>
                <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800">
                  <p className="text-xs text-neutral-500">{t(lang, 'dash.todaysScreenTime')}</p>
                  <p className="text-2xl font-bold font-mono tabular-nums mt-1">{formatMinutes(totalUsedMinutes)}</p>
                  <p className="text-xs text-neutral-400 mt-1">Across family devices</p>
                </div>
                <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800">
                  <p className="text-xs text-neutral-500">{t(lang, 'dash.pendingPairings')}</p>
                  <p className="text-2xl font-bold font-mono tabular-nums mt-1 text-[#F97316]">
                    {pendingPairings.length}
                  </p>
                  <p className="text-xs text-neutral-400 mt-1">Awaiting approval</p>
                </div>
                <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800">
                  <p className="text-xs text-neutral-500">{t(lang, 'dash.unreadAlerts')}</p>
                  <p className="text-2xl font-bold font-mono tabular-nums mt-1">{unreadCount}</p>
                  <p className="text-xs text-neutral-400 mt-1">Security & rules</p>
                </div>
              </div>

              {/* 6 Quick Actions Bar */}
              <div className="space-y-2.5">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                  {t(lang, 'dash.quickActions')}
                </h2>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  {(
                    [
                      ['pairing', 'Add Device', QrCode],
                      ['screen-time', 'Screen Time', Clock],
                      ['live-screen', 'Live Screen', MonitorPlay],
                      ['app-usage', 'App Usage', AppWindow],
                      ['notifications', 'Alerts', Bell],
                      ['settings', 'Settings', Settings],
                    ] as const
                  ).map(([target, label, Icon]) => (
                    <button
                      key={target}
                      type="button"
                      onClick={() => navigateTo(target)}
                      className="p-3.5 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 hover:border-[#F97316] transition-colors flex items-center gap-2.5 text-left cursor-pointer"
                    >
                      <div className="w-8 h-8 rounded-xl bg-orange-50 dark:bg-orange-950/35 text-[#F97316] flex items-center justify-center shrink-0">
                        <Icon className="w-4 h-4" />
                      </div>
                      <span className="text-xs font-semibold truncate">{label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Pending Device Connection Requests Banner */}
              {pendingPairings.length > 0 && (
                <div className="p-5 rounded-2xl bg-orange-50 dark:bg-orange-950/25 border border-orange-200 dark:border-orange-900 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-semibold text-sm text-[#EA580C] dark:text-[#F97316]">
                      Pending Device Connection Requests
                    </h2>
                    <span className="px-2 py-0.5 rounded-md bg-orange-100 dark:bg-orange-950 text-[10px] font-bold tracking-wider text-[#EA580C] dark:text-[#F97316]">
                      WAITING FOR AUTHORIZATION
                    </span>
                  </div>
                  <div className="space-y-2.5">
                    {pendingPairings.map((req) => (
                      <div
                        key={req.id}
                        className="p-3.5 rounded-xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div>
                          <p className="text-sm font-semibold">
                            {req.claimed_device_name || 'Android Device'}
                          </p>
                          <p className="text-xs text-neutral-500 font-mono">
                            {req.claimed_device_model} · {req.claimed_android_version} · Code {req.one_time_code}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => decidePairing(req, 'reject')}
                            className="min-h-[40px] px-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => decidePairing(req, 'approve')}
                            className="min-h-[40px] px-4 rounded-xl bg-[#F97316] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Approve</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Interactive Weekly Screen Time Chart & Device Health */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 p-5 sm:p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="font-semibold text-base">{t(lang, 'dash.weeklyOverview')}</h2>
                      <p className="text-xs text-neutral-500">Interactive 7-day family activity summary</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigateTo('screen-time')}
                      className="text-xs font-semibold text-[#F97316] hover:underline cursor-pointer"
                    >
                      Schedules →
                    </button>
                  </div>

                  {weeklyTotals.length === 0 ? (
                    <div className="py-10 text-center text-xs text-neutral-500">
                      Weekly chart populates automatically as paired Android devices report usage.
                    </div>
                  ) : (
                    <div className="pt-4">
                      <svg
                        viewBox={`0 0 ${Math.max(1, weeklyTotals.length) * 56} 135`}
                        className="w-full h-40 overflow-visible"
                        role="img"
                        aria-label="Weekly screen time bar chart"
                      >
                        {weeklyTotals.map((day, idx) => {
                          const barH = Math.max(8, Math.round((day.total_minutes / maxWeeklyMinutes) * 92));
                          const x = idx * 56 + 12;
                          const y = 104 - barH;
                          const isHovered = hoveredDay === day.day_label;
                          return (
                            <g
                              key={day.day_label}
                              onMouseEnter={() => setHoveredDay(day.day_label)}
                              onMouseLeave={() => setHoveredDay(null)}
                              className="cursor-pointer"
                            >
                              <rect
                                x={x}
                                y={12}
                                width={32}
                                height={92}
                                rx={8}
                                className="fill-neutral-100 dark:fill-neutral-800/70"
                              />
                              <rect
                                x={x}
                                y={y}
                                width={32}
                                height={barH}
                                rx={8}
                                fill={isHovered ? '#EA580C' : '#F97316'}
                              />
                              <text
                                x={x + 16}
                                y={124}
                                textAnchor="middle"
                                className="fill-neutral-500 text-[10px] font-medium"
                              >
                                {day.day_label}
                              </text>
                              {isHovered && (
                                <text
                                  x={x + 16}
                                  y={Math.max(10, y - 4)}
                                  textAnchor="middle"
                                  className="fill-[#F97316] text-[10px] font-bold font-mono"
                                >
                                  {formatMinutes(day.total_minutes)}
                                </text>
                              )}
                            </g>
                          );
                        })}
                      </svg>
                    </div>
                  )}
                </div>

                {/* Device Health & Battery Panel */}
                <div className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="font-semibold text-base">{t(lang, 'dash.deviceHealth')}</h2>
                    <span className="text-xs font-mono text-neutral-500">{devices.length} total</span>
                  </div>
                  {devices.length === 0 ? (
                    <p className="text-xs text-neutral-500 py-6 text-center">No enrolled devices yet.</p>
                  ) : (
                    <div className="space-y-3">
                      {devices.slice(0, 4).map((d) => (
                        <div
                          key={d.id}
                          className="p-3 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200/70 dark:border-neutral-800 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold truncate flex items-center gap-1.5">
                              {d.is_device_locked && <Lock className="w-3 h-3 text-red-500 shrink-0" />}
                              <span>{d.device_name}</span>
                            </p>
                            <p className="text-neutral-500 truncate mt-0.5 inline-flex items-center gap-1.5">
                              {d.internet_connected ? (
                                <Wifi className="w-3 h-3 text-emerald-500" />
                              ) : (
                                <WifiOff className="w-3 h-3 text-neutral-400" />
                              )}
                              <span>{d.telemetry_reported ? d.network_type : 'Awaiting telemetry'}</span>
                            </p>
                          </div>
                          <span className="font-mono font-semibold inline-flex items-center gap-1 shrink-0">
                            {d.is_charging ? (
                              <BatteryCharging className="w-3.5 h-3.5 text-[#F97316]" />
                            ) : (
                              <Battery className="w-3.5 h-3.5 text-neutral-400" />
                            )}
                            {d.telemetry_reported ? `${d.battery_level}%` : '—'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Devices & Top Apps Split */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="font-semibold text-base">{t(lang, 'dash.familyDevices')}</h2>
                    <button
                      type="button"
                      onClick={() => navigateTo('devices')}
                      className="text-xs font-semibold text-[#F97316] hover:underline cursor-pointer"
                    >
                      View all
                    </button>
                  </div>

                  {devices.length === 0 ? (
                    <div className="p-8 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 text-center space-y-4">
                      <p className="text-sm font-semibold">No devices connected yet</p>
                      <p className="text-xs text-neutral-500 max-w-sm mx-auto">
                        Click Add Device to generate a secure 10-minute pairing URL and QR code for your child's Android phone or tablet.
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-3">
                        <button
                          type="button"
                          onClick={() => navigateTo('pairing')}
                          className="min-h-[44px] px-5 rounded-xl bg-[#F97316] text-white text-xs font-semibold cursor-pointer"
                        >
                          Add New Device
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {devices.map((d) => {
                        const online = d.online_status === 'online';
                        const rule = screenTimeHook.data[d.id];
                        const used = rule?.usedTodayMinutes ?? d.used_today_minutes ?? 0;
                        const limit = rule?.dailyLimitMinutes ?? d.daily_limit_minutes ?? 120;
                        const pct = Math.min(100, Math.round((used / limit) * 100));

                        return (
                          <button
                            key={d.id}
                            type="button"
                            onClick={() => navigateTo('device-details', { deviceId: d.id })}
                            className="text-left p-5 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 hover:border-[#F97316] transition-colors space-y-4 cursor-pointer"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-3 min-w-0">
                                {d.avatar_url ? (
                                  <img
                                    src={d.avatar_url}
                                    alt={d.child_name}
                                    referrerPolicy="no-referrer"
                                    className="w-10 h-10 rounded-full object-cover shrink-0"
                                  />
                                ) : (
                                  <div className="w-10 h-10 rounded-full bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center font-bold text-[#F97316] shrink-0">
                                    {d.child_name.slice(0, 1).toUpperCase()}
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <p className="font-semibold text-sm truncate">{d.device_name}</p>
                                  <p className="text-xs text-neutral-500 truncate">{d.child_name} · {d.device_model}</p>
                                </div>
                              </div>
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-bold tracking-wider ${
                                  online
                                    ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400'
                                    : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500'
                                }`}
                              >
                                {online ? 'ONLINE' : 'OFFLINE'}
                              </span>
                            </div>

                            <div className="space-y-1.5">
                              <div className="flex justify-between text-xs">
                                <span className="text-neutral-500">Daily screen time</span>
                                <span className="font-mono tabular-nums font-medium">
                                  {formatMinutes(used)} / {formatMinutes(limit)}
                                </span>
                              </div>
                              <div className="h-2 rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
                                <div className="h-full rounded-full bg-[#F97316]" style={{ width: `${pct}%` }} />
                              </div>
                            </div>

                            <div className="flex items-center justify-between text-xs text-neutral-500 font-mono">
                              <span className="inline-flex items-center gap-1">
                                <Battery className="w-3.5 h-3.5" />
                                {d.telemetry_reported ? `${d.battery_level}%` : 'Pending sync'}
                              </span>
                              <span>
                                {d.telemetry_reported
                                  ? `${online ? 'Live' : 'Last seen'} ${formatRelativeTime(d.last_sync_at)}`
                                  : `Paired ${formatRelativeTime(d.last_sync_at)}`}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Top Apps & Recent Notifications */}
                <div className="space-y-6">
                  <div className="p-5 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
                    <div className="flex items-center justify-between">
                      <h2 className="font-semibold text-sm">{t(lang, 'dash.topApps')}</h2>
                      <button
                        type="button"
                        onClick={() => navigateTo('app-usage')}
                        className="text-xs font-semibold text-[#F97316] hover:underline cursor-pointer"
                      >
                        Report
                      </button>
                    </div>
                    {topApps.length === 0 ? (
                      <p className="text-xs text-neutral-500">No app activity yet.</p>
                    ) : (
                      <div className="space-y-3">
                        {topApps.slice(0, 4).map((app) => (
                          <div key={`${app.device_id}-${app.package_name}`} className="flex items-center justify-between text-xs">
                            <div className="min-w-0">
                              <p className="font-semibold truncate">{app.app_name}</p>
                              <p className="text-neutral-500 truncate">{app.child_name} · {app.category}</p>
                            </div>
                            <span className="font-mono tabular-nums font-semibold shrink-0">
                              {formatMinutes(app.daily_minutes)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="p-5 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="font-semibold text-sm">{t(lang, 'dash.recentAlerts')}</h2>
                      <button
                        type="button"
                        onClick={() => navigateTo('notifications')}
                        className="text-xs font-semibold text-[#F97316] hover:underline cursor-pointer"
                      >
                        All alerts
                      </button>
                    </div>
                    {notifications.length === 0 ? (
                      <p className="text-xs text-neutral-500">No alerts recorded yet.</p>
                    ) : (
                      notifications.slice(0, 3).map((n) => (
                        <div key={n.id} className="pt-2 border-t border-neutral-100 dark:border-neutral-800 first:border-0 first:pt-0">
                          <p className="text-xs font-semibold">{n.title}</p>
                          <p className="text-xs text-neutral-500 mt-0.5 line-clamp-2">{n.message}</p>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="p-5 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="font-semibold text-sm">Recent Device Activity</h2>
                      <button
                        type="button"
                        onClick={() => navigateTo('settings', { tab: 'family' })}
                        className="text-xs font-semibold text-[#F97316] hover:underline cursor-pointer"
                      >
                        History
                      </button>
                    </div>
                    {securityLogsHook.data.length === 0 ? (
                      <p className="text-xs text-neutral-500">No recent device activity logged.</p>
                    ) : (
                      securityLogsHook.data.slice(0, 3).map((evt) => (
                        <div key={evt.id} className="pt-2 border-t border-neutral-100 dark:border-neutral-800 first:border-0 first:pt-0 flex items-center justify-between gap-2 text-xs">
                          <span className="font-mono font-medium truncate">{evt.action}</span>
                          <span className="text-neutral-400 font-mono shrink-0">{formatRelativeTime(evt.created_at)}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          <Suspense fallback={<ViewFallback />}>
            {page === 'devices' && (
              <ConnectedDevicesView
                workspaceCtx={workspaceCtx}
                devices={devices}
                onSelectDevice={(id) => navigateTo('device-details', { deviceId: id })}
                onOpenPairing={() => navigateTo('pairing')}
                onOpenLiveScreen={(id) => navigateTo('live-screen', { deviceId: id })}
              />
            )}

            {page === 'pairing' && (
              <DevicePairingView
                workspaceCtx={workspaceCtx}
                familyName={user.familyName}
                pairingRequests={pairingRequests}
                pairingLinks={pairingLinks}
                onSyncPending={
                  isFirebaseActive && firebaseUser
                    ? () => reconcilePendingPairingsInFirestore(firebaseUser.uid)
                    : refreshBackendSnapshot
                }
              />
            )}

            {page === 'device-details' && (
              <DeviceDetailsView
                workspaceCtx={workspaceCtx}
                device={selectedDevice}
                restrictions={selectedDeviceRestrictions}
                appUsage={selectedDeviceApps}
                onBack={() => navigateTo('devices')}
                onOpenLiveScreen={(id) => navigateTo('live-screen', { deviceId: id })}
                onDeleted={() => navigateTo('devices')}
              />
            )}

            {page === 'live-screen' && (
              <LiveScreenView
                workspaceCtx={workspaceCtx}
                devices={devices}
                sessions={screenSharingHook.data}
                selectedDeviceId={selectedDeviceId}
                onSelectDevice={setSelectedDeviceId}
                wsRef={wsRef}
                incomingSignal={incomingSignal}
                sessionEvent={screenShareEvent}
              />
            )}

            {page === 'app-usage' && (
              <AppUsageView
                workspaceCtx={workspaceCtx}
                devices={devices}
                topApps={topApps}
                restrictions={restrictionsHook.data}
              />
            )}

            {page === 'screen-time' && (
              <ScreenTimeView
                workspaceCtx={workspaceCtx}
                devices={devices}
                weeklyTotals={weeklyTotals}
              />
            )}

            {page === 'notifications' && (
              <NotificationsView
                workspaceCtx={workspaceCtx}
                notifications={notifications}
                onOpenEmailSettings={() => navigateTo('settings', { tab: 'email' })}
              />
            )}

            {(page === 'settings' || page === 'profile' || page === 'security' || page === 'email-settings') && (
              <SettingsCenterView
                activeTab={settingsTab}
                onTabChange={setSettingsTab}
                workspaceCtx={workspaceCtx}
                user={user}
                devices={devices}
                guardians={familyHook.data}
                emailSettings={emailSettingsHook.data}
                emailLogs={emailLogsHook.data}
                sessions={sessionsHook.data}
                securityLogs={securityLogsHook.data}
                isDark={isDark}
                onToggleTheme={handleToggleTheme}
                onLogout={handleLogout}
                onNavigate={(target, devId) => navigateTo(target, { deviceId: devId })}
              />
            )}
          </Suspense>
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation (Home, Devices, Activity, Settings) */}
      <nav
        aria-label="Mobile bottom navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-white/95 dark:bg-[#141417]/95 backdrop-blur-md border-t border-neutral-200 dark:border-neutral-800 grid grid-cols-4 items-center"
      >
        {(
          [
            ['home', t(lang, 'nav.home'), Home, 'dashboard'],
            ['devices', t(lang, 'nav.devicesShort'), Smartphone, 'devices'],
            ['activity', t(lang, 'nav.activity'), Activity, 'app-usage'],
            ['settings', t(lang, 'nav.settingsShort'), Settings, 'settings'],
          ] as const
        ).map(([tabKey, label, Icon, targetPage]) => {
          const active = bottomTabActive(tabKey);
          return (
            <button
              key={tabKey}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => navigateTo(targetPage)}
              className={`relative h-full min-h-[44px] flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-all duration-200 cursor-pointer ${
                active
                  ? 'text-[#F97316]'
                  : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
              }`}
            >
              <span
                className={`absolute top-0 h-0.5 rounded-full bg-[#F97316] transition-all duration-200 ${
                  active ? 'w-8 opacity-100' : 'w-0 opacity-0'
                }`}
              />
              <Icon className={`w-5 h-5 transition-transform duration-200 ${active ? 'scale-110' : 'scale-100'}`} />
              <span className="truncate">{label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
