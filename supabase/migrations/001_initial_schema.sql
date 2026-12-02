-- ============================================================================
-- PARENTAL CONTROL SYSTEM - SUPABASE POSTGRESQL INITIAL MIGRATION
-- Includes all 11 core tables, indexes, triggers, and Row Level Security (RLS)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Helper trigger for updated_at timestamps
CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 1. PROFILES (extends auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  avatar_url TEXT,
  role TEXT NOT NULL DEFAULT 'parent_admin' CHECK (role IN ('parent_admin', 'guardian')),
  theme_preference TEXT NOT NULL DEFAULT 'system' CHECK (theme_preference IN ('light', 'dark', 'system')),
  fcm_token TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER set_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 2. PARENT ACCOUNTS (security, 2FA, family metadata)
CREATE TABLE IF NOT EXISTS public.parent_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  family_name TEXT NOT NULL DEFAULT 'My Family',
  two_factor_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  two_factor_secret TEXT,
  backup_codes_hash TEXT[],
  password_hash TEXT,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER set_parent_accounts_updated_at
  BEFORE UPDATE ON public.parent_accounts
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 3. CHILD DEVICES
CREATE TABLE IF NOT EXISTS public.child_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  device_name TEXT NOT NULL,
  child_name TEXT NOT NULL,
  avatar_url TEXT,
  device_model TEXT NOT NULL,
  android_version TEXT NOT NULL,
  battery_level INTEGER NOT NULL DEFAULT 100 CHECK (battery_level BETWEEN 0 AND 100),
  is_charging BOOLEAN NOT NULL DEFAULT FALSE,
  network_type TEXT NOT NULL DEFAULT 'wifi',
  internet_connected BOOLEAN NOT NULL DEFAULT TRUE,
  online_status TEXT NOT NULL DEFAULT 'offline' CHECK (online_status IN ('online', 'offline', 'paused')),
  available_storage_mb BIGINT,
  total_storage_mb BIGINT,
  age_rating_limit INTEGER NOT NULL DEFAULT 13,
  fcm_device_token TEXT,
  device_secret_hash TEXT NOT NULL,
  last_sync_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_child_devices_parent_id ON public.child_devices(parent_id);
CREATE TRIGGER set_child_devices_updated_at
  BEFORE UPDATE ON public.child_devices
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- 4. DEVICE PAIRING REQUESTS (Expiring one-time URL & QR tokens, no permanent credentials)
CREATE TABLE IF NOT EXISTS public.device_pairing_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  pairing_token_hash TEXT NOT NULL UNIQUE,
  one_time_code TEXT NOT NULL,
  suggested_child_name TEXT,
  claimed_device_name TEXT,
  claimed_device_model TEXT,
  claimed_android_version TEXT,
  claimed_ip TEXT,
  status TEXT NOT NULL DEFAULT 'awaiting_scan'
    CHECK (status IN ('awaiting_scan', 'pending_authorization', 'approved', 'rejected', 'expired')),
  approved_device_id UUID REFERENCES public.child_devices(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  claimed_at TIMESTAMPTZ,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_pairing_requests_parent_status ON public.device_pairing_requests(parent_id, status);

-- 5. DEVICE SESSIONS (Admin & Child device sessions with revocation)
CREATE TABLE IF NOT EXISTS public.device_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  child_device_id UUID REFERENCES public.child_devices(id) ON DELETE CASCADE,
  session_type TEXT NOT NULL CHECK (session_type IN ('admin_web', 'admin_mobile', 'child_device')),
  token_hash TEXT NOT NULL UNIQUE,
  device_label TEXT NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  revoked_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_device_sessions_parent_id ON public.device_sessions(parent_id);

-- 6. APP USAGE (Synced from Android UsageStatsManager - no private messages/keystrokes)
CREATE TABLE IF NOT EXISTS public.app_usage (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id UUID NOT NULL REFERENCES public.child_devices(id) ON DELETE CASCADE,
  package_name TEXT NOT NULL,
  app_name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Other',
  icon_color TEXT DEFAULT '#FF6B1A',
  usage_date DATE NOT NULL DEFAULT CURRENT_DATE,
  daily_minutes INTEGER NOT NULL DEFAULT 0 CHECK (daily_minutes >= 0),
  weekly_minutes INTEGER NOT NULL DEFAULT 0 CHECK (weekly_minutes >= 0),
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(device_id, package_name, usage_date)
);

CREATE INDEX idx_app_usage_device_date ON public.app_usage(device_id, usage_date DESC);

-- 7. SCREEN TIME RULES
CREATE TABLE IF NOT EXISTS public.screen_time_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id UUID NOT NULL UNIQUE REFERENCES public.child_devices(id) ON DELETE CASCADE,
  daily_limit_minutes INTEGER NOT NULL DEFAULT 120 CHECK (daily_limit_minutes BETWEEN 15 AND 1440),
  used_today_minutes INTEGER NOT NULL DEFAULT 0 CHECK (used_today_minutes >= 0),
  bedtime_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  bedtime_start TIME NOT NULL DEFAULT '21:00',
  bedtime_end TIME NOT NULL DEFAULT '07:00',
  school_time_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  school_time_start TIME NOT NULL DEFAULT '08:30',
  school_time_end TIME NOT NULL DEFAULT '15:00',
  break_reminder_minutes INTEGER NOT NULL DEFAULT 45 CHECK (break_reminder_minutes BETWEEN 0 AND 240),
  is_device_locked BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. APPLICATION RESTRICTIONS (Allowed/blocked lists, daily per-app limits, age ratings)
CREATE TABLE IF NOT EXISTS public.application_restrictions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id UUID NOT NULL REFERENCES public.child_devices(id) ON DELETE CASCADE,
  package_name TEXT NOT NULL,
  app_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'allowed' CHECK (status IN ('allowed', 'blocked', 'limited')),
  daily_limit_minutes INTEGER CHECK (daily_limit_minutes IS NULL OR daily_limit_minutes > 0),
  schedule_window TEXT,
  age_rating INTEGER NOT NULL DEFAULT 4,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(device_id, package_name)
);

CREATE INDEX idx_app_restrictions_device ON public.application_restrictions(device_id);

-- 9. DEVICE NOTIFICATIONS
CREATE TABLE IF NOT EXISTS public.device_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  device_id UUID REFERENCES public.child_devices(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'pairing_requested', 'device_offline', 'device_reconnected',
    'screen_share_accepted', 'screen_share_rejected',
    'screen_time_limit_reached', 'restricted_app_accessed', 'bedtime_started'
  )),
  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  fcm_dispatched BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_device_notifications_parent_unread ON public.device_notifications(parent_id, is_read, created_at DESC);

