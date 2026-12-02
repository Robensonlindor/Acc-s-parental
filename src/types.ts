export type PageId =
  | 'dashboard'
  | 'devices'
  | 'pairing'
  | 'device-details'
  | 'live-screen'
  | 'app-usage'
  | 'screen-time'
  | 'notifications'
  | 'email-settings'
  | 'security'
  | 'profile'
  | 'settings';

export type SettingsTabId =
  | 'account'
  | 'family'
  | 'notifications'
  | 'security'
  | 'application'
  | 'email';

export type AppLanguage = 'en' | 'fr' | 'ht';

export interface ParentUser {
  id: string;
  email: string;
  fullName: string;
  avatarUrl?: string | null;
  role: string;
  familyName: string;
  themePreference?: 'light' | 'dark' | 'system';
  twoFactorEnabled: boolean;
  emailVerified?: boolean;
  lastLoginAt?: string | null;
  fcmRegistered?: boolean;
  languagePreference?: AppLanguage;
  soundEnabled?: boolean;
  autoSyncEnabled?: boolean;
  syncIntervalSeconds?: number;
  pushNotificationsEnabled?: boolean;
  privacyRetentionDays?: number;
  locationCheckInEnabled?: boolean;
}

export interface AuthorizedGuardian {
  id: string;
  parentId: string;
  name: string;
  email: string;
  role: 'co_parent' | 'guardian';
  permissions: 'full_control' | 'view_and_limits' | 'alerts_only';
  status: 'active' | 'pending' | 'revoked';
  createdAt: string;
  updatedAt: string;
}

export interface ChildDevice {
  id: string;
  device_name: string;
  child_name: string;
  avatar_url?: string | null;
  device_model: string;
  android_version: string;
  battery_level: number;
  is_charging: number;
  network_type: string;
  internet_connected: number;
  online_status: 'online' | 'offline' | 'paused';
  available_storage_mb: number;
  total_storage_mb: number;
  age_rating_limit: number;
  telemetry_reported?: boolean;
  last_sync_at: string;
  daily_limit_minutes?: number;
  used_today_minutes?: number;
  bedtime_enabled?: number;
  bedtime_start?: string;
  bedtime_end?: string;
  school_time_enabled?: number;
  school_time_start?: string;
  school_time_end?: string;
  break_reminder_minutes?: number;
  is_device_locked?: number;
}

export interface PairingRequest {
  id: string;
  one_time_code: string;
  pairing_token?: string | null;
  pairing_url?: string | null;
  suggested_child_name?: string | null;
  claimed_device_name?: string | null;
  claimed_device_model?: string | null;
  claimed_android_version?: string | null;
  status: 'awaiting_scan' | 'pending_authorization' | 'approved' | 'rejected' | 'expired';
  approved_device_id?: string | null;
  expires_at: string;
  claimed_at?: string | null;
  created_at: string;
}

export interface GeneratedPairing {
  id: string;
  status: string;
  pairingUrl: string;
  pairingToken: string;
  oneTimeCode: string;
  qrDataUrl: string;
  suggestedChildName: string | null;
  expiresAt: string;
  expiresAtMs?: number;
}

export interface AppUsageItem {
  id?: string;
  device_id: string;
  package_name: string;
  app_name: string;
  category: string;
  icon_color: string;
  daily_minutes: number;
  weekly_minutes: number;
  child_name?: string;
  device_name?: string;
  last_used_at?: string;
}

export interface AppRestriction {
  id: string;
  device_id: string;
  package_name: string;
  app_name: string;
  status: 'allowed' | 'blocked' | 'limited';
  daily_limit_minutes: number | null;
  schedule_window: string | null;
  age_rating: number;
  updated_at: string;
}

export interface DeviceNotification {
  id: string;
  device_id: string | null;
  event_type: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  message: string;
  is_read: number;
  created_at: string;
}

export interface SessionRecord {
  id: string;
  child_device_id: string | null;
  session_type: string;
  device_label: string;
  ip_address: string | null;
  revoked_at: string | null;
  expires_at: string;
  last_active_at: string;
  isCurrent: boolean;
}

export interface AuditLogRecord {
  id: string;
  actor_email: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  ip_address: string | null;
  metadata: string;
  created_at: string;
}

export interface ScreenShareSession {
  id: string;
  device_id: string;
  status: 'requested' | 'accepted' | 'active' | 'rejected' | 'ended';
  quality_preset: 'auto' | '720p' | '480p' | '360p';
  latency_ms: number | null;
  bitrate_kbps: number | null;
  end_reason?: string | null;
  created_at: string;
}

export type EmailEventType =
  | 'pairing_requested'
  | 'device_connected'
  | 'device_disconnected'
  | 'security_alert'
  | 'screen_time_limit_reached'
  | 'parental_control_alert'
  | 'account_registered'
  | 'password_reset_requested'
  | 'security_change'
  | 'email_verification'
  | 'test_email';

export interface EmailSettings {
  parentId: string;
  notificationEmail: string;
  emailVerified: boolean;
  verificationStatus: 'unverified' | 'pending' | 'verified';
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
  updatedAt: string;
}

export interface EmailDeliveryLog {
  id: string;
  parentId: string;
  recipientEmail: string;
  eventType: EmailEventType;
  eventKey: string;
  subject: string;
  status: 'pending' | 'sent' | 'retrying' | 'failed' | 'skipped_disabled' | 'skipped_unverified';
  attempts: number;
  provider: 'gmail_oauth' | 'gmail_api_user' | 'cloud_functions_gmail';
  providerMessageId: string | null;
  errorMessage: string | null;
  deviceId: string | null;
  createdAt: string;
  updatedAt: string;
}
