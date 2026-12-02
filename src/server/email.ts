import crypto from 'node:crypto';
import { type DatabaseSync } from 'node:sqlite';
import { buildRawGmailMessage, renderNotificationEmail } from '../lib/emailTemplates.ts';
import type { EmailDeliveryLog, EmailEventType, EmailSettings } from '../types.ts';

interface EmailSettingsRow {
  parent_id: string;
  notification_email: string;
  email_verified: number;
  verification_status: 'unverified' | 'pending' | 'verified';
  verification_code_hash: string | null;
  verification_expires_at: string | null;
  enabled: number;
  gmail_authorized: number;
  digest_mode: 'instant' | 'critical_only' | 'daily_summary';
  notify_pairing_requested: number;
  notify_device_connected: number;
  notify_device_disconnected: number;
  notify_security_alert: number;
  notify_screen_time_limit: number;
  notify_parental_alert: number;
  notify_account_registered: number;
  notify_password_reset: number;
  notify_security_change: number;
  updated_at: string;
}

function mapEmailSettingsRow(row: EmailSettingsRow): EmailSettings {
  return {
    parentId: row.parent_id,
    notificationEmail: row.notification_email,
    emailVerified: row.email_verified === 1,
    verificationStatus: row.verification_status,
    enabled: row.enabled === 1,
    gmailAuthorized: row.gmail_authorized === 1,
    digestMode: row.digest_mode,
    notifyPairingRequested: row.notify_pairing_requested === 1,
    notifyDeviceConnected: row.notify_device_connected === 1,
    notifyDeviceDisconnected: row.notify_device_disconnected === 1,
    notifySecurityAlert: row.notify_security_alert === 1,
    notifyScreenTimeLimit: row.notify_screen_time_limit === 1,
    notifyParentalAlert: row.notify_parental_alert === 1,
    notifyAccountRegistered: row.notify_account_registered === 1,
    notifyPasswordReset: row.notify_password_reset === 1,
    notifySecurityChange: row.notify_security_change === 1,
    updatedAt: row.updated_at,
  };
}

export function ensureEmailSettingsRow(
  db: DatabaseSync,
  parentId: string,
  fallbackEmail: string,
  autoVerified = false
): EmailSettings {
  const existing = db
    .prepare('SELECT * FROM email_settings WHERE parent_id = ?')
    .get(parentId) as EmailSettingsRow | undefined;

  if (existing) {
    return mapEmailSettingsRow(existing);
  }

  const cleanEmail = (fallbackEmail || '').trim().toLowerCase();
  db.prepare(
    `INSERT OR IGNORE INTO email_settings (
      parent_id, notification_email, email_verified, verification_status, enabled, gmail_authorized, digest_mode
    ) VALUES (?, ?, ?, ?, 1, 0, 'instant')`
  ).run(parentId, cleanEmail, autoVerified ? 1 : 0, autoVerified ? 'verified' : 'unverified');

  const inserted = db
    .prepare('SELECT * FROM email_settings WHERE parent_id = ?')
    .get(parentId) as unknown as EmailSettingsRow;
  return mapEmailSettingsRow(inserted);
}

