import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Mail,
  RefreshCw,
  Send,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { formatRelativeTime } from '../lib/api';
import { getGmailAccessToken } from '../lib/firebase';
import {
  authorizeGmailOAuthAction,
  confirmEmailVerificationAction,
  requestEmailVerificationAction,
  retryEmailDeliveryAction,
  sendTestEmailAction,
  updateEmailSettingsAction,
  WorkspaceActionsContext,
} from '../lib/workspaceService';
import type { EmailDeliveryLog, EmailSettings, ParentUser } from '../types';
import { ConfirmDialog, useToast } from './FeedbackUi';

const NOTIFICATION_CATEGORIES: Array<{
  key: keyof Pick<
    EmailSettings,
    | 'notifyPairingRequested'
    | 'notifyDeviceConnected'
    | 'notifyDeviceDisconnected'
    | 'notifySecurityAlert'
    | 'notifyScreenTimeLimit'
    | 'notifyParentalAlert'
    | 'notifyAccountRegistered'
    | 'notifyPasswordReset'
    | 'notifySecurityChange'
  >;
  label: string;
  description: string;
}> = [
  {
    key: 'notifyPairingRequested',
    label: 'New Device Pairing Requests',
    description: 'Alert when a child device scans a pairing QR or opens a pairing link.',
  },
  {
    key: 'notifyDeviceConnected',
    label: 'Device Successfully Connected',
    description: 'Confirm when a child Android device is authorized or resumes telemetry sync.',
  },
  {
    key: 'notifyDeviceDisconnected',
    label: 'Device Disconnected',
    description: 'Notify when an enrolled Android device loses live WebSocket connectivity.',
  },
  {
    key: 'notifySecurityAlert',
    label: 'Important Security Alerts',
    description: 'Notify on screen-share refusals, suspicious attempts, or safety triggers.',
  },
  {
    key: 'notifyScreenTimeLimit',
    label: 'Screen-Time Limit Reached',
    description: 'Alert when daily screen-time allowance reaches 100% on a child device.',
  },
  {
    key: 'notifyParentalAlert',
    label: 'Parental Control Alerts',
    description: 'Confirm remote device locks, app blocks, and restriction policy updates.',
  },
  {
    key: 'notifyAccountRegistered',
    label: 'Account Registration Confirmation',
    description: 'Send welcome confirmation when a guardian family workspace is registered.',
  },
  {
    key: 'notifyPasswordReset',
    label: 'Password Reset Requests',
    description: 'Alert immediately whenever a password reset is requested for this account.',
  },
  {
    key: 'notifySecurityChange',
    label: 'Account Security Changes',
    description: 'Notify on 2FA toggles, active session revocations, and email settings edits.',
  },
];

function StatusBadge({ status }: { status: EmailDeliveryLog['status'] }) {
  if (status === 'sent') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 text-[11px] font-semibold">
        <CheckCircle2 className="w-3 h-3" />
        Sent
      </span>
    );
  }
  if (status === 'failed') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-100 dark:bg-red-950/50 text-red-700 dark:text-red-400 text-[11px] font-semibold">
        <XCircle className="w-3 h-3" />
        Failed
      </span>
    );
  }
  if (status === 'retrying' || status === 'pending') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 text-[11px] font-semibold">
        <Clock className="w-3 h-3" />
        {status === 'retrying' ? 'Retrying' : 'Pending'}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 text-[11px] font-semibold">
      {status === 'skipped_unverified' ? 'Skipped (Unverified)' : 'Skipped (Disabled)'}
    </span>
  );
}

