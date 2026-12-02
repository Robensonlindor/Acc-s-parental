import { User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  Unsubscribe,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { apiRequest } from './api';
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
import { appCheckStatus, db, handleFirestoreError, OperationType, storage } from './firebase';

// ============================================================================
// Defensive Sanitization & Volumetric Clamping (Synchronized w/ Blueprint)
// ============================================================================

const SAFE_ID_RE = /^[a-zA-Z0-9_-]+$/;

function sanitizeText(val: unknown, maxLen: number, fallback = ''): string {
  const str = typeof val === 'string' ? val.trim() : fallback;
  return str.slice(0, maxLen);
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' && Number.isFinite(val) ? Math.round(val) : fallback;
  return Math.max(min, Math.min(max, n));
}

export function makeSafeDocId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  if (cleaned && SAFE_ID_RE.test(cleaned)) return cleaned;
  return `doc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function tsToIso(ts: unknown): string {
  if (ts instanceof Timestamp) return ts.toDate().toISOString();
  if (ts && typeof ts === 'object' && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
    return (ts as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof ts === 'string' && ts) return ts;
  return new Date().toISOString();
}

export interface ScreenTimeRuleDoc {
  id: string;
  deviceId: string;
  dailyLimitMinutes: number;
  usedTodayMinutes: number;
  bedtimeEnabled: boolean;
  bedtimeStart: string;
  bedtimeEnd: string;
  schoolTimeEnabled: boolean;
  schoolTimeStart: string;
  schoolTimeEnd: string;
  breakReminderMinutes: number;
  isDeviceLocked: boolean;
}

export interface WorkspaceSnapshot {
  userProfile: ParentUser | null;
  devices: ChildDevice[];
  rulesByDevice: Record<string, ScreenTimeRuleDoc>;
  pairingRequests: PairingRequest[];
  sessions: SessionRecord[];
  weeklyTotals: Array<{ day_label: string; total_minutes: number }>;
  weeklyByDevice: Record<string, Array<{ day_label: string; day_order: number; minutes: number }>>;
  appUsage: AppUsageItem[];
  restrictions: AppRestriction[];
  notifications: DeviceNotification[];
  screenSharingSessions: ScreenShareSession[];
  securityLogs: AuditLogRecord[];
  emailSettings: EmailSettings | null;
  emailLogs: EmailDeliveryLog[];
  guardians: AuthorizedGuardian[];
}

// ============================================================================
// Security Audit Logger (Immutable Append-Only)
// ============================================================================

export async function appendSecurityLog(params: {
  parentId: string;
  actorEmail?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  details?: string;
}): Promise<void> {
  const logId = makeSafeDocId(`log_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const path = `security_logs/${logId}`;
  try {
    const payload: Record<string, unknown> = {
      parentId: params.parentId,
      action: sanitizeText(params.action, 100, 'system.event'),
      resourceType: sanitizeText(params.resourceType, 60, 'system'),
      createdAt: serverTimestamp(),
    };
    if (params.actorEmail) payload.actorEmail = sanitizeText(params.actorEmail, 200);
    if (params.resourceId) payload.resourceId = sanitizeText(params.resourceId, 160);
    if (params.details) payload.details = sanitizeText(params.details, 400);
    await setDoc(doc(db, 'security_logs', logId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

// ============================================================================
// Parent User & Account Bootstrap / Profile Management
// ============================================================================

export async function ensureParentWorkspace(
  fbUser: FirebaseUser,
  options?: { fullName?: string; familyName?: string }
): Promise<ParentUser> {
  const uid = fbUser.uid;
  const userRef = doc(db, 'users', uid);
  const accountRef = doc(db, 'parent_accounts', uid);
  const defaultName = sanitizeText(
    options?.fullName || fbUser.displayName || fbUser.email?.split('@')[0] || 'Parent Guardian',
    100,
    'Parent Guardian'
  );
  const defaultFamily = sanitizeText(
    options?.familyName || `${defaultName.split(' ')[0]}'s Family`,
    100,
    'Family Console'
  );
  const cleanEmail = sanitizeText(fbUser.email || 'guardian@family.local', 200, 'guardian@family.local');

  let isNewUser = false;
  let twoFactorEnabled = false;
  let storedFamilyName = defaultFamily;
  let storedFullName = defaultName;
  let storedAvatar = fbUser.photoURL
    ? sanitizeText(fbUser.photoURL, 500)
    : '/assets/branding/parental-access-icon.png';
  let themePref: 'light' | 'dark' | 'system' = 'light';
  let languagePref: AppLanguage = 'en';
  let soundEnabled = true;
  let autoSyncEnabled = true;
  let syncIntervalSeconds = 30;
  let pushNotificationsEnabled = true;
  let privacyRetentionDays = 90;
  let locationCheckInEnabled = false;
  let fcmRegistered = false;

  try {
    const [userSnap, acctSnap] = await Promise.all([getDoc(userRef), getDoc(accountRef)]);
    if (!userSnap.exists()) {
      isNewUser = true;
      await setDoc(userRef, {
        uid,
        email: cleanEmail,
        fullName: defaultName,
        avatarUrl: storedAvatar,
        role: 'parent_admin',
        themePreference: 'light',
        languagePreference: 'en',
        soundEnabled: true,
        autoSyncEnabled: true,
        syncIntervalSeconds: 30,
        pushNotificationsEnabled: true,
        privacyRetentionDays: 90,
        locationCheckInEnabled: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const d = userSnap.data();
      storedFullName = sanitizeText(d.fullName, 100, defaultName);
      if (typeof d.avatarUrl === 'string' && d.avatarUrl) storedAvatar = d.avatarUrl;
      if (d.themePreference === 'dark' || d.themePreference === 'light' || d.themePreference === 'system') {
        themePref = d.themePreference;
      }
      if (d.languagePreference === 'en' || d.languagePreference === 'fr' || d.languagePreference === 'ht') {
        languagePref = d.languagePreference;
      }
      if (typeof d.soundEnabled === 'boolean') soundEnabled = d.soundEnabled;
      if (typeof d.autoSyncEnabled === 'boolean') autoSyncEnabled = d.autoSyncEnabled;
      if (typeof d.syncIntervalSeconds === 'number') syncIntervalSeconds = d.syncIntervalSeconds;
      if (typeof d.pushNotificationsEnabled === 'boolean') {
        pushNotificationsEnabled = d.pushNotificationsEnabled;
      }
      if (typeof d.privacyRetentionDays === 'number') privacyRetentionDays = d.privacyRetentionDays;
      if (typeof d.locationCheckInEnabled === 'boolean') {
        locationCheckInEnabled = d.locationCheckInEnabled;
      }
      fcmRegistered = Boolean(d.fcmToken);
    }

    if (!acctSnap.exists()) {
      await setDoc(accountRef, {
        parentId: uid,
        familyName: defaultFamily,
        twoFactorEnabled: false,
        appCheckEnforced: appCheckStatus.active,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const a = acctSnap.data();
      storedFamilyName = sanitizeText(a.familyName, 100, defaultFamily);
      twoFactorEnabled = Boolean(a.twoFactorEnabled);
    }

    await ensureEmailSettingsDoc(uid, cleanEmail, fbUser.emailVerified);

    if (isNewUser) {
      const sessionId = makeSafeDocId(`sess_web_${Date.now()}`);
      await setDoc(doc(db, 'device_sessions', sessionId), {
        parentId: uid,
        sessionType: 'admin_web',
        deviceLabel: 'Admin Web Console (Firebase Auth)',
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await appendSecurityLog({
        parentId: uid,
        actorEmail: cleanEmail,
        action: 'auth.workspace_initialized',
        resourceType: 'parent_account',
        resourceId: uid,
        details: 'Authenticated via Firebase Auth with email_verified claim.',
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }

  return {
    id: uid,
    email: cleanEmail,
    fullName: storedFullName,
    avatarUrl: storedAvatar,
    role: 'parent_admin',
    familyName: storedFamilyName,
    themePreference: themePref,
    twoFactorEnabled,
    lastLoginAt: new Date().toISOString(),
    fcmRegistered,
    languagePreference: languagePref,
    soundEnabled,
    autoSyncEnabled,
    syncIntervalSeconds,
    pushNotificationsEnabled,
    privacyRetentionDays,
    locationCheckInEnabled,
  };
}

export async function updateParentProfile(params: {
  parentId: string;
  actorEmail?: string | null;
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
}): Promise<void> {
  const userUpdates: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (params.fullName?.trim()) userUpdates.fullName = sanitizeText(params.fullName, 100);
  if (params.avatarUrl?.trim()) userUpdates.avatarUrl = sanitizeText(params.avatarUrl, 500);
  if (params.themePreference) userUpdates.themePreference = params.themePreference;
  if (params.fcmToken?.trim()) userUpdates.fcmToken = sanitizeText(params.fcmToken, 512);
  if (params.languagePreference) userUpdates.languagePreference = params.languagePreference;
  if (typeof params.soundEnabled === 'boolean') userUpdates.soundEnabled = params.soundEnabled;
  if (typeof params.autoSyncEnabled === 'boolean') userUpdates.autoSyncEnabled = params.autoSyncEnabled;
  if (typeof params.syncIntervalSeconds === 'number') {
    userUpdates.syncIntervalSeconds = clampInt(params.syncIntervalSeconds, 10, 300, 30);
  }
  if (typeof params.pushNotificationsEnabled === 'boolean') {
    userUpdates.pushNotificationsEnabled = params.pushNotificationsEnabled;
  }
  if (typeof params.privacyRetentionDays === 'number') {
    userUpdates.privacyRetentionDays = clampInt(params.privacyRetentionDays, 7, 365, 90);
  }
  if (typeof params.locationCheckInEnabled === 'boolean') {
    userUpdates.locationCheckInEnabled = params.locationCheckInEnabled;
  }

  try {
    if (Object.keys(userUpdates).length > 1) {
      await updateDoc(doc(db, 'users', params.parentId), userUpdates);
    }

    const acctUpdates: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (params.familyName?.trim()) acctUpdates.familyName = sanitizeText(params.familyName, 100);
    if (typeof params.twoFactorEnabled === 'boolean') acctUpdates.twoFactorEnabled = params.twoFactorEnabled;

    if (Object.keys(acctUpdates).length > 1) {
      await updateDoc(doc(db, 'parent_accounts', params.parentId), acctUpdates);
    }

    await appendSecurityLog({
      parentId: params.parentId,
      actorEmail: params.actorEmail,
      action: 'profile.updated',
      resourceType: 'user',
      resourceId: params.parentId,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${params.parentId}`);
  }
}

export async function uploadProfileAvatar(parentId: string, file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw new Error('Please upload a PNG, JPEG, or WebP image.');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Avatar image must be 5 MB or smaller.');
  }
  const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
  const fileName = `avatar_${Date.now()}.${ext}`;
  const storageRef = ref(storage, `families/${parentId}/${fileName}`);
  await uploadBytes(storageRef, file, { contentType: file.type });
  return await getDownloadURL(storageRef);
}

// ============================================================================
// Email Settings, Authorized Guardians & Account Deletion
// ============================================================================

export function defaultEmailSettings(parentId: string, email: string, verified = false): EmailSettings {
  return {
    parentId,
    notificationEmail: email.trim().toLowerCase(),
    emailVerified: verified,
    verificationStatus: verified ? 'verified' : 'unverified',
    enabled: true,
    gmailAuthorized: false,
    digestMode: 'instant',
    notifyPairingRequested: true,
    notifyDeviceConnected: true,
    notifyDeviceDisconnected: true,
    notifySecurityAlert: true,
    notifyScreenTimeLimit: true,
    notifyParentalAlert: true,
    notifyAccountRegistered: true,
    notifyPasswordReset: true,
    notifySecurityChange: true,
    updatedAt: new Date().toISOString(),
  };
}

export async function ensureEmailSettingsDoc(
  parentId: string,
  email: string,
  emailVerified = false
): Promise<void> {
  const refDoc = doc(db, 'email_settings', parentId);
  const snap = await getDoc(refDoc);
  if (snap.exists()) return;
  const cleanEmail = sanitizeText(email, 200, '').toLowerCase();
  await setDoc(refDoc, {
    parentId,
    notificationEmail: cleanEmail,
    emailVerified: Boolean(emailVerified),
    verificationStatus: emailVerified ? 'verified' : 'unverified',
    enabled: true,
    gmailAuthorized: false,
    digestMode: 'instant',
    notifyPairingRequested: true,
    notifyDeviceConnected: true,
    notifyDeviceDisconnected: true,
    notifySecurityAlert: true,
    notifyScreenTimeLimit: true,
    notifyParentalAlert: true,
    notifyAccountRegistered: true,
    notifyPasswordReset: true,
    notifySecurityChange: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export async function updateEmailSettingsDoc(params: {
  parentId: string;
  actorEmail?: string | null;
  fallbackEmail: string;
  patch: Partial<Omit<EmailSettings, 'parentId' | 'updatedAt'>>;
}): Promise<void> {
  const refDoc = doc(db, 'email_settings', params.parentId);
  try {
    await ensureEmailSettingsDoc(params.parentId, params.fallbackEmail, false);
    const currentSnap = await getDoc(refDoc);
    const currentEmail = String(currentSnap.data()?.notificationEmail || '').toLowerCase();
    const updates: Record<string, unknown> = { updatedAt: serverTimestamp() };

    if (typeof params.patch.notificationEmail === 'string' && params.patch.notificationEmail.trim()) {
      const clean = sanitizeText(params.patch.notificationEmail, 200).toLowerCase();
      updates.notificationEmail = clean;
      if (clean !== currentEmail) {
        updates.emailVerified = false;
        updates.verificationStatus = 'unverified';
      }
    }
    if (typeof params.patch.emailVerified === 'boolean') updates.emailVerified = params.patch.emailVerified;
    if (params.patch.verificationStatus) updates.verificationStatus = params.patch.verificationStatus;
    if (typeof params.patch.enabled === 'boolean') updates.enabled = params.patch.enabled;
    if (typeof params.patch.gmailAuthorized === 'boolean') {
      updates.gmailAuthorized = params.patch.gmailAuthorized;
    }
    if (params.patch.digestMode) updates.digestMode = params.patch.digestMode;
    if (typeof params.patch.notifyPairingRequested === 'boolean') {
      updates.notifyPairingRequested = params.patch.notifyPairingRequested;
    }
    if (typeof params.patch.notifyDeviceConnected === 'boolean') {
      updates.notifyDeviceConnected = params.patch.notifyDeviceConnected;
    }
    if (typeof params.patch.notifyDeviceDisconnected === 'boolean') {
      updates.notifyDeviceDisconnected = params.patch.notifyDeviceDisconnected;
    }
    if (typeof params.patch.notifySecurityAlert === 'boolean') {
      updates.notifySecurityAlert = params.patch.notifySecurityAlert;
    }
    if (typeof params.patch.notifyScreenTimeLimit === 'boolean') {
      updates.notifyScreenTimeLimit = params.patch.notifyScreenTimeLimit;
    }
    if (typeof params.patch.notifyParentalAlert === 'boolean') {
      updates.notifyParentalAlert = params.patch.notifyParentalAlert;
    }
    if (typeof params.patch.notifyAccountRegistered === 'boolean') {
      updates.notifyAccountRegistered = params.patch.notifyAccountRegistered;
    }
    if (typeof params.patch.notifyPasswordReset === 'boolean') {
      updates.notifyPasswordReset = params.patch.notifyPasswordReset;
    }
    if (typeof params.patch.notifySecurityChange === 'boolean') {
      updates.notifySecurityChange = params.patch.notifySecurityChange;
    }

    await updateDoc(refDoc, updates);
    await appendSecurityLog({
      parentId: params.parentId,
      actorEmail: params.actorEmail,
      action: 'email_settings.updated',
      resourceType: 'email_settings',
      resourceId: params.parentId,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `email_settings/${params.parentId}`);
  }
}

export async function createGuardianDoc(params: {
  parentId: string;
  actorEmail?: string | null;
  name: string;
  email: string;
  role: 'co_parent' | 'guardian';
  permissions: 'full_control' | 'view_and_limits' | 'alerts_only';
}): Promise<string> {
  const id = makeSafeDocId(`guard_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  try {
    await setDoc(doc(db, 'authorized_guardians', id), {
      parentId: params.parentId,
      name: sanitizeText(params.name, 80, 'Guardian'),
      email: sanitizeText(params.email, 200).toLowerCase(),
      role: params.role === 'co_parent' ? 'co_parent' : 'guardian',
      permissions: params.permissions,
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await appendSecurityLog({
      parentId: params.parentId,
      actorEmail: params.actorEmail,
      action: 'family.guardian_added',
      resourceType: 'authorized_guardian',
      resourceId: id,
      details: `${params.name} (${params.email})`,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `authorized_guardians/${id}`);
  }
}

export async function updateGuardianDoc(params: {
  parentId: string;
  actorEmail?: string | null;
  guardianId: string;
  role?: 'co_parent' | 'guardian';
  permissions?: 'full_control' | 'view_and_limits' | 'alerts_only';
  status?: 'active' | 'pending' | 'revoked';
}): Promise<void> {
  const safeId = makeSafeDocId(params.guardianId);
  try {
    const updates: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (params.role) updates.role = params.role;
    if (params.permissions) updates.permissions = params.permissions;
    if (params.status) updates.status = params.status;
    await updateDoc(doc(db, 'authorized_guardians', safeId), updates);
    await appendSecurityLog({
      parentId: params.parentId,
      actorEmail: params.actorEmail,
      action: 'family.guardian_updated',
      resourceType: 'authorized_guardian',
      resourceId: safeId,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `authorized_guardians/${safeId}`);
  }
}

export async function deleteGuardianDoc(params: {
  parentId: string;
  actorEmail?: string | null;
  guardianId: string;
}): Promise<void> {
  const safeId = makeSafeDocId(params.guardianId);
  try {
    await deleteDoc(doc(db, 'authorized_guardians', safeId));
    await appendSecurityLog({
      parentId: params.parentId,
      actorEmail: params.actorEmail,
      action: 'family.guardian_removed',
      resourceType: 'authorized_guardian',
      resourceId: safeId,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `authorized_guardians/${safeId}`);
  }
}

export async function deleteParentWorkspaceCascade(parentId: string): Promise<void> {
  try {
    const collectionsToClear = [
      'child_devices',
      'device_pairing_requests',
      'device_sessions',
      'device_activity',
      'app_usage',
      'screen_time_rules',
      'application_restrictions',
      'notifications',
      'screen_sharing_sessions',
      'authorized_guardians',
    ];
    for (const colName of collectionsToClear) {
      const snap = await getDocs(query(collection(db, colName), where('parentId', '==', parentId)));
      if (!snap.empty) {
        const batch = writeBatch(db);
        snap.docs.forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
    }
    await Promise.allSettled([
      deleteDoc(doc(db, 'email_settings', parentId)),
      deleteDoc(doc(db, 'parent_accounts', parentId)),
      deleteDoc(doc(db, 'users', parentId)),
    ]);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${parentId}`);
  }
}

// ============================================================================
// Device Pairing Lifecycle in Firestore (Transactional)
// ============================================================================

export async function createPairingRequestDoc(params: {
  id: string;
  parentId: string;
  actorEmail?: string | null;
  oneTimeCode: string;
  pairingToken: string;
  pairingUrl?: string | null;
  suggestedChildName?: string | null;
  expiresAtMs: number;
}): Promise<void> {
  const safeId = makeSafeDocId(params.id);
  const path = `device_pairing_requests/${safeId}`;
  try {
    const payload: Record<string, unknown> = {
      parentId: params.parentId,
      oneTimeCode: sanitizeText(params.oneTimeCode, 12),
      pairingToken: sanitizeText(params.pairingToken, 128),
      status: 'awaiting_scan',
      expiresAtMs: clampInt(params.expiresAtMs, Date.now(), Date.now() + 3600_000, Date.now() + 600_000),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (params.pairingUrl?.trim()) {
      payload.pairingUrl = sanitizeText(params.pairingUrl, 500);
    }
    if (params.suggestedChildName?.trim()) {
      payload.suggestedChildName = sanitizeText(params.suggestedChildName, 60);
    }
    await setDoc(doc(db, 'device_pairing_requests', safeId), payload);
    await appendSecurityLog({
      parentId: params.parentId,
      actorEmail: params.actorEmail,
      action: 'pairing.url_generated',
      resourceType: 'device_pairing_request',
      resourceId: safeId,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function markPairingClaimedInFirestore(params: {
  requestId: string;
  parentId: string;
  deviceName: string;
  deviceModel: string;
  androidVersion: string;
}): Promise<boolean> {
  const safeId = makeSafeDocId(params.requestId);
  const reqRef = doc(db, 'device_pairing_requests', safeId);
  const notifRef = doc(db, 'notifications', makeSafeDocId(`notif_pair_${safeId}`));

  try {
    const claimed = await runTransaction(db, async (tx) => {
      const snap = await tx.get(reqRef);
      if (!snap.exists()) return false;
      const data = snap.data();
      if (data.status !== 'awaiting_scan') return false;
      if (Number(data.expiresAtMs || 0) < Date.now()) {
        tx.update(reqRef, { status: 'expired', updatedAt: serverTimestamp() });
        return false;
      }

      tx.update(reqRef, {
        status: 'pending_authorization',
        claimedDeviceName: sanitizeText(params.deviceName, 80, 'Android Device'),
        claimedDeviceModel: sanitizeText(params.deviceModel, 80, 'Android Phone'),
        claimedAndroidVersion: sanitizeText(params.androidVersion, 50, 'Android 14'),
        updatedAt: serverTimestamp(),
      });

      tx.set(notifRef, {
        parentId: params.parentId,
        eventType: 'pairing_requested',
        severity: 'warning',
        title: 'New device pairing request',
        message: `${sanitizeText(params.deviceName, 80)} (${sanitizeText(params.deviceModel, 80)}) is awaiting your approval.`,
        isRead: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return true;
    });
    return claimed;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `device_pairing_requests/${safeId}`);
  }
}

export async function approvePairingAtomic(params: {
  requestId: string;
  parentId: string;
  actorEmail?: string | null;
  deviceId: string;
  deviceName: string;
  childName: string;
  deviceModel: string;
  androidVersion: string;
}): Promise<void> {
  const safeReqId = makeSafeDocId(params.requestId);
  const safeDeviceId = makeSafeDocId(params.deviceId);
  const reqRef = doc(db, 'device_pairing_requests', safeReqId);
  const devRef = doc(db, 'child_devices', safeDeviceId);
  const ruleRef = doc(db, 'screen_time_rules', safeDeviceId);
  const sessRef = doc(db, 'device_sessions', makeSafeDocId(`sess_${safeDeviceId}`));
  const notifRef = doc(db, 'notifications', makeSafeDocId(`notif_ok_${safeReqId}`));

  try {
    await runTransaction(db, async (tx) => {
      const reqSnap = await tx.get(reqRef);
      if (!reqSnap.exists()) {
        throw new Error('Pairing request not found in Firestore.');
      }
      const reqData = reqSnap.data();
      if (reqData.status === 'approved') {
        throw new Error('This pairing request has already been approved.');
      }
      if (reqData.status !== 'pending_authorization') {
        throw new Error(`Cannot approve pairing request in status '${String(reqData.status)}'.`);
      }
      if (Number(reqData.expiresAtMs || 0) < Date.now()) {
        tx.update(reqRef, { status: 'expired', updatedAt: serverTimestamp() });
        throw new Error('This pairing link has expired. Generate a fresh link.');
      }

      tx.set(devRef, {
        parentId: params.parentId,
        deviceName: sanitizeText(params.deviceName, 80, 'Child Android Device'),
        childName: sanitizeText(params.childName, 60, 'Child'),
        deviceModel: sanitizeText(params.deviceModel, 80, 'Android Device'),
        androidVersion: sanitizeText(params.androidVersion, 50, 'Android 14'),
        batteryLevel: 0,
        isCharging: false,
        networkType: 'Unknown',
        internetConnected: false,
        onlineStatus: 'offline',
        availableStorageMb: 0,
        totalStorageMb: 0,
        ageRatingLimit: 12,
        telemetryReported: false,
        lastSyncAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // Uses ownsChildDevice() w/ existsAfter in firestore.rules
      tx.set(ruleRef, {
        parentId: params.parentId,
        deviceId: safeDeviceId,
        dailyLimitMinutes: 120,
        usedTodayMinutes: 0,
        bedtimeEnabled: true,
        bedtimeStart: '21:00',
        bedtimeEnd: '07:00',
        schoolTimeEnabled: true,
        schoolTimeStart: '08:30',
        schoolTimeEnd: '15:00',
        breakReminderMinutes: 45,
        isDeviceLocked: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(sessRef, {
        parentId: params.parentId,
        deviceId: safeDeviceId,
        sessionType: 'child_device',
        deviceLabel: sanitizeText(params.deviceName, 100, 'Child Android Device'),
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.update(reqRef, {
        status: 'approved',
        approvedDeviceId: safeDeviceId,
        updatedAt: serverTimestamp(),
      });

      tx.set(notifRef, {
        parentId: params.parentId,
        deviceId: safeDeviceId,
        eventType: 'device_reconnected',
        severity: 'info',
        title: 'Device paired',
        message: `${sanitizeText(params.deviceName, 80)} is authorized and awaiting its first live sync.`,
        isRead: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    await appendSecurityLog({
      parentId: params.parentId,
      actorEmail: params.actorEmail,
      action: 'pairing.approved',
      resourceType: 'child_device',
      resourceId: safeDeviceId,
    });
  } catch (err) {
    if (err instanceof Error && (err.message.includes('already') || err.message.includes('expired') || err.message.includes('Cannot approve') || err.message.includes('not found'))) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `device_pairing_requests/${safeReqId}`);
  }
}

export async function reconcilePendingPairingsInFirestore(parentId: string): Promise<void> {
  try {
    const res = await apiRequest<{ requests: PairingRequest[] }>('/api/pairing/requests');
    for (const r of res.requests || []) {
      if (r.status === 'pending_authorization') {
        await markPairingClaimedInFirestore({
          requestId: r.id,
          parentId,
          deviceName: r.claimed_device_name || 'Android Device',
          deviceModel: r.claimed_device_model || 'Android Smartphone',
          androidVersion: r.claimed_android_version || 'Android 14',
        }).catch(() => {});
      } else if (r.status === 'expired') {
        const safeId = makeSafeDocId(r.id);
        const snap = await getDoc(doc(db, 'device_pairing_requests', safeId)).catch(() => null);
        if (snap?.exists() && ['awaiting_scan', 'pending_authorization'].includes(String(snap.data().status))) {
          await updateDoc(doc(db, 'device_pairing_requests', safeId), {
            status: 'expired',
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      }
    }
  } catch {
    // Non-fatal if server endpoint is temporarily unreachable
  }
}

export async function rejectPairingInFirestore(params: {
  requestId: string;
  parentId: string;
  actorEmail?: string | null;
}): Promise<void> {
  const safeReqId = makeSafeDocId(params.requestId);
  try {
    await updateDoc(doc(db, 'device_pairing_requests', safeReqId), {
      status: 'rejected',
      updatedAt: serverTimestamp(),
    });
    await appendSecurityLog({
      parentId: params.parentId,
      actorEmail: params.actorEmail,
      action: 'pairing.rejected',
      resourceType: 'device_pairing_request',
      resourceId: safeReqId,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `device_pairing_requests/${safeReqId}`);
  }
}

// ============================================================================
// Device Operations (Refresh, Update, Remove)
// ============================================================================

export async function refreshDeviceStatusDoc(params: {
  deviceId: string;
  parentId: string;
  actorEmail?: string | null;
  onlineStatus?: 'online' | 'offline' | 'paused';
  internetConnected?: boolean;
}): Promise<void> {
  const safeId = makeSafeDocId(params.deviceId);
  try {
    const updates: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (params.onlineStatus) {
      updates.onlineStatus = params.onlineStatus;
      if (params.onlineStatus === 'online') {
        updates.lastSyncAt = serverTimestamp();
      }
    }
    if (typeof params.internetConnected === 'boolean') {
      updates.internetConnected = params.internetConnected;
    }
    await updateDoc(doc(db, 'child_devices', safeId), updates);
    await appendSecurityLog({
      parentId: params.parentId,
      actorEmail: params.actorEmail,
      action: 'device.status_checked',
      resourceType: 'child_device',
      resourceId: safeId,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `child_devices/${safeId}`);
  }
}

export async function updateChildDeviceDetails(params: {
  deviceId: string;
  parentId: string;
  actorEmail?: string | null;
  deviceName?: string;
  childName?: string;
  ageRatingLimit?: number;
}): Promise<void> {
  const safeId = makeSafeDocId(params.deviceId);
  const updates: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (params.deviceName?.trim()) updates.deviceName = sanitizeText(params.deviceName, 80);
  if (params.childName?.trim()) updates.childName = sanitizeText(params.childName, 60);
  if (typeof params.ageRatingLimit === 'number') {
    updates.ageRatingLimit = clampInt(params.ageRatingLimit, 4, 18, 12);
  }
  try {
    await updateDoc(doc(db, 'child_devices', safeId), updates);
    await appendSecurityLog({
      parentId: params.parentId,
      actorEmail: params.actorEmail,
      action: 'device.updated',
      resourceType: 'child_device',
      resourceId: safeId,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `child_devices/${safeId}`);
  }
}

export async function deleteChildDeviceCascade(params: {
  deviceId: string;
  parentId: string;
  actorEmail?: string | null;
}): Promise<void> {
  const safeId = makeSafeDocId(params.deviceId);
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'child_devices', safeId));
    batch.delete(doc(db, 'screen_time_rules', safeId));

    const dependentCollections = ['app_usage', 'application_restrictions', 'device_activity'];
    for (const colName of dependentCollections) {
      const qSnap = await getDocs(
        query(collection(db, colName), where('parentId', '==', params.parentId), where('deviceId', '==', safeId))
      );
      qSnap.forEach((d) => batch.delete(d.ref));
    }

    await batch.commit();
    await appendSecurityLog({
      parentId: params.parentId,
      actorEmail: params.actorEmail,
      action: 'device.unpaired',
      resourceType: 'child_device',
      resourceId: safeId,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `child_devices/${safeId}`);
  }
}

// ============================================================================
// Screen Time Rules & Application Restrictions
// ============================================================================

export async function saveScreenTimeRuleDoc(params: {
  parentId: string;
  actorEmail?: string | null;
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
}): Promise<void> {
  const safeDeviceId = makeSafeDocId(params.deviceId);
  const ruleRef = doc(db, 'screen_time_rules', safeDeviceId);
  try {
    const existing = await getDoc(ruleRef);
    const payload = {
      dailyLimitMinutes: clampInt(params.dailyLimitMinutes, 15, 1440, 120),
      usedTodayMinutes: clampInt(params.usedTodayMinutes, 0, 1440, existing.exists() ? Number(existing.data().usedTodayMinutes || 0) : 0),
      bedtimeEnabled: Boolean(params.bedtimeEnabled),
      bedtimeStart: sanitizeText(params.bedtimeStart, 10, '21:00'),
      bedtimeEnd: sanitizeText(params.bedtimeEnd, 10, '07:00'),
      schoolTimeEnabled: Boolean(params.schoolTimeEnabled),
      schoolTimeStart: sanitizeText(params.schoolTimeStart, 10, '08:30'),
      schoolTimeEnd: sanitizeText(params.schoolTimeEnd, 10, '15:00'),
      breakReminderMinutes: clampInt(params.breakReminderMinutes, 0, 240, 45),
      isDeviceLocked: Boolean(params.isDeviceLocked),
      updatedAt: serverTimestamp(),
    };

    if (existing.exists()) {
      await updateDoc(ruleRef, payload);
    } else {
      await setDoc(ruleRef, {
        parentId: params.parentId,
        deviceId: safeDeviceId,
        ...payload,
        createdAt: serverTimestamp(),
      });
    }

    await appendSecurityLog({
      parentId: params.parentId,
      actorEmail: params.actorEmail,
      action: 'screen_time.rules_updated',
      resourceType: 'screen_time_rules',
      resourceId: safeDeviceId,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `screen_time_rules/${safeDeviceId}`);
  }
}

export async function upsertAppRestrictionDoc(params: {
  parentId: string;
  actorEmail?: string | null;
  deviceId: string;
  packageName: string;
  appName: string;
  status: 'allowed' | 'blocked' | 'limited';
  dailyLimitMinutes?: number | null;
  ageRating?: number;
}): Promise<void> {
  const safeDeviceId = makeSafeDocId(params.deviceId);
  const restId = makeSafeDocId(`${safeDeviceId}_${params.packageName}`);
  const restRef = doc(db, 'application_restrictions', restId);

  try {
    const existing = await getDoc(restRef);
    if (existing.exists()) {
      const updatePayload: Record<string, unknown> = {
        status: params.status,
        ageRating: clampInt(params.ageRating, 4, 18, 12),
        updatedAt: serverTimestamp(),
      };
      if (params.status === 'limited') {
        updatePayload.dailyLimitMinutes = clampInt(params.dailyLimitMinutes, 5, 1440, 30);
      } else {
        updatePayload.dailyLimitMinutes = deleteField();
      }
      await updateDoc(restRef, updatePayload);
    } else {
      const createPayload: Record<string, unknown> = {
        parentId: params.parentId,
        deviceId: safeDeviceId,
        packageName: sanitizeText(params.packageName, 160),
        appName: sanitizeText(params.appName, 100),
        status: params.status,
        ageRating: clampInt(params.ageRating, 4, 18, 12),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (params.status === 'limited') {
        createPayload.dailyLimitMinutes = clampInt(params.dailyLimitMinutes, 5, 1440, 30);
      }
      await setDoc(restRef, createPayload);
    }

    await appendSecurityLog({
      parentId: params.parentId,
      actorEmail: params.actorEmail,
      action: `app_restriction.${params.status}`,
      resourceType: 'application_restriction',
      resourceId: restId,
      details: `${params.appName} (${params.packageName})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `application_restrictions/${restId}`);
  }
}

export async function deleteAppRestrictionDoc(params: {
  parentId: string;
  restrictionId: string;
  actorEmail?: string | null;
}): Promise<void> {
  const safeId = makeSafeDocId(params.restrictionId);
  try {
    await deleteDoc(doc(db, 'application_restrictions', safeId));
    await appendSecurityLog({
      parentId: params.parentId,
      actorEmail: params.actorEmail,
      action: 'app_restriction.deleted',
      resourceType: 'application_restriction',
      resourceId: safeId,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `application_restrictions/${safeId}`);
  }
}

// ============================================================================
// Notifications, Sessions & Screen Sharing Sessions
// ============================================================================

export async function markNotificationReadDoc(id: string): Promise<void> {
  const safeId = makeSafeDocId(id);
  try {
    await updateDoc(doc(db, 'notifications', safeId), {
      isRead: true,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${safeId}`);
  }
}

export async function markAllNotificationsReadDoc(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  try {
    const batch = writeBatch(db);
    ids.slice(0, 100).forEach((id) => {
      batch.update(doc(db, 'notifications', makeSafeDocId(id)), {
        isRead: true,
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'notifications');
  }
}

export async function deleteNotificationDoc(id: string): Promise<void> {
  const safeId = makeSafeDocId(id);
  try {
    await deleteDoc(doc(db, 'notifications', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `notifications/${safeId}`);
  }
}

export async function revokeDeviceSessionDoc(params: {
  sessionId: string;
  parentId: string;
  actorEmail?: string | null;
}): Promise<void> {
  const safeId = makeSafeDocId(params.sessionId);
  try {
    await updateDoc(doc(db, 'device_sessions', safeId), {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    });
    await appendSecurityLog({
      parentId: params.parentId,
      actorEmail: params.actorEmail,
      action: 'security.session_revoked',
      resourceType: 'device_session',
      resourceId: safeId,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `device_sessions/${safeId}`);
  }
}

export async function createScreenShareSessionDoc(params: {
  sessionId: string;
  parentId: string;
  actorEmail?: string | null;
  deviceId: string;
  qualityPreset: 'auto' | '720p' | '480p' | '360p';
}): Promise<void> {
  const safeSessionId = makeSafeDocId(params.sessionId);
  const safeDeviceId = makeSafeDocId(params.deviceId);
  try {
    await setDoc(doc(db, 'screen_sharing_sessions', safeSessionId), {
      parentId: params.parentId,
      deviceId: safeDeviceId,
      status: 'requested',
      qualityPreset: params.qualityPreset,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await appendSecurityLog({
      parentId: params.parentId,
      actorEmail: params.actorEmail,
      action: 'screen_share.requested',
      resourceType: 'screen_sharing_session',
      resourceId: safeSessionId,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `screen_sharing_sessions/${safeSessionId}`);
  }
}

export async function updateScreenShareSessionDoc(params: {
  sessionId: string;
  status: 'accepted' | 'active' | 'rejected' | 'ended';
  latencyMs?: number;
  bitrateKbps?: number;
  endReason?: string;
}): Promise<void> {
  const safeSessionId = makeSafeDocId(params.sessionId);
  try {
    const snap = await getDoc(doc(db, 'screen_sharing_sessions', safeSessionId));
    if (!snap.exists()) return;
    const currentStatus = snap.data().status;
    if (!['requested', 'accepted', 'active'].includes(currentStatus)) return;

    const updates: Record<string, unknown> = {
      status: params.status,
      updatedAt: serverTimestamp(),
    };
    if (typeof params.latencyMs === 'number' && params.latencyMs >= 0) {
      updates.latencyMs = Math.round(params.latencyMs);
    }
    if (typeof params.bitrateKbps === 'number' && params.bitrateKbps >= 0) {
      updates.bitrateKbps = Math.round(params.bitrateKbps);
    }
    if (params.endReason?.trim()) {
      updates.endReason = sanitizeText(params.endReason, 200);
    }
    await updateDoc(doc(db, 'screen_sharing_sessions', safeSessionId), updates);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `screen_sharing_sessions/${safeSessionId}`);
  }
}

export async function syncChildTelemetryToFirestore(params: {
  parentId: string;
  deviceId: string;
  batteryLevel?: number;
  isCharging?: boolean;
  networkType?: string;
  internetConnected?: boolean;
  availableStorageMb?: number;
  totalStorageMb?: number;
  usedTodayMinutes?: number;
  apps?: Array<{ packageName: string; appName: string; category?: string; dailyMinutes: number }>;
}): Promise<void> {
  const safeDeviceId = makeSafeDocId(params.deviceId);
  const devRef = doc(db, 'child_devices', safeDeviceId);
  try {
    const snap = await getDoc(devRef);
    if (!snap.exists()) return;
    const prev = snap.data();

    const batch = writeBatch(db);
    const deviceUpdate: Record<string, unknown> = {
      internetConnected: typeof params.internetConnected === 'boolean' ? params.internetConnected : true,
      onlineStatus: 'online',
      telemetryReported: true,
      lastSyncAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (typeof params.batteryLevel === 'number') {
      deviceUpdate.batteryLevel = clampInt(params.batteryLevel, 0, 100, Number(prev.batteryLevel || 0));
    }
    if (typeof params.isCharging === 'boolean') {
      deviceUpdate.isCharging = params.isCharging;
    }
    if (typeof params.networkType === 'string' && params.networkType.trim()) {
      deviceUpdate.networkType = sanitizeText(params.networkType, 40, 'Unknown');
    }
    if (typeof params.availableStorageMb === 'number') {
      deviceUpdate.availableStorageMb = clampInt(params.availableStorageMb, 0, 2000000, Number(prev.availableStorageMb || 0));
    }
    if (typeof params.totalStorageMb === 'number') {
      deviceUpdate.totalStorageMb = clampInt(params.totalStorageMb, 0, 2000000, Number(prev.totalStorageMb || 0));
    }

    batch.update(devRef, deviceUpdate);

    if (typeof params.usedTodayMinutes === 'number') {
      batch.update(doc(db, 'screen_time_rules', safeDeviceId), {
        usedTodayMinutes: clampInt(params.usedTodayMinutes, 0, 1440, 0),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `child_devices/${safeDeviceId}`);
  }
}

// ============================================================================
// Real-Time Firestore Subscription Engine (All 12 Collections)
// ============================================================================

export function subscribeParentWorkspace(
  parentId: string,
  onUpdate: (data: WorkspaceSnapshot) => void
): Unsubscribe {
  const state: WorkspaceSnapshot = {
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

  let rawUser: Record<string, unknown> | null = null;
  let rawAccount: Record<string, unknown> | null = null;
  let rawDevices: Array<{ id: string; data: Record<string, unknown> }> = [];
  let rawRules: Record<string, ScreenTimeRuleDoc> = {};
  let rawUsage: Array<{ id: string; data: Record<string, unknown> }> = [];
  let rawActivity: Array<{ id: string; data: Record<string, unknown> }> = [];

  const emit = () => {
    const deviceMap = new Map<string, { device_name: string; child_name: string }>();
    const combinedDevices: ChildDevice[] = rawDevices.map(({ id, data }) => {
      const rule = rawRules[id];
      const devName = String(data.deviceName || 'Android Device');
      const childName = String(data.childName || 'Child');
      deviceMap.set(id, { device_name: devName, child_name: childName });

      return {
        id,
        device_name: devName,
        child_name: childName,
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

    if (rawUser) {
      state.userProfile = {
        id: parentId,
        email: String(rawUser.email || ''),
        fullName: String(rawUser.fullName || 'Parent Guardian'),
        avatarUrl: (rawUser.avatarUrl as string | undefined) ?? null,
        role: String(rawUser.role || 'parent_admin'),
        familyName: String(rawAccount?.familyName || 'Family Console'),
        themePreference: (rawUser.themePreference as ParentUser['themePreference']) || 'light',
        twoFactorEnabled: Boolean(rawAccount?.twoFactorEnabled),
        lastLoginAt: tsToIso(rawUser.updatedAt),
        fcmRegistered: Boolean(rawUser.fcmToken),
        languagePreference: (rawUser.languagePreference as AppLanguage) || 'en',
        soundEnabled: rawUser.soundEnabled !== false,
        autoSyncEnabled: rawUser.autoSyncEnabled !== false,
        syncIntervalSeconds: typeof rawUser.syncIntervalSeconds === 'number' ? rawUser.syncIntervalSeconds : 30,
        pushNotificationsEnabled: rawUser.pushNotificationsEnabled !== false,
        privacyRetentionDays: typeof rawUser.privacyRetentionDays === 'number' ? rawUser.privacyRetentionDays : 90,
        locationCheckInEnabled: Boolean(rawUser.locationCheckInEnabled),
      };
    }

    state.devices = combinedDevices;
    state.rulesByDevice = { ...rawRules };

    state.appUsage = rawUsage.map(({ id, data }) => {
      const devId = String(data.deviceId || '');
      const owner = deviceMap.get(devId);
      return {
        id,
        device_id: devId,
        package_name: String(data.packageName || ''),
        app_name: String(data.appName || ''),
        category: String(data.category || 'Other'),
        icon_color: String(data.iconColor || '#F97316'),
        daily_minutes: Number(data.dailyMinutes ?? 0),
        weekly_minutes: Number(data.weeklyMinutes ?? 0),
        child_name: owner?.child_name,
        device_name: owner?.device_name,
        last_used_at: tsToIso(data.updatedAt),
      };
    });

    const dayTotalsMap = new Map<string, { order: number; minutes: number }>();
    const byDev: Record<string, Array<{ day_label: string; day_order: number; minutes: number }>> = {};
    for (const { data } of rawActivity) {
      const label = String(data.dayLabel || 'Mon');
      const order = Number(data.dayOrder || 1);
      const mins = Number(data.minutes || 0);
      const devId = String(data.deviceId || '');
      const existing = dayTotalsMap.get(label) || { order, minutes: 0 };
      dayTotalsMap.set(label, { order, minutes: existing.minutes + mins });
      if (!byDev[devId]) byDev[devId] = [];
      byDev[devId].push({ day_label: label, day_order: order, minutes: mins });
    }
    Object.values(byDev).forEach((arr) => arr.sort((a, b) => a.day_order - b.day_order));
    state.weeklyByDevice = byDev;
    state.weeklyTotals = Array.from(dayTotalsMap.entries())
      .map(([day_label, v]) => ({ day_label, order: v.order, total_minutes: v.minutes }))
      .sort((a, b) => a.order - b.order)
      .map(({ day_label, total_minutes }) => ({ day_label, total_minutes }));

    onUpdate({
      ...state,
      devices: [...state.devices],
      pairingRequests: [...state.pairingRequests],
      notifications: [...state.notifications],
      restrictions: [...state.restrictions],
      appUsage: [...state.appUsage],
      sessions: [...state.sessions],
      screenSharingSessions: [...state.screenSharingSessions],
      securityLogs: [...state.securityLogs],
      emailLogs: [...state.emailLogs],
      guardians: [...state.guardians],
    });
  };

  const unsubs: Unsubscribe[] = [];

  // 1. users/{parentId}
  unsubs.push(
    onSnapshot(
      doc(db, 'users', parentId),
      (snap) => {
        rawUser = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
        emit();
      },
      (err) => handleFirestoreError(err, OperationType.GET, `users/${parentId}`)
    )
  );

  // 2. parent_accounts/{parentId}
  unsubs.push(
    onSnapshot(
      doc(db, 'parent_accounts', parentId),
      (snap) => {
        rawAccount = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
        emit();
      },
      (err) => handleFirestoreError(err, OperationType.GET, `parent_accounts/${parentId}`)
    )
  );

  // 3. child_devices
  unsubs.push(
    onSnapshot(
      query(collection(db, 'child_devices'), where('parentId', '==', parentId)),
      (snap) => {
        rawDevices = snap.docs
          .map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }))
          .sort((a, b) => tsToIso(a.data.createdAt).localeCompare(tsToIso(b.data.createdAt)));
        emit();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'child_devices')
    )
  );

  // 4. screen_time_rules
  unsubs.push(
    onSnapshot(
      query(collection(db, 'screen_time_rules'), where('parentId', '==', parentId)),
      (snap) => {
        const next: Record<string, ScreenTimeRuleDoc> = {};
        snap.docs.forEach((d) => {
          const data = d.data();
          const devId = String(data.deviceId || d.id);
          next[devId] = {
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
        rawRules = next;
        emit();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'screen_time_rules')
    )
  );

  // 5. device_pairing_requests
  unsubs.push(
    onSnapshot(
      query(collection(db, 'device_pairing_requests'), where('parentId', '==', parentId)),
      (snap) => {
        state.pairingRequests = snap.docs
          .map((d) => {
            const data = d.data();
            const isExpired =
              Number(data.expiresAtMs || 0) < Date.now() &&
              (data.status === 'awaiting_scan' || data.status === 'pending_authorization');
            return {
              id: d.id,
              one_time_code: String(data.oneTimeCode || ''),
              pairing_token: String(data.pairingToken || ''),
              pairing_url: (data.pairingUrl as string | undefined) ?? null,
              suggested_child_name: (data.suggestedChildName as string | undefined) ?? null,
              claimed_device_name: (data.claimedDeviceName as string | undefined) ?? null,
              claimed_device_model: (data.claimedDeviceModel as string | undefined) ?? null,
              claimed_android_version: (data.claimedAndroidVersion as string | undefined) ?? null,
              status: (isExpired ? 'expired' : data.status) as PairingRequest['status'],
              approved_device_id: (data.approvedDeviceId as string | undefined) ?? null,
              expires_at: new Date(Number(data.expiresAtMs || Date.now())).toISOString(),
              created_at: tsToIso(data.createdAt),
            };
          })
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
        emit();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'device_pairing_requests')
    )
  );

  // 6. device_sessions
  unsubs.push(
    onSnapshot(
      query(collection(db, 'device_sessions'), where('parentId', '==', parentId)),
      (snap) => {
        state.sessions = snap.docs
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
        emit();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'device_sessions')
    )
  );

  // 7. device_activity
  unsubs.push(
    onSnapshot(
      query(collection(db, 'device_activity'), where('parentId', '==', parentId)),
      (snap) => {
        rawActivity = snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
        emit();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'device_activity')
    )
  );

  // 8. app_usage
  unsubs.push(
    onSnapshot(
      query(collection(db, 'app_usage'), where('parentId', '==', parentId)),
      (snap) => {
        rawUsage = snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
        emit();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'app_usage')
    )
  );

  // 9. application_restrictions
  unsubs.push(
    onSnapshot(
      query(collection(db, 'application_restrictions'), where('parentId', '==', parentId)),
      (snap) => {
        state.restrictions = snap.docs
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
        emit();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'application_restrictions')
    )
  );

  // 10. notifications
  unsubs.push(
    onSnapshot(
      query(collection(db, 'notifications'), where('parentId', '==', parentId)),
      (snap) => {
        state.notifications = snap.docs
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
        emit();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'notifications')
    )
  );

  // 11. screen_sharing_sessions
  unsubs.push(
    onSnapshot(
      query(collection(db, 'screen_sharing_sessions'), where('parentId', '==', parentId)),
      (snap) => {
        state.screenSharingSessions = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              device_id: String(data.deviceId || ''),
              status: (data.status as ScreenShareSession['status']) || 'ended',
              quality_preset: (data.qualityPreset as ScreenShareSession['quality_preset']) || 'auto',
              latency_ms: typeof data.latencyMs === 'number' ? data.latencyMs : null,
              bitrate_kbps: typeof data.bitrateKbps === 'number' ? data.bitrateKbps : null,
              created_at: tsToIso(data.createdAt),
            };
          })
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
        emit();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'screen_sharing_sessions')
    )
  );

  // 12. security_logs
  unsubs.push(
    onSnapshot(
      query(collection(db, 'security_logs'), where('parentId', '==', parentId)),
      (snap) => {
        state.securityLogs = snap.docs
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
        emit();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'security_logs')
    )
  );

  // 13. email_settings
  unsubs.push(
    onSnapshot(
      doc(db, 'email_settings', parentId),
      (snap) => {
        if (!snap.exists()) {
          state.emailSettings = null;
        } else {
          const data = snap.data();
          state.emailSettings = {
            parentId,
            notificationEmail: String(data.notificationEmail || ''),
            emailVerified: Boolean(data.emailVerified),
            verificationStatus: (data.verificationStatus as EmailSettings['verificationStatus']) || 'unverified',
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
        }
        emit();
      },
      (err) => handleFirestoreError(err, OperationType.GET, `email_settings/${parentId}`)
    )
  );

  // 14. email_delivery_logs
  unsubs.push(
    onSnapshot(
      query(collection(db, 'email_delivery_logs'), where('parentId', '==', parentId)),
      (snap) => {
        state.emailLogs = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              parentId: String(data.parentId || parentId),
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
        emit();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'email_delivery_logs')
    )
  );

  // 15. authorized_guardians
  unsubs.push(
    onSnapshot(
      query(collection(db, 'authorized_guardians'), where('parentId', '==', parentId)),
      (snap) => {
        state.guardians = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              parentId: String(data.parentId || parentId),
              name: String(data.name || ''),
              email: String(data.email || ''),
              role: (data.role as AuthorizedGuardian['role']) || 'guardian',
              permissions: (data.permissions as AuthorizedGuardian['permissions']) || 'view_and_limits',
              status: (data.status as AuthorizedGuardian['status']) || 'active',
              createdAt: tsToIso(data.createdAt),
              updatedAt: tsToIso(data.updatedAt),
            };
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        emit();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'authorized_guardians')
    )
  );

  return () => {
    unsubs.forEach((fn) => fn());
  };
}