export function updateEmailSettings(
  db: DatabaseSync,
  parentId: string,
  fallbackEmail: string,
  patch: Partial<{
    notificationEmail: string;
    enabled: boolean;
    gmailAuthorized: boolean;
    digestMode: 'instant' | 'critical_only' | 'daily_summary';
    notifyPairingRequested: boolean;
    notifyDeviceConnected: boolean;
    notifyDeviceDisconnected: boolean;
    notifySecurityAlert: boolean;
    notifyScreenTimeLimit: boolean;
    notifyParentalAlert: boolean;
    notifyAccountRegistered: boolean;
    notifyPasswordReset: boolean;
    notifySecurityChange: boolean;
  }>
): EmailSettings {
  const current = ensureEmailSettingsRow(db, parentId, fallbackEmail);
  const nextEmail =
    typeof patch.notificationEmail === 'string' && patch.notificationEmail.trim()
      ? patch.notificationEmail.trim().toLowerCase()
      : current.notificationEmail;

  const emailChanged = nextEmail !== current.notificationEmail;
  const nowIso = new Date().toISOString();

  db.prepare(
    `UPDATE email_settings SET
      notification_email = ?,
      email_verified = ?,
      verification_status = ?,
      verification_code_hash = CASE WHEN ? = 1 THEN NULL ELSE verification_code_hash END,
      verification_expires_at = CASE WHEN ? = 1 THEN NULL ELSE verification_expires_at END,
      enabled = COALESCE(?, enabled),
      gmail_authorized = COALESCE(?, gmail_authorized),
      digest_mode = COALESCE(?, digest_mode),
      notify_pairing_requested = COALESCE(?, notify_pairing_requested),
      notify_device_connected = COALESCE(?, notify_device_connected),
      notify_device_disconnected = COALESCE(?, notify_device_disconnected),
      notify_security_alert = COALESCE(?, notify_security_alert),
      notify_screen_time_limit = COALESCE(?, notify_screen_time_limit),
      notify_parental_alert = COALESCE(?, notify_parental_alert),
      notify_account_registered = COALESCE(?, notify_account_registered),
      notify_password_reset = COALESCE(?, notify_password_reset),
      notify_security_change = COALESCE(?, notify_security_change),
      updated_at = ?
     WHERE parent_id = ?`
  ).run(
    nextEmail,
    emailChanged ? 0 : current.emailVerified ? 1 : 0,
    emailChanged ? 'unverified' : current.verificationStatus,
    emailChanged ? 1 : 0,
    emailChanged ? 1 : 0,
    typeof patch.enabled === 'boolean' ? (patch.enabled ? 1 : 0) : null,
    typeof patch.gmailAuthorized === 'boolean' ? (patch.gmailAuthorized ? 1 : 0) : null,
    patch.digestMode && ['instant', 'critical_only', 'daily_summary'].includes(patch.digestMode)
      ? patch.digestMode
      : null,
    typeof patch.notifyPairingRequested === 'boolean' ? (patch.notifyPairingRequested ? 1 : 0) : null,
    typeof patch.notifyDeviceConnected === 'boolean' ? (patch.notifyDeviceConnected ? 1 : 0) : null,
    typeof patch.notifyDeviceDisconnected === 'boolean' ? (patch.notifyDeviceDisconnected ? 1 : 0) : null,
    typeof patch.notifySecurityAlert === 'boolean' ? (patch.notifySecurityAlert ? 1 : 0) : null,
    typeof patch.notifyScreenTimeLimit === 'boolean' ? (patch.notifyScreenTimeLimit ? 1 : 0) : null,
    typeof patch.notifyParentalAlert === 'boolean' ? (patch.notifyParentalAlert ? 1 : 0) : null,
    typeof patch.notifyAccountRegistered === 'boolean' ? (patch.notifyAccountRegistered ? 1 : 0) : null,
    typeof patch.notifyPasswordReset === 'boolean' ? (patch.notifyPasswordReset ? 1 : 0) : null,
    typeof patch.notifySecurityChange === 'boolean' ? (patch.notifySecurityChange ? 1 : 0) : null,
    nowIso,
    parentId
  );

  const updated = db
    .prepare('SELECT * FROM email_settings WHERE parent_id = ?')
    .get(parentId) as unknown as EmailSettingsRow;
  return mapEmailSettingsRow(updated);
}

export function listEmailDeliveryLogs(db: DatabaseSync, parentId: string): EmailDeliveryLog[] {
  const rows = db
    .prepare(
      `SELECT id, parent_id, recipient_email, event_type, event_key, subject, status, attempts,
              provider, provider_message_id, error_message, device_id, created_at, updated_at
       FROM email_delivery_logs
       WHERE parent_id = ?
       ORDER BY created_at DESC LIMIT 60`
    )
    .all(parentId) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    parentId: String(r.parent_id),
    recipientEmail: String(r.recipient_email),
    eventType: String(r.event_type) as EmailEventType,
    eventKey: String(r.event_key),
    subject: String(r.subject),
    status: String(r.status) as EmailDeliveryLog['status'],
    attempts: Number(r.attempts ?? 0),
    provider: String(r.provider) as EmailDeliveryLog['provider'],
    providerMessageId: (r.provider_message_id as string | null) ?? null,
    errorMessage: (r.error_message as string | null) ?? null,
    deviceId: (r.device_id as string | null) ?? null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  }));
}

