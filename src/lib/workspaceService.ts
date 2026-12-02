import {
  deleteUser,
  sendPasswordResetEmail,
  updatePassword,
  verifyBeforeUpdateEmail,
} from 'firebase/auth';
import { apiRequest } from './api';
import { auth, connectGmailOAuth, getGmailAccessToken } from './firebase';
import {
  approvePairingAtomic,
  createGuardianDoc,
  createPairingRequestDoc,
  createScreenShareSessionDoc,
  deleteAppRestrictionDoc,
  deleteChildDeviceCascade,
  deleteGuardianDoc,
  deleteNotificationDoc,
  deleteParentWorkspaceCascade,
  makeSafeDocId,
  markAllNotificationsReadDoc,
  markNotificationReadDoc,
  reconcilePendingPairingsInFirestore,
  refreshDeviceStatusDoc,
  rejectPairingInFirestore,
  revokeDeviceSessionDoc,
  saveScreenTimeRuleDoc,
  updateChildDeviceDetails,
  updateEmailSettingsDoc,
  updateGuardianDoc,
  updateParentProfile,
  updateScreenShareSessionDoc,
  uploadProfileAvatar,
  upsertAppRestrictionDoc,
  WorkspaceSnapshot,
} from './firestoreService';
import {
  AppLanguage,
  AuthorizedGuardian,
  ChildDevice,
  EmailDeliveryLog,
  EmailSettings,
  GeneratedPairing,
  PairingRequest,
  ScreenShareSession,
} from '../types';

export type WorkspaceMode = 'firebase' | 'backend';

export interface WorkspaceActionsContext {
  mode: WorkspaceMode;
  parentId: string;
  actorEmail?: string | null;
  onRefreshBackend?: () => Promise<void>;
}

function gmailHeaders(): Record<string, string> | undefined {
  const token = getGmailAccessToken();
  return token ? { 'X-Gmail-Access-Token': token } : undefined;
}

export async function fetchBackendWorkspaceSnapshot(): Promise<WorkspaceSnapshot> {
  const data = await apiRequest<{
    userProfile: WorkspaceSnapshot['userProfile'];
    devices: ChildDevice[];
    pairingRequests: PairingRequest[];
    appUsage: WorkspaceSnapshot['appUsage'];
    restrictions: WorkspaceSnapshot['restrictions'];
    weeklyTotals: WorkspaceSnapshot['weeklyTotals'];
    notifications: WorkspaceSnapshot['notifications'];
    sessions: WorkspaceSnapshot['sessions'];
    screenSharingSessions: ScreenShareSession[];
    securityLogs: WorkspaceSnapshot['securityLogs'];
    emailSettings?: EmailSettings | null;
    emailLogs?: EmailDeliveryLog[];
    guardians?: AuthorizedGuardian[];
  }>('/api/workspace/snapshot');

  const rulesByDevice: WorkspaceSnapshot['rulesByDevice'] = {};
  for (const d of data.devices) {
    rulesByDevice[d.id] = {
      id: d.id,
      deviceId: d.id,
      dailyLimitMinutes: d.daily_limit_minutes ?? 120,
      usedTodayMinutes: d.used_today_minutes ?? 0,
      bedtimeEnabled: Boolean(d.bedtime_enabled ?? 1),
      bedtimeStart: d.bedtime_start || '21:00',
      bedtimeEnd: d.bedtime_end || '07:00',
      schoolTimeEnabled: Boolean(d.school_time_enabled ?? 1),
      schoolTimeStart: d.school_time_start || '08:30',
      schoolTimeEnd: d.school_time_end || '15:00',
      breakReminderMinutes: d.break_reminder_minutes ?? 45,
      isDeviceLocked: Boolean(d.is_device_locked),
    };
  }

  return {
    userProfile: data.userProfile,
    devices: data.devices,
    rulesByDevice,
    pairingRequests: data.pairingRequests,
    sessions: data.sessions,
    weeklyTotals: data.weeklyTotals,
    weeklyByDevice: {},
    appUsage: data.appUsage,
    restrictions: data.restrictions,
    notifications: data.notifications,
    screenSharingSessions: data.screenSharingSessions,
    securityLogs: data.securityLogs,
    emailSettings: data.emailSettings ?? null,
    emailLogs: data.emailLogs ?? [],
    guardians: data.guardians ?? [],
  };
}

