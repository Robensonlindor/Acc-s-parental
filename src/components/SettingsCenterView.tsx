import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellRing,
  Camera,
  CheckCircle2,
  Clock,
  FileText,
  Globe,
  HelpCircle,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Smartphone,
  Sun,
  Trash2,
  User,
  UserCheck,
  UserPlus,
  Users,
  Volume2,
} from 'lucide-react';
import { useDebouncedValue } from '../hooks/useRealtimeFirebase';
import { apiRequest, formatRelativeTime } from '../lib/api';
import { appCheckStatus, FIREBASE_META, requestWebPushToken } from '../lib/firebase';
import { playAlertChime, t } from '../lib/i18n';
import {
  addGuardianAction,
  deleteAccountAction,
  removeGuardianAction,
  revokeSessionAction,
  sendPasswordResetAction,
  updateCredentialsAction,
  updateEmailSettingsAction,
  updateGuardianAction,
  updateProfileAction,
  uploadAvatarAction,
  WorkspaceActionsContext,
} from '../lib/workspaceService';
import type {
  AppLanguage,
  AuditLogRecord,
  AuthorizedGuardian,
  ChildDevice,
  EmailDeliveryLog,
  EmailSettings,
  PageId,
  ParentUser,
  SessionRecord,
  SettingsTabId,
} from '../types';
import { LegalAndHelpModal, LegalModalKind, PaLogoBadge } from './BrandMark';
import { EmailSettingsView } from './EmailSettingsView';
import { ConfirmDialog, useToast } from './FeedbackUi';

const TABS: Array<{ id: SettingsTabId; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'account', icon: User },
  { id: 'family', icon: Users },
  { id: 'notifications', icon: Bell },
  { id: 'security', icon: Shield },
  { id: 'application', icon: Globe },
  { id: 'email', icon: Mail },
];

function tabLabel(lang: AppLanguage | undefined, id: SettingsTabId): string {
  switch (id) {
    case 'account':
      return t(lang, 'settings.tab.account');
    case 'family':
      return t(lang, 'settings.tab.family');
    case 'notifications':
      return t(lang, 'settings.tab.notifications');
    case 'security':
      return t(lang, 'settings.tab.security');
    case 'application':
      return t(lang, 'settings.tab.application');
    case 'email':
      return t(lang, 'settings.tab.email');
  }
}