function isCategoryEnabled(settings: EmailSettings, eventType: EmailEventType): boolean {
  switch (eventType) {
    case 'pairing_requested':
      return settings.notifyPairingRequested;
    case 'device_connected':
      return settings.notifyDeviceConnected;
    case 'device_disconnected':
      return settings.notifyDeviceDisconnected;
    case 'security_alert':
      return settings.notifySecurityAlert;
    case 'screen_time_limit_reached':
      return settings.notifyScreenTimeLimit;
    case 'parental_control_alert':
      return settings.notifyParentalAlert;
    case 'account_registered':
      return settings.notifyAccountRegistered;
    case 'password_reset_requested':
      return settings.notifyPasswordReset;
    case 'security_change':
      return settings.notifySecurityChange;
    case 'email_verification':
    case 'test_email':
      return true;
  }
}

async function resolveServerGmailAccessToken(): Promise<{
  accessToken: string | null;
  senderEmail?: string;
  error?: string;
}> {
  const clientId = (process.env.GMAIL_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GMAIL_CLIENT_SECRET || '').trim();
  const refreshToken = (process.env.GMAIL_REFRESH_TOKEN || '').trim();
  const senderEmail = (process.env.GMAIL_SENDER_EMAIL || '').trim() || undefined;

  if (!clientId || !clientSecret || !refreshToken) {
    return {
      accessToken: null,
      senderEmail,
      error:
        'Gmail OAuth credentials are not configured yet. Authorize Gmail OAuth in Email Settings or configure GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, and GMAIL_REFRESH_TOKEN on the server.',
    };
  }

  try {
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }).toString(),
    });
    const data = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      error_description?: string;
      error?: string;
    };
    if (!res.ok || !data.access_token) {
      return {
        accessToken: null,
        senderEmail,
        error: data.error_description || data.error || `OAuth token refresh failed (${res.status})`,
      };
    }
    return { accessToken: data.access_token, senderEmail };
  } catch (err) {
    return {
      accessToken: null,
      senderEmail,
      error: err instanceof Error ? err.message : 'Unable to reach Google OAuth token endpoint',
    };
  }
}

async function sendViaGmailApiWithRetry(params: {
  accessToken: string;
  raw: string;
  maxAttempts?: number;
}): Promise<{ ok: boolean; attempts: number; messageId?: string; error?: string }> {
  const maxAttempts = params.maxAttempts ?? 3;
  let lastError = 'Unknown Gmail API error';

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ raw: params.raw }),
      });

      const body = (await res.json().catch(() => ({}))) as {
        id?: string;
        error?: { message?: string; code?: number };
      };

      if (res.ok && body.id) {
        return { ok: true, attempts: attempt, messageId: body.id };
      }

      lastError = body.error?.message || `Gmail API HTTP ${res.status}`;
      const isTransient = res.status === 429 || res.status >= 500;
      if (!isTransient || attempt === maxAttempts) {
        return { ok: false, attempts: attempt, error: lastError };
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Network error sending email';
      if (attempt === maxAttempts) {
        return { ok: false, attempts: attempt, error: lastError };
      }
    }

    await new Promise((resolve) => setTimeout(resolve, attempt * 350));
  }

  return { ok: false, attempts: maxAttempts, error: lastError };
}