-- 10. AUDIT LOGS (Immutable security trail)
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_email TEXT,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  ip_address TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_logs_parent_created ON public.audit_logs(parent_id, created_at DESC);

-- 11. SCREEN SHARING SESSIONS (WebRTC MediaProjection sessions with explicit device consent)
CREATE TABLE IF NOT EXISTS public.screen_sharing_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  device_id UUID NOT NULL REFERENCES public.child_devices(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'accepted', 'active', 'rejected', 'ended')),
  quality_preset TEXT NOT NULL DEFAULT 'auto' CHECK (quality_preset IN ('auto', '720p', '480p', '360p')),
  latency_ms INTEGER,
  bitrate_kbps INTEGER,
  consent_granted_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_screen_sharing_device_status ON public.screen_sharing_sessions(device_id, status);

-- ============================================================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- ============================================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parent_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.child_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_pairing_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.screen_time_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.application_restrictions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.screen_sharing_sessions ENABLE ROW LEVEL SECURITY;

-- Profiles: owners can view and update their own profile
CREATE POLICY "profiles_select_own" ON public.profiles
  FOR SELECT USING (auth.uid() = id);
CREATE POLICY "profiles_update_own" ON public.profiles
  FOR UPDATE USING (auth.uid() = id) WITH CHECK (auth.uid() = id);
CREATE POLICY "profiles_insert_own" ON public.profiles
  FOR INSERT WITH CHECK (auth.uid() = id);

-- Parent accounts: strictly scoped to profile_id = auth.uid()
CREATE POLICY "parent_accounts_own" ON public.parent_accounts
  FOR ALL USING (auth.uid() = profile_id) WITH CHECK (auth.uid() = profile_id);

-- Child devices: strictly scoped to parent_id = auth.uid()
CREATE POLICY "child_devices_own" ON public.child_devices
  FOR ALL USING (auth.uid() = parent_id) WITH CHECK (auth.uid() = parent_id);

-- Pairing requests: parent owns their pairing requests
CREATE POLICY "pairing_requests_own" ON public.device_pairing_requests
  FOR ALL USING (auth.uid() = parent_id) WITH CHECK (auth.uid() = parent_id);

-- Device sessions: parent owns their sessions
CREATE POLICY "device_sessions_own" ON public.device_sessions
  FOR ALL USING (auth.uid() = parent_id) WITH CHECK (auth.uid() = parent_id);

-- App usage: parent owns via child_devices
CREATE POLICY "app_usage_parent_access" ON public.app_usage
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.child_devices d
      WHERE d.id = app_usage.device_id AND d.parent_id = auth.uid()
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.child_devices d
      WHERE d.id = app_usage.device_id AND d.parent_id = auth.uid()
    )
  );

-- Screen time rules: parent owns via child_devices
CREATE POLICY "screen_time_rules_parent_access" ON public.screen_time_rules
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.child_devices d
      WHERE d.id = screen_time_rules.device_id AND d.parent_id = auth.uid()
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.child_devices d
      WHERE d.id = screen_time_rules.device_id AND d.parent_id = auth.uid()
    )
  );

-- Application restrictions: parent owns via child_devices
CREATE POLICY "app_restrictions_parent_access" ON public.application_restrictions
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.child_devices d
      WHERE d.id = application_restrictions.device_id AND d.parent_id = auth.uid()
    )
  ) WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.child_devices d
      WHERE d.id = application_restrictions.device_id AND d.parent_id = auth.uid()
    )
  );

-- Notifications: parent owns their notifications
CREATE POLICY "notifications_own" ON public.device_notifications
  FOR ALL USING (auth.uid() = parent_id) WITH CHECK (auth.uid() = parent_id);

-- Audit logs: parent can read their own audit trail (inserts performed by backend service role)
CREATE POLICY "audit_logs_select_own" ON public.audit_logs
  FOR SELECT USING (auth.uid() = parent_id);

-- Screen sharing sessions: parent owns their sessions
CREATE POLICY "screen_sharing_own" ON public.screen_sharing_sessions
  FOR ALL USING (auth.uid() = parent_id) WITH CHECK (auth.uid() = parent_id);

-- Enable Supabase Realtime publications for live updates
ALTER PUBLICATION supabase_realtime ADD TABLE public.child_devices;
ALTER PUBLICATION supabase_realtime ADD TABLE public.device_pairing_requests;
ALTER PUBLICATION supabase_realtime ADD TABLE public.device_notifications;
ALTER PUBLICATION supabase_realtime ADD TABLE public.screen_sharing_sessions;