export async function refreshDevicesAction(
  ctx: WorkspaceActionsContext,
  devices: ChildDevice[]
): Promise<{ pingedCount: number; offlineCount: number }> {
  let pingedCount = 0;
  let offlineCount = 0;

  if (ctx.mode === 'firebase') {
    await reconcilePendingPairingsInFirestore(ctx.parentId);
    await Promise.all(
      devices.map(async (d) => {
        try {
          const res = await apiRequest<{ onlineConnected?: boolean; socket_connected?: boolean }>(
            `/api/devices/${d.id}/refresh`,
            { method: 'POST' }
          );
          if (res.onlineConnected || res.socket_connected) {
            pingedCount += 1;
          } else {
            offlineCount += 1;
            if (d.online_status !== 'offline') {
              await refreshDeviceStatusDoc({
                deviceId: d.id,
                parentId: ctx.parentId,
                actorEmail: ctx.actorEmail,
                onlineStatus: 'offline',
                internetConnected: false,
              }).catch(() => {});
            }
          }
          return res;
        } catch {
          offlineCount += 1;
          return { onlineConnected: false };
        }
      })
    );
  } else {
    const results = await Promise.all(
      devices.map((d) =>
        apiRequest<{ onlineConnected?: boolean; socket_connected?: boolean }>(`/api/devices/${d.id}/refresh`, {
          method: 'POST',
        })
      )
    );
    for (const r of results) {
      if (r.onlineConnected || r.socket_connected) pingedCount += 1;
      else offlineCount += 1;
    }
    await ctx.onRefreshBackend?.();
  }

  return { pingedCount, offlineCount };
}