export async function dispatchEmailNotification(
  db: DatabaseSync,
  params: {
    parentId: string;
    eventType: EmailEventType;
    eventKey: string;
    deviceId?: string | null;
    deviceName?: string;
    childName?: string;
    title?: string;
    summary?: string;
    severity?: 'info' | 'warning' | 'critical';
    details?: Record<string, string | number | boolean | null | undefined>;
    verificationCode?: string;
    gmailAccessToken?: string | null;
    recipientOverride?: string;
    force?: boolean;
  }
): Promise<{
  status: EmailDeliveryLog['status'];
  logId: string;
  deduplicated?: boolean;
  providerMessageId?: string | null;
  error?: string | null;
}> {
  const existingLog = db
    .prepare('SELECT id, status, provider_message_id, error_message FROM email_delivery_logs WHERE event_key = ?')
    .get(params.eventKey) as
    | { id: string; status: EmailDeliveryLog['status']; provider_message_id: string | null; error_message: string | null }
    | undefined;

  if (existingLog && existingLog.status === 'sent' && !params.force) {
    return {
      status: 'sent',
      logId: existingLog.id,
      deduplicated: true,
      providerMessageId: existingLog.provider_message_id,
    };
  }

  const profile = db
    .prepare(
      `SELECT p.email, p.full_name, a.family_name
       FROM profiles p
       LEFT JOIN parent_accounts a ON a.profile_id = p.id
       WHERE p.id = ?`
    )
    .get(params.parentId) as { email: string; full_name: string; family_name?: string } | undefined;

  const settings = ensureEmailSettingsRow(db, params.parentId, profile?.email || '');
  const recipientEmail = (params.recipientOverride || settings.notificationEmail || profile?.email || '')
    .trim()
    .toLowerCase();

  const dashboardUrl =
    process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
      ? process.env.APP_URL.replace(/\/$/, '')
      : 'https://ais-pre-fpjfxm7n3uccbh5buhofbm-877216945243.us-east1.run.app';

  const rendered = renderNotificationEmail({
    eventType: params.eventType,
    recipientEmail,
    parentName: profile?.full_name || 'Guardian',
    familyName: profile?.family_name || 'Family Console',
    deviceName: params.deviceName,
    childName: params.childName,
    title: params.title,
    summary: params.summary,
    details: params.details,
    verificationCode: params.verificationCode,
    dashboardUrl,
  });

  const nowIso = new Date().toISOString();
  const logId = existingLog?.id || crypto.randomUUID();
  const isTransactionalExempt =
    params.force ||
    params.eventType === 'email_verification' ||
    params.eventType === 'test_email' ||
    params.eventType === 'password_reset_requested' ||
    params.eventType === 'account_registered';

  const recordLog = (
    status: EmailDeliveryLog['status'],
    attempts: number,
    provider: EmailDeliveryLog['provider'],
    providerMessageId: string | null,
    errorMessage: string | null
  ) => {
    if (existingLog) {
      db.prepare(
        `UPDATE email_delivery_logs
         SET recipient_email = ?, subject = ?, status = ?, attempts = ?, provider = ?,
             provider_message_id = ?, error_message = ?, updated_at = ?
         WHERE id = ?`
      ).run(recipientEmail, rendered.subject, status, attempts, provider, providerMessageId, errorMessage, nowIso, logId);
    } else {
      db.prepare(
        `INSERT INTO email_delivery_logs (
          id, parent_id, recipient_email, event_type, event_key, subject, status, attempts,
          provider, provider_message_id, error_message, device_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        logId,
        params.parentId,
        recipientEmail,
        params.eventType,
        params.eventKey,
        rendered.subject,
        status,
        attempts,
        provider,
        providerMessageId,
        errorMessage,
        params.deviceId ?? null,
        nowIso,
        nowIso
      );
    }
  };

  if (!recipientEmail) {
    recordLog('skipped_unverified', 0, 'gmail_oauth', null, 'No notification email configured');
    return { status: 'skipped_unverified', logId, error: 'No notification email configured' };
  }

  if (!isTransactionalExempt) {
    if (!settings.enabled || !isCategoryEnabled(settings, params.eventType)) {
      recordLog('skipped_disabled', 0, 'gmail_oauth', null, 'Notification category disabled in Email Settings');
      return { status: 'skipped_disabled', logId };
    }
    if (
      settings.digestMode === 'critical_only' &&
      params.severity !== 'critical' &&
      !['security_alert', 'security_change', 'pairing_requested'].includes(params.eventType)
    ) {
      recordLog('skipped_disabled', 0, 'gmail_oauth', null, 'Filtered by Critical Only digest preference');
      return { status: 'skipped_disabled', logId };
    }
    if (!settings.emailVerified) {
      recordLog('skipped_unverified', 0, 'gmail_oauth', null, 'Notification email address is not yet verified');
      return { status: 'skipped_unverified', logId };
    }
  }

  let accessToken = params.gmailAccessToken?.trim() || '';
  let senderEmail: string | undefined;
  let provider: EmailDeliveryLog['provider'] = accessToken ? 'gmail_api_user' : 'gmail_oauth';

  if (!accessToken) {
    const serverCreds = await resolveServerGmailAccessToken();
    if (!serverCreds.accessToken) {
      recordLog('failed', 1, provider, null, serverCreds.error || 'Missing Gmail OAuth credentials');
      return { status: 'failed', logId, error: serverCreds.error };
    }
    accessToken = serverCreds.accessToken;
    senderEmail = serverCreds.senderEmail;
  }

  const raw = buildRawGmailMessage({
    to: recipientEmail,
    from: senderEmail,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
  });

  const delivery = await sendViaGmailApiWithRetry({ accessToken, raw, maxAttempts: 3 });
  if (delivery.ok) {
    recordLog('sent', delivery.attempts, provider, delivery.messageId || null, null);
    if (params.gmailAccessToken) {
      db.prepare('UPDATE email_settings SET gmail_authorized = 1, updated_at = ? WHERE parent_id = ?').run(
        new Date().toISOString(),
        params.parentId
      );
    }
    return {
      status: 'sent',
      logId,
      providerMessageId: delivery.messageId || null,
    };
  }

  recordLog('failed', delivery.attempts, provider, null, delivery.error || 'Gmail delivery failed');
  return {
    status: 'failed',
    logId,
    error: delivery.error || 'Gmail delivery failed',
  };
}

export async function requestEmailVerification(
  db: DatabaseSync,
  params: {
    parentId: string;
    email: string;
    gmailAccessToken?: string | null;
    sha256Fn: (val: string) => string;
  }
): Promise<{
  verificationStatus: EmailSettings['verificationStatus'];
  emailVerified: boolean;
  deliveryStatus: EmailDeliveryLog['status'];
  error?: string | null;
}> {
  const cleanEmail = params.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Please enter a valid notification email address.');
  }

  const code = String(crypto.randomInt(100000, 999999));
  const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
  const nowIso = new Date().toISOString();

  ensureEmailSettingsRow(db, params.parentId, cleanEmail);
  db.prepare(
    `UPDATE email_settings
     SET notification_email = ?, email_verified = 0, verification_status = 'pending',
         verification_code_hash = ?, verification_expires_at = ?, updated_at = ?
     WHERE parent_id = ?`
  ).run(cleanEmail, params.sha256Fn(code), expiresAt, nowIso, params.parentId);

  const delivery = await dispatchEmailNotification(db, {
    parentId: params.parentId,
    eventType: 'email_verification',
    eventKey: `verify_${params.parentId}_${Date.now()}`,
    verificationCode: code,
    recipientOverride: cleanEmail,
    gmailAccessToken: params.gmailAccessToken,
    summary:
      'Use the 6-digit verification code below to confirm this email address for real-time parental alerts and security notifications.',
    force: true,
  });

  return {
    verificationStatus: 'pending',
    emailVerified: false,
    deliveryStatus: delivery.status,
    error: delivery.error,
  };
}

export function confirmEmailVerification(
  db: DatabaseSync,
  params: {
    parentId: string;
    code?: string;
    verifiedAuthEmail?: string | null;
    sha256Fn: (val: string) => string;
  }
): EmailSettings {
  const row = db
    .prepare('SELECT * FROM email_settings WHERE parent_id = ?')
    .get(params.parentId) as EmailSettingsRow | undefined;

  if (!row) {
    throw new Error('Email settings have not been initialized yet.');
  }

  const matchesVerifiedAuth =
    Boolean(params.verifiedAuthEmail) &&
    params.verifiedAuthEmail!.trim().toLowerCase() === row.notification_email.trim().toLowerCase();

  if (!matchesVerifiedAuth) {
    const cleanCode = (params.code || '').trim();
    if (!cleanCode || !row.verification_code_hash || !row.verification_expires_at) {
      throw new Error('Verification code is required. Request a new code first.');
    }
    if (new Date(row.verification_expires_at).getTime() < Date.now()) {
      throw new Error('Verification code has expired. Request a new code.');
    }
    if (row.verification_code_hash !== params.sha256Fn(cleanCode)) {
      throw new Error('Invalid verification code.');
    }
  }

  db.prepare(
    `UPDATE email_settings
     SET email_verified = 1, verification_status = 'verified', verification_code_hash = NULL,
         verification_expires_at = NULL, updated_at = ?
     WHERE parent_id = ?`
  ).run(new Date().toISOString(), params.parentId);

  const updated = db
    .prepare('SELECT * FROM email_settings WHERE parent_id = ?')
    .get(params.parentId) as unknown as EmailSettingsRow;
  return mapEmailSettingsRow(updated);
}
