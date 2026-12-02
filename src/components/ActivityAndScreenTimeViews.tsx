import React, { useEffect, useState } from 'react';
import { AppWindow, BookOpen, Clock, Lock, Moon, RotateCcw, Timer, Unlock } from 'lucide-react';
import { formatMinutes, formatRelativeTime } from '../lib/api';
import {
  saveScreenTimeAction,
  upsertRestrictionAction,
  WorkspaceActionsContext,
} from '../lib/workspaceService';
import { AppRestriction, AppUsageItem, ChildDevice } from '../types';
import { useToast } from './FeedbackUi';

export function AppUsageView({
  workspaceCtx,
  devices,
  topApps,
  restrictions,
}: {
  workspaceCtx: WorkspaceActionsContext;
  devices: ChildDevice[];
  topApps: AppUsageItem[];
  restrictions: AppRestriction[];
}) {
  const { pushToast } = useToast();
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('all');
  const [period, setPeriod] = useState<'daily' | 'weekly'>('daily');
  const [updatingKey, setUpdatingKey] = useState<string | null>(null);

  const filtered =
    selectedDeviceId === 'all' ? topApps : topApps.filter((a) => a.device_id === selectedDeviceId);

  const sorted = [...filtered].sort((a, b) =>
    period === 'daily' ? b.daily_minutes - a.daily_minutes : b.weekly_minutes - a.weekly_minutes
  );

  const maxMinutes = Math.max(
    1,
    ...sorted.map((a) => (period === 'daily' ? a.daily_minutes : a.weekly_minutes))
  );

  const getCurrentPolicy = (deviceId: string, pkg: string) =>
    restrictions.find((r) => r.device_id === deviceId && r.package_name === pkg);

  const handleQuickPolicy = async (
    app: AppUsageItem,
    nextStatus: 'allowed' | 'limited' | 'blocked'
  ) => {
    const key = `${app.device_id}:${app.package_name}`;
    setUpdatingKey(key);
    try {
      await upsertRestrictionAction(workspaceCtx, {
        deviceId: app.device_id,
        packageName: app.package_name,
        appName: app.app_name,
        status: nextStatus,
        dailyLimitMinutes: nextStatus === 'limited' ? 30 : null,
        ageRating: 12,
      });
      pushToast({
        type: 'success',
        title: `${app.app_name} set to ${nextStatus}`,
        description: nextStatus === 'limited' ? '30m daily limit synced.' : 'Rule synced.',
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Policy update failed',
        description: err instanceof Error ? err.message : 'Unable to save rule.',
      });
    } finally {
      setUpdatingKey(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Application Usage</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
            Synced from Android UsageStatsManager · Metadata only, never messages or keystrokes.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={selectedDeviceId}
            onChange={(e) => setSelectedDeviceId(e.target.value)}
            className="min-h-[44px] px-3 rounded-xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 text-sm font-medium"
          >
            <option value="all">All Child Devices</option>
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.device_name}
              </option>
            ))}
          </select>

          <div className="flex p-1 rounded-xl bg-neutral-200/70 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
            <button
              type="button"
              onClick={() => setPeriod('daily')}
              className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                period === 'daily' ? 'bg-white dark:bg-[#141417] text-neutral-950 dark:text-white shadow-sm' : 'text-neutral-500'
              }`}
            >
              Daily
            </button>
            <button
              type="button"
              onClick={() => setPeriod('weekly')}
              className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                period === 'weekly' ? 'bg-white dark:bg-[#141417] text-neutral-950 dark:text-white shadow-sm' : 'text-neutral-500'
              }`}
            >
              Weekly
            </button>
          </div>
        </div>
      </div>

      {sorted.length === 0 ? (
        <div className="p-10 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 text-center space-y-2">
          <AppWindow className="w-8 h-8 text-[#F97316] mx-auto" />
          <p className="font-semibold text-sm">No application usage recorded yet</p>
          <p className="text-xs text-neutral-500">
            Usage metrics appear once a paired Android device completes its first sync.
          </p>
        </div>
      ) : (
        <div className="bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 rounded-2xl divide-y divide-neutral-100 dark:divide-neutral-800">
          {sorted.map((app) => {
            const val = period === 'daily' ? app.daily_minutes : app.weekly_minutes;
            const widthPct = Math.max(4, Math.round((val / maxMinutes) * 100));
            const policy = getCurrentPolicy(app.device_id, app.package_name);
            const rowKey = `${app.device_id}:${app.package_name}`;

            return (
              <div key={rowKey} className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center gap-4">
                <div className="flex items-center gap-3.5 min-w-0 lg:w-64 shrink-0">
                  <div
                    className="w-10 h-10 rounded-xl flex items-center justify-center text-white font-bold text-sm shrink-0"
                    style={{ backgroundColor: app.icon_color || '#F97316' }}
                  >
                    {app.app_name.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate">{app.app_name}</p>
                    <p className="text-xs text-neutral-500 truncate">
                      {app.category} · {app.child_name || app.device_name}
                    </p>
                  </div>
                </div>

                <div className="flex-1 flex items-center gap-4">
                  <div className="flex-1 h-2.5 rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
                    <div className="h-full rounded-full bg-[#F97316]" style={{ width: `${widthPct}%` }} />
                  </div>
                  <span className="font-mono tabular-nums text-sm font-semibold w-16 text-right shrink-0">
                    {formatMinutes(val)}
                  </span>
                </div>

                <div className="flex items-center justify-between lg:justify-end gap-2 shrink-0">
                  <span className="text-xs text-neutral-400 font-mono mr-2">
                    {app.last_used_at ? formatRelativeTime(app.last_used_at) : 'Today'}
                  </span>
                  {(['allowed', 'limited', 'blocked'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      disabled={updatingKey === rowKey}
                      onClick={() => handleQuickPolicy(app, st)}
                      className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-semibold capitalize cursor-pointer disabled:opacity-50 ${
                        policy?.status === st
                          ? st === 'blocked'
                            ? 'bg-red-600 text-white'
                            : st === 'limited'
                            ? 'bg-[#F97316] text-white'
                            : 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-900'
                          : 'bg-neutral-100 dark:bg-neutral-900 text-neutral-600 dark:text-neutral-400'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ScreenTimeView({
  workspaceCtx,
  devices,
  weeklyTotals,
}: {
  workspaceCtx: WorkspaceActionsContext;
  devices: ChildDevice[];
  weeklyTotals: Array<{ day_label: string; total_minutes: number }>;
}) {
  const { pushToast } = useToast();
  const [selectedId, setSelectedId] = useState<string>(devices[0]?.id || '');
  const device = devices.find((d) => d.id === selectedId) || devices[0] || null;

  const [dailyLimit, setDailyLimit] = useState(120);
  const [bedtimeEnabled, setBedtimeEnabled] = useState(true);
  const [bedtimeStart, setBedtimeStart] = useState('21:00');
  const [bedtimeEnd, setBedtimeEnd] = useState('07:00');
  const [schoolEnabled, setSchoolEnabled] = useState(true);
  const [schoolStart, setSchoolStart] = useState('08:30');
  const [schoolEnd, setSchoolEnd] = useState('15:00');
  const [breakMinutes, setBreakMinutes] = useState(45);
  const [isLocked, setIsLocked] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!device) return;
    setSelectedId(device.id);
    setDailyLimit(device.daily_limit_minutes ?? 120);
    setBedtimeEnabled(Boolean(device.bedtime_enabled ?? 1));
    setBedtimeStart(device.bedtime_start || '21:00');
    setBedtimeEnd(device.bedtime_end || '07:00');
    setSchoolEnabled(Boolean(device.school_time_enabled ?? 1));
    setSchoolStart(device.school_time_start || '08:30');
    setSchoolEnd(device.school_time_end || '15:00');
    setBreakMinutes(device.break_reminder_minutes ?? 45);
    setIsLocked(Boolean(device.is_device_locked));
  }, [
    device?.id,
    device?.daily_limit_minutes,
    device?.bedtime_enabled,
    device?.bedtime_start,
    device?.bedtime_end,
    device?.school_time_enabled,
    device?.school_time_start,
    device?.school_time_end,
    device?.break_reminder_minutes,
    device?.is_device_locked,
  ]);

  const handleSave = async (overrideLock?: boolean) => {
    if (!device) return;
    setSaving(true);
    const nextLock = typeof overrideLock === 'boolean' ? overrideLock : isLocked;
    try {
      await saveScreenTimeAction(workspaceCtx, {
        deviceId: device.id,
        dailyLimitMinutes: dailyLimit,
        usedTodayMinutes: device.used_today_minutes ?? 0,
        bedtimeEnabled,
        bedtimeStart,
        bedtimeEnd,
        schoolTimeEnabled: schoolEnabled,
        schoolTimeStart: schoolStart,
        schoolTimeEnd: schoolEnd,
        breakReminderMinutes: breakMinutes,
        isDeviceLocked: nextLock,
      });

      if (typeof overrideLock === 'boolean') setIsLocked(overrideLock);
      pushToast({
        type: 'success',
        title: typeof overrideLock === 'boolean'
          ? (overrideLock ? 'Device locked remotely' : 'Device unlocked')
          : 'Screen-time schedules saved',
        description: `Synced in real time for ${device.device_name}.`,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Unable to save rules.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefaults = () => {
    setDailyLimit(120);
    setBedtimeEnabled(true);
    setBedtimeStart('21:00');
    setBedtimeEnd('07:00');
    setSchoolEnabled(true);
    setSchoolStart('08:30');
    setSchoolEnd('15:00');
    setBreakMinutes(45);
    pushToast({ type: 'info', title: 'Reset form to recommended defaults', description: 'Click Save Schedules to apply.' });
  };

  const maxWeekly = Math.max(60, ...weeklyTotals.map((w) => w.total_minutes));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Screen Time & Schedules</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
            Set daily budgets, bedtime curfews, school-focus hours, and break reminders.
          </p>
        </div>

        {devices.length > 0 && (
          <select
            value={device?.id || ''}
            onChange={(e) => setSelectedId(e.target.value)}
            className="min-h-[44px] px-3.5 rounded-xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 text-sm font-medium"
          >
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.device_name} ({d.child_name})
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Weekly Screen Time Report */}
      <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold text-base">Weekly Family Screen Time</h2>
          <span className="text-xs font-mono text-neutral-500">Minutes per day</span>
        </div>
        {weeklyTotals.length === 0 ? (
          <p className="text-xs text-neutral-500 py-6 text-center">No weekly history recorded yet.</p>
        ) : (
          <div className="grid grid-cols-7 gap-2 sm:gap-4 items-end h-36 pt-4">
            {weeklyTotals.map((day) => {
              const hPct = Math.max(8, Math.round((day.total_minutes / maxWeekly) * 100));
              return (
                <div key={day.day_label} className="flex flex-col items-center gap-2 h-full justify-end">
                  <span className="text-[11px] font-mono tabular-nums text-neutral-500">{day.total_minutes}m</span>
                  <div className="w-full max-w-[36px] rounded-t-lg bg-[#F97316]" style={{ height: `${hPct}%` }} />
                  <span className="text-xs font-medium text-neutral-600 dark:text-neutral-400">{day.day_label}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {!device ? (
        <div className="p-8 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 text-center text-sm text-neutral-500">
          Add or pair a child device to configure screen-time rules.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Daily Budget & Instant Lock */}
          <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Clock className="w-5 h-5 text-[#F97316]" />
                <h2 className="font-semibold text-base">Daily Limit & Break Reminders</h2>
              </div>
              <span className="font-mono font-bold text-lg text-[#F97316] tabular-nums">
                {formatMinutes(dailyLimit)}
              </span>
            </div>

            <div className="space-y-2">
              <input
                type="range"
                min={15}
                max={480}
                step={15}
                value={dailyLimit}
                onChange={(e) => setDailyLimit(Number(e.target.value))}
                className="w-full accent-[#F97316]"
              />
              <div className="flex justify-between text-xs text-neutral-400 font-mono">
                <span>15m</span>
                <span>Used today: {formatMinutes(device.used_today_minutes)}</span>
                <span>8h</span>
              </div>
            </div>

            <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <Timer className="w-4 h-4 text-neutral-500" />
                <div>
                  <p className="text-sm font-medium">Break Reminder Interval</p>
                  <p className="text-xs text-neutral-500">Prompt child to rest eyes periodically</p>
                </div>
              </div>
              <select
                value={breakMinutes}
                onChange={(e) => setBreakMinutes(Number(e.target.value))}
                className="min-h-[42px] px-3 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-sm font-mono"
              >
                <option value={0}>Off</option>
                <option value={20}>20 min</option>
                <option value={30}>30 min</option>
                <option value={45}>45 min</option>
                <option value={60}>60 min</option>
              </select>
            </div>

            <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium">Remote Screen Lock</p>
                <p className="text-xs text-neutral-500">Immediately lock managed device via DevicePolicyManager</p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave(!isLocked)}
                className={`min-h-[44px] px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60 ${
                  isLocked
                    ? 'bg-red-600 text-white'
                    : 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-900'
                }`}
              >
                {isLocked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                <span>{isLocked ? 'Unlock Device' : 'Lock Now'}</span>
              </button>
            </div>
          </div>

          {/* Bedtime & School Schedules */}
          <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-5">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <Moon className="w-5 h-5 text-[#F97316]" />
                  <div>
                    <h3 className="font-semibold text-sm">Bedtime Schedule</h3>
                    <p className="text-xs text-neutral-500">Restrict entertainment apps overnight</p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={bedtimeEnabled}
                  onChange={(e) => setBedtimeEnabled(e.target.checked)}
                  className="w-5 h-5 accent-[#F97316] cursor-pointer"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-neutral-500">Starts</label>
                  <input
                    type="time"
                    value={bedtimeStart}
                    onChange={(e) => setBedtimeStart(e.target.value)}
                    className="w-full min-h-[42px] px-3 mt-1 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs text-neutral-500">Ends</label>
                  <input
                    type="time"
                    value={bedtimeEnd}
                    onChange={(e) => setBedtimeEnd(e.target.value)}
                    className="w-full min-h-[42px] px-3 mt-1 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 font-mono text-sm"
                  />
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <BookOpen className="w-5 h-5 text-[#F97316]" />
                  <div>
                    <h3 className="font-semibold text-sm">School-Time Schedule</h3>
                    <p className="text-xs text-neutral-500">Allow only educational & emergency apps</p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={schoolEnabled}
                  onChange={(e) => setSchoolEnabled(e.target.checked)}
                  className="w-5 h-5 accent-[#F97316] cursor-pointer"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-neutral-500">Starts</label>
                  <input
                    type="time"
                    value={schoolStart}
                    onChange={(e) => setSchoolStart(e.target.value)}
                    className="w-full min-h-[42px] px-3 mt-1 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs text-neutral-500">Ends</label>
                  <input
                    type="time"
                    value={schoolEnd}
                    onChange={(e) => setSchoolEnd(e.target.value)}
                    className="w-full min-h-[42px] px-3 mt-1 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 font-mono text-sm"
                  />
                </div>
              </div>
            </div>

            <div className="pt-2 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={handleResetDefaults}
                className="min-h-[44px] px-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Defaults</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave()}
                className="min-h-[44px] px-6 rounded-xl bg-[#F97316] hover:bg-[#EA580C] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
              >
                {saving ? 'Saving...' : 'Save Schedules'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
