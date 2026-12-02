import type { EmailEventType } from '../types';

export interface EmailTemplatePayload {
  eventType: EmailEventType;
  recipientEmail: string;
  parentName?: string;
  familyName?: string;
  deviceName?: string;
  childName?: string;
  title?: string;
  summary?: string;
  details?: Record<string, string | number | boolean | null | undefined>;
  verificationCode?: string;
  dashboardUrl?: string;
  timestampIso?: string;
}

export interface RenderedEmailContent {
  subject: string;
  html: string;
  text: string;
}

const EVENT_METADATA: Record<
  EmailEventType,
  { badge: string; accent: string; defaultTitle: string; subjectPrefix: string }
> = {
  pairing_requested: {
    badge: 'PAIRING REQUEST',
    accent: '#F97316',
    defaultTitle: 'New Android Device Pairing Request',
    subjectPrefix: '[Action Required] Device Pairing Request',
  },
  device_connected: {
    badge: 'DEVICE CONNECTED',
    accent: '#10B981',
    defaultTitle: 'Child Device Connected & Authorized',
    subjectPrefix: '[Connected] Device Active',
  },
  device_disconnected: {
    badge: 'DEVICE OFFLINE',
    accent: '#F59E0B',
    defaultTitle: 'Child Device Disconnected',
    subjectPrefix: '[Notice] Device Disconnected',
  },
  security_alert: {
    badge: 'SECURITY ALERT',
    accent: '#EF4444',
    defaultTitle: 'Important Family Security Alert',
    subjectPrefix: '[Security Alert] Immediate Review',
  },
  screen_time_limit_reached: {
    badge: 'SCREEN TIME LIMIT',
    accent: '#F97316',
    defaultTitle: 'Daily Screen Time Limit Reached',
    subjectPrefix: '[Screen Time] Daily Limit Reached',
  },
  parental_control_alert: {
    badge: 'PARENTAL CONTROL',
    accent: '#F97316',
    defaultTitle: 'Parental Control Policy Updated',
    subjectPrefix: '[Parental Access] Policy Alert',
  },
  account_registered: {
    badge: 'ACCOUNT WELCOME',
    accent: '#10B981',
    defaultTitle: 'Guardian Account Registration Confirmed',
    subjectPrefix: 'Welcome to PARENTAL ACCESS',
  },
  password_reset_requested: {
    badge: 'PASSWORD RESET',
    accent: '#F59E0B',
    defaultTitle: 'Password Reset Request Received',
    subjectPrefix: '[Security] Password Reset Requested',
  },
  security_change: {
    badge: 'SECURITY CHANGE',
    accent: '#EF4444',
    defaultTitle: 'Account Security Configuration Changed',
    subjectPrefix: '[Security] Account Settings Changed',
  },
  email_verification: {
    badge: 'EMAIL VERIFICATION',
    accent: '#F97316',
    defaultTitle: 'Verify Your Notification Email Address',
    subjectPrefix: 'Verify your notification email — PARENTAL ACCESS',
  },
  test_email: {
    badge: 'DELIVERY TEST',
    accent: '#10B981',
    defaultTitle: 'Gmail Notification Delivery Confirmed',
    subjectPrefix: '[Test] Gmail Delivery Verified — PARENTAL ACCESS',
  },
};

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderNotificationEmail(payload: EmailTemplatePayload): RenderedEmailContent {
  const meta = EVENT_METADATA[payload.eventType] || EVENT_METADATA.parental_control_alert;
  const title = payload.title?.trim() || meta.defaultTitle;
  const timestamp = payload.timestampIso || new Date().toISOString();
  const formattedDate = new Date(timestamp).toUTCString();
  const dashboardUrl =
    payload.dashboardUrl && payload.dashboardUrl !== 'MY_APP_URL'
      ? payload.dashboardUrl
      : 'https://ais-pre-fpjfxm7n3uccbh5buhofbm-877216945243.us-east1.run.app';

  const summary =
    payload.summary?.trim() ||
    `A ${payload.eventType.replace(/_/g, ' ')} event occurred in ${payload.familyName || 'your family console'}.`;

  const detailEntries = Object.entries({
    Family: payload.familyName || 'Parental Access Family',
    Device: payload.deviceName || undefined,
    Child: payload.childName || undefined,
    ...(payload.details || {}),
    'Date & Time (UTC)': formattedDate,
  }).filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '');

  const subject = payload.deviceName
    ? `${meta.subjectPrefix} — ${payload.deviceName}`
    : `${meta.subjectPrefix} — PARENTAL ACCESS`;

  const verificationBlock = payload.verificationCode
    ? `
      <div style="margin:20px 0;padding:18px;border-radius:12px;background:#FFF7ED;border:1px solid #FDBA74;text-align:center;">
        <div style="font-size:12px;font-weight:700;letter-spacing:0.08em;color:#C2410C;text-transform:uppercase;margin-bottom:8px;">
          One-Time Verification Code
        </div>
        <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:28px;font-weight:800;letter-spacing:0.25em;color:#111111;">
          ${escapeHtml(payload.verificationCode)}
        </div>
        <div style="font-size:12px;color:#78350F;margin-top:8px;">
          Expires in 15 minutes. Enter this code on the Email Configuration page.
        </div>
      </div>`
    : '';

  const detailsRowsHtml = detailEntries
    .map(
      ([label, val]) => `
        <tr>
          <td style="padding:10px 12px;border-bottom:1px solid #E5E7EB;font-size:13px;color:#6B7280;width:38%;vertical-align:top;">
            ${escapeHtml(label)}
          </td>
          <td style="padding:10px 12px;border-bottom:1px solid #E5E7EB;font-size:13px;font-weight:600;color:#111111;vertical-align:top;">
            ${escapeHtml(val)}
          </td>
        </tr>`
    )
    .join('');

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background-color:#F4F4F5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111111;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#F4F4F5;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #E4E4E7;">
          <tr>
            <td style="background-color:#111111;padding:20px 24px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="vertical-align:middle;">
                    <span style="display:inline-block;width:36px;height:36px;line-height:36px;text-align:center;border-radius:10px;background-color:#F97316;color:#FFFFFF;font-weight:800;font-size:14px;letter-spacing:0.04em;vertical-align:middle;margin-right:10px;">
                      PA
                    </span>
                    <span style="font-size:15px;font-weight:800;letter-spacing:0.06em;color:#FFFFFF;vertical-align:middle;">
                      PARENTAL ACCESS
                    </span>
                  </td>
                  <td align="right" style="vertical-align:middle;">
                    <span style="display:inline-block;padding:5px 10px;border-radius:6px;background-color:${meta.accent};color:#FFFFFF;font-size:10px;font-weight:800;letter-spacing:0.08em;">
                      ${escapeHtml(meta.badge)}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 24px 20px 24px;">
              <h1 style="margin:0 0 12px 0;font-size:21px;line-height:1.3;font-weight:700;color:#111111;">
                ${escapeHtml(title)}
              </h1>
              <p style="margin:0 0 18px 0;font-size:14px;line-height:1.6;color:#3F3F46;">
                Hello ${escapeHtml(payload.parentName || 'Guardian')},<br /><br />
                ${escapeHtml(summary)}
              </p>
              ${verificationBlock}
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #E5E7EB;border-radius:12px;border-collapse:collapse;overflow:hidden;margin-top:8px;">
                ${detailsRowsHtml}
              </table>
              <div style="margin-top:24px;text-align:center;">
                <a href="${escapeHtml(dashboardUrl)}" style="display:inline-block;padding:13px 24px;border-radius:12px;background-color:#F97316;color:#FFFFFF;text-decoration:none;font-size:14px;font-weight:700;">
                  Open PARENTAL ACCESS
                </a>
              </div>
            </td>
          </tr>
          <tr>
            <td style="background-color:#FAFAFA;padding:16px 24px;border-top:1px solid #E4E4E7;font-size:12px;line-height:1.5;color:#71717A;">
              Sent securely via Gmail API OAuth 2.0 by <strong>PARENTAL ACCESS</strong>. Manage notification preferences inside Settings &rarr; Email Configuration.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textLines = [
    'PARENTAL ACCESS (PA)',
    `${meta.badge}: ${title}`,
    '',
    `Hello ${payload.parentName || 'Guardian'},`,
    summary,
    payload.verificationCode ? `\nVerification Code: ${payload.verificationCode} (expires in 15 minutes)` : '',
    '',
    ...detailEntries.map(([k, v]) => `${k}: ${String(v)}`),
    '',
    `Dashboard: ${dashboardUrl}`,
  ].filter((line) => line !== undefined);

  return {
    subject,
    html,
    text: textLines.join('\n'),
  };
}

export function buildRawGmailMessage(params: {
  to: string;
  from?: string;
  subject: string;
  html: string;
  text: string;
}): string {
  const boundary = `pa_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const encodedSubject = `=?UTF-8?B?${toBase64Utf8(params.subject)}?=`;
  const lines = [
    ...(params.from ? [`From: PARENTAL ACCESS <${params.from}>`] : []),
    `To: ${params.to}`,
    `Subject: ${encodedSubject}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    toBase64Utf8(params.text),
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    toBase64Utf8(params.html),
    '',
    `--${boundary}--`,
  ];

  return toBase64UrlUtf8(lines.join('\r\n'));
}

function toBase64Utf8(input: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(input, 'utf8').toString('base64');
  }
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function toBase64UrlUtf8(input: string): string {
  return toBase64Utf8(input).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
