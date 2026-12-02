import React, { useRef, useState } from 'react';
import {
  Bell,
  BellRing,
  Camera,
  CheckCheck,
  KeyRound,
  LogOut,
  Mail,
  Moon,
  ShieldCheck,
  Sun,
  Trash2,
  User,
} from 'lucide-react';
import { useDebouncedValue } from '../hooks/useRealtimeFirebase';
import { apiRequest, formatRelativeTime } from '../lib/api';
import { appCheckStatus, FIREBASE_META, requestWebPushToken } from '../lib/firebase';
import {
  deleteNotificationAction,
  markAllNotificationsReadAction,
  markNotificationReadAction,
  revokeSessionAction,
  sendPasswordResetAction,
  updateProfileAction,
  uploadAvatarAction,
  WorkspaceActionsContext,
} from '../lib/workspaceService';
import { AuditLogRecord, DeviceNotification, ParentUser, SessionRecord } from '../types';
import { PaLogoBadge } from './BrandMark';
import { ConfirmDialog, useToast } from './FeedbackUi';

export function NotificationsView({
  workspaceCtx,
  notifications,
  onOpenEmailSettings,
}: {
  workspaceCtx: WorkspaceActionsContext;
  notifications: DeviceNotification[];
  onOpenEmailSettings?: () => void;
}) {
  const { pushToast } = useToast();
  const [filter, setFilter] = useState<'all' | 'unread' | 'pairing' | 'security' | 'screen_time'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedQuery = useDebouncedValue(searchQuery, 200);
  const [visibleCount, setVisibleCount] = useState(20);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeviceNotification | null>(null);
  const [deleting, setDeleting] = useState(false);

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  const items = notifications.filter((n) => {
    if (filter === 'unread' && n.is_read) return false;
    if (filter === 'pairing' && !n.event_type.includes('pair') && !n.event_type.includes('device_')) return false;
    if (filter === 'security' && !n.event_type.includes('security') && n.severity !== 'critical') return false;
    if (filter === 'screen_time' && !n.event_type.includes('screen') && !n.event_type.includes('limit') && !n.event_type.includes('app')) return false;
    const q = debouncedQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      n.title.toLowerCase().includes(q) ||
      n.message.toLowerCase().includes(q) ||
      n.event_type.toLowerCase().includes(q)
    );
  });
  const pagedItems = items.slice(0, visibleCount);

  const markRead = async (id: string) => {
    setBusyId(id);
    try {
      await markNotificationReadAction(workspaceCtx, id);
      pushToast({ type: 'success', title: 'Alert marked as read' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Update failed', description: err instanceof Error ? err.message : 'Try again.' });
    } finally {
      setBusyId(null);
    }
  };

  const markAllRead = async () => {
    const unreadIds = notifications.filter((n) => !n.is_read).map((n) => n.id);
    if (unreadIds.length === 0) {
      pushToast({ type: 'info', title: 'All alerts are already read' });
      return;
    }
    setBusyId('all');
    try {
      await markAllNotificationsReadAction(workspaceCtx, unreadIds);
      pushToast({ type: 'success', title: `Marked ${unreadIds.length} alerts as read` });
    } catch (err) {
      pushToast({ type: 'error', title: 'Update failed', description: err instanceof Error ? err.message : 'Try again.' });
    } finally {
      setBusyId(null);
    }
  };

  const confirmDeleteNotification = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteNotificationAction(workspaceCtx, deleteTarget.id);
      pushToast({ type: 'info', title: 'Notification deleted' });
      setDeleteTarget(null);
    } catch (err) {
      pushToast({ type: 'error', title: 'Delete failed', description: err instanceof Error ? err.message : 'Try again.' });
    } finally {
      setDeleting(false);
    }
  };

  const handleEnableWebPush = async () => {
    setBusyId('push');
    try {
      const res = await requestWebPushToken();
      if (res.token) {
        await updateProfileAction(workspaceCtx, { fcmToken: res.token });
        pushToast({ type: 'success', title: 'Browser FCM push enabled' });
      } else {
        pushToast({
          type: 'info',
          title: 'Web Push configuration notice',
          description: res.reason || 'Add VITE_FIREBASE_VAPID_KEY to enable background web push.',
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <PaLogoBadge size="md" />
          <div>
            <h1 className="text-2xl font-bold tracking-tight">
              Real-Time Notifications {unreadCount > 0 ? `(${unreadCount})` : ''}
            </h1>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
              Live Cloud Firestore & Firebase Cloud Messaging alerts for family safety events.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap p-1 rounded-xl bg-neutral-200/70 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 gap-1">
            {(
              [
                ['all', 'All'],
                ['unread', `Unread (${unreadCount})`],
                ['pairing', 'Pairing'],
                ['security', 'Security'],
                ['screen_time', 'Screen Time'],
              ] as const
            ).map(([cat, label]) => (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setFilter(cat);
                  setVisibleCount(20);
                }}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                  filter === cat
                    ? 'bg-white dark:bg-[#141417] text-neutral-950 dark:text-white shadow-sm'
                    : 'text-neutral-500'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={busyId === 'push'}
            onClick={handleEnableWebPush}
            className="min-h-[44px] px-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <BellRing className="w-4 h-4 text-[#F97316]" />
            <span>Enable Push Alerts</span>
          </button>
          <button
            type="button"
            disabled={busyId === 'all'}
            onClick={markAllRead}
            className="min-h-[44px] px-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <CheckCheck className="w-4 h-4" />
            <span>Mark All Read</span>
          </button>
          {onOpenEmailSettings && (
            <button
              type="button"
              onClick={onOpenEmailSettings}
              className="min-h-[44px] px-3.5 rounded-xl bg-[#F97316] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Mail className="w-4 h-4" />
              <span>Email Alerts</span>
            </button>
          )}
        </div>
      </div>

      {notifications.length > 0 && (
        <div>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search alerts by title, device event, or message..."
            className="w-full sm:max-w-sm min-h-[40px] px-3.5 rounded-xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 text-xs"
          />
        </div>
      )}

      {items.length === 0 ? (
        <div className="p-10 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 text-center space-y-2">
          <Bell className="w-8 h-8 text-[#F97316] mx-auto" />
          <p className="text-sm font-semibold">All caught up</p>
          <p className="text-xs text-neutral-500">No alerts matching this filter.</p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 rounded-2xl divide-y divide-neutral-100 dark:divide-neutral-800">
            {pagedItems.map((n) => (
              <div key={n.id} className="p-4 sm:p-5 flex items-start justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 text-xs">
                    <span
                      className={`font-semibold uppercase tracking-wide ${
                        n.severity === 'critical'
                          ? 'text-red-600'
                          : n.severity === 'warning'
                          ? 'text-[#F97316]'
                          : 'text-neutral-500'
                      }`}
                    >
                      {n.event_type.replace(/_/g, ' ')}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="text-neutral-400 font-mono">{formatRelativeTime(n.created_at)}</span>
                  </div>
                  <p className={`text-sm font-semibold ${n.is_read ? 'text-neutral-500 dark:text-neutral-400' : ''}`}>
                    {n.title}
                  </p>
                  <p className="text-xs text-neutral-500 leading-relaxed">{n.message}</p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {!n.is_read && (
                    <button
                      type="button"
                      disabled={busyId === n.id}
                      onClick={() => markRead(n.id)}
                      className="min-h-[38px] px-3 rounded-lg bg-neutral-100 dark:bg-neutral-900 text-xs font-semibold cursor-pointer"
                    >
                      Mark Read
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(n)}
                    aria-label={`Delete notification ${n.title}`}
                    className="min-h-[38px] min-w-[38px] rounded-lg border border-neutral-200 dark:border-neutral-800 text-neutral-400 hover:text-red-600 flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {items.length > visibleCount && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => setVisibleCount((prev) => prev + 20)}
                className="min-h-[42px] px-5 rounded-xl border border-neutral-200 dark:border-neutral-800 hover:border-[#F97316] text-xs font-semibold cursor-pointer"
              >
                Load More Alerts ({items.length - visibleCount} remaining)
              </button>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Notification?"
        description={deleteTarget ? `Remove "${deleteTarget.title}" permanently from Cloud Firestore?` : ''}
        confirmLabel="Delete Alert"
        destructive
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDeleteNotification}
      />
    </div>
  );
}

export function SecuritySettingsView({
  workspaceCtx,
  user,
  sessions,
  logs,
}: {
  workspaceCtx: WorkspaceActionsContext;
  user: ParentUser;
  sessions: SessionRecord[];
  logs: AuditLogRecord[];
}) {
  const { pushToast } = useToast();
  const [setupData, setSetupData] = useState<{ secret: string; qrDataUrl: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [disablePassword, setDisablePassword] = useState('');
  const [loading2fa, setLoading2fa] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<SessionRecord | null>(null);
  const [revoking, setRevoking] = useState(false);

  const handleStart2fa = async () => {
    setError(null);
    setLoading2fa(true);
    try {
      const res = await apiRequest<{ secret: string; qrDataUrl: string }>('/api/security/2fa/setup', {
        method: 'POST',
      });
      setSetupData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start 2FA setup');
    } finally {
      setLoading2fa(false);
    }
  };

  const handleEnable2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading2fa(true);
    try {
      await apiRequest('/api/security/2fa/enable', {
        method: 'POST',
        body: { code: totpCode },
      });
      if (workspaceCtx.mode === 'firebase') {
        await updateProfileAction(workspaceCtx, { twoFactorEnabled: true });
      } else {
        await workspaceCtx.onRefreshBackend?.();
      }
      setSetupData(null);
      setTotpCode('');
      pushToast({ type: 'success', title: 'Two-factor authentication enabled' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid code');
    } finally {
      setLoading2fa(false);
    }
  };

  const handleDisable2fa = async () => {
    setError(null);
    setLoading2fa(true);
    try {
      if (workspaceCtx.mode === 'firebase') {
        await updateProfileAction(workspaceCtx, { twoFactorEnabled: false });
      } else {
        if (!disablePassword) {
          setError('Enter your password to disable 2FA.');
          setLoading2fa(false);
          return;
        }
        await apiRequest('/api/security/2fa/disable', {
          method: 'POST',
          body: { password: disablePassword },
        });
        setDisablePassword('');
        await workspaceCtx.onRefreshBackend?.();
      }
      pushToast({ type: 'info', title: 'Two-factor authentication disabled' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to disable 2FA');
    } finally {
      setLoading2fa(false);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!revokeTarget) return;
    setRevoking(true);
    try {
      await revokeSessionAction(workspaceCtx, revokeTarget.id);
      pushToast({ type: 'success', title: 'Session revoked', description: revokeTarget.device_label });
      setRevokeTarget(null);
    } catch (err) {
      pushToast({ type: 'error', title: 'Revoke failed', description: err instanceof Error ? err.message : 'Try again.' });
    } finally {
      setRevoking(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Security Settings</h1>
        <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
          Manage two-factor authentication, Firebase App Check, active sessions, and Cloud Firestore audit logs.
        </p>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Firebase App Check & Zero-Trust Status */}
      <div className="p-5 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#F97316]" />
            <h2 className="font-semibold text-sm">Firebase App Check & Rules Enforcement</h2>
          </div>
          <p className="text-xs text-neutral-500">
            Project <span className="font-mono">{FIREBASE_META.projectId}</span> · Database{' '}
            <span className="font-mono">{FIREBASE_META.firestoreDatabaseId}</span>
          </p>
        </div>
        <span
          className={`text-xs font-semibold ${
            appCheckStatus.active ? 'text-emerald-600' : 'text-amber-600'
          }`}
        >
          {appCheckStatus.active
            ? `App Check Active (${appCheckStatus.mode})`
            : 'App Check awaiting reCAPTCHA Site Key in Firebase Console'}
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 2FA TOTP Card */}
        <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <KeyRound className="w-5 h-5 text-[#F97316]" />
              <h2 className="font-semibold text-base">Two-Factor Authentication (TOTP)</h2>
            </div>
            <span className={`text-xs font-semibold ${user.twoFactorEnabled ? 'text-emerald-600' : 'text-neutral-500'}`}>
              {user.twoFactorEnabled ? 'Enabled' : 'Disabled'}
            </span>
          </div>

          {!user.twoFactorEnabled && !setupData && (
            <div className="space-y-3">
              <p className="text-xs text-neutral-500 leading-relaxed">
                Protect guardian logins and device authorization approvals using any standard authenticator app (Google Authenticator, 1Password, Authy).
              </p>
              <button
                type="button"
                disabled={loading2fa}
                onClick={handleStart2fa}
                className="min-h-[44px] px-4 rounded-xl bg-[#F97316] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {loading2fa ? 'Generating QR...' : 'Enable Two-Factor Authentication'}
              </button>
            </div>
          )}

          {setupData && (
            <form onSubmit={handleEnable2fa} className="space-y-4 pt-2 border-t border-neutral-100 dark:border-neutral-800">
              <div className="flex flex-col sm:flex-row items-center gap-4">
                <img src={setupData.qrDataUrl} alt="TOTP QR code" className="w-36 h-36 rounded-xl bg-white p-2 border border-neutral-200" />
                <div className="space-y-2 text-xs">
                  <p className="font-medium">Scan QR or enter manual secret:</p>
                  <p className="font-mono bg-neutral-100 dark:bg-neutral-900 p-2 rounded-lg break-all select-all">
                    {setupData.secret}
                  </p>
                </div>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="6-digit code"
                  className="flex-1 min-h-[44px] px-3 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 font-mono text-sm"
                />
                <button
                  type="submit"
                  disabled={loading2fa}
                  className="min-h-[44px] px-4 rounded-xl bg-[#F97316] text-white text-xs font-semibold cursor-pointer"
                >
                  Confirm & Activate
                </button>
              </div>
            </form>
          )}

          {user.twoFactorEnabled && (
            <div className="space-y-3 pt-2 border-t border-neutral-100 dark:border-neutral-800">
              <p className="text-xs text-neutral-500">
                Authenticator 2FA is active for your family workspace.
              </p>
              {workspaceCtx.mode === 'backend' && (
                <input
                  type="password"
                  value={disablePassword}
                  onChange={(e) => setDisablePassword(e.target.value)}
                  placeholder="Confirm password to disable 2FA"
                  className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-sm"
                />
              )}
              <button
                type="button"
                disabled={loading2fa}
                onClick={handleDisable2fa}
                className="min-h-[44px] px-4 rounded-xl border border-red-200 dark:border-red-900 text-red-600 text-xs font-semibold cursor-pointer"
              >
                Disable 2FA
              </button>
            </div>
          )}
        </div>

        {/* Active Sessions */}
        <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
          <h2 className="font-semibold text-base">Active Sessions & Device Tokens</h2>
          {sessions.length === 0 ? (
            <p className="text-xs text-neutral-500">No recorded sessions yet.</p>
          ) : (
            <div className="divide-y divide-neutral-100 dark:divide-neutral-800 max-h-72 overflow-y-auto">
              {sessions.map((s) => (
                <div key={s.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate">
                      {s.device_label} {s.isCurrent ? '(Active)' : ''}
                    </p>
                    <p className="text-xs text-neutral-500 font-mono">
                      {s.session_type} · Updated {formatRelativeTime(s.last_active_at)}
                    </p>
                  </div>
                  {s.revoked_at ? (
                    <span className="text-xs text-neutral-400">Revoked</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setRevokeTarget(s)}
                      aria-label="Revoke session"
                      className="min-h-[38px] px-3 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs font-semibold text-red-600 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Revoke</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Audit Logs */}
      <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold text-base">Security Audit Log (Immutable Firestore)</h2>
          <span className="text-xs text-neutral-500">{logs.length} recorded events</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-500">
              <tr>
                <th className="py-2.5 pr-4 font-medium">Action</th>
                <th className="py-2.5 pr-4 font-medium">Actor</th>
                <th className="py-2.5 pr-4 font-medium">Resource</th>
                <th className="py-2.5 font-medium text-right">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
              {logs.map((log) => (
                <tr key={log.id}>
                  <td className="py-2.5 pr-4 font-mono font-medium">{log.action}</td>
                  <td className="py-2.5 pr-4 text-neutral-500">{log.actor_email || 'device_agent'}</td>
                  <td className="py-2.5 pr-4 text-neutral-500 font-mono">{log.resource_type}</td>
                  <td className="py-2.5 text-right font-mono text-neutral-400">{formatRelativeTime(log.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        title="Revoke Device Session?"
        description={revokeTarget ? `Revoke access for "${revokeTarget.device_label}" in Cloud Firestore?` : ''}
        confirmLabel="Revoke Session"
        destructive
        loading={revoking}
        onCancel={() => setRevokeTarget(null)}
        onConfirm={handleConfirmRevoke}
      />
    </div>
  );
}

export function ParentProfileView({
  workspaceCtx,
  user,
  isDark,
  onToggleTheme,
  onOpenSecurity,
  onOpenEmailSettings,
  onLogout,
}: {
  workspaceCtx: WorkspaceActionsContext;
  user: ParentUser;
  isDark: boolean;
  onToggleTheme: () => void;
  onOpenSecurity: () => void;
  onOpenEmailSettings?: () => void;
  onLogout: () => void;
}) {
  const { pushToast } = useToast();
  const [fullName, setFullName] = useState(user.fullName);
  const [familyName, setFamilyName] = useState(user.familyName);
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await updateProfileAction(workspaceCtx, {
        fullName,
        familyName,
      });
      pushToast({ type: 'success', title: 'Profile updated', description: 'Changes saved.' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Save failed', description: err instanceof Error ? err.message : 'Try again.' });
    } finally {
      setSaving(false);
    }
  };

  const handleAvatarSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingAvatar(true);
    try {
      const downloadUrl = await uploadAvatarAction(workspaceCtx, file);
      await updateProfileAction(workspaceCtx, { avatarUrl: downloadUrl });
      pushToast({ type: 'success', title: 'Profile avatar updated' });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Upload failed',
        description: err instanceof Error ? err.message : 'Unable to upload avatar.',
      });
    } finally {
      setUploadingAvatar(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handlePasswordReset = async () => {
    if (!user.email) return;
    try {
      await sendPasswordResetAction(workspaceCtx, user.email);
      pushToast({ type: 'success', title: 'Password reset issued', description: `Check ${user.email}.` });
    } catch (err) {
      pushToast({ type: 'error', title: 'Reset unavailable', description: err instanceof Error ? err.message : 'Try again.' });
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Parent Profile & Settings</h1>
        <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
          Manage your guardian profile, Firebase Storage avatar, appearance mode, and account security.
        </p>
      </div>

      <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="relative">
            {user.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt={user.fullName}
                referrerPolicy="no-referrer"
                className="w-16 h-16 rounded-full object-cover border border-neutral-200 dark:border-neutral-700"
              />
            ) : (
              <div className="w-16 h-16 rounded-full bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center">
                <User className="w-7 h-7 text-[#F97316]" />
              </div>
            )}
            <button
              type="button"
              disabled={uploadingAvatar}
              onClick={() => fileInputRef.current?.click()}
              aria-label="Upload profile photo"
              className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-[#F97316] text-white flex items-center justify-center shadow-sm cursor-pointer disabled:opacity-60"
            >
              <Camera className="w-3.5 h-3.5" />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleAvatarSelected}
              className="hidden"
            />
          </div>
          <div>
            <h2 className="text-lg font-bold">{user.fullName}</h2>
            <p className="text-xs text-neutral-500">
              {user.email} · {user.role === 'parent_admin' ? 'Primary Guardian' : 'Guardian'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onToggleTheme}
          className="min-h-[44px] px-4 rounded-xl border border-neutral-200 dark:border-neutral-800 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
        >
          {isDark ? <Sun className="w-4 h-4 text-[#F97316]" /> : <Moon className="w-4 h-4" />}
          <span>{isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}</span>
        </button>
      </div>

      <form
        onSubmit={handleSave}
        className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4"
      >
        <h3 className="font-semibold text-base">Family Workspace Details</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-neutral-600 dark:text-neutral-300">Guardian Name</label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-neutral-600 dark:text-neutral-300">Family Name</label>
            <input
              type="text"
              required
              value={familyName}
              onChange={(e) => setFamilyName(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-sm"
            />
          </div>
        </div>
        <div className="flex items-center justify-between pt-2">
          <button
            type="button"
            onClick={handlePasswordReset}
            className="text-xs font-semibold text-[#F97316] hover:underline cursor-pointer"
          >
            Send Password Reset Email
          </button>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] px-5 rounded-xl bg-[#F97316] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </form>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={onOpenSecurity}
          className="p-5 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 text-left hover:border-[#F97316] transition-colors cursor-pointer flex items-center justify-between"
        >
          <div>
            <p className="font-semibold text-sm">Security & 2FA Settings</p>
            <p className="text-xs text-neutral-500 mt-0.5">
              2FA is {user.twoFactorEnabled ? 'enabled' : 'disabled'} · Audit logs & sessions
            </p>
          </div>
          <ShieldCheck className="w-5 h-5 text-[#F97316]" />
        </button>

        {onOpenEmailSettings && (
          <button
            type="button"
            onClick={onOpenEmailSettings}
            className="p-5 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 text-left hover:border-[#F97316] transition-colors cursor-pointer flex items-center justify-between"
          >
            <div>
              <p className="font-semibold text-sm">Gmail Email Settings</p>
              <p className="text-xs text-neutral-500 mt-0.5">
                Configure notification rules & delivery logs
              </p>
            </div>
            <Mail className="w-5 h-5 text-[#F97316]" />
          </button>
        )}

        <button
          type="button"
          onClick={() => setConfirmSignOut(true)}
          className="p-5 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 text-left hover:border-red-500 transition-colors cursor-pointer flex items-center justify-between"
        >
          <div>
            <p className="font-semibold text-sm text-red-600">Sign Out</p>
            <p className="text-xs text-neutral-500 mt-0.5">End current Firebase session</p>
          </div>
          <LogOut className="w-5 h-5 text-red-600" />
        </button>
      </div>

      <ConfirmDialog
        open={confirmSignOut}
        title="Sign Out of Family Console?"
        description="You will be signed out of Firebase Authentication on this browser."
        confirmLabel="Sign Out"
        destructive
        onCancel={() => setConfirmSignOut(false)}
        onConfirm={() => {
          setConfirmSignOut(false);
          onLogout();
        }}
      />
    </div>
  );
}
