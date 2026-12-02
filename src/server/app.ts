import crypto from 'node:crypto';
import express, { type Request, type Response, type NextFunction } from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import QRCode from 'qrcode';
import { type DatabaseSync } from 'node:sqlite';
import { getDb, sha256 } from './db.ts';
import {
  buildOtpAuthUri,
  createSession,
  dispatchFcmNotification,
  generateTotpSecret,
  hashPassword,
  recordAuditLog,
  verifyPassword,
  verifyTotpCode,
} from './security.ts';
import { realtimeHub } from './realtime.ts';
import { verifyFirebaseIdToken } from './firebaseAuth.ts';
import {
  confirmEmailVerification,
  dispatchEmailNotification,
  ensureEmailSettingsRow,
  listEmailDeliveryLogs,
  requestEmailVerification,
  updateEmailSettings,
} from './email.ts';
import type { EmailEventType } from '../types.ts';

function getHeaderGmailToken(req: Request): string | null {
  const raw = req.headers['x-gmail-access-token'];
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  return null;
}

export interface AuthContext {
  parentId: string;
  email: string;
  fullName: string;
  role: string;
  sessionId: string;
}

export interface AuthedRequest extends Request {
  auth?: AuthContext;
  deviceAuth?: { deviceId: string; parentId: string; deviceName: string };
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) return fwd.split(',')[0].trim();
  return req.socket.remoteAddress || '127.0.0.1';
}

function createNotification(
  db: DatabaseSync,
  params: {
    parentId: string;
    deviceId?: string | null;
    eventType: string;
    severity?: 'info' | 'warning' | 'critical';
    title: string;
    message: string;
  }
) {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  db.prepare(`
    INSERT INTO device_notifications (id, parent_id, device_id, event_type, severity, title, message, is_read, fcm_dispatched, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?)
  `).run(id, params.parentId, params.deviceId ?? null, params.eventType, params.severity ?? 'info', params.title, params.message, createdAt);

  const notification = {
    id,
    parent_id: params.parentId,
    device_id: params.deviceId ?? null,
    event_type: params.eventType,
    severity: params.severity ?? 'info',
    title: params.title,
    message: params.message,
    is_read: 0,
    created_at: createdAt,
  };

  realtimeHub.broadcastToParent(params.parentId, {
    type: 'notification:new',
    payload: notification,
  });

  const parent = db.prepare('SELECT fcm_token FROM profiles WHERE id = ?').get(params.parentId) as
    | { fcm_token: string | null }
    | undefined;
  if (parent?.fcm_token) {
    void dispatchFcmNotification({
      token: parent.fcm_token,
      title: params.title,
      body: params.message,
      data: { event_type: params.eventType, device_id: params.deviceId || '' },
    }).then((sent) => {
      if (sent) {
        try {
          db.prepare('UPDATE device_notifications SET fcm_dispatched = 1 WHERE id = ?').run(id);
        } catch {
          // ignore
        }
      }
    });
  }

  return notification;
}