export function SettingsCenterView({
  activeTab,
  onTabChange,
  workspaceCtx,
  user,
  devices,
  guardians,
  emailSettings,
  emailLogs,
  sessions,
  securityLogs,
  isDark,
  onToggleTheme,
  onLogout,
  onNavigate,
}: {
  activeTab: SettingsTabId;
  onTabChange: (tab: SettingsTabId) => void;
  workspaceCtx: WorkspaceActionsContext;
  user: ParentUser;
  devices: ChildDevice[];
  guardians: AuthorizedGuardian[];
  emailSettings: EmailSettings;
  emailLogs: EmailDeliveryLog[];
  sessions: SessionRecord[];
  securityLogs: AuditLogRecord[];
  isDark: boolean;
  onToggleTheme: () => void;
  onLogout: () => void;
  onNavigate: (page: PageId, deviceId?: string) => void;
}) {
  const { pushToast } = useToast();
  const lang = user.languagePreference || 'en';

  // Account state
  const [fullName, setFullName] = useState(user.fullName);
  const [familyName, setFamilyName] = useState(user.familyName);
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [newEmail, setNewEmail] = useState(user.email);

  useEffect(() => {
    setFullName(user.fullName);
    setFamilyName(user.familyName);
    setNewEmail(user.email);
  }, [user.id, user.fullName, user.familyName, user.email]);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingCredentials, setSavingCredentials] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);
  const [deleteAccountPassword, setDeleteAccountPassword] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  // Family state
  const [guardianName, setGuardianName] = useState('');
  const [guardianEmail, setGuardianEmail] = useState('');
  const [guardianRole, setGuardianRole] = useState<'co_parent' | 'guardian'>('co_parent');
  const [guardianPermissions, setGuardianPermissions] = useState<
    'full_control' | 'view_and_limits' | 'alerts_only'
  >('view_and_limits');
  const [addingGuardian, setAddingGuardian] = useState(false);
  const [removeGuardianTarget, setRemoveGuardianTarget] = useState<AuthorizedGuardian | null>(null);
  const [removingGuardian, setRemovingGuardian] = useState(false);

  // Notifications state
  const [pushBusy, setPushBusy] = useState(false);

  // Security state
  const [setupData, setSetupData] = useState<{ secret: string; qrDataUrl: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [disablePassword, setDisablePassword] = useState('');
  const [loading2fa, setLoading2fa] = useState(false);
  const [twoFactorError, setTwoFactorError] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<SessionRecord | null>(null);
  const [revokingSession, setRevokingSession] = useState(false);
  const [auditQuery, setAuditQuery] = useState('');
  const debouncedAuditQuery = useDebouncedValue(auditQuery, 200);
  const [auditPage, setAuditPage] = useState(1);

  // Application modals
  const [legalModal, setLegalModal] = useState<LegalModalKind>(null);

  const filteredLogs = useMemo(() => {
    const q = debouncedAuditQuery.trim().toLowerCase();
    if (!q) return securityLogs;
    return securityLogs.filter(
      (l) =>
        l.action.toLowerCase().includes(q) ||
        (l.actor_email || '').toLowerCase().includes(q) ||
        l.resource_type.toLowerCase().includes(q)
    );
  }, [securityLogs, debouncedAuditQuery]);

  const pageSize = 8;
  const totalAuditPages = Math.max(1, Math.ceil(filteredLogs.length / pageSize));
  const pagedLogs = filteredLogs.slice((auditPage - 1) * pageSize, auditPage * pageSize);

  const loginHistory = useMemo(
    () =>
      securityLogs.filter(
        (l) =>
          l.action.includes('AUTH') ||
          l.action.includes('SESSION') ||
          l.action.includes('2FA') ||
          l.action.includes('CREDENTIALS') ||
          l.action.includes('auth.') ||
          l.action.includes('credentials_updated')
      ),
    [securityLogs]
  );

  const deviceAccessHistory = useMemo(
    () =>
      securityLogs
        .filter(
          (l) =>
            l.resource_type === 'child_device' ||
            l.resource_type === 'pairing' ||
            l.action.toLowerCase().includes('device') ||
            l.action.toLowerCase().includes('pairing')
        )
        .slice(0, 10),
    [securityLogs]
  );

  // Account Handlers
  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await updateProfileAction(workspaceCtx, { fullName, familyName });
      pushToast({ type: 'success', title: 'Account details saved' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Save failed', description: err instanceof Error ? err.message : 'Try again.' });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAvatarSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingAvatar(true);
    try {
      const avatarUrl = await uploadAvatarAction(workspaceCtx, file);
      await updateProfileAction(workspaceCtx, { avatarUrl });
      pushToast({ type: 'success', title: 'Profile photo updated' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Upload failed', description: err instanceof Error ? err.message : 'Try again.' });
    } finally {
      setUploadingAvatar(false);
      if (avatarInputRef.current) avatarInputRef.current.value = '';
    }
  };

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCredentials(true);
    try {
      const res = await updateCredentialsAction(workspaceCtx, {
        currentPassword: currentPassword || undefined,
        newEmail: newEmail.trim() || undefined,
        newPassword: newPassword || undefined,
      });
      setCurrentPassword('');
      setNewPassword('');
      pushToast({ type: 'success', title: 'Security credentials updated', description: res.message });
    } catch (err) {
      pushToast({ type: 'error', title: 'Credentials update failed', description: err instanceof Error ? err.message : 'Try again.' });
    } finally {
      setSavingCredentials(false);
    }
  };

  const handleSendPasswordReset = async () => {
    if (!user.email) return;
    try {
      await sendPasswordResetAction(workspaceCtx, user.email);
      pushToast({ type: 'success', title: 'Password reset link sent', description: `Check ${user.email}.` });
    } catch (err) {
      pushToast({ type: 'error', title: 'Reset failed', description: err instanceof Error ? err.message : 'Try again.' });
    }
  };

  const handleConfirmDeleteAccount = async () => {
    setDeletingAccount(true);
    try {
      await deleteAccountAction(workspaceCtx, { password: deleteAccountPassword || undefined });
      setConfirmDeleteAccount(false);
      pushToast({ type: 'info', title: 'Account deleted permanently' });
      onLogout();
    } catch (err) {
      pushToast({ type: 'error', title: 'Unable to delete account', description: err instanceof Error ? err.message : 'Try again.' });
    } finally {
      setDeletingAccount(false);
    }
  };

  // Family Handlers
  const handleAddGuardian = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddingGuardian(true);
    try {
      await addGuardianAction(workspaceCtx, {
        name: guardianName,
        email: guardianEmail,
        role: guardianRole,
        permissions: guardianPermissions,
      });
      setGuardianName('');
      setGuardianEmail('');
      pushToast({ type: 'success', title: 'Authorized guardian added' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Unable to add guardian', description: err instanceof Error ? err.message : 'Try again.' });
    } finally {
      setAddingGuardian(false);
    }
  };

  const handleConfirmRemoveGuardian = async () => {
    if (!removeGuardianTarget) return;
    setRemovingGuardian(true);
    try {
      await removeGuardianAction(workspaceCtx, removeGuardianTarget.id);
      pushToast({ type: 'info', title: 'Guardian removed' });
      setRemoveGuardianTarget(null);
    } catch (err) {
      pushToast({ type: 'error', title: 'Remove failed', description: err instanceof Error ? err.message : 'Try again.' });
    } finally {
      setRemovingGuardian(false);
    }
  };

  // Notifications Handlers
  const handleToggleWebPush = async () => {
    const nextEnabled = !user.pushNotificationsEnabled;
    setPushBusy(true);
    try {
      if (nextEnabled) {
        const res = await requestWebPushToken();
        await updateProfileAction(workspaceCtx, {
          pushNotificationsEnabled: true,
          ...(res.token ? { fcmToken: res.token } : {}),
        });
        pushToast({
          type: res.token ? 'success' : 'info',
          title: 'Push notifications preference enabled',
          description: res.token ? 'Browser FCM token synchronized.' : res.reason,
        });
      } else {
        await updateProfileAction(workspaceCtx, { pushNotificationsEnabled: false });
        pushToast({ type: 'info', title: 'Push notifications paused' });
      }
    } catch (err) {
      pushToast({ type: 'error', title: 'Update failed', description: err instanceof Error ? err.message : 'Try again.' });
    } finally {
      setPushBusy(false);
    }
  };

  // Security 2FA Handlers
  const handleStart2fa = async () => {
    setTwoFactorError(null);
    setLoading2fa(true);
    try {
      const res = await apiRequest<{ secret: string; qrDataUrl: string }>('/api/security/2fa/setup', {
        method: 'POST',
      });
      setSetupData(res);
    } catch (err) {
      setTwoFactorError(err instanceof Error ? err.message : 'Unable to start 2FA setup');
    } finally {
      setLoading2fa(false);
    }
  };

  const handleEnable2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setTwoFactorError(null);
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
      pushToast({ type: 'success', title: 'Two-factor authentication activated' });
    } catch (err) {
      setTwoFactorError(err instanceof Error ? err.message : 'Invalid verification code');
    } finally {
      setLoading2fa(false);
    }
  };

  const handleDisable2fa = async () => {
    setTwoFactorError(null);
    setLoading2fa(true);
    try {
      if (workspaceCtx.mode === 'firebase') {
        await updateProfileAction(workspaceCtx, { twoFactorEnabled: false });
      } else {
        if (!disablePassword) {
          setTwoFactorError('Enter your password to disable 2FA.');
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
      setTwoFactorError(err instanceof Error ? err.message : 'Unable to disable 2FA');
    } finally {
      setLoading2fa(false);
    }
  };

  const handleConfirmRevokeSession = async () => {
    if (!revokeTarget) return;
    setRevokingSession(true);
    try {
      await revokeSessionAction(workspaceCtx, revokeTarget.id);
      pushToast({ type: 'success', title: 'Session revoked', description: revokeTarget.device_label });
      setRevokeTarget(null);
    } catch (err) {
      pushToast({ type: 'error', title: 'Revoke failed', description: err instanceof Error ? err.message : 'Try again.' });
    } finally {
      setRevokingSession(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t(lang, 'settings.title')}</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
            {t(lang, 'settings.subtitle')}
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs font-mono px-3 py-1.5 rounded-xl bg-neutral-100 dark:bg-[#18181B] border border-neutral-200 dark:border-neutral-800">
          <PaLogoBadge size="sm" />
          <span>PARENTAL ACCESS v1.0.0</span>
        </div>
      </div>

      {/* Horizontal Category Bar (clean mobile scroll + desktop grid) */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onTabChange(tab.id)}
              className={`min-h-[42px] px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors ${
                active
                  ? 'bg-[#111111] dark:bg-[#F97316] text-white shadow-sm'
                  : 'bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-[#F97316]'
              }`}
            >
              <Icon className={`w-4 h-4 ${active ? 'text-[#F97316] dark:text-white' : 'text-[#F97316]'}`} />
              <span>{tabLabel(lang, tab.id)}</span>
            </button>
          );
        })}
      </div>

      {/* ===================================================================== */}
      {/* 1. ACCOUNT SETTINGS                                                   */}
      {/* ===================================================================== */}
      {activeTab === 'account' && (
        <div className="space-y-6 max-w-4xl">
          <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="relative">
                {user.avatarUrl ? (
                  <img
                    src={user.avatarUrl}
                    alt={user.fullName}
                    referrerPolicy="no-referrer"
                    className="w-16 h-16 rounded-2xl object-cover border border-neutral-200 dark:border-neutral-700"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-2xl bg-[#111111] text-white flex items-center justify-center font-bold text-lg border border-[#F97316]/40">
                    {user.fullName.slice(0, 2).toUpperCase() || 'PA'}
                  </div>
                )}
                <button
                  type="button"
                  disabled={uploadingAvatar}
                  onClick={() => avatarInputRef.current?.click()}
                  aria-label="Upload guardian avatar"
                  className="absolute -bottom-1.5 -right-1.5 w-7 h-7 rounded-lg bg-[#F97316] text-white flex items-center justify-center shadow-sm cursor-pointer disabled:opacity-60"
                >
                  <Camera className="w-3.5 h-3.5" />
                </button>
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleAvatarSelected}
                  className="hidden"
                />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-lg font-bold">{user.fullName}</h2>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                      user.emailVerified !== false
                        ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400'
                        : 'bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {user.emailVerified !== false ? 'Verified Account' : 'Verification Pending'}
                  </span>
                </div>
                <p className="text-xs text-neutral-500 mt-0.5">
                  {user.email} · {user.role === 'parent_admin' ? 'Primary Family Administrator' : 'Guardian'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setConfirmSignOut(true)}
              className="min-h-[42px] px-4 rounded-xl border border-neutral-200 dark:border-neutral-800 hover:border-red-500 text-red-600 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out</span>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Profile Form */}
            <form
              onSubmit={handleSaveProfile}
              className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4"
            >
              <h3 className="font-semibold text-base">Parent Profile Information</h3>
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
                    Family Workspace Name
                  </label>
                  <input
                    type="text"
                    required
                    value={familyName}
                    onChange={(e) => setFamilyName(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-sm"
                  />
                </div>
              </div>
              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="min-h-[44px] px-5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {savingProfile ? 'Saving...' : 'Save Profile'}
                </button>
              </div>
            </form>

            {/* Email & Password Form */}
            <form
              onSubmit={handleSaveCredentials}
              className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold text-base">Login Email & Password</h3>
                <button
                  type="button"
                  onClick={handleSendPasswordReset}
                  className="text-xs font-semibold text-[#F97316] hover:underline cursor-pointer"
                >
                  Reset via Email
                </button>
              </div>
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
                    Account Email
                  </label>
                  <input
                    type="email"
                    required
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-sm"
                  />
                </div>
                {workspaceCtx.mode === 'backend' && (
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
                      Current Password (required for edits)
                    </label>
                    <input
                      type="password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder="Current password"
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-sm"
                    />
                  </div>
                )}
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
                    New Password (optional, min 8 characters)
                  </label>
                  <input
                    type="password"
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Leave blank to keep existing password"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-sm"
                  />
                </div>
              </div>
              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={savingCredentials}
                  className="min-h-[44px] px-5 rounded-xl bg-[#111111] dark:bg-white text-white dark:text-[#111111] text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {savingCredentials ? 'Updating...' : 'Update Credentials'}
                </button>
              </div>
            </form>
          </div>

          {/* Danger Zone */}
          <div className="p-6 rounded-2xl bg-red-50/50 dark:bg-red-950/15 border border-red-200 dark:border-red-900/50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h3 className="font-semibold text-sm text-red-700 dark:text-red-400">Delete Family Account</h3>
              <p className="text-xs text-neutral-600 dark:text-neutral-400">
                Permanently remove your guardian profile, paired Android devices, restrictions, and activity history.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setConfirmDeleteAccount(true)}
              className="min-h-[42px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer shrink-0"
            >
              <Trash2 className="w-4 h-4" />
              <span>Delete Account</span>
            </button>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* 2. FAMILY MANAGEMENT                                                  */}
      {/* ===================================================================== */}
      {activeTab === 'family' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-5 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800">
              <p className="text-xs text-neutral-500">Family Workspace</p>
              <p className="text-lg font-bold mt-1">{user.familyName}</p>
            </div>
            <div className="p-5 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800">
              <p className="text-xs text-neutral-500">Authorized Guardians</p>
              <p className="text-2xl font-bold mt-1 tabular-nums">{guardians.length + 1}</p>
            </div>
            <div className="p-5 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800">
              <p className="text-xs text-neutral-500">Supervised Child Devices</p>
              <p className="text-2xl font-bold mt-1 tabular-nums">{devices.length}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
            {/* Add Co-Parent / Guardian */}
            <form
              onSubmit={handleAddGuardian}
              className="lg:col-span-2 p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4 h-fit"
            >
              <div className="flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-[#F97316]" />
                <h2 className="font-semibold text-base">Authorize Parent or Guardian</h2>
              </div>
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
                    Guardian Name
                  </label>
                  <input
                    type="text"
                    required
                    value={guardianName}
                    onChange={(e) => setGuardianName(e.target.value)}
                    placeholder="e.g. Marie Laurent"
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
                    Email Address
                  </label>
                  <input
                    type="email"
                    required
                    value={guardianEmail}
                    onChange={(e) => setGuardianEmail(e.target.value)}
                    placeholder="coparent@family.org"
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-neutral-600 dark:text-neutral-300">Role</label>
                    <select
                      value={guardianRole}
                      onChange={(e) => setGuardianRole(e.target.value as 'co_parent' | 'guardian')}
                      className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-xs font-medium"
                    >
                      <option value="co_parent">Co-Parent</option>
                      <option value="guardian">Trusted Guardian</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
                      Access Scope
                    </label>
                    <select
                      value={guardianPermissions}
                      onChange={(e) =>
                        setGuardianPermissions(
                          e.target.value as 'full_control' | 'view_and_limits' | 'alerts_only'
                        )
                      }
                      className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-xs font-medium"
                    >
                      <option value="full_control">Full Control</option>
                      <option value="view_and_limits">View & Limits</option>
                      <option value="alerts_only">Alerts Only</option>
                    </select>
                  </div>
                </div>
              </div>
              <button
                type="submit"
                disabled={addingGuardian}
                className="w-full min-h-[44px] rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <Plus className="w-4 h-4" />
                <span>{addingGuardian ? 'Authorizing...' : 'Add Authorized Guardian'}</span>
              </button>
            </form>

            {/* Authorized Guardians List + Connected Devices */}
            <div className="lg:col-span-3 space-y-6">
              <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
                <h2 className="font-semibold text-base">Family Administrators & Guardians</h2>
                <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  <div className="py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-[#111111] text-[#F97316] flex items-center justify-center font-bold text-xs shrink-0">
                        <UserCheck className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold truncate">{user.fullName} (You)</p>
                        <p className="text-xs text-neutral-500 truncate">{user.email}</p>
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-md bg-orange-50 dark:bg-orange-950/30 text-[#F97316] text-[11px] font-semibold">
                      Primary Admin
                    </span>
                  </div>

                  {guardians.map((g) => (
                    <div key={g.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold truncate">{g.name}</p>
                        <p className="text-xs text-neutral-500 truncate">
                          {g.email} · {g.role === 'co_parent' ? 'Co-Parent' : 'Guardian'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <select
                          aria-label={`Permissions for ${g.name}`}
                          value={g.permissions}
                          onChange={(e) =>
                            updateGuardianAction(workspaceCtx, {
                              guardianId: g.id,
                              permissions: e.target.value as AuthorizedGuardian['permissions'],
                            })
                              .then(() => pushToast({ type: 'success', title: 'Guardian permissions updated' }))
                              .catch((err) =>
                                pushToast({
                                  type: 'error',
                                  title: 'Update failed',
                                  description: err instanceof Error ? err.message : 'Try again.',
                                })
                              )
                          }
                          className="min-h-[36px] px-2.5 rounded-lg bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-xs"
                        >
                          <option value="full_control">Full Control</option>
                          <option value="view_and_limits">View & Limits</option>
                          <option value="alerts_only">Alerts Only</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => setRemoveGuardianTarget(g)}
                          aria-label={`Remove ${g.name}`}
                          className="min-h-[36px] min-w-[36px] rounded-lg border border-neutral-200 dark:border-neutral-800 text-neutral-400 hover:text-red-600 flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="font-semibold text-base">Connected Child Devices</h2>
                    <p className="text-xs text-neutral-500">Manage paired phones or generate a new QR link</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('pairing')}
                    className="min-h-[38px] px-3.5 rounded-xl bg-[#F97316] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Pair Device</span>
                  </button>
                </div>

                {devices.length === 0 ? (
                  <p className="text-xs text-neutral-500">No child devices connected yet.</p>
                ) : (
                  <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
                    {devices.map((d) => (
                      <div key={d.id} className="py-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <Smartphone className="w-4 h-4 text-[#F97316] shrink-0" />
                          <div className="min-w-0">
                            <p className="text-sm font-semibold truncate">{d.device_name}</p>
                            <p className="text-xs text-neutral-500 truncate">
                              {d.child_name} · {d.online_status === 'online' ? 'Online' : 'Offline'} · Battery {d.battery_level}%
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onNavigate('device-details', d.id)}
                          className="min-h-[36px] px-3 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs font-semibold hover:border-[#F97316] cursor-pointer"
                        >
                          Manage
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Device Access History */}
              <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="font-semibold text-base">Device Access & Enrollment History</h2>
                    <p className="text-xs text-neutral-500">Recent pairing approvals, device authorizations, and sync access</p>
                  </div>
                  <Clock className="w-4 h-4 text-[#F97316]" />
                </div>
                {deviceAccessHistory.length === 0 ? (
                  <p className="text-xs text-neutral-500">No device access events recorded yet.</p>
                ) : (
                  <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
                    {deviceAccessHistory.map((evt) => (
                      <div key={evt.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <p className="font-mono font-semibold truncate">{evt.action}</p>
                          <p className="text-neutral-500 truncate">{evt.actor_email || 'device_agent'}</p>
                        </div>
                        <span className="font-mono text-neutral-400 shrink-0">{formatRelativeTime(evt.created_at)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* 3. NOTIFICATION PREFERENCES                                           */}
      {/* ===================================================================== */}
      {activeTab === 'notifications' && (
        <div className="space-y-6 max-w-4xl">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <BellRing className="w-5 h-5 text-[#F97316]" />
                  <div>
                    <h2 className="font-semibold text-base">Push Notifications (FCM)</h2>
                    <p className="text-xs text-neutral-500">Real-time browser & mobile alerts</p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={pushBusy}
                  onClick={handleToggleWebPush}
                  className={`min-h-[38px] px-4 rounded-xl text-xs font-semibold cursor-pointer ${
                    user.pushNotificationsEnabled
                      ? 'bg-[#F97316] text-white'
                      : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300'
                  }`}
                >
                  {user.pushNotificationsEnabled ? 'Enabled' : 'Disabled'}
                </button>
              </div>
              <p className="text-xs text-neutral-500 leading-relaxed">
                Receive instant Cloud Messaging alerts when a child requests pairing, exceeds daily limits, or disconnects from live protection.
              </p>
            </div>

            <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Volume2 className="w-5 h-5 text-[#F97316]" />
                  <div>
                    <h2 className="font-semibold text-base">Alert Sound & Chime</h2>
                    <p className="text-xs text-neutral-500">Audible chime on incoming priority alerts</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    updateProfileAction(workspaceCtx, { soundEnabled: !user.soundEnabled })
                      .then(() =>
                        pushToast({
                          type: 'info',
                          title: user.soundEnabled ? 'Alert chime muted' : 'Alert chime enabled',
                        })
                      )
                      .catch(() => {})
                  }
                  className={`min-h-[38px] px-4 rounded-xl text-xs font-semibold cursor-pointer ${
                    user.soundEnabled
                      ? 'bg-[#F97316] text-white'
                      : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300'
                  }`}
                >
                  {user.soundEnabled ? 'Sound ON' : 'Muted'}
                </button>
              </div>
              <button
                type="button"
                onClick={() => playAlertChime(true)}
                className="min-h-[40px] px-4 rounded-xl border border-neutral-200 dark:border-neutral-800 hover:border-[#F97316] text-xs font-semibold cursor-pointer"
              >
                Test Alert Chime
              </button>
            </div>
          </div>

          <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="font-semibold text-base">Email Notification Channel</h2>
              <p className="text-xs text-neutral-500">
                Recipient: <span className="font-mono">{emailSettings.notificationEmail || user.email}</span> · Cadence:{' '}
                <span className="font-semibold">{emailSettings.digestMode.replace('_', ' ')}</span>
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() =>
                  updateEmailSettingsAction(workspaceCtx, { enabled: !emailSettings.enabled })
                    .then(() => pushToast({ type: 'info', title: 'Master email preference updated' }))
                    .catch(() => {})
                }
                className={`min-h-[40px] px-4 rounded-xl text-xs font-semibold cursor-pointer ${
                  emailSettings.enabled
                    ? 'bg-emerald-600 text-white'
                    : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300'
                }`}
              >
                {emailSettings.enabled ? 'Email Alerts ON' : 'Email Alerts PAUSED'}
              </button>
              <button
                type="button"
                onClick={() => onTabChange('email')}
                className="min-h-[40px] px-4 rounded-xl bg-[#111111] dark:bg-white text-white dark:text-[#111111] text-xs font-semibold cursor-pointer"
              >
                Configure Gmail & Categories
              </button>
            </div>
          </div>

          <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
            <div>
              <h2 className="font-semibold text-base">Alert Category Preferences</h2>
              <p className="text-xs text-neutral-500">Control real-time email & console alert triggers across your family devices</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {(
                [
                  ['notifyDeviceConnected', 'Device Connection Alerts', emailSettings.notifyDeviceConnected],
                  ['notifyDeviceDisconnected', 'Disconnection Alerts', emailSettings.notifyDeviceDisconnected],
                  ['notifyScreenTimeLimit', 'Screen-Time Limit Alerts', emailSettings.notifyScreenTimeLimit],
                  ['notifySecurityAlert', 'Security Alerts', emailSettings.notifySecurityAlert],
                  ['notifyPairingRequested', 'Pairing Notifications', emailSettings.notifyPairingRequested],
                  ['notifyParentalAlert', 'Parental Control Alerts', emailSettings.notifyParentalAlert],
                ] as const
              ).map(([field, label, active]) => (
                <button
                  key={field}
                  type="button"
                  onClick={() =>
                    updateEmailSettingsAction(workspaceCtx, { [field]: !active })
                      .then(() => pushToast({ type: 'success', title: `${label} ${!active ? 'enabled' : 'paused'}` }))
                      .catch(() => {})
                  }
                  className={`min-h-[46px] px-4 rounded-xl border text-left flex items-center justify-between gap-2 text-xs font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'bg-orange-50/70 dark:bg-orange-950/20 border-[#F97316]/50 text-neutral-900 dark:text-white'
                      : 'bg-neutral-50 dark:bg-[#111111] border-neutral-200 dark:border-neutral-800 text-neutral-500'
                  }`}
                >
                  <span className="truncate">{label}</span>
                  <span className={`shrink-0 ${active ? 'text-[#F97316]' : 'text-neutral-400'}`}>
                    {active ? 'ON' : 'OFF'}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* 4. SECURITY & PRIVACY                                                 */}
      {/* ===================================================================== */}
      {activeTab === 'security' && (
        <div className="space-y-6">
          {twoFactorError && (
            <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
              {twoFactorError}
            </div>
          )}

          {/* App Check & Privacy Controls */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <ShieldCheck className="w-5 h-5 text-[#F97316]" />
                  <h2 className="font-semibold text-base">Firebase App Check & Rules</h2>
                </div>
                <span className={`text-xs font-semibold ${appCheckStatus.active ? 'text-emerald-600' : 'text-amber-600'}`}>
                  {appCheckStatus.active ? `Active (${appCheckStatus.mode})` : 'Pending Console Key'}
                </span>
              </div>
              <p className="text-xs text-neutral-500">
                Project <span className="font-mono">{FIREBASE_META.projectId}</span> · Database{' '}
                <span className="font-mono">{FIREBASE_META.firestoreDatabaseId}</span>
              </p>
              <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
                    Telemetry Retention Window
                  </label>
                  <select
                    value={user.privacyRetentionDays ?? 90}
                    onChange={(e) =>
                      updateProfileAction(workspaceCtx, { privacyRetentionDays: Number(e.target.value) })
                        .then(() => pushToast({ type: 'success', title: 'Retention policy updated' }))
                        .catch(() => {})
                    }
                    className="w-full min-h-[40px] px-3 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-xs"
                  >
                    <option value={7}>7 Days</option>
                    <option value={30}>30 Days</option>
                    <option value={90}>90 Days (Recommended)</option>
                    <option value={180}>180 Days</option>
                    <option value={365}>365 Days</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
                    Location Check-In Consent
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      updateProfileAction(workspaceCtx, {
                        locationCheckInEnabled: !user.locationCheckInEnabled,
                      })
                        .then(() => pushToast({ type: 'info', title: 'Location check-in consent updated' }))
                        .catch(() => {})
                    }
                    className={`w-full min-h-[40px] px-3 rounded-xl text-xs font-semibold cursor-pointer ${
                      user.locationCheckInEnabled
                        ? 'bg-[#F97316] text-white'
                        : 'bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300'
                    }`}
                  >
                    {user.locationCheckInEnabled ? 'Location Check-Ins: ON' : 'Location Check-Ins: OFF'}
                  </button>
                </div>
              </div>
            </div>

            {/* Two-Factor Authentication */}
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
                    Require an authenticator code when signing in or modifying security rules.
                  </p>
                  <button
                    type="button"
                    disabled={loading2fa}
                    onClick={handleStart2fa}
                    className="min-h-[44px] px-4 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {loading2fa ? 'Generating QR...' : 'Enable Two-Factor Authentication'}
                  </button>
                </div>
              )}

              {setupData && (
                <form onSubmit={handleEnable2fa} className="space-y-3 pt-2 border-t border-neutral-100 dark:border-neutral-800">
                  <div className="flex items-center gap-4">
                    <img src={setupData.qrDataUrl} alt="TOTP QR" className="w-28 h-28 rounded-xl bg-white p-1.5 border border-neutral-200" />
                    <p className="font-mono text-xs bg-neutral-100 dark:bg-neutral-900 p-2 rounded-lg break-all select-all">
                      {setupData.secret}
                    </p>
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
                      className="flex-1 min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 font-mono text-sm"
                    />
                    <button
                      type="submit"
                      disabled={loading2fa}
                      className="min-h-[42px] px-4 rounded-xl bg-[#F97316] text-white text-xs font-semibold cursor-pointer"
                    >
                      Verify
                    </button>
                  </div>
                </form>
              )}

              {user.twoFactorEnabled && (
                <div className="space-y-3 pt-2 border-t border-neutral-100 dark:border-neutral-800">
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
                    className="min-h-[42px] px-4 rounded-xl border border-red-200 dark:border-red-900 text-red-600 text-xs font-semibold cursor-pointer"
                  >
                    Disable 2FA
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Active Sessions & Login History */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
              <h2 className="font-semibold text-base">Active Sessions & Devices</h2>
              {sessions.length === 0 ? (
                <p className="text-xs text-neutral-500">No active sessions recorded.</p>
              ) : (
                <div className="divide-y divide-neutral-100 dark:divide-neutral-800 max-h-64 overflow-y-auto">
                  {sessions.map((s) => (
                    <div key={s.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold truncate">
                          {s.device_label} {s.isCurrent ? '(Current)' : ''}
                        </p>
                        <p className="text-xs text-neutral-500 font-mono">
                          {s.session_type} · {formatRelativeTime(s.last_active_at)}
                        </p>
                      </div>
                      {s.revoked_at ? (
                        <span className="text-xs text-neutral-400">Revoked</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setRevokeTarget(s)}
                          className="min-h-[36px] px-3 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs font-semibold text-red-600 cursor-pointer"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
              <h2 className="font-semibold text-base">Recent Login & Credential Events</h2>
              {loginHistory.length === 0 ? (
                <p className="text-xs text-neutral-500">No recent credential events logged.</p>
              ) : (
                <div className="divide-y divide-neutral-100 dark:divide-neutral-800 max-h-64 overflow-y-auto">
                  {loginHistory.slice(0, 12).map((evt) => (
                    <div key={evt.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="font-mono font-semibold truncate">{evt.action}</p>
                        <p className="text-neutral-500 truncate">{evt.actor_email || 'system'}</p>
                      </div>
                      <span className="font-mono text-neutral-400 shrink-0">
                        {formatRelativeTime(evt.created_at)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Searchable Audit Log Table */}
          <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-semibold text-base">Security Audit Log</h2>
                <p className="text-xs text-neutral-500">{filteredLogs.length} matching security events</p>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={auditQuery}
                  onChange={(e) => {
                    setAuditQuery(e.target.value);
                    setAuditPage(1);
                  }}
                  placeholder="Filter actions or actors..."
                  className="w-full min-h-[38px] pl-9 pr-3 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-xs"
                />
              </div>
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
                  {pagedLogs.map((log) => (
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

            {totalAuditPages > 1 && (
              <div className="flex items-center justify-between pt-2 text-xs text-neutral-500">
                <span>
                  Page {auditPage} of {totalAuditPages}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={auditPage <= 1}
                    onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 disabled:opacity-40 cursor-pointer"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={auditPage >= totalAuditPages}
                    onClick={() => setAuditPage((p) => Math.min(totalAuditPages, p + 1))}
                    className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* 5. APPLICATION SETTINGS                                               */}
      {/* ===================================================================== */}
      {activeTab === 'application' && (
        <div className="space-y-6 max-w-4xl">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Appearance */}
            <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
              <div className="flex items-center gap-2.5">
                {isDark ? <Moon className="w-5 h-5 text-[#F97316]" /> : <Sun className="w-5 h-5 text-[#F97316]" />}
                <div>
                  <h2 className="font-semibold text-base">Theme & Display Mode</h2>
                  <p className="text-xs text-neutral-500">High-contrast White or Deep Black #111111</p>
                </div>
              </div>
              <button
                type="button"
                onClick={onToggleTheme}
                className="w-full min-h-[44px] px-4 rounded-xl bg-[#111111] dark:bg-white text-white dark:text-[#111111] text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {isDark ? <Sun className="w-4 h-4 text-[#F97316]" /> : <Moon className="w-4 h-4 text-[#F97316]" />}
                <span>{isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}</span>
              </button>
            </div>

            {/* Language */}
            <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
              <div className="flex items-center gap-2.5">
                <Globe className="w-5 h-5 text-[#F97316]" />
                <div>
                  <h2 className="font-semibold text-base">Interface Language</h2>
                  <p className="text-xs text-neutral-500">Instant translation across navigation & overview</p>
                </div>
              </div>
              <select
                aria-label="Interface Language"
                value={lang}
                onChange={(e) =>
                  updateProfileAction(workspaceCtx, { languagePreference: e.target.value as AppLanguage })
                    .then(() => pushToast({ type: 'success', title: 'Language updated' }))
                    .catch((err) =>
                      pushToast({
                        type: 'error',
                        title: 'Update failed',
                        description: err instanceof Error ? err.message : 'Try again.',
                      })
                    )
                }
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-sm font-medium"
              >
                <option value="en">English (United States)</option>
                <option value="fr">Français (France)</option>
                <option value="ht">Kreyòl Ayisyen (Haiti)</option>
              </select>
            </div>

            {/* Auto Sync */}
            <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <RefreshCw className="w-5 h-5 text-[#F97316]" />
                  <div>
                    <h2 className="font-semibold text-base">Automatic Telemetry Sync</h2>
                    <p className="text-xs text-neutral-500">Periodic device heartbeat reconciliation</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    updateProfileAction(workspaceCtx, { autoSyncEnabled: !(user.autoSyncEnabled ?? true) })
                      .then(() => pushToast({ type: 'info', title: 'Auto-sync preference updated' }))
                      .catch(() => {})
                  }
                  className={`min-h-[38px] px-4 rounded-xl text-xs font-semibold cursor-pointer ${
                    user.autoSyncEnabled ?? true
                      ? 'bg-[#F97316] text-white'
                      : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300'
                  }`}
                >
                  {user.autoSyncEnabled ?? true ? 'Auto-Sync ON' : 'Paused'}
                </button>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
                  Heartbeat Refresh Interval
                </label>
                <select
                  value={user.syncIntervalSeconds ?? 30}
                  onChange={(e) =>
                    updateProfileAction(workspaceCtx, { syncIntervalSeconds: Number(e.target.value) })
                      .then(() => pushToast({ type: 'success', title: 'Sync interval updated' }))
                      .catch(() => {})
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-xs"
                >
                  <option value={15}>Every 15 seconds</option>
                  <option value={30}>Every 30 seconds (Balanced)</option>
                  <option value={60}>Every 60 seconds (Battery Saver)</option>
                </select>
              </div>
            </div>

            {/* App Info & Support */}
            <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
              <div className="flex items-center gap-3">
                <PaLogoBadge size="md" />
                <div>
                  <h2 className="font-semibold text-base">PARENTAL ACCESS</h2>
                  <p className="text-xs text-neutral-500 font-mono">Version 1.0.0 · com.parentalcontrol.app</p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setLegalModal('about')}
                  className="min-h-[40px] px-3 rounded-xl border border-neutral-200 dark:border-neutral-800 hover:border-[#F97316] text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#F97316]" />
                  <span>About App</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLegalModal('help')}
                  className="min-h-[40px] px-3 rounded-xl border border-neutral-200 dark:border-neutral-800 hover:border-[#F97316] text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <HelpCircle className="w-3.5 h-3.5 text-[#F97316]" />
                  <span>Help & Support</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLegalModal('privacy')}
                  className="min-h-[40px] px-3 rounded-xl border border-neutral-200 dark:border-neutral-800 hover:border-[#F97316] text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5 text-[#F97316]" />
                  <span>Privacy Policy</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLegalModal('terms')}
                  className="min-h-[40px] px-3 rounded-xl border border-neutral-200 dark:border-neutral-800 hover:border-[#F97316] text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-[#F97316]" />
                  <span>Terms of Service</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* 6. EMAIL & GMAIL SETTINGS                                             */}
      {/* ===================================================================== */}
      {activeTab === 'email' && (
        <EmailSettingsView
          workspaceCtx={workspaceCtx}
          user={user}
          settings={emailSettings}
          logs={emailLogs}
        />
      )}

      {/* Dialogs */}
      <ConfirmDialog
        open={confirmSignOut}
        title="Sign Out of PARENTAL ACCESS?"
        description="You will be signed out of your guardian session on this browser."
        confirmLabel="Sign Out"
        destructive
        onCancel={() => setConfirmSignOut(false)}
        onConfirm={() => {
          setConfirmSignOut(false);
          onLogout();
        }}
      />

      {confirmDeleteAccount && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#141417] border border-red-200 dark:border-red-900 p-6 space-y-4 shadow-2xl">
            <h2 className="text-lg font-bold text-red-600">Delete Account Permanently?</h2>
            <p className="text-xs text-neutral-500 leading-relaxed">
              This action permanently deletes your PARENTAL ACCESS account, paired child devices, app limits, and security logs.
            </p>
            {workspaceCtx.mode === 'backend' && (
              <input
                type="password"
                value={deleteAccountPassword}
                onChange={(e) => setDeleteAccountPassword(e.target.value)}
                placeholder="Confirm account password"
                className="w-full min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-sm"
              />
            )}
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={deletingAccount}
                onClick={() => setConfirmDeleteAccount(false)}
                className="min-h-[42px] px-4 rounded-xl border border-neutral-200 dark:border-neutral-800 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingAccount}
                onClick={handleConfirmDeleteAccount}
                className="min-h-[42px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {deletingAccount ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(removeGuardianTarget)}
        title="Remove Authorized Guardian?"
        description={
          removeGuardianTarget
            ? `Revoke guardian console access for ${removeGuardianTarget.name} (${removeGuardianTarget.email})?`
            : ''
        }
        confirmLabel="Remove Guardian"
        destructive
        loading={removingGuardian}
        onCancel={() => setRemoveGuardianTarget(null)}
        onConfirm={handleConfirmRemoveGuardian}
      />

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        title="Revoke Active Session?"
        description={revokeTarget ? `Revoke session for "${revokeTarget.device_label}"?` : ''}
        confirmLabel="Revoke Session"
        destructive
        loading={revokingSession}
        onCancel={() => setRevokeTarget(null)}
        onConfirm={handleConfirmRevokeSession}
      />

      <LegalAndHelpModal kind={legalModal} onClose={() => setLegalModal(null)} />
    </div>
  );
}