export async function generatePairingAction(
  ctx: WorkspaceActionsContext,
  params: { childName?: string; familyName?: string }
): Promise<GeneratedPairing> {
  const clientRequestId = makeSafeDocId(`pair_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  const res = await apiRequest<{ request: GeneratedPairing & { expiresAtMs?: number } }>('/api/pairing/requests', {
    method: 'POST',
    body: {
      childName: params.childName?.trim() || undefined,
      clientRequestId: ctx.mode === 'firebase' ? clientRequestId : undefined,
      familyName: params.familyName,
    },
  });

  if (ctx.mode === 'firebase') {
    await createPairingRequestDoc({
      id: res.request.id,
      parentId: ctx.parentId,
      actorEmail: ctx.actorEmail,
      oneTimeCode: res.request.oneTimeCode,
      pairingToken: res.request.pairingToken,
      pairingUrl: res.request.pairingUrl,
      suggestedChildName: res.request.suggestedChildName,
      expiresAtMs: res.request.expiresAtMs || Date.now() + 10 * 60_000,
    });
  } else {
    await ctx.onRefreshBackend?.();
  }

  return res.request;
}

export async function decidePairingAction(
  ctx: WorkspaceActionsContext,
  req: PairingRequest,
  decision: 'approve' | 'reject'
): Promise<{ resolvedDevice: string }> {
  const resolvedChild = req.suggested_child_name || 'Child';
  const resolvedDevice = req.claimed_device_name || `${resolvedChild}'s Android`;

  if (ctx.mode === 'firebase') {
    if (decision === 'reject') {
      await rejectPairingInFirestore({
        requestId: req.id,
        parentId: ctx.parentId,
        actorEmail: ctx.actorEmail,
      });
      try {
        await apiRequest(`/api/pairing/requests/${req.id}/authorize`, {
          method: 'POST',
          headers: gmailHeaders(),
          body: { decision: 'reject' },
        });
      } catch {
        // best-effort bridge sync
      }
    } else {
      const clientDeviceId = makeSafeDocId(`dev_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
      await approvePairingAtomic({
        requestId: req.id,
        parentId: ctx.parentId,
        actorEmail: ctx.actorEmail,
        deviceId: clientDeviceId,
        deviceName: resolvedDevice,
        childName: resolvedChild,
        deviceModel: req.claimed_device_model || 'Android Smartphone',
        androidVersion: req.claimed_android_version || 'Android 14',
      });
      try {
        await apiRequest(`/api/pairing/requests/${req.id}/authorize`, {
          method: 'POST',
          headers: gmailHeaders(),
          body: { decision: 'approve', childName: resolvedChild, clientDeviceId },
        });
      } catch {
        // best-effort bridge sync
      }
    }
  } else {
    await apiRequest(`/api/pairing/requests/${req.id}/authorize`, {
      method: 'POST',
      headers: gmailHeaders(),
      body: { decision, childName: resolvedChild },
    });
    await ctx.onRefreshBackend?.();
  }

  return { resolvedDevice };
}

export async function updateDeviceDetailsAction(
  ctx: WorkspaceActionsContext,
  params: { deviceId: string; deviceName?: string; childName?: string; ageRatingLimit?: number }
): Promise<void> {
  if (ctx.mode === 'firebase') {
    await updateChildDeviceDetails({
      deviceId: params.deviceId,
      parentId: ctx.parentId,
      actorEmail: ctx.actorEmail,
      deviceName: params.deviceName,
      childName: params.childName,
      ageRatingLimit: params.ageRatingLimit,
    });
  } else {
    await apiRequest(`/api/devices/${params.deviceId}`, {
      method: 'PATCH',
      body: {
        deviceName: params.deviceName,
        childName: params.childName,
        ageRatingLimit: params.ageRatingLimit,
      },
    });
    await ctx.onRefreshBackend?.();
  }
}

export async function deleteDeviceAction(
  ctx: WorkspaceActionsContext,
  deviceId: string
): Promise<void> {
  if (ctx.mode === 'firebase') {
    await deleteChildDeviceCascade({
      deviceId,
      parentId: ctx.parentId,
      actorEmail: ctx.actorEmail,
    });
    try {
      await apiRequest(`/api/devices/${deviceId}`, { method: 'DELETE' });
    } catch {
      // best-effort bridge cleanup
    }
  } else {
    await apiRequest(`/api/devices/${deviceId}`, { method: 'DELETE' });
    await ctx.onRefreshBackend?.();
  }
}

export async function upsertRestrictionAction(
  ctx: WorkspaceActionsContext,
  params: {
    deviceId: string;
    packageName: string;
    appName: string;
    status: 'allowed' | 'blocked' | 'limited';
    dailyLimitMinutes?: number | null;
    ageRating?: number;
  }
): Promise<void> {
  if (ctx.mode === 'firebase') {
    await upsertAppRestrictionDoc({
      parentId: ctx.parentId,
      actorEmail: ctx.actorEmail,
      deviceId: params.deviceId,
      packageName: params.packageName,
      appName: params.appName,
      status: params.status,
      dailyLimitMinutes: params.dailyLimitMinutes,
      ageRating: params.ageRating,
    });
  } else {
    await apiRequest(`/api/devices/${params.deviceId}/restrictions`, {
      method: 'PUT',
      headers: gmailHeaders(),
      body: {
        packageName: params.packageName,
        appName: params.appName,
        status: params.status,
        dailyLimitMinutes: params.dailyLimitMinutes ?? null,
        ageRating: params.ageRating ?? 12,
      },
    });
    await ctx.onRefreshBackend?.();
  }
}

export async function deleteRestrictionAction(
  ctx: WorkspaceActionsContext,
  params: { deviceId: string; restrictionId: string }
): Promise<void> {
  if (ctx.mode === 'firebase') {
    await deleteAppRestrictionDoc({
      parentId: ctx.parentId,
      restrictionId: params.restrictionId,
      actorEmail: ctx.actorEmail,
    });
  } else {
    await apiRequest(`/api/devices/${params.deviceId}/restrictions/${params.restrictionId}`, {
      method: 'DELETE',
    });
    await ctx.onRefreshBackend?.();
  }
}

export async function saveScreenTimeAction(
  ctx: WorkspaceActionsContext,
  params: {
    deviceId: string;
    dailyLimitMinutes: number;
    usedTodayMinutes?: number;
    bedtimeEnabled: boolean;
    bedtimeStart: string;
    bedtimeEnd: string;
    schoolTimeEnabled: boolean;
    schoolTimeStart: string;
    schoolTimeEnd: string;
    breakReminderMinutes: number;
    isDeviceLocked: boolean;
  }
): Promise<void> {
  if (ctx.mode === 'firebase') {
    await saveScreenTimeRuleDoc({
      parentId: ctx.parentId,
      actorEmail: ctx.actorEmail,
      ...params,
    });
    try {
      await apiRequest(`/api/devices/${params.deviceId}/screen-time`, {
        method: 'PUT',
        headers: gmailHeaders(),
        body: params,
      });
    } catch {
      // best-effort WS forward
    }
  } else {
    await apiRequest(`/api/devices/${params.deviceId}/screen-time`, {
      method: 'PUT',
      headers: gmailHeaders(),
      body: params,
    });
    await ctx.onRefreshBackend?.();
  }
}

export async function markNotificationReadAction(
  ctx: WorkspaceActionsContext,
  id: string
): Promise<void> {
  if (ctx.mode === 'firebase') {
    await markNotificationReadDoc(id);
  } else {
    await apiRequest(`/api/notifications/${id}/read`, { method: 'PATCH' });
    await ctx.onRefreshBackend?.();
  }
}

export async function markAllNotificationsReadAction(
  ctx: WorkspaceActionsContext,
  unreadIds: string[]
): Promise<void> {
  if (ctx.mode === 'firebase') {
    await markAllNotificationsReadDoc(unreadIds);
  } else {
    await apiRequest('/api/notifications/read-all', { method: 'POST' });
    await ctx.onRefreshBackend?.();
  }
}

export async function deleteNotificationAction(
  ctx: WorkspaceActionsContext,
  id: string
): Promise<void> {
  if (ctx.mode === 'firebase') {
    await deleteNotificationDoc(id);
  } else {
    await apiRequest(`/api/notifications/${id}`, { method: 'DELETE' });
    await ctx.onRefreshBackend?.();
  }
}

export async function revokeSessionAction(
  ctx: WorkspaceActionsContext,
  sessionId: string
): Promise<void> {
  if (ctx.mode === 'firebase') {
    await revokeDeviceSessionDoc({
      sessionId,
      parentId: ctx.parentId,
      actorEmail: ctx.actorEmail,
    });
  } else {
    await apiRequest(`/api/security/sessions/${sessionId}`, {
      method: 'DELETE',
      headers: gmailHeaders(),
    });
    await ctx.onRefreshBackend?.();
  }
}

export async function updateProfileAction(
  ctx: WorkspaceActionsContext,
  params: {
    fullName?: string;
    familyName?: string;
    avatarUrl?: string;
    themePreference?: 'light' | 'dark' | 'system';
    fcmToken?: string;
    twoFactorEnabled?: boolean;
    languagePreference?: AppLanguage;
    soundEnabled?: boolean;
    autoSyncEnabled?: boolean;
    syncIntervalSeconds?: number;
    pushNotificationsEnabled?: boolean;
    privacyRetentionDays?: number;
    locationCheckInEnabled?: boolean;
  }
): Promise<void> {
  if (ctx.mode === 'firebase') {
    await updateParentProfile({
      parentId: ctx.parentId,
      actorEmail: ctx.actorEmail,
      ...params,
    });
  } else {
    await apiRequest('/api/profile', {
      method: 'PATCH',
      body: params,
    });
    await ctx.onRefreshBackend?.();
  }
}

export async function updateCredentialsAction(
  ctx: WorkspaceActionsContext,
  params: {
    currentPassword?: string;
    newEmail?: string;
    newPassword?: string;
  }
): Promise<{ message: string }> {
  if (ctx.mode === 'firebase') {
    const fbUser = auth.currentUser;
    if (!fbUser) throw new Error('Firebase session expired. Sign in again.');
    const messages: string[] = [];
    try {
      if (params.newEmail && params.newEmail.trim().toLowerCase() !== (fbUser.email || '').toLowerCase()) {
        await verifyBeforeUpdateEmail(fbUser, params.newEmail.trim().toLowerCase());
        messages.push('Verification sent to your new email address.');
      }
      if (params.newPassword && params.newPassword.length >= 8) {
        await updatePassword(fbUser, params.newPassword);
        messages.push('Password updated.');
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/requires-recent-login') {
        throw new Error('For your security, sign out and sign back in before changing email or password.');
      }
      throw err;
    }
    return { message: messages.join(' ') || 'Credentials checked.' };
  }

  const res = await apiRequest<{ updated: boolean; email: string }>('/api/profile/credentials', {
    method: 'PATCH',
    headers: gmailHeaders(),
    body: params,
  });
  await ctx.onRefreshBackend?.();
  return { message: `Credentials updated for ${res.email}.` };
}

export async function deleteAccountAction(
  ctx: WorkspaceActionsContext,
  params: { password?: string }
): Promise<void> {
  if (ctx.mode === 'firebase') {
    const fbUser = auth.currentUser;
    if (!fbUser) throw new Error('No active Firebase user found.');
    await deleteParentWorkspaceCascade(ctx.parentId);
    try {
      await deleteUser(fbUser);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/requires-recent-login') {
        throw new Error('Please sign out and sign back in recently before deleting your Firebase account.');
      }
      throw err;
    }
    return;
  }

  await apiRequest('/api/profile', {
    method: 'DELETE',
    body: { password: params.password },
  });
}

// ============================================================================
// Family Authorized Guardians CRUD
// ============================================================================

export async function addGuardianAction(
  ctx: WorkspaceActionsContext,
  params: {
    name: string;
    email: string;
    role: 'co_parent' | 'guardian';
    permissions: 'full_control' | 'view_and_limits' | 'alerts_only';
  }
): Promise<void> {
  if (ctx.mode === 'firebase') {
    await createGuardianDoc({
      parentId: ctx.parentId,
      actorEmail: ctx.actorEmail,
      ...params,
    });
  } else {
    await apiRequest('/api/family/guardians', {
      method: 'POST',
      body: params,
    });
    await ctx.onRefreshBackend?.();
  }
}

export async function updateGuardianAction(
  ctx: WorkspaceActionsContext,
  params: {
    guardianId: string;
    role?: 'co_parent' | 'guardian';
    permissions?: 'full_control' | 'view_and_limits' | 'alerts_only';
    status?: 'active' | 'pending' | 'revoked';
  }
): Promise<void> {
  if (ctx.mode === 'firebase') {
    await updateGuardianDoc({
      parentId: ctx.parentId,
      actorEmail: ctx.actorEmail,
      ...params,
    });
  } else {
    await apiRequest(`/api/family/guardians/${params.guardianId}`, {
      method: 'PATCH',
      body: {
        role: params.role,
        permissions: params.permissions,
        status: params.status,
      },
    });
    await ctx.onRefreshBackend?.();
  }
}

export async function removeGuardianAction(
  ctx: WorkspaceActionsContext,
  guardianId: string
): Promise<void> {
  if (ctx.mode === 'firebase') {
    await deleteGuardianDoc({
      parentId: ctx.parentId,
      actorEmail: ctx.actorEmail,
      guardianId,
    });
  } else {
    await apiRequest(`/api/family/guardians/${guardianId}`, {
      method: 'DELETE',
    });
    await ctx.onRefreshBackend?.();
  }
}

// ============================================================================
// Gmail OAuth, Email Settings, Verification & Delivery Logs
// ============================================================================

export async function authorizeGmailOAuthAction(ctx: WorkspaceActionsContext): Promise<string> {
  const token = await connectGmailOAuth();
  if (ctx.mode === 'firebase') {
    await updateEmailSettingsDoc({
      parentId: ctx.parentId,
      actorEmail: ctx.actorEmail,
      fallbackEmail: ctx.actorEmail || '',
      patch: { gmailAuthorized: true },
    });
  } else {
    await apiRequest('/api/email/settings', {
      method: 'PUT',
      headers: { 'X-Gmail-Access-Token': token },
      body: { gmailAuthorized: true },
    });
    await ctx.onRefreshBackend?.();
  }
  return token;
}

export async function updateEmailSettingsAction(
  ctx: WorkspaceActionsContext,
  patch: Partial<Omit<EmailSettings, 'parentId' | 'updatedAt'>>
): Promise<void> {
  if (ctx.mode === 'firebase') {
    await updateEmailSettingsDoc({
      parentId: ctx.parentId,
      actorEmail: ctx.actorEmail,
      fallbackEmail: ctx.actorEmail || '',
      patch,
    });
  } else {
    await apiRequest('/api/email/settings', {
      method: 'PUT',
      headers: gmailHeaders(),
      body: patch,
    });
    await ctx.onRefreshBackend?.();
  }
}

export async function requestEmailVerificationAction(
  ctx: WorkspaceActionsContext,
  email: string
): Promise<{
  verificationStatus: EmailSettings['verificationStatus'];
  emailVerified: boolean;
  deliveryStatus: EmailDeliveryLog['status'];
  error?: string | null;
}> {
  const res = await apiRequest<{
    verificationStatus: EmailSettings['verificationStatus'];
    emailVerified: boolean;
    deliveryStatus: EmailDeliveryLog['status'];
    error?: string | null;
  }>('/api/email/verify/request', {
    method: 'POST',
    headers: gmailHeaders(),
    body: { email },
  });

  if (ctx.mode === 'firebase') {
    await updateEmailSettingsDoc({
      parentId: ctx.parentId,
      actorEmail: ctx.actorEmail,
      fallbackEmail: email,
      patch: {
        notificationEmail: email,
        emailVerified: false,
        verificationStatus: 'pending',
      },
    }).catch(() => {});
  } else {
    await ctx.onRefreshBackend?.();
  }

  return res;
}

export async function confirmEmailVerificationAction(
  ctx: WorkspaceActionsContext,
  params: { code?: string; notificationEmail: string }
): Promise<void> {
  await apiRequest('/api/email/verify/confirm', {
    method: 'POST',
    body: { code: params.code },
  });

  if (ctx.mode === 'firebase') {
    await updateEmailSettingsDoc({
      parentId: ctx.parentId,
      actorEmail: ctx.actorEmail,
      fallbackEmail: params.notificationEmail,
      patch: {
        notificationEmail: params.notificationEmail,
        emailVerified: true,
        verificationStatus: 'verified',
      },
    });
  } else {
    await ctx.onRefreshBackend?.();
  }
}

export async function sendTestEmailAction(
  ctx: WorkspaceActionsContext,
  recipientEmail: string
): Promise<{ status: EmailDeliveryLog['status']; error?: string | null }> {
  const res = await apiRequest<{
    result: { status: EmailDeliveryLog['status']; error?: string | null };
  }>('/api/email/test', {
    method: 'POST',
    headers: gmailHeaders(),
    body: { recipientEmail, confirmed: true },
  });

  if (ctx.mode === 'backend') {
    await ctx.onRefreshBackend?.();
  }
  return res.result;
}

export async function retryEmailDeliveryAction(
  ctx: WorkspaceActionsContext,
  log: EmailDeliveryLog
): Promise<{ status: EmailDeliveryLog['status']; error?: string | null }> {
  const res = await apiRequest<{
    result: { status: EmailDeliveryLog['status']; error?: string | null };
  }>(`/api/email/logs/${encodeURIComponent(log.id)}/retry`, {
    method: 'POST',
    headers: gmailHeaders(),
  });
  if (ctx.mode === 'backend') {
    await ctx.onRefreshBackend?.();
  }
  return res.result;
}

async function fileToCompactDataUrl(file: File): Promise<string> {
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });
}

export async function uploadAvatarAction(
  ctx: WorkspaceActionsContext,
  file: File
): Promise<string> {
  if (ctx.mode === 'firebase') {
    return await uploadProfileAvatar(ctx.parentId, file);
  }
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw new Error('Please upload a PNG, JPEG, or WebP image.');
  }
  if (file.size > 150 * 1024) {
    throw new Error('Image must be 150 KB or smaller in local session mode.');
  }
  return await fileToCompactDataUrl(file);
}

export async function sendPasswordResetAction(
  ctx: WorkspaceActionsContext,
  email: string
): Promise<void> {
  if (ctx.mode === 'firebase') {
    await sendPasswordResetEmail(auth, email);
  } else {
    await apiRequest('/api/auth/forgot-password', {
      method: 'POST',
      body: { email },
    });
  }
}

export async function requestScreenShareAction(
  ctx: WorkspaceActionsContext,
  params: {
    deviceId: string;
    deviceName: string;
    qualityPreset: 'auto' | '720p' | '480p' | '360p';
  }
): Promise<ScreenShareSession> {
  const clientSessionId = makeSafeDocId(`share_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  if (ctx.mode === 'firebase') {
    await createScreenShareSessionDoc({
      sessionId: clientSessionId,
      parentId: ctx.parentId,
      actorEmail: ctx.actorEmail,
      deviceId: params.deviceId,
      qualityPreset: params.qualityPreset,
    });
  }

  const res = await apiRequest<{ session: ScreenShareSession }>('/api/screen-share/request', {
    method: 'POST',
    body: {
      deviceId: params.deviceId,
      deviceName: params.deviceName,
      qualityPreset: params.qualityPreset,
      clientSessionId: ctx.mode === 'firebase' ? clientSessionId : undefined,
    },
  });

  if (ctx.mode === 'backend') {
    await ctx.onRefreshBackend?.();
  }
  return res.session;
}

export async function stopScreenShareAction(
  ctx: WorkspaceActionsContext,
  params: {
    sessionId: string;
    latencyMs?: number;
    bitrateKbps?: number;
    endReason?: string;
  }
): Promise<void> {
  if (ctx.mode === 'firebase') {
    await updateScreenShareSessionDoc({
      sessionId: params.sessionId,
      status: 'ended',
      latencyMs: params.latencyMs,
      bitrateKbps: params.bitrateKbps,
      endReason: params.endReason,
    }).catch(() => {});
  }
  await apiRequest(`/api/screen-share/${params.sessionId}/stop`, {
    method: 'POST',
    body: params.endReason ? { endReason: params.endReason } : undefined,
  }).catch(() => {});
  if (ctx.mode === 'backend') {
    await ctx.onRefreshBackend?.();
  }
}