export function createApiApp(customDb?: DatabaseSync, options?: { authRateLimitMax?: number }) {
  const app = express();
  app.set('trust proxy', 1);

  const getDatabase = () => customDb || getDb();

  realtimeHub.onDeviceDisconnected(({ parentId, deviceId, disconnectedAt }) => {
    try {
      const db = getDatabase();
      const dev = db
        .prepare('SELECT device_name, child_name FROM child_devices WHERE id = ? AND parent_id = ?')
        .get(deviceId, parentId) as { device_name: string; child_name: string } | undefined;
      const devName = dev?.device_name || 'Child Android Device';
      createNotification(db, {
        parentId,
        deviceId,
        eventType: 'device_disconnected',
        severity: 'warning',
        title: `${devName} disconnected`,
        message: 'Live telemetry connection closed. Last-known state preserved.',
      });
      void dispatchEmailNotification(db, {
        parentId,
        deviceId,
        deviceName: devName,
        childName: dev?.child_name,
        eventType: 'device_disconnected',
        eventKey: `disc_${deviceId}_${disconnectedAt.slice(0, 16)}`,
        severity: 'warning',
        title: `${devName} Disconnected`,
        summary: `${devName} (${dev?.child_name || 'Child'}) went offline or closed its telemetry WebSocket connection.`,
        details: { Status: 'Offline', 'Disconnected At': disconnectedAt },
      }).catch(() => {});
    } catch {
      // ignore if DB already closed during test teardown
    }
  });

  app.use(
    helmet({
      contentSecurityPolicy: false,
      frameguard: false,
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: false,
      crossOriginResourcePolicy: false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    })
  );
  app.use(express.json({ limit: '1mb' }));

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: options?.authRateLimitMax ?? 40,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication attempts. Please wait a few minutes.' },
  });

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Rate limit exceeded. Slow down requests.' },
  });

  app.use('/api', apiLimiter);

  // Middleware: Parent Admin authentication (supports SQLite session OR verified Firebase ID Token)
  const requireAuth = async (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      const header = req.headers.authorization;
      if (!header || !header.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }
      const token = header.slice(7).trim();
      if (!token) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }

      const db = getDatabase();
      const session = db
        .prepare(
          `SELECT s.id as session_id, s.parent_id, s.pending_2fa, s.revoked_at, s.expires_at,
                  p.email, p.full_name, p.role
           FROM device_sessions s
           JOIN profiles p ON p.id = s.parent_id
           WHERE s.token_hash = ? AND s.session_type IN ('admin_web', 'admin_mobile')`
        )
        .get(sha256(token)) as
        | {
            session_id: string;
            parent_id: string;
            pending_2fa: number;
            revoked_at: string | null;
            expires_at: string;
            email: string;
            full_name: string;
            role: string;
          }
        | undefined;

      if (session) {
        if (session.revoked_at || new Date(session.expires_at).getTime() < Date.now()) {
          res.status(401).json({ error: 'Session expired or revoked' });
          return;
        }
        if (session.pending_2fa) {
          res.status(403).json({ error: 'Two-factor verification required', requires2fa: true });
          return;
        }
        db.prepare('UPDATE device_sessions SET last_active_at = ? WHERE id = ?').run(
          new Date().toISOString(),
          session.session_id
        );
        req.auth = {
          parentId: session.parent_id,
          email: session.email,
          fullName: session.full_name,
          role: session.role,
          sessionId: session.session_id,
        };
        next();
        return;
      }

      // Fallback: Verify Firebase ID Token (Starter Tier safe, zero IAM)
      const fbUser = await verifyFirebaseIdToken(token);
      if (!fbUser) {
        res.status(401).json({ error: 'Session expired or invalid token' });
        return;
      }
      if (!fbUser.emailVerified) {
        res.status(403).json({ error: 'Verified email address required' });
        return;
      }

      db.prepare(
        `INSERT OR IGNORE INTO profiles (id, email, full_name, role, theme_preference)
         VALUES (?, ?, ?, 'parent_admin', 'light')`
      ).run(fbUser.uid, fbUser.email, fbUser.name);

      db.prepare(
        `INSERT OR IGNORE INTO parent_accounts (id, profile_id, family_name, password_hash, last_login_at)
         VALUES (?, ?, ?, 'firebase_auth_managed', ?)`
      ).run(fbUser.uid, fbUser.uid, `${fbUser.name.split(' ')[0]}'s Family`, new Date().toISOString());

      ensureEmailSettingsRow(db, fbUser.uid, fbUser.email, true);

      req.auth = {
        parentId: fbUser.uid,
        email: fbUser.email,
        fullName: fbUser.name,
        role: 'parent_admin',
        sessionId: 'firebase',
      };
      next();
    } catch (err) {
      next(err);
    }
  };

  // Middleware: Child Device authentication
  const requireDeviceAuth = (req: AuthedRequest, res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({ error: 'Device token required' });
      return;
    }
    const db = getDatabase();
    const device = db
      .prepare('SELECT id, parent_id, device_name FROM child_devices WHERE device_secret_hash = ?')
      .get(sha256(token)) as { id: string; parent_id: string; device_name: string } | undefined;
    if (!device) {
      res.status(401).json({ error: 'Invalid device credentials' });
      return;
    }
    req.deviceAuth = {
      deviceId: device.id,
      parentId: device.parent_id,
      deviceName: device.device_name,
    };
    next();
  };

  // Health & bootstrap check
  app.get('/api/health', (_req, res) => {
    const db = getDatabase();
    const count = db.prepare('SELECT COUNT(*) as cnt FROM profiles').get() as { cnt: number };
    res.json({
      status: 'ok',
      hasRegisteredParents: count.cnt > 0,
      supabaseConfigured: Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY),
      fcmConfigured: Boolean(process.env.FIREBASE_PROJECT_ID),
      emailConfigured: Boolean(
        process.env.GMAIL_CLIENT_ID && process.env.GMAIL_CLIENT_SECRET && process.env.GMAIL_REFRESH_TOKEN
      ),
    });
  });

  // ============================================================================
  // 1. AUTHENTICATION & ACCOUNT MANAGEMENT
  // ============================================================================

  app.post('/api/auth/register', authLimiter, (req, res) => {
    const { email, password, fullName, familyName } = req.body as {
      email?: string;
      password?: string;
      fullName?: string;
      familyName?: string;
    };

    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanName = (fullName || '').trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Valid email address is required' });
      return;
    }
    if (!password || password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters' });
      return;
    }
    if (!cleanName) {
      res.status(400).json({ error: 'Full name is required' });
      return;
    }

    const db = getDatabase();
    const existing = db.prepare('SELECT id FROM profiles WHERE email = ?').get(cleanEmail);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists' });
      return;
    }

    const parentId = crypto.randomUUID();
    const accountId = crypto.randomUUID();
    const passwordHash = hashPassword(password);

    db.prepare(`
      INSERT INTO profiles (id, email, full_name, avatar_url, role, theme_preference)
      VALUES (?, ?, ?, ?, 'parent_admin', 'light')
    `).run(parentId, cleanEmail, cleanName, '/src/assets/images/avatar_parent_guardian_1796193823728.jpg');

    db.prepare(`
      INSERT INTO parent_accounts (id, profile_id, family_name, password_hash, last_login_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(accountId, parentId, (familyName || `${cleanName.split(' ')[0]}'s Family`).trim(), passwordHash, new Date().toISOString());

    const session = createSession(db, {
      parentId,
      sessionType: 'admin_web',
      deviceLabel: req.headers['user-agent']?.includes('Mobile') ? 'Mobile Browser' : 'Admin Web Console',
      ipAddress: getClientIp(req),
      userAgent: String(req.headers['user-agent'] || ''),
    });

    ensureEmailSettingsRow(db, parentId, cleanEmail, false);

    recordAuditLog(db, {
      parentId,
      actorEmail: cleanEmail,
      action: 'auth.register',
      resourceType: 'profile',
      resourceId: parentId,
      ipAddress: getClientIp(req),
    });

    void dispatchEmailNotification(db, {
      parentId,
      eventType: 'account_registered',
      eventKey: `reg_${parentId}`,
      severity: 'info',
      title: 'Welcome to PARENTAL ACCESS',
      summary: `Your parent administrator account (${cleanEmail}) has been registered and linked to ${(familyName || `${cleanName.split(' ')[0]}'s Family`).trim()}.`,
      details: { Account: cleanEmail, Role: 'Primary Guardian' },
      gmailAccessToken: getHeaderGmailToken(req),
    }).catch(() => {});

    res.status(201).json({
      token: session.token,
      expiresAt: session.expiresAt,
      requires2fa: false,
      user: {
        id: parentId,
        email: cleanEmail,
        fullName: cleanName,
        role: 'parent_admin',
        familyName: (familyName || `${cleanName.split(' ')[0]}'s Family`).trim(),
        avatarUrl: '/src/assets/images/avatar_parent_guardian_1796193823728.jpg',
        twoFactorEnabled: false,
      },
    });
  });

  app.post('/api/auth/login', authLimiter, (req, res) => {
    const { email, password } = req.body as { email?: string; password?: string };
    const cleanEmail = (email || '').trim().toLowerCase();
    if (!cleanEmail || !password) {
      res.status(400).json({ error: 'Email and password are required' });
      return;
    }

    const db = getDatabase();
    const row = db
      .prepare(
        `SELECT p.id, p.email, p.full_name, p.avatar_url, p.role, p.theme_preference,
                a.family_name, a.password_hash, a.two_factor_enabled
         FROM profiles p
         JOIN parent_accounts a ON a.profile_id = p.id
         WHERE p.email = ?`
      )
      .get(cleanEmail) as
      | {
          id: string;
          email: string;
          full_name: string;
          avatar_url: string | null;
          role: string;
          theme_preference: string;
          family_name: string;
          password_hash: string;
          two_factor_enabled: number;
        }
      | undefined;

    if (!row || !verifyPassword(password, row.password_hash)) {
      recordAuditLog(db, {
        parentId: row?.id ?? null,
        actorEmail: cleanEmail,
        action: 'auth.login_failed',
        resourceType: 'profile',
        ipAddress: getClientIp(req),
      });
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const needs2fa = row.two_factor_enabled === 1;
    const session = createSession(db, {
      parentId: row.id,
      sessionType: 'admin_web',
      deviceLabel: req.headers['user-agent']?.includes('Mobile') ? 'Mobile Browser' : 'Admin Web Console',
      ipAddress: getClientIp(req),
      userAgent: String(req.headers['user-agent'] || ''),
      pending2fa: needs2fa,
      ttlHours: needs2fa ? 0.25 : 24 * 7,
    });

    if (!needs2fa) {
      db.prepare('UPDATE parent_accounts SET last_login_at = ? WHERE profile_id = ?').run(
        new Date().toISOString(),
        row.id
      );
      recordAuditLog(db, {
        parentId: row.id,
        actorEmail: row.email,
        action: 'auth.login_success',
        resourceType: 'session',
        resourceId: session.sessionId,
        ipAddress: getClientIp(req),
      });
    }

    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      requires2fa: needs2fa,
      user: {
        id: row.id,
        email: row.email,
        fullName: row.full_name,
        role: row.role,
        familyName: row.family_name,
        avatarUrl: row.avatar_url,
        themePreference: row.theme_preference,
        twoFactorEnabled: needs2fa,
      },
    });
  });

  app.post('/api/auth/verify-2fa', authLimiter, (req, res) => {
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const { code } = req.body as { code?: string };

    if (!token || !code) {
      res.status(400).json({ error: 'Pending session token and 6-digit verification code are required' });
      return;
    }

    const db = getDatabase();
    const session = db
      .prepare(
        `SELECT s.id, s.parent_id, s.expires_at, s.revoked_at, p.email, p.full_name, p.role, p.avatar_url,
                a.family_name, a.two_factor_secret
         FROM device_sessions s
         JOIN profiles p ON p.id = s.parent_id
         JOIN parent_accounts a ON a.profile_id = p.id
         WHERE s.token_hash = ?`
      )
      .get(sha256(token)) as
      | {
          id: string;
          parent_id: string;
          expires_at: string;
          revoked_at: string | null;
          email: string;
          full_name: string;
          role: string;
          avatar_url: string | null;
          family_name: string;
          two_factor_secret: string | null;
        }
      | undefined;

    if (!session || session.revoked_at || new Date(session.expires_at).getTime() < Date.now() || !session.two_factor_secret) {
      res.status(401).json({ error: 'Invalid or expired 2FA session' });
      return;
    }

    if (!verifyTotpCode(session.two_factor_secret, code)) {
      recordAuditLog(db, {
        parentId: session.parent_id,
        actorEmail: session.email,
        action: 'auth.2fa_failed',
        resourceType: 'session',
        resourceId: session.id,
        ipAddress: getClientIp(req),
      });
      res.status(401).json({ error: 'Invalid authenticator code' });
      return;
    }

    const extendedExpiry = new Date(Date.now() + 7 * 24 * 3600_000).toISOString();
    db.prepare('UPDATE device_sessions SET pending_2fa = 0, expires_at = ?, last_active_at = ? WHERE id = ?').run(
      extendedExpiry,
      new Date().toISOString(),
      session.id
    );
    db.prepare('UPDATE parent_accounts SET last_login_at = ? WHERE profile_id = ?').run(
      new Date().toISOString(),
      session.parent_id
    );

    recordAuditLog(db, {
      parentId: session.parent_id,
      actorEmail: session.email,
      action: 'auth.2fa_verified',
      resourceType: 'session',
      resourceId: session.id,
      ipAddress: getClientIp(req),
    });

    res.json({
      verified: true,
      expiresAt: extendedExpiry,
      user: {
        id: session.parent_id,
        email: session.email,
        fullName: session.full_name,
        role: session.role,
        familyName: session.family_name,
        avatarUrl: session.avatar_url,
        twoFactorEnabled: true,
      },
    });
  });

  app.post('/api/auth/forgot-password', authLimiter, (req, res) => {
    const { email } = req.body as { email?: string };
    const cleanEmail = (email || '').trim().toLowerCase();
    if (!cleanEmail) {
      res.status(400).json({ error: 'Email is required' });
      return;
    }

    const db = getDatabase();
    const row = db.prepare('SELECT id FROM profiles WHERE email = ?').get(cleanEmail) as { id: string } | undefined;
    if (row) {
      const resetToken = crypto.randomBytes(24).toString('hex');
      const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
      db.prepare('UPDATE parent_accounts SET reset_token_hash = ?, reset_token_expires_at = ? WHERE profile_id = ?').run(
        sha256(resetToken),
        expiresAt,
        row.id
      );
      recordAuditLog(db, {
        parentId: row.id,
        actorEmail: cleanEmail,
        action: 'auth.password_reset_requested',
        resourceType: 'profile',
        resourceId: row.id,
        ipAddress: getClientIp(req),
      });
      void dispatchEmailNotification(db, {
        parentId: row.id,
        eventType: 'password_reset_requested',
        eventKey: `pwreset_${row.id}_${Date.now()}`,
        severity: 'warning',
        title: 'Password Reset Requested',
        summary: `A password reset request was submitted for ${cleanEmail} from IP ${getClientIp(req)}. If this was not you, review active sessions immediately.`,
        details: { 'Requested By IP': getClientIp(req), 'Expires In': '15 minutes' },
        recipientOverride: cleanEmail,
      }).catch(() => {});
    }

    res.json({
      message: 'If an account matches that email, password reset instructions have been issued.',
    });
  });

  app.post('/api/auth/reset-password', authLimiter, (req, res) => {
    const { email, resetToken, newPassword } = req.body as {
      email?: string;
      resetToken?: string;
      newPassword?: string;
    };
    const cleanEmail = (email || '').trim().toLowerCase();
    if (!cleanEmail || !resetToken || !newPassword || newPassword.length < 8) {
      res.status(400).json({ error: 'Valid email, reset token, and password (8+ chars) are required' });
      return;
    }

    const db = getDatabase();
    const account = db
      .prepare(
        `SELECT a.profile_id, a.reset_token_hash, a.reset_token_expires_at
         FROM parent_accounts a
         JOIN profiles p ON p.id = a.profile_id
         WHERE p.email = ?`
      )
      .get(cleanEmail) as
      | { profile_id: string; reset_token_hash: string | null; reset_token_expires_at: string | null }
      | undefined;

    if (
      !account ||
      !account.reset_token_hash ||
      !account.reset_token_expires_at ||
      new Date(account.reset_token_expires_at).getTime() < Date.now() ||
      account.reset_token_hash !== sha256(resetToken)
    ) {
      res.status(400).json({ error: 'Invalid or expired password reset token' });
      return;
    }

    db.prepare(
      'UPDATE parent_accounts SET password_hash = ?, reset_token_hash = NULL, reset_token_expires_at = NULL WHERE profile_id = ?'
    ).run(hashPassword(newPassword), account.profile_id);

    db.prepare('UPDATE device_sessions SET revoked_at = ? WHERE parent_id = ?').run(
      new Date().toISOString(),
      account.profile_id
    );

    recordAuditLog(db, {
      parentId: account.profile_id,
      actorEmail: cleanEmail,
      action: 'auth.password_reset_completed',
      resourceType: 'profile',
      resourceId: account.profile_id,
      ipAddress: getClientIp(req),
    });

    res.json({ reset: true });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    db.prepare('UPDATE device_sessions SET revoked_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      req.auth!.sessionId
    );
    recordAuditLog(db, {
      parentId: req.auth!.parentId,
      actorEmail: req.auth!.email,
      action: 'auth.logout',
      resourceType: 'session',
      resourceId: req.auth!.sessionId,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    const row = db
      .prepare(
        `SELECT p.id, p.email, p.full_name, p.avatar_url, p.role, p.theme_preference, p.fcm_token,
                p.language_preference, p.sound_enabled, p.auto_sync_enabled, p.sync_interval_seconds,
                p.push_notifications_enabled, p.privacy_retention_days, p.location_checkin_enabled,
                a.family_name, a.two_factor_enabled, a.last_login_at
         FROM profiles p
         JOIN parent_accounts a ON a.profile_id = p.id
         WHERE p.id = ?`
      )
      .get(req.auth!.parentId) as Record<string, unknown> | undefined;

    res.json({
      user: row
        ? {
            id: row.id,
            email: row.email,
            fullName: row.full_name,
            avatarUrl: row.avatar_url,
            role: row.role,
            themePreference: row.theme_preference,
            familyName: row.family_name,
            twoFactorEnabled: row.two_factor_enabled === 1,
            lastLoginAt: row.last_login_at,
            fcmRegistered: Boolean(row.fcm_token),
            languagePreference: (row.language_preference as 'en' | 'fr' | 'ht') || 'en',
            soundEnabled: row.sound_enabled !== 0,
            autoSyncEnabled: row.auto_sync_enabled !== 0,
            syncIntervalSeconds: Number(row.sync_interval_seconds ?? 30),
            pushNotificationsEnabled: row.push_notifications_enabled !== 0,
            privacyRetentionDays: Number(row.privacy_retention_days ?? 90),
            locationCheckInEnabled: row.location_checkin_enabled === 1,
          }
        : null,
    });
  });

  // ============================================================================
  // 2. PROFILE, FAMILY GUARDIANS & SECURITY SETTINGS (2FA, SESSIONS, AUDIT LOGS)
  // ============================================================================

  app.patch('/api/profile', requireAuth, (req: AuthedRequest, res) => {
    const {
      fullName,
      familyName,
      themePreference,
      fcmToken,
      avatarUrl,
      languagePreference,
      soundEnabled,
      autoSyncEnabled,
      syncIntervalSeconds,
      pushNotificationsEnabled,
      privacyRetentionDays,
      locationCheckInEnabled,
    } = req.body as {
      fullName?: string;
      familyName?: string;
      themePreference?: 'light' | 'dark' | 'system';
      fcmToken?: string;
      avatarUrl?: string;
      languagePreference?: 'en' | 'fr' | 'ht';
      soundEnabled?: boolean;
      autoSyncEnabled?: boolean;
      syncIntervalSeconds?: number;
      pushNotificationsEnabled?: boolean;
      privacyRetentionDays?: number;
      locationCheckInEnabled?: boolean;
    };

    const db = getDatabase();
    const nowIso = new Date().toISOString();
    if (fullName?.trim()) {
      db.prepare('UPDATE profiles SET full_name = ?, updated_at = ? WHERE id = ?').run(
        fullName.trim().slice(0, 100),
        nowIso,
        req.auth!.parentId
      );
    }
    if (avatarUrl?.trim()) {
      db.prepare('UPDATE profiles SET avatar_url = ?, updated_at = ? WHERE id = ?').run(
        avatarUrl.trim().slice(0, 200000),
        nowIso,
        req.auth!.parentId
      );
    }
    if (themePreference && ['light', 'dark', 'system'].includes(themePreference)) {
      db.prepare('UPDATE profiles SET theme_preference = ?, updated_at = ? WHERE id = ?').run(
        themePreference,
        nowIso,
        req.auth!.parentId
      );
    }
    if (typeof fcmToken === 'string') {
      db.prepare('UPDATE profiles SET fcm_token = ?, updated_at = ? WHERE id = ?').run(
        fcmToken.trim() || null,
        nowIso,
        req.auth!.parentId
      );
    }
    if (languagePreference && ['en', 'fr', 'ht'].includes(languagePreference)) {
      db.prepare('UPDATE profiles SET language_preference = ?, updated_at = ? WHERE id = ?').run(
        languagePreference,
        nowIso,
        req.auth!.parentId
      );
    }
    if (typeof soundEnabled === 'boolean') {
      db.prepare('UPDATE profiles SET sound_enabled = ?, updated_at = ? WHERE id = ?').run(
        soundEnabled ? 1 : 0,
        nowIso,
        req.auth!.parentId
      );
    }
    if (typeof autoSyncEnabled === 'boolean') {
      db.prepare('UPDATE profiles SET auto_sync_enabled = ?, updated_at = ? WHERE id = ?').run(
        autoSyncEnabled ? 1 : 0,
        nowIso,
        req.auth!.parentId
      );
    }
    if (typeof syncIntervalSeconds === 'number' && Number.isFinite(syncIntervalSeconds)) {
      const clamped = Math.max(10, Math.min(300, Math.round(syncIntervalSeconds)));
      db.prepare('UPDATE profiles SET sync_interval_seconds = ?, updated_at = ? WHERE id = ?').run(
        clamped,
        nowIso,
        req.auth!.parentId
      );
    }
    if (typeof pushNotificationsEnabled === 'boolean') {
      db.prepare('UPDATE profiles SET push_notifications_enabled = ?, updated_at = ? WHERE id = ?').run(
        pushNotificationsEnabled ? 1 : 0,
        nowIso,
        req.auth!.parentId
      );
    }
    if (typeof privacyRetentionDays === 'number' && Number.isFinite(privacyRetentionDays)) {
      const clamped = Math.max(7, Math.min(365, Math.round(privacyRetentionDays)));
      db.prepare('UPDATE profiles SET privacy_retention_days = ?, updated_at = ? WHERE id = ?').run(
        clamped,
        nowIso,
        req.auth!.parentId
      );
    }
    if (typeof locationCheckInEnabled === 'boolean') {
      db.prepare('UPDATE profiles SET location_checkin_enabled = ?, updated_at = ? WHERE id = ?').run(
        locationCheckInEnabled ? 1 : 0,
        nowIso,
        req.auth!.parentId
      );
    }
    if (familyName?.trim()) {
      db.prepare('UPDATE parent_accounts SET family_name = ?, updated_at = ? WHERE profile_id = ?').run(
        familyName.trim().slice(0, 100),
        nowIso,
        req.auth!.parentId
      );
    }

    recordAuditLog(db, {
      parentId: req.auth!.parentId,
      actorEmail: req.auth!.email,
      action: 'profile.updated',
      resourceType: 'profile',
      resourceId: req.auth!.parentId,
      ipAddress: getClientIp(req),
    });

    realtimeHub.broadcastToParent(req.auth!.parentId, {
      type: 'workspace:updated',
      payload: { area: 'profile' },
    });

    const updatedRow = db
      .prepare(
        `SELECT p.id, p.email, p.full_name, p.avatar_url, p.role, p.theme_preference, p.fcm_token,
                p.language_preference, p.sound_enabled, p.auto_sync_enabled, p.sync_interval_seconds,
                p.push_notifications_enabled, p.privacy_retention_days, p.location_checkin_enabled,
                a.family_name, a.two_factor_enabled, a.last_login_at
         FROM profiles p
         JOIN parent_accounts a ON a.profile_id = p.id
         WHERE p.id = ?`
      )
      .get(req.auth!.parentId) as Record<string, unknown> | undefined;

    res.json({
      updated: true,
      user: updatedRow
        ? {
            id: updatedRow.id,
            email: updatedRow.email,
            fullName: updatedRow.full_name,
            avatarUrl: updatedRow.avatar_url,
            role: updatedRow.role,
            themePreference: updatedRow.theme_preference,
            familyName: updatedRow.family_name,
            twoFactorEnabled: updatedRow.two_factor_enabled === 1,
            lastLoginAt: updatedRow.last_login_at,
            fcmRegistered: Boolean(updatedRow.fcm_token),
            languagePreference: (updatedRow.language_preference as 'en' | 'fr' | 'ht') || 'en',
            soundEnabled: updatedRow.sound_enabled !== 0,
            autoSyncEnabled: updatedRow.auto_sync_enabled !== 0,
            syncIntervalSeconds: Number(updatedRow.sync_interval_seconds ?? 30),
            pushNotificationsEnabled: updatedRow.push_notifications_enabled !== 0,
            privacyRetentionDays: Number(updatedRow.privacy_retention_days ?? 90),
            locationCheckInEnabled: updatedRow.location_checkin_enabled === 1,
          }
        : null,
    });
  });

  app.patch('/api/profile/credentials', requireAuth, (req: AuthedRequest, res) => {
    const { currentPassword, newEmail, newPassword } = req.body as {
      currentPassword?: string;
      newEmail?: string;
      newPassword?: string;
    };

    const db = getDatabase();
    const account = db
      .prepare('SELECT password_hash FROM parent_accounts WHERE profile_id = ?')
      .get(req.auth!.parentId) as { password_hash: string } | undefined;

    if (!account) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }

    if (account.password_hash !== 'firebase_auth_managed') {
      if (!currentPassword || !verifyPassword(currentPassword, account.password_hash)) {
        res.status(401).json({ error: 'Current password is incorrect' });
        return;
      }
    }

    const nowIso = new Date().toISOString();
    const cleanNewEmail = typeof newEmail === 'string' && newEmail.trim() ? newEmail.trim().toLowerCase() : null;
    if (cleanNewEmail) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanNewEmail)) {
        res.status(400).json({ error: 'Valid email address is required' });
        return;
      }
      const conflict = db
        .prepare('SELECT id FROM profiles WHERE email = ? AND id != ?')
        .get(cleanNewEmail, req.auth!.parentId);
      if (conflict) {
        res.status(409).json({ error: 'Another account already uses that email address' });
        return;
      }
      db.prepare('UPDATE profiles SET email = ?, updated_at = ? WHERE id = ?').run(
        cleanNewEmail,
        nowIso,
        req.auth!.parentId
      );
    }

    if (typeof newPassword === 'string' && newPassword.length > 0) {
      if (newPassword.length < 8) {
        res.status(400).json({ error: 'New password must be at least 8 characters' });
        return;
      }
      if (account.password_hash !== 'firebase_auth_managed') {
        db.prepare('UPDATE parent_accounts SET password_hash = ?, updated_at = ? WHERE profile_id = ?').run(
          hashPassword(newPassword),
          nowIso,
          req.auth!.parentId
        );
      }
    }

    recordAuditLog(db, {
      parentId: req.auth!.parentId,
      actorEmail: cleanNewEmail || req.auth!.email,
      action: 'profile.credentials_updated',
      resourceType: 'profile',
      resourceId: req.auth!.parentId,
      ipAddress: getClientIp(req),
      metadata: {
        emailChanged: Boolean(cleanNewEmail),
        passwordChanged: Boolean(newPassword),
      },
    });

    void dispatchEmailNotification(db, {
      parentId: req.auth!.parentId,
      eventType: 'security_change',
      eventKey: `cred_${req.auth!.parentId}_${Date.now()}`,
      severity: 'warning',
      title: 'Account Credentials Updated',
      summary: 'Your PARENTAL ACCESS login credentials were updated from the Account Settings console.',
      details: {
        'Email Updated': cleanNewEmail ? 'Yes' : 'No',
        'Password Updated': newPassword ? 'Yes' : 'No',
        'IP Address': getClientIp(req),
      },
      gmailAccessToken: getHeaderGmailToken(req),
    }).catch(() => {});

    realtimeHub.broadcastToParent(req.auth!.parentId, {
      type: 'workspace:updated',
      payload: { area: 'profile' },
    });

    res.json({ updated: true, email: cleanNewEmail || req.auth!.email });
  });

  app.delete('/api/profile', requireAuth, (req: AuthedRequest, res) => {
    const { password, confirmDelete } = (req.body || {}) as {
      password?: string;
      confirmDelete?: boolean;
    };
    const db = getDatabase();
    const account = db
      .prepare('SELECT password_hash FROM parent_accounts WHERE profile_id = ?')
      .get(req.auth!.parentId) as { password_hash: string } | undefined;

    if (!account) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }

    if (account.password_hash === 'firebase_auth_managed') {
      if (!confirmDelete) {
        res.status(400).json({ error: 'Explicit confirmation is required to delete your account' });
        return;
      }
    } else if (!password || !verifyPassword(password, account.password_hash)) {
      res.status(401).json({ error: 'Current password is required to delete your account' });
      return;
    }

    recordAuditLog(db, {
      parentId: req.auth!.parentId,
      actorEmail: req.auth!.email,
      action: 'profile.account_deleted',
      resourceType: 'profile',
      resourceId: req.auth!.parentId,
      ipAddress: getClientIp(req),
    });

    db.prepare('DELETE FROM profiles WHERE id = ?').run(req.auth!.parentId);
    res.json({ deleted: true });
  });

  app.get('/api/family/guardians', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    const rows = db
      .prepare(
        `SELECT id, parent_id, name, email, role, permissions, status, created_at, updated_at
         FROM authorized_guardians
         WHERE parent_id = ?
         ORDER BY created_at DESC`
      )
      .all(req.auth!.parentId) as Array<Record<string, unknown>>;

    res.json({
      guardians: rows.map((r) => ({
        id: String(r.id),
        parentId: String(r.parent_id),
        name: String(r.name),
        email: String(r.email),
        role: (r.role as 'co_parent' | 'guardian') || 'guardian',
        permissions: (r.permissions as 'full_control' | 'view_and_limits' | 'alerts_only') || 'view_and_limits',
        status: (r.status as 'active' | 'pending' | 'revoked') || 'pending',
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      })),
    });
  });

  app.post('/api/family/guardians', requireAuth, (req: AuthedRequest, res) => {
    const { name, email, role, permissions } = (req.body || {}) as {
      name?: string;
      email?: string;
      role?: 'co_parent' | 'guardian';
      permissions?: 'full_control' | 'view_and_limits' | 'alerts_only';
    };

    const cleanName = (name || '').trim().slice(0, 80);
    const cleanEmail = (email || '').trim().toLowerCase();
    if (!cleanName || !cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Valid guardian name and email are required' });
      return;
    }

    const db = getDatabase();
    const existing = db
      .prepare('SELECT id FROM authorized_guardians WHERE parent_id = ? AND email = ?')
      .get(req.auth!.parentId, cleanEmail);
    if (existing) {
      res.status(409).json({ error: 'This guardian email is already in your family list' });
      return;
    }

    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const resolvedRole = role === 'co_parent' ? 'co_parent' : 'guardian';
    const resolvedPerms =
      permissions === 'full_control' || permissions === 'alerts_only' ? permissions : 'view_and_limits';

    db.prepare(
      `INSERT INTO authorized_guardians (id, parent_id, name, email, role, permissions, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`
    ).run(id, req.auth!.parentId, cleanName, cleanEmail, resolvedRole, resolvedPerms, nowIso, nowIso);

    recordAuditLog(db, {
      parentId: req.auth!.parentId,
      actorEmail: req.auth!.email,
      action: 'family.guardian_added',
      resourceType: 'authorized_guardian',
      resourceId: id,
      ipAddress: getClientIp(req),
      metadata: { name: cleanName, email: cleanEmail, role: resolvedRole, permissions: resolvedPerms },
    });

    realtimeHub.broadcastToParent(req.auth!.parentId, {
      type: 'workspace:updated',
      payload: { area: 'guardians' },
    });

    res.status(201).json({
      guardian: {
        id,
        parentId: req.auth!.parentId,
        name: cleanName,
        email: cleanEmail,
        role: resolvedRole,
        permissions: resolvedPerms,
        status: 'active',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    });
  });

  app.patch('/api/family/guardians/:id', requireAuth, (req: AuthedRequest, res) => {
    const { role, permissions, status, name } = (req.body || {}) as {
      role?: 'co_parent' | 'guardian';
      permissions?: 'full_control' | 'view_and_limits' | 'alerts_only';
      status?: 'active' | 'pending' | 'revoked';
      name?: string;
    };
    const db = getDatabase();
    const existing = db
      .prepare('SELECT id FROM authorized_guardians WHERE id = ? AND parent_id = ?')
      .get(req.params.id, req.auth!.parentId);
    if (!existing) {
      res.status(404).json({ error: 'Authorized guardian not found' });
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare(
      `UPDATE authorized_guardians
       SET name = COALESCE(?, name),
           role = COALESCE(?, role),
           permissions = COALESCE(?, permissions),
           status = COALESCE(?, status),
           updated_at = ?
       WHERE id = ? AND parent_id = ?`
    ).run(
      name?.trim() ? name.trim().slice(0, 80) : null,
      role === 'co_parent' || role === 'guardian' ? role : null,
      permissions && ['full_control', 'view_and_limits', 'alerts_only'].includes(permissions) ? permissions : null,
      status && ['active', 'pending', 'revoked'].includes(status) ? status : null,
      nowIso,
      req.params.id,
      req.auth!.parentId
    );

    recordAuditLog(db, {
      parentId: req.auth!.parentId,
      actorEmail: req.auth!.email,
      action: 'family.guardian_updated',
      resourceType: 'authorized_guardian',
      resourceId: String(req.params.id),
      ipAddress: getClientIp(req),
    });

    realtimeHub.broadcastToParent(req.auth!.parentId, {
      type: 'workspace:updated',
      payload: { area: 'guardians' },
    });

    res.json({ updated: true });
  });

  app.delete('/api/family/guardians/:id', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    const result = db
      .prepare('DELETE FROM authorized_guardians WHERE id = ? AND parent_id = ?')
      .run(req.params.id, req.auth!.parentId);
    if (result.changes === 0) {
      res.status(404).json({ error: 'Authorized guardian not found' });
      return;
    }

    recordAuditLog(db, {
      parentId: req.auth!.parentId,
      actorEmail: req.auth!.email,
      action: 'family.guardian_removed',
      resourceType: 'authorized_guardian',
      resourceId: String(req.params.id),
      ipAddress: getClientIp(req),
    });

    realtimeHub.broadcastToParent(req.auth!.parentId, {
      type: 'workspace:updated',
      payload: { area: 'guardians' },
    });

    res.json({ deleted: true });
  });

  app.post('/api/security/2fa/setup', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDatabase();
    const secret = generateTotpSecret();
    const otpauthUri = buildOtpAuthUri(req.auth!.email, secret);
    const qrDataUrl = await QRCode.toDataURL(otpauthUri, { width: 220, margin: 1 });

    db.prepare('UPDATE parent_accounts SET pending_two_factor_secret = ? WHERE profile_id = ?').run(
      secret,
      req.auth!.parentId
    );

    res.json({ secret, otpauthUri, qrDataUrl });
  });

  app.post('/api/security/2fa/enable', requireAuth, (req: AuthedRequest, res) => {
    const { code } = req.body as { code?: string };
    if (!code) {
      res.status(400).json({ error: '6-digit verification code is required' });
      return;
    }

    const db = getDatabase();
    const account = db
      .prepare('SELECT pending_two_factor_secret FROM parent_accounts WHERE profile_id = ?')
      .get(req.auth!.parentId) as { pending_two_factor_secret: string | null } | undefined;

    if (!account?.pending_two_factor_secret) {
      res.status(400).json({ error: 'No pending 2FA setup found. Start setup first.' });
      return;
    }

    if (!verifyTotpCode(account.pending_two_factor_secret, code)) {
      res.status(400).json({ error: 'Verification code did not match. Check your authenticator clock.' });
      return;
    }

    db.prepare(
      'UPDATE parent_accounts SET two_factor_enabled = 1, two_factor_secret = ?, pending_two_factor_secret = NULL WHERE profile_id = ?'
    ).run(account.pending_two_factor_secret, req.auth!.parentId);

    recordAuditLog(db, {
      parentId: req.auth!.parentId,
      actorEmail: req.auth!.email,
      action: 'security.2fa_enabled',
      resourceType: 'parent_account',
      resourceId: req.auth!.parentId,
      ipAddress: getClientIp(req),
    });

    void dispatchEmailNotification(db, {
      parentId: req.auth!.parentId,
      eventType: 'security_change',
      eventKey: `2fa_on_${req.auth!.parentId}_${Date.now()}`,
      severity: 'warning',
      title: 'Two-Factor Authentication Enabled',
      summary: 'Authenticator TOTP two-factor protection is now active for your guardian account.',
      details: { Change: '2FA Enabled', 'IP Address': getClientIp(req) },
      gmailAccessToken: getHeaderGmailToken(req),
    }).catch(() => {});

    res.json({ enabled: true });
  });

  app.post('/api/security/2fa/disable', requireAuth, (req: AuthedRequest, res) => {
    const { password } = req.body as { password?: string };
    if (!password) {
      res.status(400).json({ error: 'Current password is required to disable 2FA' });
      return;
    }
    const db = getDatabase();
    const account = db
      .prepare('SELECT password_hash FROM parent_accounts WHERE profile_id = ?')
      .get(req.auth!.parentId) as { password_hash: string } | undefined;

    if (!account || !verifyPassword(password, account.password_hash)) {
      res.status(401).json({ error: 'Incorrect password' });
      return;
    }

    db.prepare(
      'UPDATE parent_accounts SET two_factor_enabled = 0, two_factor_secret = NULL, pending_two_factor_secret = NULL WHERE profile_id = ?'
    ).run(req.auth!.parentId);

    recordAuditLog(db, {
      parentId: req.auth!.parentId,
      actorEmail: req.auth!.email,
      action: 'security.2fa_disabled',
      resourceType: 'parent_account',
      resourceId: req.auth!.parentId,
      ipAddress: getClientIp(req),
    });

    void dispatchEmailNotification(db, {
      parentId: req.auth!.parentId,
      eventType: 'security_change',
      eventKey: `2fa_off_${req.auth!.parentId}_${Date.now()}`,
      severity: 'critical',
      title: 'Two-Factor Authentication Disabled',
      summary: 'Two-factor authentication was disabled on your guardian account. If you did not authorize this change, reset your password immediately.',
      details: { Change: '2FA Disabled', 'IP Address': getClientIp(req) },
      gmailAccessToken: getHeaderGmailToken(req),
    }).catch(() => {});

    res.json({ enabled: false });
  });

  app.get('/api/security/sessions', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    const sessions = db
      .prepare(
        `SELECT id, child_device_id, session_type, device_label, ip_address, revoked_at, expires_at, last_active_at, created_at
         FROM device_sessions
         WHERE parent_id = ? AND pending_2fa = 0
         ORDER BY last_active_at DESC LIMIT 30`
      )
      .all(req.auth!.parentId) as Array<Record<string, unknown>>;

    res.json({
      sessions: sessions.map((s) => ({
        ...s,
        isCurrent: s.id === req.auth!.sessionId,
      })),
    });
  });

  app.delete('/api/security/sessions/:id', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    const result = db
      .prepare('UPDATE device_sessions SET revoked_at = ? WHERE id = ? AND parent_id = ?')
      .run(new Date().toISOString(), req.params.id, req.auth!.parentId);

    if (result.changes === 0) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }

    recordAuditLog(db, {
      parentId: req.auth!.parentId,
      actorEmail: req.auth!.email,
      action: 'security.session_revoked',
      resourceType: 'session',
      resourceId: String(req.params.id),
      ipAddress: getClientIp(req),
    });

    void dispatchEmailNotification(db, {
      parentId: req.auth!.parentId,
      eventType: 'security_change',
      eventKey: `sess_rev_${req.params.id}`,
      severity: 'warning',
      title: 'Device or Console Session Revoked',
      summary: `Session ${String(req.params.id)} was revoked from your Security Settings console.`,
      details: { 'Session ID': String(req.params.id), 'IP Address': getClientIp(req) },
      gmailAccessToken: getHeaderGmailToken(req),
    }).catch(() => {});

    res.json({ revoked: true });
  });

  app.get('/api/security/audit-logs', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    const logs = db
      .prepare(
        `SELECT id, actor_email, action, resource_type, resource_id, ip_address, metadata, created_at
         FROM audit_logs
         WHERE parent_id = ?
         ORDER BY created_at DESC LIMIT 80`
      )
      .all(req.auth!.parentId);
    res.json({ logs });
  });

  app.get('/api/security/login-history', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    const events = db
      .prepare(
        `SELECT id, actor_email, action, resource_type, resource_id, ip_address, metadata, created_at
         FROM audit_logs
         WHERE parent_id = ? AND (action LIKE 'auth.%' OR action LIKE 'security.%' OR action = 'profile.credentials_updated')
         ORDER BY created_at DESC LIMIT 40`
      )
      .all(req.auth!.parentId);
    res.json({ events });
  });

  // ============================================================================
  // 3. SECURE DEVICE PAIRING SYSTEM (Expiring URL + QR + One-Time Code + Approval)
  // ============================================================================

  app.post('/api/pairing/requests', requireAuth, async (req: AuthedRequest, res) => {
    const { childName, clientRequestId, familyName } = req.body as {
      childName?: string;
      clientRequestId?: string;
      familyName?: string;
    };
    const db = getDatabase();
    if (familyName?.trim()) {
      db.prepare('UPDATE parent_accounts SET family_name = ? WHERE profile_id = ?').run(
        familyName.trim(),
        req.auth!.parentId
      );
    }
    const id =
      clientRequestId && /^[a-zA-Z0-9_-]{4,120}$/.test(clientRequestId)
        ? clientRequestId
        : crypto.randomUUID();
    const rawToken = crypto.randomBytes(18).toString('base64url');
    const oneTimeCode = String(crypto.randomInt(100000, 999999));
    const expiresAtMs = Date.now() + 10 * 60_000;
    const expiresAt = new Date(expiresAtMs).toISOString();

    const baseUrl =
      process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
        ? process.env.APP_URL.replace(/\/$/, '')
        : `${req.protocol}://${req.get('host')}`;
    const pairingUrl = `${baseUrl}/pair/${rawToken}`;

    db.prepare(`
      INSERT INTO device_pairing_requests (id, parent_id, pairing_token_hash, pairing_url, one_time_code, suggested_child_name, status, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, 'awaiting_scan', ?)
    `).run(id, req.auth!.parentId, sha256(rawToken), pairingUrl, oneTimeCode, childName?.trim() || null, expiresAt);

    const qrDataUrl = await QRCode.toDataURL(pairingUrl, {
      width: 240,
      margin: 1,
      color: { dark: '#111111', light: '#FFFFFF' },
    });

    recordAuditLog(db, {
      parentId: req.auth!.parentId,
      actorEmail: req.auth!.email,
      action: 'pairing.url_generated',
      resourceType: 'device_pairing_request',
      resourceId: id,
      ipAddress: getClientIp(req),
      metadata: { expiresAt },
    });

    res.status(201).json({
      request: {
        id,
        status: 'awaiting_scan',
        pairingUrl,
        pairingToken: rawToken,
        oneTimeCode,
        qrDataUrl,
        suggestedChildName: childName?.trim() || null,
        expiresAt,
        expiresAtMs,
      },
    });
  });

  app.get('/api/pairing/requests', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    const nowIso = new Date().toISOString();
    db.prepare(
      `UPDATE device_pairing_requests SET status = 'expired'
       WHERE parent_id = ? AND status IN ('awaiting_scan', 'pending_authorization') AND expires_at < ?`
    ).run(req.auth!.parentId, nowIso);

    const rows = db
      .prepare(
        `SELECT id, one_time_code, pairing_url, suggested_child_name, claimed_device_name, claimed_device_model,
                claimed_android_version, status, approved_device_id, expires_at, claimed_at, decided_at, created_at
         FROM device_pairing_requests
         WHERE parent_id = ?
         ORDER BY created_at DESC LIMIT 20`
      )
      .all(req.auth!.parentId);

    res.json({ requests: rows });
  });

  // Public child-side pairing inspection (exposes zero permanent credentials)
  app.get('/api/pairing/public/:token', (req, res) => {
    const db = getDatabase();
    const row = db
      .prepare(
        `SELECT r.id, r.status, r.suggested_child_name, r.expires_at, a.family_name
         FROM device_pairing_requests r
         JOIN parent_accounts a ON a.profile_id = r.parent_id
         WHERE r.pairing_token_hash = ?`
      )
      .get(sha256(req.params.token)) as
      | { id: string; status: string; suggested_child_name: string | null; expires_at: string; family_name: string }
      | undefined;

    if (!row) {
      res.status(404).json({ error: 'Pairing link not found or already invalid' });
      return;
    }

    const expired = new Date(row.expires_at).getTime() < Date.now();
    if (expired && ['awaiting_scan', 'pending_authorization'].includes(row.status)) {
      db.prepare("UPDATE device_pairing_requests SET status = 'expired' WHERE id = ?").run(row.id);
    }

    res.json({
      id: row.id,
      status: expired ? 'expired' : row.status,
      familyName: row.family_name,
      suggestedChildName: row.suggested_child_name,
      expiresAt: row.expires_at,
    });
  });

  // Child opens pairing URL or enters one-time code -> registers connection attempt atomically
  app.post('/api/pairing/claim', authLimiter, (req, res) => {
    const { pairingToken, oneTimeCode, deviceName, deviceModel, androidVersion } = req.body as {
      pairingToken?: string;
      oneTimeCode?: string;
      deviceName?: string;
      deviceModel?: string;
      androidVersion?: string;
    };

    if (!pairingToken && !oneTimeCode) {
      res.status(400).json({ error: 'Pairing token or one-time code is required' });
      return;
    }

    const db = getDatabase();
    const cleanDeviceName = (deviceName || 'Android Child Device').trim().slice(0, 60);
    const cleanModel = (deviceModel || 'Android Device').trim().slice(0, 60);
    const cleanAndroid = (androidVersion || 'Android 14').trim().slice(0, 40);
    const nowIso = new Date().toISOString();

    let row: Record<string, unknown> | undefined;
    let updated: unknown;
    db.exec('BEGIN IMMEDIATE');
    try {
      row = pairingToken
        ? (db.prepare('SELECT * FROM device_pairing_requests WHERE pairing_token_hash = ?').get(sha256(pairingToken)) as
            | Record<string, unknown>
            | undefined)
        : (db
            .prepare(
              "SELECT * FROM device_pairing_requests WHERE one_time_code = ? AND status = 'awaiting_scan' ORDER BY created_at DESC LIMIT 1"
            )
            .get((oneTimeCode || '').trim()) as Record<string, unknown> | undefined);

      if (!row) {
        db.exec('ROLLBACK');
        res.status(404).json({ error: 'Pairing request not found' });
        return;
      }

      if (new Date(String(row.expires_at)).getTime() < Date.now()) {
        db.prepare("UPDATE device_pairing_requests SET status = 'expired' WHERE id = ?").run(String(row.id));
        db.exec('COMMIT');
        res.status(410).json({ error: 'Pairing link has expired. Ask the parent to generate a new link.' });
        return;
      }

      if (row.status !== 'awaiting_scan') {
        db.exec('ROLLBACK');
        res.status(409).json({ error: `Pairing request is already ${row.status}` });
        return;
      }

      const claimUpdate = db.prepare(`
        UPDATE device_pairing_requests
        SET status = 'pending_authorization',
            claimed_device_name = ?,
            claimed_device_model = ?,
            claimed_android_version = ?,
            claimed_ip = ?,
            claimed_at = ?
        WHERE id = ? AND status = 'awaiting_scan'
      `).run(cleanDeviceName, cleanModel, cleanAndroid, getClientIp(req), nowIso, String(row.id));

      if (claimUpdate.changes === 0) {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'Pairing request was already claimed' });
        return;
      }

      updated = db.prepare('SELECT * FROM device_pairing_requests WHERE id = ?').get(String(row.id));
      db.exec('COMMIT');
    } catch (txErr) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw txErr;
    }

    realtimeHub.broadcastToParent(String(row.parent_id), {
      type: 'pairing:claimed',
      payload: updated,
    });

    createNotification(db, {
      parentId: String(row.parent_id),
      eventType: 'pairing_requested',
      severity: 'warning',
      title: 'New device pairing request',
      message: `${cleanDeviceName} (${cleanModel}) is awaiting your authorization.`,
    });

    void dispatchEmailNotification(db, {
      parentId: String(row.parent_id),
      eventType: 'pairing_requested',
      eventKey: `pair_req_${String(row.id)}`,
      deviceName: cleanDeviceName,
      severity: 'warning',
      title: 'New Device Pairing Request Awaiting Approval',
      summary: `${cleanDeviceName} (${cleanModel} · ${cleanAndroid}) opened your temporary pairing invitation and is waiting for your authorization.`,
      details: {
        Model: cleanModel,
        'Android OS': cleanAndroid,
        'Pairing Code': String(row.one_time_code || ''),
        'Source IP': getClientIp(req),
      },
    }).catch(() => {});

    recordAuditLog(db, {
      parentId: String(row.parent_id),
      actorEmail: null,
      action: 'pairing.connection_attempt_registered',
      resourceType: 'device_pairing_request',
      resourceId: String(row.id),
      ipAddress: getClientIp(req),
      metadata: { deviceName: cleanDeviceName, deviceModel: cleanModel },
    });

    res.json({
      requestId: row.id,
      status: 'pending_authorization',
      message: 'Connection attempt registered. Waiting for parent approval.',
    });
  });

  // Admin approves or rejects pending pairing request (atomic transaction prevents duplicate devices)
  app.post('/api/pairing/requests/:id/authorize', requireAuth, (req: AuthedRequest, res) => {
    const { decision, childName, clientDeviceId } = req.body as {
      decision?: 'approve' | 'reject';
      childName?: string;
      clientDeviceId?: string;
    };
    if (decision !== 'approve' && decision !== 'reject') {
      res.status(400).json({ error: "Decision must be 'approve' or 'reject'" });
      return;
    }

    const db = getDatabase();
    const nowIso = new Date().toISOString();
    let requestRow: Record<string, unknown> | undefined;
    let deviceId = '';
    let deviceToken = '';
    let resolvedDeviceName = '';
    let newDevice: unknown;

    db.exec('BEGIN IMMEDIATE');
    try {
      requestRow = db
        .prepare('SELECT * FROM device_pairing_requests WHERE id = ? AND parent_id = ?')
        .get(req.params.id, req.auth!.parentId) as Record<string, unknown> | undefined;

      if (!requestRow) {
        db.exec('ROLLBACK');
        res.status(404).json({ error: 'Pairing request not found' });
        return;
      }
      if (new Date(String(requestRow.expires_at)).getTime() < Date.now() && requestRow.status === 'pending_authorization') {
        db.prepare("UPDATE device_pairing_requests SET status = 'expired' WHERE id = ?").run(String(requestRow.id));
        db.exec('COMMIT');
        res.status(410).json({ error: 'Pairing request has expired' });
        return;
      }
      if (requestRow.status !== 'pending_authorization') {
        db.exec('ROLLBACK');
        res.status(409).json({ error: `Cannot decide request in state '${requestRow.status}'` });
        return;
      }

      if (decision === 'reject') {
        db.prepare("UPDATE device_pairing_requests SET status = 'rejected', decided_at = ? WHERE id = ? AND status = 'pending_authorization'").run(
          nowIso,
          String(requestRow.id)
        );
        db.exec('COMMIT');
      } else {
        deviceId =
          clientDeviceId && /^[a-zA-Z0-9_-]{4,120}$/.test(clientDeviceId)
            ? clientDeviceId
            : crypto.randomUUID();
        deviceToken = crypto.randomBytes(32).toString('hex');
        const resolvedChildName =
          (childName || (requestRow.suggested_child_name as string) || 'Child').trim().slice(0, 40);
        resolvedDeviceName = String(requestRow.claimed_device_name || `${resolvedChildName}'s Android`);

        db.prepare(`
          INSERT INTO child_devices (
            id, parent_id, device_name, child_name, device_model, android_version,
            battery_level, network_type, internet_connected, online_status,
            available_storage_mb, total_storage_mb, telemetry_reported, device_secret_hash, last_sync_at
          ) VALUES (?, ?, ?, ?, ?, ?, 0, 'Unknown', 0, 'offline', 0, 0, 0, ?, ?)
        `).run(
          deviceId,
          req.auth!.parentId,
          resolvedDeviceName,
          resolvedChildName,
          String(requestRow.claimed_device_model || 'Android Device'),
          String(requestRow.claimed_android_version || 'Android 14'),
          sha256(deviceToken),
          nowIso
        );

        const approveUpdate = db.prepare(
          "UPDATE device_pairing_requests SET status = 'approved', approved_device_id = ?, decided_at = ? WHERE id = ? AND status = 'pending_authorization'"
        ).run(deviceId, nowIso, String(requestRow.id));

        if (approveUpdate.changes === 0) {
          db.exec('ROLLBACK');
          res.status(409).json({ error: 'Pairing request already processed' });
          return;
        }

        db.prepare(`
          INSERT INTO screen_time_rules (id, device_id) VALUES (?, ?)
        `).run(crypto.randomUUID(), deviceId);

        db.prepare(`
          INSERT INTO device_sessions (id, parent_id, child_device_id, session_type, token_hash, device_label, ip_address, expires_at)
          VALUES (?, ?, ?, 'child_device', ?, ?, ?, ?)
        `).run(
          crypto.randomUUID(),
          req.auth!.parentId,
          deviceId,
          sha256(deviceToken),
          resolvedDeviceName,
          String(requestRow.claimed_ip || ''),
          new Date(Date.now() + 365 * 24 * 3600_000).toISOString()
        );

        newDevice = db
          .prepare('SELECT id, device_name, child_name, device_model, android_version, battery_level, online_status, telemetry_reported, last_sync_at FROM child_devices WHERE id = ?')
          .get(deviceId);
        db.exec('COMMIT');
      }
    } catch (txErr) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw txErr;
    }

    if (decision === 'reject') {
      realtimeHub.sendToPairing(String(requestRow.id), {
        type: 'pairing:decided',
        payload: { status: 'rejected' },
      });

      recordAuditLog(db, {
        parentId: req.auth!.parentId,
        actorEmail: req.auth!.email,
        action: 'pairing.rejected',
        resourceType: 'device_pairing_request',
        resourceId: String(requestRow.id),
        ipAddress: getClientIp(req),
      });

      res.json({ status: 'rejected' });
      return;
    }

    realtimeHub.sendToPairing(String(requestRow.id), {
      type: 'pairing:decided',
      payload: {
        status: 'approved',
        deviceId,
        deviceToken,
        deviceName: resolvedDeviceName,
      },
    });

    realtimeHub.broadcastToParent(req.auth!.parentId, {
      type: 'device:paired',
      payload: newDevice,
    });

    createNotification(db, {
      parentId: req.auth!.parentId,
      deviceId,
      eventType: 'device_reconnected',
      severity: 'info',
      title: 'Device paired and connected',
      message: `${resolvedDeviceName} is now authorized under your family account.`,
    });

    void dispatchEmailNotification(db, {
      parentId: req.auth!.parentId,
      eventType: 'device_connected',
      eventKey: `pair_ok_${deviceId}`,
      deviceId,
      deviceName: resolvedDeviceName,
      severity: 'info',
      title: `${resolvedDeviceName} Authorized & Connected`,
      summary: `You approved ${resolvedDeviceName}. Screen time policies, application restrictions, and live consent prompts are now active.`,
      details: { 'Device ID': deviceId, Status: 'Authorized' },
      gmailAccessToken: getHeaderGmailToken(req),
    }).catch(() => {});

    recordAuditLog(db, {
      parentId: req.auth!.parentId,
      actorEmail: req.auth!.email,
      action: 'pairing.approved',
      resourceType: 'child_device',
      resourceId: deviceId,
      ipAddress: getClientIp(req),
    });

    res.json({ status: 'approved', device: newDevice });
  });

  // ============================================================================
  // 4. CONNECTED DEVICES, STATUS & TELEMETRY SYNC
  // ============================================================================

  app.get('/api/devices', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    const devices = db
      .prepare(
        `SELECT d.id, d.device_name, d.child_name, d.avatar_url, d.device_model, d.android_version,
                d.battery_level, d.is_charging, d.network_type, d.internet_connected, d.online_status,
                d.available_storage_mb, d.total_storage_mb, d.age_rating_limit, d.telemetry_reported, d.last_sync_at, d.created_at,
                r.daily_limit_minutes, r.used_today_minutes, r.bedtime_enabled, r.bedtime_start, r.bedtime_end,
                r.school_time_enabled, r.school_time_start, r.school_time_end, r.break_reminder_minutes, r.is_device_locked
         FROM child_devices d
         LEFT JOIN screen_time_rules r ON r.device_id = d.id
         WHERE d.parent_id = ?
         ORDER BY d.created_at ASC`
      )
      .all(req.auth!.parentId);

    res.json({ devices });
  });

  app.get('/api/devices/:id', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    const device = db
      .prepare(
        `SELECT d.id, d.device_name, d.child_name, d.avatar_url, d.device_model, d.android_version,
                d.battery_level, d.is_charging, d.network_type, d.internet_connected, d.online_status,
                d.available_storage_mb, d.total_storage_mb, d.age_rating_limit, d.telemetry_reported, d.last_sync_at, d.created_at,
                r.daily_limit_minutes, r.used_today_minutes, r.bedtime_enabled, r.bedtime_start, r.bedtime_end,
                r.school_time_enabled, r.school_time_start, r.school_time_end, r.break_reminder_minutes, r.is_device_locked
         FROM child_devices d
         LEFT JOIN screen_time_rules r ON r.device_id = d.id
         WHERE d.id = ? AND d.parent_id = ?`
      )
      .get(req.params.id, req.auth!.parentId);

    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const appUsage = db
      .prepare('SELECT * FROM app_usage WHERE device_id = ? ORDER BY daily_minutes DESC')
      .all(req.params.id);
    const restrictions = db
      .prepare('SELECT * FROM application_restrictions WHERE device_id = ? ORDER BY updated_at DESC')
      .all(req.params.id);
    const weeklyHistory = db
      .prepare('SELECT day_label, minutes FROM weekly_screen_history WHERE device_id = ? ORDER BY day_order ASC')
      .all(req.params.id);

    res.json({ device, appUsage, restrictions, weeklyHistory });
  });

  app.patch('/api/devices/:id', requireAuth, (req: AuthedRequest, res) => {
    const { deviceName, childName, ageRatingLimit } = req.body as {
      deviceName?: string;
      childName?: string;
      ageRatingLimit?: number;
    };
    const db = getDatabase();
    const existing = db
      .prepare('SELECT id FROM child_devices WHERE id = ? AND parent_id = ?')
      .get(req.params.id, req.auth!.parentId);
    if (!existing) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    if (deviceName?.trim()) {
      db.prepare('UPDATE child_devices SET device_name = ? WHERE id = ?').run(deviceName.trim(), req.params.id);
    }
    if (childName?.trim()) {
      db.prepare('UPDATE child_devices SET child_name = ? WHERE id = ?').run(childName.trim(), req.params.id);
    }
    if (typeof ageRatingLimit === 'number' && ageRatingLimit >= 4 && ageRatingLimit <= 18) {
      db.prepare('UPDATE child_devices SET age_rating_limit = ? WHERE id = ?').run(ageRatingLimit, req.params.id);
    }

    recordAuditLog(db, {
      parentId: req.auth!.parentId,
      actorEmail: req.auth!.email,
      action: 'device.updated',
      resourceType: 'child_device',
      resourceId: String(req.params.id),
      ipAddress: getClientIp(req),
    });

    res.json({ updated: true });
  });

  app.post('/api/devices/:id/refresh', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    const device = db
      .prepare('SELECT * FROM child_devices WHERE id = ? AND parent_id = ?')
      .get(req.params.id, req.auth!.parentId) as Record<string, unknown> | undefined;
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const nowIso = new Date().toISOString();
    const onlineConnected = realtimeHub.isDeviceConnected(String(device.id));
    if (onlineConnected) {
      realtimeHub.sendToDevice(String(device.id), {
        type: 'device:ping',
        payload: { requestedAt: nowIso },
      });
    } else if (device.online_status === 'online') {
      db.prepare("UPDATE child_devices SET online_status = 'offline' WHERE id = ?").run(req.params.id);
      const updated = db.prepare('SELECT * FROM child_devices WHERE id = ?').get(req.params.id);
      realtimeHub.broadcastToParent(req.auth!.parentId, {
        type: 'device:status',
        payload: { deviceId: device.id, online_status: 'offline', last_sync_at: device.last_sync_at },
      });
      res.json({ device: updated, pingSent: false, onlineConnected: false, refreshedAt: nowIso });
      return;
    }

    res.json({ device, pingSent: onlineConnected, onlineConnected, refreshedAt: nowIso });
  });

  app.delete('/api/devices/:id', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    const result = db
      .prepare('DELETE FROM child_devices WHERE id = ? AND parent_id = ?')
      .run(req.params.id, req.auth!.parentId);
    if (result.changes === 0) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    recordAuditLog(db, {
      parentId: req.auth!.parentId,
      actorEmail: req.auth!.email,
      action: 'device.unpaired',
      resourceType: 'child_device',
      resourceId: String(req.params.id),
      ipAddress: getClientIp(req),
    });
    realtimeHub.broadcastToParent(req.auth!.parentId, {
      type: 'workspace:updated',
      payload: { area: 'devices' },
    });
    res.json({ deleted: true });
  });

  // Child device telemetry & UsageStatsManager sync endpoint
  app.post('/api/device-agent/sync', requireDeviceAuth, (req: AuthedRequest, res) => {
    const {
      batteryLevel,
      isCharging,
      networkType,
      internetConnected,
      availableStorageMb,
      totalStorageMb,
      usedTodayMinutes,
      apps,
    } = req.body as {
      batteryLevel?: number;
      isCharging?: boolean;
      networkType?: string;
      internetConnected?: boolean;
      availableStorageMb?: number;
      totalStorageMb?: number;
      usedTodayMinutes?: number;
      apps?: Array<{ packageName: string; appName: string; category?: string; dailyMinutes: number }>;
    };

    const db = getDatabase();
    const deviceId = req.deviceAuth!.deviceId;
    const parentId = req.deviceAuth!.parentId;
    const nowIso = new Date().toISOString();
    const todayStr = nowIso.slice(0, 10);

    const prev = db.prepare('SELECT online_status FROM child_devices WHERE id = ?').get(deviceId) as {
      online_status: string;
    };

    db.prepare(`
      UPDATE child_devices
      SET battery_level = COALESCE(?, battery_level),
          is_charging = COALESCE(?, is_charging),
          network_type = COALESCE(?, network_type),
          internet_connected = COALESCE(?, internet_connected),
          available_storage_mb = COALESCE(?, available_storage_mb),
          total_storage_mb = COALESCE(?, total_storage_mb),
          telemetry_reported = 1,
          online_status = 'online',
          last_sync_at = ?
      WHERE id = ?
    `).run(
      typeof batteryLevel === 'number' ? Math.max(0, Math.min(100, Math.round(batteryLevel))) : null,
      typeof isCharging === 'boolean' ? (isCharging ? 1 : 0) : null,
      networkType || null,
      typeof internetConnected === 'boolean' ? (internetConnected ? 1 : 0) : null,
      typeof availableStorageMb === 'number' ? Math.max(0, Math.round(availableStorageMb)) : null,
      typeof totalStorageMb === 'number' ? Math.max(0, Math.round(totalStorageMb)) : null,
      nowIso,
      deviceId
    );

    if (prev?.online_status === 'offline') {
      createNotification(db, {
        parentId,
        deviceId,
        eventType: 'device_reconnected',
        severity: 'info',
        title: `${req.deviceAuth!.deviceName} reconnected`,
        message: 'Device telemetry sync resumed.',
      });
      void dispatchEmailNotification(db, {
        parentId,
        deviceId,
        deviceName: req.deviceAuth!.deviceName,
        eventType: 'device_connected',
        eventKey: `conn_${deviceId}_${nowIso.slice(0, 16)}`,
        severity: 'info',
        title: `${req.deviceAuth!.deviceName} Connected`,
        summary: `${req.deviceAuth!.deviceName} resumed live telemetry synchronization.`,
        details: { Network: networkType || 'Unknown', Battery: `${batteryLevel ?? 0}%` },
      }).catch(() => {});
    }

    if (typeof usedTodayMinutes === 'number' && usedTodayMinutes >= 0) {
      db.prepare('UPDATE screen_time_rules SET used_today_minutes = ?, updated_at = ? WHERE device_id = ?').run(
        Math.round(usedTodayMinutes),
        nowIso,
        deviceId
      );
      const rule = db
        .prepare('SELECT daily_limit_minutes FROM screen_time_rules WHERE device_id = ?')
        .get(deviceId) as { daily_limit_minutes: number } | undefined;
      if (rule && usedTodayMinutes >= rule.daily_limit_minutes) {
        createNotification(db, {
          parentId,
          deviceId,
          eventType: 'screen_time_limit_reached',
          severity: 'warning',
          title: `Daily screen time limit reached`,
          message: `${req.deviceAuth!.deviceName} reached ${rule.daily_limit_minutes} minutes today.`,
        });
        void dispatchEmailNotification(db, {
          parentId,
          deviceId,
          deviceName: req.deviceAuth!.deviceName,
          eventType: 'screen_time_limit_reached',
          eventKey: `limit_${deviceId}_${todayStr}`,
          severity: 'warning',
          title: `Daily Screen Time Limit Reached — ${req.deviceAuth!.deviceName}`,
          summary: `${req.deviceAuth!.deviceName} has reached its configured daily limit of ${rule.daily_limit_minutes} minutes.`,
          details: { 'Used Today': `${Math.round(usedTodayMinutes)}m`, 'Daily Limit': `${rule.daily_limit_minutes}m` },
        }).catch(() => {});
      }
    }

    if (Array.isArray(apps)) {
      for (const appItem of apps.slice(0, 50)) {
        if (!appItem.packageName || !appItem.appName) continue;
        db.prepare(`
          INSERT INTO app_usage (id, device_id, package_name, app_name, category, usage_date, daily_minutes, weekly_minutes, last_used_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(device_id, package_name, usage_date) DO UPDATE SET
            app_name = excluded.app_name,
            daily_minutes = excluded.daily_minutes,
            last_used_at = excluded.last_used_at
        `).run(
          crypto.randomUUID(),
          deviceId,
          appItem.packageName,
          appItem.appName,
          appItem.category || 'Other',
          todayStr,
          Math.max(0, Math.round(appItem.dailyMinutes)),
          Math.max(0, Math.round(appItem.dailyMinutes)),
          nowIso
        );
      }
    }

    const updatedDevice = db.prepare('SELECT * FROM child_devices WHERE id = ?').get(deviceId);
    realtimeHub.broadcastToParent(parentId, {
      type: 'device:telemetry',
      payload: updatedDevice,
    });

    const rules = db.prepare('SELECT * FROM screen_time_rules WHERE device_id = ?').get(deviceId);
    const restrictions = db.prepare('SELECT * FROM application_restrictions WHERE device_id = ?').all(deviceId);

    res.json({ syncedAt: nowIso, rules, restrictions });
  });

  // ============================================================================
  // 5. SCREEN TIME RULES & APPLICATION RESTRICTIONS
  // ============================================================================

  app.put('/api/devices/:id/screen-time', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    const device = db
      .prepare('SELECT id, device_name FROM child_devices WHERE id = ? AND parent_id = ?')
      .get(req.params.id, req.auth!.parentId) as { id: string; device_name: string } | undefined;

    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const {
      dailyLimitMinutes,
      bedtimeEnabled,
      bedtimeStart,
      bedtimeEnd,
      schoolTimeEnabled,
      schoolTimeStart,
      schoolTimeEnd,
      breakReminderMinutes,
      isDeviceLocked,
    } = req.body as Record<string, unknown>;

    const nowIso = new Date().toISOString();
    db.prepare(`
      UPDATE screen_time_rules
      SET daily_limit_minutes = COALESCE(?, daily_limit_minutes),
          bedtime_enabled = COALESCE(?, bedtime_enabled),
          bedtime_start = COALESCE(?, bedtime_start),
          bedtime_end = COALESCE(?, bedtime_end),
          school_time_enabled = COALESCE(?, school_time_enabled),
          school_time_start = COALESCE(?, school_time_start),
          school_time_end = COALESCE(?, school_time_end),
          break_reminder_minutes = COALESCE(?, break_reminder_minutes),
          is_device_locked = COALESCE(?, is_device_locked),
          updated_at = ?
      WHERE device_id = ?
    `).run(
      typeof dailyLimitMinutes === 'number' ? Math.max(15, Math.min(1440, Math.round(dailyLimitMinutes))) : null,
      typeof bedtimeEnabled === 'boolean' ? (bedtimeEnabled ? 1 : 0) : null,
      typeof bedtimeStart === 'string' ? bedtimeStart : null,
      typeof bedtimeEnd === 'string' ? bedtimeEnd : null,
      typeof schoolTimeEnabled === 'boolean' ? (schoolTimeEnabled ? 1 : 0) : null,
      typeof schoolTimeStart === 'string' ? schoolTimeStart : null,
      typeof schoolTimeEnd === 'string' ? schoolTimeEnd : null,
      typeof breakReminderMinutes === 'number' ? Math.max(0, Math.min(240, Math.round(breakReminderMinutes))) : null,
      typeof isDeviceLocked === 'boolean' ? (isDeviceLocked ? 1 : 0) : null,
      nowIso,
      device.id
    );

    const updated = db.prepare('SELECT * FROM screen_time_rules WHERE device_id = ?').get(device.id);
    realtimeHub.sendToDevice(device.id, { type: 'policy:screen_time_updated', payload: updated });

    recordAuditLog(db, {
      parentId: req.auth!.parentId,
      actorEmail: req.auth!.email,
      action: 'screen_time.rules_updated',
      resourceType: 'screen_time_rules',
      resourceId: device.id,
      ipAddress: getClientIp(req),
    });

    if (isDeviceLocked === true) {
      void dispatchEmailNotification(db, {
        parentId: req.auth!.parentId,
        deviceId: device.id,
        deviceName: device.device_name,
        eventType: 'parental_control_alert',
        eventKey: `lock_${device.id}_${nowIso.slice(0, 16)}`,
        severity: 'warning',
        title: `Device Locked — ${device.device_name}`,
        summary: `Remote screen lock was activated for ${device.device_name}.`,
        details: { Policy: 'Immediate Lock Enabled', 'Updated By': req.auth!.email },
        gmailAccessToken: getHeaderGmailToken(req),
      }).catch(() => {});
    }

    res.json({ rules: updated });
  });

  app.put('/api/devices/:id/restrictions', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    const device = db
      .prepare('SELECT id, device_name FROM child_devices WHERE id = ? AND parent_id = ?')
      .get(req.params.id, req.auth!.parentId) as { id: string; device_name: string } | undefined;

    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const { packageName, appName, status, dailyLimitMinutes, scheduleWindow, ageRating } = req.body as {
      packageName?: string;
      appName?: string;
      status?: 'allowed' | 'blocked' | 'limited';
      dailyLimitMinutes?: number | null;
      scheduleWindow?: string | null;
      ageRating?: number;
    };

    if (!packageName || !appName || !status || !['allowed', 'blocked', 'limited'].includes(status)) {
      res.status(400).json({ error: 'Valid packageName, appName, and status are required' });
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO application_restrictions (
        id, device_id, package_name, app_name, status, daily_limit_minutes, schedule_window, age_rating, updated_by, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(device_id, package_name) DO UPDATE SET
        app_name = excluded.app_name,
        status = excluded.status,
        daily_limit_minutes = excluded.daily_limit_minutes,
        schedule_window = excluded.schedule_window,
        age_rating = excluded.age_rating,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    `).run(
      crypto.randomUUID(),
      device.id,
      packageName,
      appName,
      status,
      dailyLimitMinutes ?? null,
      scheduleWindow ?? null,
      ageRating ?? 4,
      req.auth!.parentId,
      nowIso
    );

    const restrictions = db
      .prepare('SELECT * FROM application_restrictions WHERE device_id = ? ORDER BY updated_at DESC')
      .all(device.id);

    realtimeHub.sendToDevice(device.id, { type: 'policy:restrictions_updated', payload: restrictions });

    recordAuditLog(db, {
      parentId: req.auth!.parentId,
      actorEmail: req.auth!.email,
      action: `app_restriction.${status}`,
      resourceType: 'application_restriction',
      resourceId: `${device.id}:${packageName}`,
      ipAddress: getClientIp(req),
      metadata: { appName, status, dailyLimitMinutes },
    });

    if (status === 'blocked' || status === 'limited') {
      void dispatchEmailNotification(db, {
        parentId: req.auth!.parentId,
        deviceId: device.id,
        deviceName: device.device_name,
        eventType: 'parental_control_alert',
        eventKey: `rest_${device.id}_${packageName}_${status}_${nowIso.slice(0, 16)}`,
        severity: status === 'blocked' ? 'warning' : 'info',
        title: `Application ${status === 'blocked' ? 'Blocked' : 'Limited'} — ${appName}`,
        summary: `${appName} (${packageName}) on ${device.device_name} is now ${status}.`,
        details: {
          Application: appName,
          Package: packageName,
          Policy: status.toUpperCase(),
          'Daily Limit': dailyLimitMinutes ? `${dailyLimitMinutes}m` : 'N/A',
        },
        gmailAccessToken: getHeaderGmailToken(req),
      }).catch(() => {});
    }

    res.json({ restrictions });
  });

  app.delete('/api/devices/:id/restrictions/:restrictionId', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    const device = db
      .prepare('SELECT id FROM child_devices WHERE id = ? AND parent_id = ?')
      .get(req.params.id, req.auth!.parentId) as { id: string } | undefined;
    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    const result = db
      .prepare('DELETE FROM application_restrictions WHERE id = ? AND device_id = ?')
      .run(req.params.restrictionId, device.id);
    if (result.changes === 0) {
      res.status(404).json({ error: 'Restriction not found' });
      return;
    }
    const restrictions = db
      .prepare('SELECT * FROM application_restrictions WHERE device_id = ? ORDER BY updated_at DESC')
      .all(device.id);
    realtimeHub.sendToDevice(device.id, { type: 'policy:restrictions_updated', payload: restrictions });
    realtimeHub.broadcastToParent(req.auth!.parentId, { type: 'workspace:updated', payload: { area: 'restrictions' } });
    res.json({ deleted: true });
  });

  // ============================================================================
  // 6. NOTIFICATIONS
  // ============================================================================

  app.get('/api/notifications', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    const notifications = db
      .prepare('SELECT * FROM device_notifications WHERE parent_id = ? ORDER BY created_at DESC LIMIT 50')
      .all(req.auth!.parentId);
    res.json({ notifications });
  });

  app.patch('/api/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    db.prepare('UPDATE device_notifications SET is_read = 1 WHERE id = ? AND parent_id = ?').run(
      req.params.id,
      req.auth!.parentId
    );
    res.json({ ok: true });
  });

  app.post('/api/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    db.prepare('UPDATE device_notifications SET is_read = 1 WHERE parent_id = ?').run(req.auth!.parentId);
    res.json({ ok: true });
  });

  app.delete('/api/notifications/:id', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    db.prepare('DELETE FROM device_notifications WHERE id = ? AND parent_id = ?').run(
      req.params.id,
      req.auth!.parentId
    );
    res.json({ deleted: true });
  });

  // ============================================================================
  // 7. LIVE SCREEN MONITORING (WebRTC Signaling & Explicit Consent)
  // ============================================================================

  app.post('/api/screen-share/request', requireAuth, (req: AuthedRequest, res) => {
    const { deviceId, qualityPreset, clientSessionId, deviceName } = req.body as {
      deviceId?: string;
      qualityPreset?: string;
      clientSessionId?: string;
      deviceName?: string;
    };
    const db = getDatabase();
    let device = db
      .prepare('SELECT id, device_name, online_status FROM child_devices WHERE id = ? AND parent_id = ?')
      .get(deviceId || '', req.auth!.parentId) as
      | { id: string; device_name: string; online_status: string }
      | undefined;

    if (!device && req.auth!.sessionId === 'firebase' && deviceId && /^[a-zA-Z0-9_-]{4,120}$/.test(deviceId)) {
      db.prepare(
        `INSERT OR IGNORE INTO child_devices (
          id, parent_id, device_name, child_name, device_model, android_version, online_status, device_secret_hash, last_sync_at
        ) VALUES (?, ?, ?, 'Child', 'Android Device', 'Android 14', 'online', ?, ?)`
      ).run(deviceId, req.auth!.parentId, deviceName || 'Child Android Device', sha256(deviceId), new Date().toISOString());
      device = db
        .prepare('SELECT id, device_name, online_status FROM child_devices WHERE id = ? AND parent_id = ?')
        .get(deviceId, req.auth!.parentId) as { id: string; device_name: string; online_status: string } | undefined;
    }

    if (!device) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }

    const sessionId =
      clientSessionId && /^[a-zA-Z0-9_-]{4,120}$/.test(clientSessionId)
        ? clientSessionId
        : crypto.randomUUID();
    const preset = ['auto', '720p', '480p', '360p'].includes(qualityPreset || '') ? qualityPreset! : 'auto';
    const nowIso = new Date().toISOString();

    // End prior open sessions for this device
    db.prepare(
      "UPDATE screen_sharing_sessions SET status = 'ended', ended_at = ? WHERE device_id = ? AND status IN ('requested', 'accepted', 'active')"
    ).run(nowIso, device.id);

    db.prepare(`
      INSERT INTO screen_sharing_sessions (id, parent_id, device_id, status, quality_preset, created_at)
      VALUES (?, ?, ?, 'requested', ?, ?)
    `).run(sessionId, req.auth!.parentId, device.id, preset, nowIso);

    const session = db.prepare('SELECT * FROM screen_sharing_sessions WHERE id = ?').get(sessionId);

    // Send consent prompt to child device over WebSocket (triggers Android MediaProjection consent dialog)
    realtimeHub.sendToDevice(device.id, {
      type: 'screen_share:requested',
      payload: {
        sessionId,
        qualityPreset: preset,
        parentName: req.auth!.fullName,
      },
    });

    recordAuditLog(db, {
      parentId: req.auth!.parentId,
      actorEmail: req.auth!.email,
      action: 'screen_share.requested',
      resourceType: 'screen_sharing_session',
      resourceId: sessionId,
      ipAddress: getClientIp(req),
      metadata: { deviceId: device.id, qualityPreset: preset },
    });

    res.status(201).json({ session });
  });

  // Child device responds after user accepts/rejects Android MediaProjection consent dialog
  app.post('/api/screen-share/:id/respond', requireDeviceAuth, (req: AuthedRequest, res) => {
    const { accepted } = req.body as { accepted?: boolean };
    const db = getDatabase();
    const session = db
      .prepare('SELECT * FROM screen_sharing_sessions WHERE id = ? AND device_id = ?')
      .get(req.params.id, req.deviceAuth!.deviceId) as Record<string, unknown> | undefined;

    if (!session) {
      res.status(404).json({ error: 'Screen sharing session not found' });
      return;
    }

    const nowIso = new Date().toISOString();
    const newStatus = accepted ? 'active' : 'rejected';

    db.prepare(
      'UPDATE screen_sharing_sessions SET status = ?, consent_granted_at = ?, ended_at = ? WHERE id = ?'
    ).run(newStatus, accepted ? nowIso : null, accepted ? null : nowIso, String(session.id));

    realtimeHub.broadcastToParent(req.deviceAuth!.parentId, {
      type: 'screen_share:responded',
      payload: {
        sessionId: session.id,
        deviceId: req.deviceAuth!.deviceId,
        status: newStatus,
      },
    });

    createNotification(db, {
      parentId: req.deviceAuth!.parentId,
      deviceId: req.deviceAuth!.deviceId,
      eventType: accepted ? 'screen_share_accepted' : 'screen_share_rejected',
      severity: accepted ? 'info' : 'warning',
      title: accepted ? 'Screen sharing accepted' : 'Screen sharing declined',
      message: accepted
        ? `${req.deviceAuth!.deviceName} approved visible screen sharing.`
        : `${req.deviceAuth!.deviceName} declined the screen sharing prompt.`,
    });

    if (!accepted) {
      void dispatchEmailNotification(db, {
        parentId: req.deviceAuth!.parentId,
        deviceId: req.deviceAuth!.deviceId,
        deviceName: req.deviceAuth!.deviceName,
        eventType: 'security_alert',
        eventKey: `share_declined_${String(session.id)}`,
        severity: 'warning',
        title: `Live Screen Share Declined — ${req.deviceAuth!.deviceName}`,
        summary: `${req.deviceAuth!.deviceName} declined the visible Android MediaProjection consent prompt.`,
        details: { 'Session ID': String(session.id), Outcome: 'Declined by device user' },
      }).catch(() => {});
    }

    res.json({ status: newStatus });
  });

  app.post('/api/screen-share/:id/stop', requireAuth, (req: AuthedRequest, res) => {
    const { endReason } = (req.body || {}) as { endReason?: string };
    const db = getDatabase();
    const session = db
      .prepare('SELECT * FROM screen_sharing_sessions WHERE id = ? AND parent_id = ?')
      .get(req.params.id, req.auth!.parentId) as { id: string; device_id: string } | undefined;

    if (!session) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }

    const nowIso = new Date().toISOString();
    const cleanReason = typeof endReason === 'string' && endReason.trim() ? endReason.trim().slice(0, 200) : null;
    db.prepare("UPDATE screen_sharing_sessions SET status = 'ended', end_reason = ?, ended_at = ? WHERE id = ?").run(
      cleanReason,
      nowIso,
      session.id
    );

    realtimeHub.sendToDevice(session.device_id, {
      type: 'screen_share:stopped',
      payload: { sessionId: session.id, endReason: cleanReason },
    });
    realtimeHub.broadcastToParent(req.auth!.parentId, {
      type: 'screen_share:stopped',
      payload: { sessionId: session.id, deviceId: session.device_id, endReason: cleanReason },
    });

    recordAuditLog(db, {
      parentId: req.auth!.parentId,
      actorEmail: req.auth!.email,
      action: 'screen_share.stopped',
      resourceType: 'screen_sharing_session',
      resourceId: session.id,
      ipAddress: getClientIp(req),
    });

    res.json({ status: 'ended' });
  });

  app.get('/api/screen-share/sessions', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    const sessions = db
      .prepare('SELECT * FROM screen_sharing_sessions WHERE parent_id = ? ORDER BY created_at DESC LIMIT 20')
      .all(req.auth!.parentId);
    res.json({ sessions });
  });

  // ============================================================================
  // 8. ACTIVITY & SUMMARY REPORT
  // ============================================================================

  app.get('/api/activity/summary', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    const devices = db
      .prepare(
        `SELECT d.id, d.device_name, d.child_name, d.online_status, d.battery_level, d.last_sync_at,
                r.daily_limit_minutes, r.used_today_minutes
         FROM child_devices d
         LEFT JOIN screen_time_rules r ON r.device_id = d.id
         WHERE d.parent_id = ?`
      )
      .all(req.auth!.parentId) as Array<Record<string, unknown>>;

    const topApps = db
      .prepare(
        `SELECT u.package_name, u.app_name, u.category, u.icon_color,
                SUM(u.daily_minutes) as daily_minutes,
                SUM(u.weekly_minutes) as weekly_minutes,
                d.child_name, d.device_name, d.id as device_id
         FROM app_usage u
         JOIN child_devices d ON d.id = u.device_id
         WHERE d.parent_id = ?
         GROUP BY u.package_name, d.id
         ORDER BY daily_minutes DESC
         LIMIT 20`
      )
      .all(req.auth!.parentId);

    const weeklyTotals = db
      .prepare(
        `SELECT w.day_label, w.day_order, SUM(w.minutes) as total_minutes
         FROM weekly_screen_history w
         JOIN child_devices d ON d.id = w.device_id
         WHERE d.parent_id = ?
         GROUP BY w.day_label, w.day_order
         ORDER BY w.day_order ASC`
      )
      .all(req.auth!.parentId);

    res.json({ devices, topApps, weeklyTotals });
  });

  app.get('/api/workspace/snapshot', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    const parentId = req.auth!.parentId;

    const profileRow = db
      .prepare(
        `SELECT p.id, p.email, p.full_name, p.avatar_url, p.role, p.theme_preference, p.fcm_token,
                p.language_preference, p.sound_enabled, p.auto_sync_enabled, p.sync_interval_seconds,
                p.push_notifications_enabled, p.privacy_retention_days, p.location_checkin_enabled,
                a.family_name, a.two_factor_enabled, a.last_login_at
         FROM profiles p
         JOIN parent_accounts a ON a.profile_id = p.id
         WHERE p.id = ?`
      )
      .get(parentId) as Record<string, unknown> | undefined;

    const userProfile = profileRow
      ? {
          id: String(profileRow.id),
          email: String(profileRow.email),
          fullName: String(profileRow.full_name),
          avatarUrl: (profileRow.avatar_url as string | null) ?? null,
          role: String(profileRow.role),
          familyName: String(profileRow.family_name),
          themePreference: (profileRow.theme_preference as 'light' | 'dark' | 'system') || 'light',
          twoFactorEnabled: profileRow.two_factor_enabled === 1,
          lastLoginAt: (profileRow.last_login_at as string | null) ?? null,
          fcmRegistered: Boolean(profileRow.fcm_token),
          languagePreference: (profileRow.language_preference as 'en' | 'fr' | 'ht') || 'en',
          soundEnabled: profileRow.sound_enabled !== 0,
          autoSyncEnabled: profileRow.auto_sync_enabled !== 0,
          syncIntervalSeconds: Number(profileRow.sync_interval_seconds ?? 30),
          pushNotificationsEnabled: profileRow.push_notifications_enabled !== 0,
          privacyRetentionDays: Number(profileRow.privacy_retention_days ?? 90),
          locationCheckInEnabled: profileRow.location_checkin_enabled === 1,
        }
      : null;

    const devices = db
      .prepare(
        `SELECT d.id, d.device_name, d.child_name, d.avatar_url, d.device_model, d.android_version,
                d.battery_level, d.is_charging, d.network_type, d.internet_connected, d.online_status,
                d.available_storage_mb, d.total_storage_mb, d.age_rating_limit, d.telemetry_reported, d.last_sync_at, d.created_at,
                r.daily_limit_minutes, r.used_today_minutes, r.bedtime_enabled, r.bedtime_start, r.bedtime_end,
                r.school_time_enabled, r.school_time_start, r.school_time_end, r.break_reminder_minutes, r.is_device_locked
         FROM child_devices d
         LEFT JOIN screen_time_rules r ON r.device_id = d.id
         WHERE d.parent_id = ?
         ORDER BY d.created_at ASC`
      )
      .all(parentId);

    const nowIso = new Date().toISOString();
    db.prepare(
      `UPDATE device_pairing_requests SET status = 'expired'
       WHERE parent_id = ? AND status IN ('awaiting_scan', 'pending_authorization') AND expires_at < ?`
    ).run(parentId, nowIso);

    const pairingRequests = db
      .prepare(
        `SELECT id, one_time_code, pairing_url, suggested_child_name, claimed_device_name, claimed_device_model,
                claimed_android_version, status, approved_device_id, expires_at, claimed_at, created_at
         FROM device_pairing_requests
         WHERE parent_id = ?
         ORDER BY created_at DESC LIMIT 20`
      )
      .all(parentId);

    const appUsage = db
      .prepare(
        `SELECT u.id, u.device_id, u.package_name, u.app_name, u.category, u.icon_color,
                u.daily_minutes, u.weekly_minutes, d.child_name, d.device_name, u.last_used_at
         FROM app_usage u
         JOIN child_devices d ON d.id = u.device_id
         WHERE d.parent_id = ?
         ORDER BY u.daily_minutes DESC LIMIT 50`
      )
      .all(parentId);

    const restrictions = db
      .prepare(
        `SELECT ar.id, ar.device_id, ar.package_name, ar.app_name, ar.status, ar.daily_limit_minutes,
                ar.schedule_window, ar.age_rating, ar.updated_at
         FROM application_restrictions ar
         JOIN child_devices d ON d.id = ar.device_id
         WHERE d.parent_id = ?
         ORDER BY ar.updated_at DESC`
      )
      .all(parentId);

    const weeklyTotals = db
      .prepare(
        `SELECT w.day_label, w.day_order, SUM(w.minutes) as total_minutes
         FROM weekly_screen_history w
         JOIN child_devices d ON d.id = w.device_id
         WHERE d.parent_id = ?
         GROUP BY w.day_label, w.day_order
         ORDER BY w.day_order ASC`
      )
      .all(parentId);

    const notifications = db
      .prepare('SELECT * FROM device_notifications WHERE parent_id = ? ORDER BY created_at DESC LIMIT 50')
      .all(parentId);

    const sessions = db
      .prepare(
        `SELECT id, child_device_id, session_type, device_label, ip_address, revoked_at, expires_at, last_active_at, created_at
         FROM device_sessions
         WHERE parent_id = ? AND pending_2fa = 0
         ORDER BY last_active_at DESC LIMIT 30`
      )
      .all(parentId)
      .map((s: Record<string, unknown>) => ({
        ...s,
        isCurrent: s.id === req.auth!.sessionId,
      }));

    const screenSharingSessions = db
      .prepare('SELECT * FROM screen_sharing_sessions WHERE parent_id = ? ORDER BY created_at DESC LIMIT 20')
      .all(parentId);

    const securityLogs = db
      .prepare(
        `SELECT id, actor_email, action, resource_type, resource_id, ip_address, metadata, created_at
         FROM audit_logs
         WHERE parent_id = ?
         ORDER BY created_at DESC LIMIT 50`
      )
      .all(parentId);

    const guardians = (
      db
        .prepare(
          `SELECT id, parent_id, name, email, role, permissions, status, created_at, updated_at
           FROM authorized_guardians
           WHERE parent_id = ?
           ORDER BY created_at DESC`
        )
        .all(parentId) as Array<Record<string, unknown>>
    ).map((r) => ({
      id: String(r.id),
      parentId: String(r.parent_id),
      name: String(r.name),
      email: String(r.email),
      role: (r.role as 'co_parent' | 'guardian') || 'guardian',
      permissions: (r.permissions as 'full_control' | 'view_and_limits' | 'alerts_only') || 'view_and_limits',
      status: (r.status as 'active' | 'pending' | 'revoked') || 'active',
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));

    const emailSettings = ensureEmailSettingsRow(db, parentId, req.auth!.email, req.auth!.sessionId === 'firebase');
    const emailLogs = listEmailDeliveryLogs(db, parentId);

    res.json({
      userProfile,
      devices,
      pairingRequests,
      appUsage,
      restrictions,
      weeklyTotals,
      notifications,
      sessions,
      screenSharingSessions,
      securityLogs,
      emailSettings,
      emailLogs,
      guardians,
    });
  });

  // ============================================================================
  // 9. GMAIL NOTIFICATION SETTINGS, VERIFICATION & DELIVERY LOGS
  // ============================================================================

  app.get('/api/email/settings', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    const settings = ensureEmailSettingsRow(
      db,
      req.auth!.parentId,
      req.auth!.email,
      req.auth!.sessionId === 'firebase'
    );
    res.json({ settings });
  });

  app.put('/api/email/settings', requireAuth, (req: AuthedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    if (typeof body.notificationEmail === 'string' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.notificationEmail.trim())) {
      res.status(400).json({ error: 'Valid notification email address is required' });
      return;
    }
    const db = getDatabase();
    const settings = updateEmailSettings(db, req.auth!.parentId, req.auth!.email, {
      notificationEmail: typeof body.notificationEmail === 'string' ? body.notificationEmail : undefined,
      enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
      gmailAuthorized: typeof body.gmailAuthorized === 'boolean' ? body.gmailAuthorized : undefined,
      digestMode:
        body.digestMode === 'instant' || body.digestMode === 'critical_only' || body.digestMode === 'daily_summary'
          ? body.digestMode
          : undefined,
      notifyPairingRequested:
        typeof body.notifyPairingRequested === 'boolean' ? body.notifyPairingRequested : undefined,
      notifyDeviceConnected:
        typeof body.notifyDeviceConnected === 'boolean' ? body.notifyDeviceConnected : undefined,
      notifyDeviceDisconnected:
        typeof body.notifyDeviceDisconnected === 'boolean' ? body.notifyDeviceDisconnected : undefined,
      notifySecurityAlert: typeof body.notifySecurityAlert === 'boolean' ? body.notifySecurityAlert : undefined,
      notifyScreenTimeLimit:
        typeof body.notifyScreenTimeLimit === 'boolean' ? body.notifyScreenTimeLimit : undefined,
      notifyParentalAlert: typeof body.notifyParentalAlert === 'boolean' ? body.notifyParentalAlert : undefined,
      notifyAccountRegistered:
        typeof body.notifyAccountRegistered === 'boolean' ? body.notifyAccountRegistered : undefined,
      notifyPasswordReset: typeof body.notifyPasswordReset === 'boolean' ? body.notifyPasswordReset : undefined,
      notifySecurityChange:
        typeof body.notifySecurityChange === 'boolean' ? body.notifySecurityChange : undefined,
    });

    recordAuditLog(db, {
      parentId: req.auth!.parentId,
      actorEmail: req.auth!.email,
      action: 'email_settings.updated',
      resourceType: 'email_settings',
      resourceId: req.auth!.parentId,
      ipAddress: getClientIp(req),
    });

    realtimeHub.broadcastToParent(req.auth!.parentId, {
      type: 'workspace:updated',
      payload: { area: 'email_settings' },
    });

    res.json({ settings });
  });

  app.post('/api/email/verify/request', requireAuth, async (req: AuthedRequest, res) => {
    const { email } = (req.body || {}) as { email?: string };
    const db = getDatabase();
    const current = ensureEmailSettingsRow(db, req.auth!.parentId, req.auth!.email);
    const targetEmail = (email || current.notificationEmail || req.auth!.email).trim().toLowerCase();

    try {
      const result = await requestEmailVerification(db, {
        parentId: req.auth!.parentId,
        email: targetEmail,
        gmailAccessToken: getHeaderGmailToken(req),
        sha256Fn: sha256,
      });

      recordAuditLog(db, {
        parentId: req.auth!.parentId,
        actorEmail: req.auth!.email,
        action: 'email_verification.requested',
        resourceType: 'email_settings',
        resourceId: req.auth!.parentId,
        ipAddress: getClientIp(req),
        metadata: { targetEmail, deliveryStatus: result.deliveryStatus },
      });

      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Verification request failed' });
    }
  });

  app.post('/api/email/verify/confirm', requireAuth, (req: AuthedRequest, res) => {
    const { code } = (req.body || {}) as { code?: string };
    const db = getDatabase();
    try {
      const settings = confirmEmailVerification(db, {
        parentId: req.auth!.parentId,
        code,
        verifiedAuthEmail: req.auth!.sessionId === 'firebase' ? req.auth!.email : null,
        sha256Fn: sha256,
      });

      recordAuditLog(db, {
        parentId: req.auth!.parentId,
        actorEmail: req.auth!.email,
        action: 'email_verification.confirmed',
        resourceType: 'email_settings',
        resourceId: req.auth!.parentId,
        ipAddress: getClientIp(req),
      });

      res.json({ settings });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to verify email code' });
    }
  });

  app.get('/api/email/logs', requireAuth, (req: AuthedRequest, res) => {
    const db = getDatabase();
    const logs = listEmailDeliveryLogs(db, req.auth!.parentId);
    res.json({ logs });
  });

  app.post('/api/email/test', requireAuth, async (req: AuthedRequest, res) => {
    const { recipientEmail, confirmed } = (req.body || {}) as {
      recipientEmail?: string;
      confirmed?: boolean;
    };
    if (!confirmed) {
      res.status(400).json({ error: 'Explicit confirmation is required before sending a test email.' });
      return;
    }

    const db = getDatabase();
    const current = ensureEmailSettingsRow(db, req.auth!.parentId, req.auth!.email);
    const targetEmail = (recipientEmail || current.notificationEmail || req.auth!.email).trim().toLowerCase();

    const result = await dispatchEmailNotification(db, {
      parentId: req.auth!.parentId,
      eventType: 'test_email',
      eventKey: `test_${req.auth!.parentId}_${Date.now()}`,
      severity: 'info',
      title: 'Test Email Delivery — PARENTAL ACCESS',
      summary: `This test message confirms your Gmail API notification pipeline is operational for ${targetEmail}.`,
      details: {
        Recipient: targetEmail,
        Channel: 'Gmail API v1',
        Trigger: 'Admin Console Test',
      },
      recipientOverride: targetEmail,
      gmailAccessToken: getHeaderGmailToken(req),
      force: true,
    });

    const logs = listEmailDeliveryLogs(db, req.auth!.parentId);
    res.status(result.status === 'sent' ? 200 : 422).json({ result, logs });
  });

  app.post('/api/email/dispatch', requireAuth, async (req: AuthedRequest, res) => {
    const body = req.body as {
      eventType?: EmailEventType;
      eventKey?: string;
      deviceId?: string;
      deviceName?: string;
      childName?: string;
      title?: string;
      summary?: string;
      severity?: 'info' | 'warning' | 'critical';
      details?: Record<string, string | number | boolean | null | undefined>;
    };

    const allowedEvents: EmailEventType[] = [
      'pairing_requested',
      'device_connected',
      'device_disconnected',
      'security_alert',
      'screen_time_limit_reached',
      'parental_control_alert',
      'account_registered',
      'password_reset_requested',
      'security_change',
    ];
    if (!body.eventType || !allowedEvents.includes(body.eventType)) {
      res.status(400).json({ error: 'Valid eventType is required' });
      return;
    }

    const db = getDatabase();
    const result = await dispatchEmailNotification(db, {
      parentId: req.auth!.parentId,
      eventType: body.eventType,
      eventKey: body.eventKey || `${body.eventType}_${req.auth!.parentId}_${Date.now()}`,
      deviceId: body.deviceId,
      deviceName: body.deviceName,
      childName: body.childName,
      title: body.title,
      summary: body.summary,
      severity: body.severity || 'info',
      details: body.details,
      gmailAccessToken: getHeaderGmailToken(req),
    });

    res.json({ result });
  });

  app.post('/api/email/logs/:id/retry', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDatabase();
    const existing = db
      .prepare('SELECT * FROM email_delivery_logs WHERE id = ? AND parent_id = ?')
      .get(req.params.id, req.auth!.parentId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Delivery log not found' });
      return;
    }

    const result = await dispatchEmailNotification(db, {
      parentId: req.auth!.parentId,
      eventType: String(existing.event_type) as EmailEventType,
      eventKey: String(existing.event_key),
      deviceId: (existing.device_id as string | null) ?? undefined,
      title: String(existing.subject || 'Notification Retry'),
      summary: `Manual retry of notification event (${String(existing.event_type)}).`,
      recipientOverride: String(existing.recipient_email),
      gmailAccessToken: getHeaderGmailToken(req),
      force: true,
    });

    const logs = listEmailDeliveryLogs(db, req.auth!.parentId);
    res.status(result.status === 'sent' ? 200 : 422).json({ result, logs });
  });

  return app;
}