export function EmailSettingsView({
  workspaceCtx,
  user,
  settings,
  logs,
}: {
  workspaceCtx: WorkspaceActionsContext;
  user: ParentUser;
  settings: EmailSettings;
  logs: EmailDeliveryLog[];
}) {
  const { pushToast } = useToast();
  const [emailInput, setEmailInput] = useState(settings.notificationEmail || user.email);
  const [verificationCode, setVerificationCode] = useState('');
  const [gmailConnectedInMemory, setGmailConnectedInMemory] = useState(() => Boolean(getGmailAccessToken()));
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<
    | { type: 'test' }
    | { type: 'verify' }
    | { type: 'retry'; log: EmailDeliveryLog }
    | null
  >(null);

  useEffect(() => {
    setEmailInput(settings.notificationEmail || user.email);
  }, [settings.notificationEmail, user.email]);

  useEffect(() => {
    setGmailConnectedInMemory(Boolean(getGmailAccessToken()));
  }, [settings.gmailAuthorized]);

  const cleanEmailInput = emailInput.trim().toLowerCase();
  const matchesPrimaryVerified =
    workspaceCtx.mode === 'firebase' &&
    Boolean(user.email) &&
    cleanEmailInput === user.email.trim().toLowerCase();

  const handleAuthorizeGmail = async () => {
    setBusyAction('oauth');
    try {
      await authorizeGmailOAuthAction(workspaceCtx);
      setGmailConnectedInMemory(Boolean(getGmailAccessToken()));
      pushToast({
        type: 'success',
        title: 'Gmail OAuth authorized',
        description: 'Session access token kept strictly in browser memory.',
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gmail OAuth failed',
        description: err instanceof Error ? err.message : 'Unable to authorize Gmail permissions.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveEmailAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmailInput)) {
      pushToast({ type: 'error', title: 'Invalid email address' });
      return;
    }
    setBusyAction('save-email');
    try {
      await updateEmailSettingsAction(workspaceCtx, { notificationEmail: cleanEmailInput });
      pushToast({
        type: 'success',
        title: 'Notification email saved',
        description:
          cleanEmailInput !== settings.notificationEmail
            ? 'Email changed — complete verification before receiving alerts.'
            : 'Configuration updated.',
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Unable to update email address.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmVerification = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setBusyAction('confirm-verify');
    try {
      await confirmEmailVerificationAction(workspaceCtx, {
        code: verificationCode.trim() || undefined,
        notificationEmail: cleanEmailInput,
      });
      setVerificationCode('');
      pushToast({ type: 'success', title: 'Notification email verified' });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Verification failed',
        description: err instanceof Error ? err.message : 'Check your verification code.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const executeConfirmedAction = async () => {
    if (!confirmState) return;
    setBusyAction(confirmState.type);
    try {
      if (confirmState.type === 'verify') {
        const res = await requestEmailVerificationAction(workspaceCtx, cleanEmailInput);
        if (res.deliveryStatus === 'sent') {
          pushToast({
            type: 'success',
            title: 'Verification code emailed',
            description: `Check ${cleanEmailInput} for your 6-digit code.`,
          });
        } else {
          pushToast({
            type: 'info',
            title: 'Verification request saved',
            description: res.error || 'Authorize Gmail OAuth or configure Cloud Functions secrets to deliver email.',
          });
        }
      } else if (confirmState.type === 'test') {
        const res = await sendTestEmailAction(workspaceCtx, cleanEmailInput);
        if (res.status === 'sent') {
          pushToast({
            type: 'success',
            title: 'Test email sent via Gmail API',
            description: `Delivered to ${cleanEmailInput}.`,
          });
        } else {
          pushToast({
            type: 'error',
            title: 'Test email delivery failed',
            description: res.error || 'Check Gmail OAuth authorization or server credentials.',
          });
        }
      } else if (confirmState.type === 'retry') {
        const res = await retryEmailDeliveryAction(workspaceCtx, confirmState.log);
        if (res.status === 'sent') {
          pushToast({ type: 'success', title: 'Email retry succeeded' });
        } else {
          pushToast({
            type: 'error',
            title: 'Retry failed',
            description: res.error || 'Delivery still unsuccessful.',
          });
        }
      }
      setConfirmState(null);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Email action failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const toggleSetting = async (
    patch: Partial<Omit<EmailSettings, 'parentId' | 'updatedAt'>>,
    label: string
  ) => {
    try {
      await updateEmailSettingsAction(workspaceCtx, patch);
      pushToast({ type: 'info', title: `${label} updated` });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Preference update failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Gmail Notification Settings</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
            Manage verified email alerts, Gmail API OAuth authorization, notification categories, and delivery history.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setConfirmState({ type: 'test' })}
          className="min-h-[44px] px-4 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer shrink-0"
        >
          <Send className="w-4 h-4" />
          <span>Test Email Delivery</span>
        </button>
      </div>

      {/* Gmail OAuth Authorization + Recipient Email Verification */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-orange-50 dark:bg-orange-950/40 text-[#F97316] flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-semibold text-base">Gmail API OAuth 2.0</h2>
                <p className="text-xs text-neutral-500">
                  Interactive OAuth access token stays strictly in JS memory
                </p>
              </div>
            </div>
            <span
              className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                gmailConnectedInMemory
                  ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400'
                  : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300'
              }`}
            >
              {gmailConnectedInMemory ? 'Session Active' : settings.gmailAuthorized ? 'Re-Auth Needed' : 'Not Connected'}
            </span>
          </div>

          <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
            Authorize Gmail send permissions for interactive tests and verification emails in your browser, or configure Cloud Functions Secrets (<span className="font-mono">GMAIL_CLIENT_ID</span>, <span className="font-mono">GMAIL_CLIENT_SECRET</span>, <span className="font-mono">GMAIL_REFRESH_TOKEN</span>) for 24/7 background event delivery.
          </p>

          <button
            type="button"
            disabled={busyAction === 'oauth'}
            onClick={handleAuthorizeGmail}
            className="min-h-[44px] px-4 rounded-xl border border-neutral-300 dark:border-neutral-700 hover:border-[#F97316] text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
          >
            <Mail className="w-4 h-4 text-[#F97316]" />
            <span>
              {busyAction === 'oauth'
                ? 'Connecting Google OAuth...'
                : gmailConnectedInMemory
                ? 'Refresh Gmail OAuth Session'
                : 'Authorize Gmail OAuth'}
            </span>
          </button>
        </div>

        <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold text-base">Administrator Notification Email</h2>
              <p className="text-xs text-neutral-500">
                Alerts are dispatched only after verification
              </p>
            </div>
            <span
              className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                settings.emailVerified
                  ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400'
                  : settings.verificationStatus === 'pending'
                  ? 'bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
                  : 'bg-red-100 dark:bg-red-950/50 text-red-700 dark:text-red-400'
              }`}
            >
              {settings.emailVerified
                ? 'Verified'
                : settings.verificationStatus === 'pending'
                ? 'Pending Code'
                : 'Unverified'}
            </span>
          </div>

          <form onSubmit={handleSaveEmailAddress} className="flex flex-col sm:flex-row gap-2">
            <input
              type="email"
              required
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
              placeholder="admin@family.org"
              className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-sm"
            />
            <button
              type="submit"
              disabled={busyAction === 'save-email'}
              className="min-h-[44px] px-4 rounded-xl bg-neutral-950 dark:bg-white text-white dark:text-neutral-950 text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              Save Email
            </button>
          </form>

          {!settings.emailVerified && (
            <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmState({ type: 'verify' })}
                  className="min-h-[40px] px-3.5 rounded-xl border border-[#F97316] text-[#EA580C] dark:text-[#F97316] text-xs font-semibold cursor-pointer"
                >
                  Send 6-Digit Verification Email
                </button>
                {matchesPrimaryVerified && (
                  <button
                    type="button"
                    disabled={busyAction === 'confirm-verify'}
                    onClick={() => handleConfirmVerification()}
                    className="min-h-[40px] px-3.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
                  >
                    Confirm Verified Google Account Email
                  </button>
                )}
              </div>

              <form onSubmit={handleConfirmVerification} className="flex gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={verificationCode}
                  onChange={(e) => setVerificationCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="Enter 6-digit code"
                  className="flex-1 min-h-[42px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 font-mono text-sm"
                />
                <button
                  type="submit"
                  disabled={!verificationCode.trim() || busyAction === 'confirm-verify'}
                  className="min-h-[42px] px-4 rounded-xl bg-[#F97316] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  Verify Code
                </button>
              </form>
            </div>
          )}
        </div>
      </div>

      {/* Preferences & 9 Notification Categories */}
      <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-neutral-100 dark:border-neutral-800">
          <div>
            <h2 className="font-semibold text-base">Notification Preferences & Categories</h2>
            <p className="text-xs text-neutral-500 mt-0.5">
              Choose which real-time parental control and security events trigger an automated email.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="Email delivery frequency"
              value={settings.digestMode}
              onChange={(e) =>
                toggleSetting(
                  { digestMode: e.target.value as EmailSettings['digestMode'] },
                  'Delivery cadence'
                )
              }
              className="min-h-[40px] px-3 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-xs font-medium"
            >
              <option value="instant">Instant (Every Enabled Event)</option>
              <option value="critical_only">Critical & Security Alerts Only</option>
              <option value="daily_summary">Daily Summary Digest</option>
            </select>

            <button
              type="button"
              onClick={() => toggleSetting({ enabled: !settings.enabled }, 'Email notifications')}
              className={`min-h-[40px] px-4 rounded-xl text-xs font-semibold cursor-pointer ${
                settings.enabled
                  ? 'bg-emerald-600 text-white'
                  : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300'
              }`}
            >
              {settings.enabled ? 'Master Alerts: ON' : 'Master Alerts: PAUSED'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {NOTIFICATION_CATEGORIES.map((cat) => {
            const active = settings[cat.key];
            return (
              <button
                key={cat.key}
                type="button"
                onClick={() => toggleSetting({ [cat.key]: !active }, cat.label)}
                className={`p-4 rounded-xl border text-left transition-colors cursor-pointer flex items-start justify-between gap-3 ${
                  active
                    ? 'border-[#F97316]/60 bg-orange-50/40 dark:bg-orange-950/15'
                    : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-[#111111]/40 opacity-75'
                }`}
              >
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-neutral-900 dark:text-white">{cat.label}</p>
                  <p className="text-[11px] text-neutral-500 leading-relaxed">{cat.description}</p>
                </div>
                <span
                  className={`shrink-0 px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                    active
                      ? 'bg-[#F97316] text-white'
                      : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-500'
                  }`}
                >
                  {active ? 'ON' : 'OFF'}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Email Delivery History */}
      <div className="p-6 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold text-base">Email Delivery History</h2>
            <p className="text-xs text-neutral-500">
              Deduplicated real-time delivery attempts, retries, and provider diagnostics ({logs.length} records)
            </p>
          </div>
        </div>

        {logs.length === 0 ? (
          <div className="p-8 rounded-xl border border-dashed border-neutral-200 dark:border-neutral-800 text-center space-y-2">
            <Mail className="w-7 h-7 text-[#F97316] mx-auto" />
            <p className="text-sm font-semibold">No emails dispatched yet</p>
            <p className="text-xs text-neutral-500">
              Authorize Gmail OAuth or configure Cloud Functions secrets, then send a Test Email above.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-500">
                <tr>
                  <th className="py-2.5 pr-4 font-medium">Event & Subject</th>
                  <th className="py-2.5 pr-4 font-medium">Recipient</th>
                  <th className="py-2.5 pr-4 font-medium">Status</th>
                  <th className="py-2.5 pr-4 font-medium">Attempts</th>
                  <th className="py-2.5 pr-4 font-medium">Time</th>
                  <th className="py-2.5 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-3 pr-4">
                      <p className="font-semibold text-neutral-900 dark:text-white">{log.subject}</p>
                      <p className="text-[11px] font-mono text-neutral-500">
                        {log.eventType} · {log.provider}
                      </p>
                      {log.errorMessage && (
                        <p className="text-[11px] text-red-600 dark:text-red-400 mt-1 flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          <span>{log.errorMessage}</span>
                        </p>
                      )}
                    </td>
                    <td className="py-3 pr-4 font-mono text-neutral-600 dark:text-neutral-300">
                      {log.recipientEmail}
                    </td>
                    <td className="py-3 pr-4">
                      <StatusBadge status={log.status} />
                    </td>
                    <td className="py-3 pr-4 font-mono tabular-nums">{log.attempts}</td>
                    <td className="py-3 pr-4 font-mono text-neutral-400">
                      {formatRelativeTime(log.createdAt)}
                    </td>
                    <td className="py-3 text-right">
                      {log.status === 'failed' && (
                        <button
                          type="button"
                          onClick={() => setConfirmState({ type: 'retry', log })}
                          className="min-h-[34px] px-3 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs font-semibold inline-flex items-center gap-1 hover:border-[#F97316] cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>Retry</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Mandatory User Confirmation Dialog Before Sending Gmail API Emails */}
      <ConfirmDialog
        open={Boolean(confirmState)}
        title={
          confirmState?.type === 'test'
            ? 'Send Test Email via Gmail API?'
            : confirmState?.type === 'verify'
            ? 'Send Verification Code Email?'
            : 'Retry Failed Email Delivery?'
        }
        description={
          confirmState?.type === 'test'
            ? `This will dispatch a test email from your authorized Gmail account to ${cleanEmailInput}.`
            : confirmState?.type === 'verify'
            ? `Send a 6-digit verification code via Gmail API to ${cleanEmailInput}?`
            : confirmState?.type === 'retry'
            ? `Re-send "${confirmState.log.subject}" to ${confirmState.log.recipientEmail}?`
            : ''
        }
        confirmLabel={
          confirmState?.type === 'test'
            ? 'Send Test Email'
            : confirmState?.type === 'verify'
            ? 'Send Verification Code'
            : 'Retry Send'
        }
        loading={Boolean(busyAction)}
        onCancel={() => setConfirmState(null)}
        onConfirm={executeConfirmedAction}
      />
    </div>
  );
}
