import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let dbInstance: DatabaseSync | null = null;
let supabaseClient: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient | null {
  if (supabaseClient) return supabaseClient;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (url && key) {
    supabaseClient = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    return supabaseClient;
  }
  return null;
}

export function getDb(dbPath?: string): DatabaseSync {
  if (dbInstance && !dbPath) return dbInstance;

  const targetPath =
    dbPath || process.env.SQLITE_DB_PATH || path.resolve(process.cwd(), 'data', 'parental_control.sqlite');

  if (targetPath !== ':memory:') {
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS profiles (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      avatar_url TEXT,
      role TEXT NOT NULL DEFAULT 'parent_admin',
      theme_preference TEXT NOT NULL DEFAULT 'system',
      language_preference TEXT NOT NULL DEFAULT 'en',
      sound_enabled INTEGER NOT NULL DEFAULT 1,
      auto_sync_enabled INTEGER NOT NULL DEFAULT 1,
      sync_interval_seconds INTEGER NOT NULL DEFAULT 30,
      push_notifications_enabled INTEGER NOT NULL DEFAULT 1,
      privacy_retention_days INTEGER NOT NULL DEFAULT 90,
      location_checkin_enabled INTEGER NOT NULL DEFAULT 0,
      fcm_token TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS parent_accounts (
      id TEXT PRIMARY KEY,
      profile_id TEXT NOT NULL UNIQUE REFERENCES profiles(id) ON DELETE CASCADE,
      family_name TEXT NOT NULL DEFAULT 'My Family',
      two_factor_enabled INTEGER NOT NULL DEFAULT 0,
      two_factor_secret TEXT,
      pending_two_factor_secret TEXT,
      password_hash TEXT NOT NULL,
      reset_token_hash TEXT,
      reset_token_expires_at TEXT,
      last_login_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS authorized_guardians (
      id TEXT PRIMARY KEY,
      parent_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'guardian',
      permissions TEXT NOT NULL DEFAULT 'view_and_limits',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(parent_id, email)
    );

    CREATE TABLE IF NOT EXISTS child_devices (
      id TEXT PRIMARY KEY,
      parent_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      device_name TEXT NOT NULL,
      child_name TEXT NOT NULL,
      avatar_url TEXT,
      device_model TEXT NOT NULL,
      android_version TEXT NOT NULL,
      battery_level INTEGER NOT NULL DEFAULT 0,
      is_charging INTEGER NOT NULL DEFAULT 0,
      network_type TEXT NOT NULL DEFAULT 'Unknown',
      internet_connected INTEGER NOT NULL DEFAULT 0,
      online_status TEXT NOT NULL DEFAULT 'offline',
      available_storage_mb INTEGER DEFAULT 0,
      total_storage_mb INTEGER DEFAULT 0,
      age_rating_limit INTEGER NOT NULL DEFAULT 13,
      telemetry_reported INTEGER NOT NULL DEFAULT 0,
      fcm_device_token TEXT,
      device_secret_hash TEXT NOT NULL,
      last_sync_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS device_pairing_requests (
      id TEXT PRIMARY KEY,
      parent_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      pairing_token_hash TEXT NOT NULL UNIQUE,
      pairing_url TEXT,
      one_time_code TEXT NOT NULL,
      suggested_child_name TEXT,
      claimed_device_name TEXT,
      claimed_device_model TEXT,
      claimed_android_version TEXT,
      claimed_ip TEXT,
      status TEXT NOT NULL DEFAULT 'awaiting_scan',
      approved_device_id TEXT REFERENCES child_devices(id) ON DELETE SET NULL,
      expires_at TEXT NOT NULL,
      claimed_at TEXT,
      decided_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS device_sessions (
      id TEXT PRIMARY KEY,
      parent_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      child_device_id TEXT REFERENCES child_devices(id) ON DELETE CASCADE,
      session_type TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      device_label TEXT NOT NULL,
      ip_address TEXT,
      user_agent TEXT,
      pending_2fa INTEGER NOT NULL DEFAULT 0,
      revoked_at TEXT,
      expires_at TEXT NOT NULL,
      last_active_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS app_usage (
      id TEXT PRIMARY KEY,
      device_id TEXT NOT NULL REFERENCES child_devices(id) ON DELETE CASCADE,
      package_name TEXT NOT NULL,
      app_name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Other',
      icon_color TEXT NOT NULL DEFAULT '#F97316',
      usage_date TEXT NOT NULL,
      daily_minutes INTEGER NOT NULL DEFAULT 0,
      weekly_minutes INTEGER NOT NULL DEFAULT 0,
      last_used_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(device_id, package_name, usage_date)
    );

    CREATE TABLE IF NOT EXISTS screen_time_rules (
      id TEXT PRIMARY KEY,
      device_id TEXT NOT NULL UNIQUE REFERENCES child_devices(id) ON DELETE CASCADE,
      daily_limit_minutes INTEGER NOT NULL DEFAULT 120,
      used_today_minutes INTEGER NOT NULL DEFAULT 0,
      bedtime_enabled INTEGER NOT NULL DEFAULT 1,
      bedtime_start TEXT NOT NULL DEFAULT '21:00',
      bedtime_end TEXT NOT NULL DEFAULT '07:00',
      school_time_enabled INTEGER NOT NULL DEFAULT 1,
      school_time_start TEXT NOT NULL DEFAULT '08:30',
      school_time_end TEXT NOT NULL DEFAULT '15:00',
      break_reminder_minutes INTEGER NOT NULL DEFAULT 45,
      is_device_locked INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS application_restrictions (
      id TEXT PRIMARY KEY,
      device_id TEXT NOT NULL REFERENCES child_devices(id) ON DELETE CASCADE,
      package_name TEXT NOT NULL,
      app_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'allowed',
      daily_limit_minutes INTEGER,
      schedule_window TEXT,
      age_rating INTEGER NOT NULL DEFAULT 4,
      updated_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(device_id, package_name)
    );

    CREATE TABLE IF NOT EXISTS device_notifications (
      id TEXT PRIMARY KEY,
      parent_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      device_id TEXT REFERENCES child_devices(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      fcm_dispatched INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      parent_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
      actor_email TEXT,
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT,
      ip_address TEXT,
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS screen_sharing_sessions (
      id TEXT PRIMARY KEY,
      parent_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      device_id TEXT NOT NULL REFERENCES child_devices(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'requested',
      quality_preset TEXT NOT NULL DEFAULT 'auto',
      latency_ms INTEGER,
      bitrate_kbps INTEGER,
      end_reason TEXT,
      consent_granted_at TEXT,
      ended_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS weekly_screen_history (
      id TEXT PRIMARY KEY,
      device_id TEXT NOT NULL REFERENCES child_devices(id) ON DELETE CASCADE,
      day_label TEXT NOT NULL,
      day_order INTEGER NOT NULL,
      minutes INTEGER NOT NULL DEFAULT 0,
      UNIQUE(device_id, day_label)
    );

    CREATE TABLE IF NOT EXISTS email_settings (
      parent_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
      notification_email TEXT NOT NULL,
      email_verified INTEGER NOT NULL DEFAULT 0,
      verification_status TEXT NOT NULL DEFAULT 'unverified',
      verification_code_hash TEXT,
      verification_expires_at TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      gmail_authorized INTEGER NOT NULL DEFAULT 0,
      digest_mode TEXT NOT NULL DEFAULT 'instant',
      notify_pairing_requested INTEGER NOT NULL DEFAULT 1,
      notify_device_connected INTEGER NOT NULL DEFAULT 1,
      notify_device_disconnected INTEGER NOT NULL DEFAULT 1,
      notify_security_alert INTEGER NOT NULL DEFAULT 1,
      notify_screen_time_limit INTEGER NOT NULL DEFAULT 1,
      notify_parental_alert INTEGER NOT NULL DEFAULT 1,
      notify_account_registered INTEGER NOT NULL DEFAULT 1,
      notify_password_reset INTEGER NOT NULL DEFAULT 1,
      notify_security_change INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS email_delivery_logs (
      id TEXT PRIMARY KEY,
      parent_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      recipient_email TEXT NOT NULL,
      event_type TEXT NOT NULL,
      event_key TEXT NOT NULL UNIQUE,
      subject TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      provider TEXT NOT NULL DEFAULT 'gmail_oauth',
      provider_message_id TEXT,
      error_message TEXT,
      device_id TEXT REFERENCES child_devices(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const ensureColumn = (table: string, col: string, ddl: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
    }
  };
  ensureColumn('profiles', 'language_preference', "language_preference TEXT NOT NULL DEFAULT 'en'");
  ensureColumn('profiles', 'sound_enabled', 'sound_enabled INTEGER NOT NULL DEFAULT 1');
  ensureColumn('profiles', 'auto_sync_enabled', 'auto_sync_enabled INTEGER NOT NULL DEFAULT 1');
  ensureColumn('profiles', 'sync_interval_seconds', 'sync_interval_seconds INTEGER NOT NULL DEFAULT 30');
  ensureColumn('profiles', 'push_notifications_enabled', 'push_notifications_enabled INTEGER NOT NULL DEFAULT 1');
  ensureColumn('profiles', 'privacy_retention_days', 'privacy_retention_days INTEGER NOT NULL DEFAULT 90');
  ensureColumn('profiles', 'location_checkin_enabled', 'location_checkin_enabled INTEGER NOT NULL DEFAULT 0');
  ensureColumn('child_devices', 'telemetry_reported', 'telemetry_reported INTEGER NOT NULL DEFAULT 0');
  ensureColumn('device_pairing_requests', 'pairing_url', 'pairing_url TEXT');
  ensureColumn('screen_sharing_sessions', 'end_reason', 'end_reason TEXT');

  if (!dbPath) {
    dbInstance = db;
  }
  return db;
}

export function resetDbForTests(db: DatabaseSync) {
  dbInstance = db;
}

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}
