import React, { useState } from 'react';
import { HelpCircle, Mail, ShieldCheck, X } from 'lucide-react';

export type LegalModalKind = 'about' | 'help' | 'privacy' | 'terms' | null;

export function PaLogoBadge({
  size = 'md',
  className = '',
}: {
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  const dims =
    size === 'sm'
      ? 'w-8 h-8 rounded-lg text-xs'
      : size === 'lg'
      ? 'w-12 h-12 rounded-2xl text-base'
      : size === 'xl'
      ? 'w-20 h-20 rounded-2xl text-2xl'
      : 'w-9 h-9 rounded-xl text-sm';

  if (!imgFailed) {
    return (
      <div
        className={`${dims} overflow-hidden shrink-0 bg-[#111111] border border-[#F97316]/30 flex items-center justify-center shadow-sm ${className}`}
      >
        <img
          src="/assets/branding/parental-access-logo.png"
          alt="PA — PARENTAL ACCESS"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      className={`${dims} shrink-0 bg-[#111111] border border-[#F97316] flex items-center justify-center font-extrabold tracking-tight text-white shadow-sm ${className}`}
      aria-label="PARENTAL ACCESS logo"
    >
      <span className="text-[#F97316]">P</span>
      <span>A</span>
    </div>
  );
}

export function BrandWordmark({
  compact = false,
  subtitle = 'Family Safety Console',
}: {
  compact?: boolean;
  subtitle?: string;
}) {
  return (
    <div className="flex items-center gap-3 min-w-0">
      <PaLogoBadge size={compact ? 'sm' : 'md'} />
      <div className="min-w-0">
        <p className="font-extrabold text-sm tracking-tight leading-none truncate">
          <span className="text-neutral-950 dark:text-white">PARENTAL </span>
          <span className="text-[#F97316]">ACCESS</span>
        </p>
        {subtitle && (
          <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-1 leading-none truncate">
            {subtitle}
          </p>
        )}
      </div>
    </div>
  );
}

export function LegalAndHelpModal({
  kind,
  onClose,
}: {
  kind: LegalModalKind;
  onClose: () => void;
}) {
  if (!kind) return null;

  const titles: Record<Exclude<LegalModalKind, null>, string> = {
    about: 'About PARENTAL ACCESS',
    help: 'Help & Support Center',
    privacy: 'Privacy Policy & Data Protection',
    terms: 'Terms of Service',
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 shadow-2xl overflow-hidden">
        <div className="px-6 py-4 bg-[#111111] text-white flex items-center justify-between gap-3 border-b border-neutral-800">
          <div className="flex items-center gap-3">
            <PaLogoBadge size="sm" />
            <div>
              <h2 className="text-sm font-bold tracking-tight">{titles[kind]}</h2>
              <p className="text-[11px] text-neutral-400">PARENTAL ACCESS v1.0.0</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-8 h-8 rounded-lg hover:bg-neutral-800 text-neutral-300 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4 text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed max-h-[70vh] overflow-y-auto">
          {kind === 'about' && (
            <>
              <p>
                <strong>PARENTAL ACCESS (PA)</strong> is a real-time Android parental supervision and family protection platform engineered for transparent communication between parents and children.
              </p>
              <div className="p-3.5 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 space-y-1.5">
                <p className="font-semibold text-neutral-900 dark:text-white flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#F97316]" />
                  Core Capabilities
                </p>
                <p>• Real-time Cloud Firestore device telemetry, pairing codes, and QR provisioning.</p>
                <p>• Daily screen-time limits, bedtime schedules, school-mode windows, and instant remote locking.</p>
                <p>• Per-application restrictions, WebRTC screen viewing with explicit notification, and verified Gmail alerts.</p>
              </div>
              <p className="text-neutral-500">
                Application ID: <span className="font-mono">com.parentalcontrol.app</span> · Release v1.0.0
              </p>
            </>
          )}

          {kind === 'help' && (
            <>
              <div className="p-4 rounded-xl bg-orange-50/70 dark:bg-orange-950/20 border border-[#F97316]/30 flex items-start gap-3">
                <HelpCircle className="w-5 h-5 text-[#F97316] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold text-neutral-900 dark:text-white">Direct Guardian Support</p>
                  <p>
                    Need help pairing a child Android phone, verifying Gmail alerts, or configuring Device Admin permissions?
                  </p>
                  <a
                    href="mailto:playup566@gmail.com?subject=PARENTAL%20ACCESS%20Support"
                    className="inline-flex items-center gap-1.5 font-semibold text-[#F97316] hover:underline mt-1"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    <span>playup566@gmail.com</span>
                  </a>
                </div>
              </div>
              <div className="space-y-2">
                <p className="font-semibold text-neutral-900 dark:text-white">Quick Pairing Checklist</p>
                <p>1. Open Device Pairing and click Generate Device Link or scan the QR code.</p>
                <p>2. Enter the 6-digit pairing code on the child Android Companion app within 10 minutes.</p>
                <p>3. Approve the pending pairing card on your Admin Dashboard to synchronize device policies.</p>
              </div>
            </>
          )}

          {kind === 'privacy' && (
            <>
              <p>
                <strong>Transparency First:</strong> PARENTAL ACCESS is strictly designed for authorized guardians supervising their own family devices. Every supervised child device displays a persistent Android system notification whenever supervision or screen viewing is active.
              </p>
              <p>
                <strong>Data Scopes & Isolation:</strong> All telemetry, screen-time rules, app usage summaries, and security logs are scoped strictly to your authenticated parent account (`parentId`) under Firebase Firestore Security Rules and Firebase App Check.
              </p>
              <p>
                <strong>Zero Secret Exposure:</strong> Gmail OAuth tokens remain solely in browser session memory and are never saved in Firestore or browser storage. You can adjust telemetry retention windows or delete your entire account at any time in Settings Center.
              </p>
            </>
          )}

          {kind === 'terms' && (
            <>
              <p>
                By operating <strong>PARENTAL ACCESS</strong>, you confirm that you are the parent or legal guardian of the supervised child and own or lawfully manage each paired Android device.
              </p>
              <p>
                Surreptitious or unauthorized device monitoring is strictly prohibited. One-time pairing links expire after 10 minutes and require explicit guardian approval before telemetry or remote screen sharing activates.
              </p>
              <p>
                Support inquiries and compliance notices may be addressed to{' '}
                <span className="font-mono text-[#F97316]">playup566@gmail.com</span>.
              </p>
            </>
          )}
        </div>

        <div className="px-6 py-3.5 border-t border-neutral-100 dark:border-neutral-800 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-5 rounded-xl bg-[#111111] dark:bg-white text-white dark:text-[#111111] text-xs font-semibold cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
