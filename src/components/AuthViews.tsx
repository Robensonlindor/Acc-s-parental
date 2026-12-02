import React, { useState } from 'react';
import {
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  User as FirebaseUser,
} from 'firebase/auth';
import { ArrowRight, CheckCircle2, KeyRound, Lock, Mail, RefreshCw, ShieldCheck, Smartphone, User } from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api';
import { auth, captureGmailTokenFromCredential, FIREBASE_META, googleProvider } from '../lib/firebase';
import { ParentUser } from '../types';
import { PaLogoBadge } from './BrandMark';
import { useToast } from './FeedbackUi';

export function SplashScreen({ onContinue }: { onContinue: () => void }) {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-[#111111] text-white px-6 py-12 relative overflow-hidden">
      <div className="w-full max-w-sm flex flex-col items-center text-center relative z-10">
        <div className="mb-6 rounded-3xl overflow-hidden border border-[#F97316]/35 shadow-2xl w-28 h-28 bg-[#18181B] flex items-center justify-center">
          <img
            src="/assets/branding/parental-access-splash.png"
            alt="PARENTAL ACCESS — PA"
            className="w-full h-full object-cover"
          />
        </div>
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-white/5 border border-white/10 text-[11px] font-mono tracking-wider text-[#F97316] uppercase mb-3">
          PA · Family Safety
        </div>
        <h1 className="text-3xl font-extrabold tracking-tight text-white text-balance mb-3">
          PARENTAL <span className="text-[#F97316]">ACCESS</span>
        </h1>
        <p className="text-sm text-neutral-400 leading-relaxed mb-10 max-w-xs">
          Real-time family supervision, screen-time protection, and transparent Android device management.
        </p>
        <button
          type="button"
          onClick={onContinue}
          className="w-full min-h-[48px] px-6 py-3 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-lg shadow-[#F97316]/20"
        >
          <span>Continue to Family Console</span>
          <ArrowRight className="w-4 h-4" />
        </button>
        <p className="mt-6 text-xs text-neutral-500">
          Real-Time Firestore Sync · Verified Gmail Alerts
        </p>
      </div>
    </div>
  );
}

export function EmailVerificationGate({
  firebaseUser,
  onVerified,
  onSignOut,
}: {
  firebaseUser: FirebaseUser;
  onVerified: () => void;
  onSignOut: () => void;
}) {
  const { pushToast } = useToast();
  const [busy, setBusy] = useState(false);

  const handleResend = async () => {
    setBusy(true);
    try {
      await sendEmailVerification(firebaseUser);
      pushToast({
        type: 'success',
        title: 'Verification email sent',
        description: `Check ${firebaseUser.email} and click the verification link.`,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Could not send email',
        description: err instanceof Error ? err.message : 'Please try again shortly.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRefresh = async () => {
    setBusy(true);
    try {
      await firebaseUser.reload();
      if (auth.currentUser?.emailVerified) {
        pushToast({ type: 'success', title: 'Email verified', description: 'Loading your family console...' });
        onVerified();
      } else {
        pushToast({
          type: 'info',
          title: 'Still awaiting verification',
          description: 'Open the link in your inbox, then tap Refresh Status.',
        });
      }
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Refresh failed',
        description: err instanceof Error ? err.message : 'Unable to reload account status.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-neutral-50 dark:bg-[#111111] text-neutral-900 dark:text-neutral-100 flex items-center justify-center p-6">
      <div className="w-full max-w-md p-6 sm:p-8 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-5">
        <div className="w-12 h-12 rounded-2xl bg-orange-50 dark:bg-orange-950/40 text-[#F97316] flex items-center justify-center">
          <Mail className="w-6 h-6" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-xl font-bold tracking-tight">Verify Your Guardian Email</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 leading-relaxed">
            Cloud Firestore security rules require a verified email before granting family console access. We sent a link to{' '}
            <strong className="text-neutral-900 dark:text-white">{firebaseUser.email}</strong>.
          </p>
        </div>

        <div className="space-y-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={handleRefresh}
            className="w-full min-h-[46px] rounded-xl bg-[#F97316] hover:bg-[#EA580C] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>I Verified — Refresh Status</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleResend}
            className="w-full min-h-[44px] rounded-xl border border-neutral-200 dark:border-neutral-800 text-xs font-semibold cursor-pointer"
          >
            Resend Verification Email
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onSignOut}
            className="w-full min-h-[40px] text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:hover:text-white cursor-pointer"
          >
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );
}

interface AuthViewProps {
  initialMode: 'login' | 'register' | 'forgot';
  onBootstrapPreference: (opts: { fullName?: string; familyName?: string }) => void;
  onBackendAuthSuccess: (user: ParentUser, token: string) => void;
  onOpenPairCode: () => void;
}

function mapFirebaseAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  if (code === 'auth/network-request-failed') {
    return 'Google sign-in popup could not reach Firebase Auth from this browser context (blocked popup, third-party cookies, or network privacy shield). Please allow popups/cookies or sign up / sign in immediately using Email & Password below.';
  }
  if (code === 'auth/popup-blocked') {
    return 'Sign-in popup was blocked by your browser. Allow popups for this site or sign in with Email & Password below.';
  }
  if (code === 'auth/popup-closed-by-user') {
    return 'Google sign-in popup was closed before completing authentication.';
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Incorrect email or password.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'An account with this email already exists. Try signing in instead.';
  }
  if (code === 'auth/weak-password') {
    return 'Password must be at least 8 characters.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Too many attempts. Please wait a few minutes and try again.';
  }
  return err instanceof Error ? err.message : 'Authentication failed.';
}

function isFirebaseProviderFallbackCode(code: string): boolean {
  return (
    code === 'auth/operation-not-allowed' ||
    code === 'auth/network-request-failed' ||
    code === 'auth/internal-error'
  );
}

export function AuthScreen({
  initialMode,
  onBootstrapPreference,
  onBackendAuthSuccess,
  onOpenPairCode,
}: AuthViewProps) {
  const { pushToast } = useToast();
  const [mode, setMode] = useState<'login' | 'register' | 'forgot' | '2fa'>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [familyName, setFamilyName] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [pending2faToken, setPending2faToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setError(null);
    setInfo(null);
    setLoading(true);
    onBootstrapPreference({
      fullName: fullName.trim() || undefined,
      familyName: familyName.trim() || undefined,
    });
    try {
      const result = await signInWithPopup(auth, googleProvider);
      captureGmailTokenFromCredential(result);
      pushToast({ type: 'success', title: 'Signed in with Google', description: 'Connecting to Cloud Firestore...' });
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    const cleanEmail = email.trim().toLowerCase();

    try {
      const res = await apiRequest<{
        token: string;
        requires2fa: boolean;
        user: ParentUser;
      }>('/api/auth/login', {
        method: 'POST',
        body: { email: cleanEmail, password },
      });

      if (res.requires2fa) {
        setPending2faToken(res.token);
        setMode('2fa');
        setInfo('Enter the 6-digit authenticator code to finish signing in.');
      } else {
        setAuthToken(res.token);
        onBackendAuthSuccess(res.user, res.token);
        pushToast({ type: 'success', title: 'Signed in', description: 'Real-time family console active.' });
      }
      return;
    } catch (backendErr) {
      // If user created an account directly in Firebase Auth Console, try Firebase sign-in
      try {
        await signInWithEmailAndPassword(auth, cleanEmail, password);
        pushToast({ type: 'success', title: 'Signed in', description: 'Syncing Cloud Firestore...' });
        return;
      } catch (fbErr) {
        const fbCode = (fbErr as { code?: string })?.code || '';
        if (!isFirebaseProviderFallbackCode(fbCode) && fbCode !== 'auth/invalid-credential' && fbCode !== 'auth/user-not-found') {
          setError(mapFirebaseAuthError(fbErr));
        } else {
          setError(backendErr instanceof Error ? backendErr.message : 'Invalid email or password.');
        }
      }
    } finally {
      setLoading(false);
    }
  };

  const handleVerify2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pending2faToken) return;
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ verified: boolean; user: ParentUser }>('/api/auth/verify-2fa', {
        method: 'POST',
        tokenOverride: pending2faToken,
        body: { code: totpCode.trim() },
      });
      setAuthToken(pending2faToken);
      onBackendAuthSuccess(res.user, pending2faToken);
      pushToast({ type: 'success', title: 'Two-factor verification complete' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid verification code');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);

    const cleanEmail = email.trim().toLowerCase();
    const cleanName = fullName.trim();
    const cleanFamily = familyName.trim() || `${cleanName.split(' ')[0] || 'My'}'s Family`;

    onBootstrapPreference({
      fullName: cleanName || undefined,
      familyName: cleanFamily,
    });

    try {
      const res = await apiRequest<{
        token: string;
        user: ParentUser;
      }>('/api/auth/register', {
        method: 'POST',
        body: {
          email: cleanEmail,
          password,
          fullName: cleanName,
          familyName: cleanFamily,
        },
      });
      setAuthToken(res.token);
      onBackendAuthSuccess(res.user, res.token);
      pushToast({
        type: 'success',
        title: 'Account created & connected',
        description: `Welcome to ${res.user.familyName}. Real-time sync is active.`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not complete registration.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    const cleanEmail = email.trim().toLowerCase();
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: { email: cleanEmail },
      });
      void sendPasswordResetEmail(auth, cleanEmail).catch(() => {});
      setInfo(res.message);
      pushToast({ type: 'success', title: 'Password reset instructions issued' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send password reset.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-neutral-50 dark:bg-[#111111] text-neutral-900 dark:text-neutral-100 flex flex-col lg:grid lg:grid-cols-2">
      {/* Left Brand Showcase Column (Desktop) */}
      <div className="hidden lg:flex flex-col justify-between bg-[#111111] text-white p-12 border-r border-neutral-800 relative overflow-hidden">
        <div className="flex items-center gap-3 relative z-10">
          <PaLogoBadge size="md" />
          <span className="font-display font-extrabold text-lg tracking-tight">
            PARENTAL <span className="text-[#F97316]">ACCESS</span>
          </span>
        </div>

        <div className="max-w-md space-y-6 relative z-10">
          <div className="rounded-2xl overflow-hidden border border-neutral-800 bg-neutral-900/60 aspect-16/9">
            <img
              src="/assets/branding/parental-access-hero.png"
              alt="PARENTAL ACCESS protective shield"
              className="w-full h-full object-cover"
            />
          </div>
          <h2 className="text-3xl font-bold tracking-tight leading-tight text-balance">
            Thoughtful digital boundaries for growing families.
          </h2>
          <p className="text-neutral-400 text-sm leading-relaxed">
            Pair Android devices via temporary encrypted links, guide daily screen time and bedtime schedules in real time, and request live screen views with visible child-side consent.
          </p>
          <div className="pt-4 border-t border-neutral-800 grid grid-cols-2 gap-6 text-sm">
            <div>
              <p className="font-semibold text-white">Real-Time Sync</p>
              <p className="text-neutral-400 text-xs mt-1">Instant updates across all guardian consoles</p>
            </div>
            <div>
              <p className="font-semibold text-white">Visible Consent First</p>
              <p className="text-neutral-400 text-xs mt-1">Android MediaProjection & UsageStats compliant</p>
            </div>
          </div>
        </div>

        <p className="text-xs text-neutral-500 relative z-10">
          PARENTAL ACCESS (PA) · Firebase Project: {FIREBASE_META.projectId}
        </p>
      </div>

      {/* Right Interactive Auth Form */}
      <div className="flex-1 flex flex-col justify-center items-center px-5 py-10 sm:px-8">
        <div className="w-full max-w-md space-y-6">
          <div className="flex items-center justify-between lg:hidden">
            <div className="flex items-center gap-2.5">
              <PaLogoBadge size="sm" />
              <span className="font-display font-extrabold text-base">
                PARENTAL <span className="text-[#F97316]">ACCESS</span>
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenPairCode}
              className="min-h-[44px] px-3 text-xs font-semibold text-[#EA580C] dark:text-[#F97316] hover:underline flex items-center gap-1.5 cursor-pointer"
            >
              <Smartphone className="w-4 h-4" />
              <span>Pair Child Device</span>
            </button>
          </div>

          {mode !== '2fa' && (
            <>
              {/* Primary Google Sign-In */}
              <div className="space-y-3">
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleGoogleSignIn}
                  className="w-full min-h-[48px] px-4 rounded-xl bg-white dark:bg-[#141417] border border-neutral-300 dark:border-neutral-700 hover:border-[#F97316] text-neutral-900 dark:text-white font-semibold text-sm flex items-center justify-center gap-2.5 shadow-xs transition-colors cursor-pointer disabled:opacity-60"
                >
                  <CheckCircle2 className="w-4 h-4 text-[#F97316]" />
                  <span>Continue with Google</span>
                </button>
                <div className="relative flex py-1 items-center">
                  <div className="flex-grow border-t border-neutral-200 dark:border-neutral-800" />
                  <span className="flex-shrink mx-3 text-[11px] uppercase tracking-wider text-neutral-400">
                    Or register / sign in with email
                  </span>
                  <div className="flex-grow border-t border-neutral-200 dark:border-neutral-800" />
                </div>
              </div>

              {/* Mode Tabs */}
              <div className="grid grid-cols-2 gap-1 p-1 bg-neutral-200/70 dark:bg-neutral-900 rounded-xl border border-neutral-200 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                    setInfo(null);
                  }}
                  className={`min-h-[44px] rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                    mode === 'login'
                      ? 'bg-white dark:bg-[#141417] text-neutral-950 dark:text-white shadow-sm'
                      : 'text-neutral-600 dark:text-neutral-400'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setError(null);
                    setInfo(null);
                  }}
                  className={`min-h-[44px] rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                    mode === 'register'
                      ? 'bg-white dark:bg-[#141417] text-neutral-950 dark:text-white shadow-sm'
                      : 'text-neutral-600 dark:text-neutral-400'
                  }`}
                >
                  Create Account
                </button>
              </div>
            </>
          )}

          {error && (
            <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs leading-relaxed text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
          {info && (
            <div className="p-3.5 rounded-xl bg-orange-50 dark:bg-orange-950/30 border border-orange-200 dark:border-orange-900 text-xs leading-relaxed text-orange-800 dark:text-orange-200">
              {info}
            </div>
          )}

          {mode === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">Email Address</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="parent@family.org"
                    className="w-full min-h-[46px] pl-10 pr-4 rounded-xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">Password</label>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('forgot');
                      setError(null);
                      setInfo(null);
                    }}
                    className="text-xs font-medium text-[#EA580C] dark:text-[#F97316] hover:underline cursor-pointer"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="w-full min-h-[46px] pl-10 pr-4 rounded-xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[48px] rounded-xl bg-[#F97316] hover:bg-[#EA580C] disabled:opacity-60 text-white font-semibold text-sm transition-colors cursor-pointer"
              >
                {loading ? 'Signing in...' : 'Sign In with Email'}
              </button>
            </form>
          )}

          {mode === 'register' && (
            <form onSubmit={handleRegister} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">Your Full Name</label>
                  <div className="relative">
                    <User className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Sarah Miller"
                      className="w-full min-h-[46px] pl-10 pr-3 rounded-xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">Family Name</label>
                  <input
                    type="text"
                    value={familyName}
                    onChange={(e) => setFamilyName(e.target.value)}
                    placeholder="Miller Family"
                    className="w-full min-h-[46px] px-3.5 rounded-xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">Email Address</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="sarah@millerfamily.org"
                    className="w-full min-h-[46px] pl-10 pr-4 rounded-xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">Password</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 8 characters"
                    className="w-full min-h-[46px] pl-10 pr-4 rounded-xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[48px] rounded-xl bg-[#F97316] hover:bg-[#EA580C] disabled:opacity-60 text-white font-semibold text-sm transition-colors cursor-pointer"
              >
                {loading ? 'Creating family workspace...' : 'Create Parent Account'}
              </button>
            </form>
          )}

          {mode === 'forgot' && (
            <form onSubmit={handleForgot} className="space-y-4">
              <div>
                <h2 className="text-xl font-bold tracking-tight">Reset Password</h2>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                  We will send password reset instructions to your account email.
                </p>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">Account Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="parent@family.org"
                  className="w-full min-h-[46px] px-4 rounded-xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
                />
              </div>
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                    setInfo(null);
                  }}
                  className="min-h-[46px] px-4 rounded-xl border border-neutral-200 dark:border-neutral-800 text-sm font-medium cursor-pointer"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="flex-1 min-h-[46px] rounded-xl bg-[#F97316] hover:bg-[#EA580C] disabled:opacity-60 text-white font-semibold text-sm cursor-pointer"
                >
                  {loading ? 'Sending...' : 'Send Reset Email'}
                </button>
              </div>
            </form>
          )}

          {mode === '2fa' && (
            <form onSubmit={handleVerify2fa} className="space-y-4">
              <div className="flex items-center gap-2.5">
                <KeyRound className="w-5 h-5 text-[#F97316]" />
                <h2 className="text-xl font-bold tracking-tight">Two-Factor Verification</h2>
              </div>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                placeholder="Enter 6-digit code"
                className="w-full min-h-[48px] px-4 rounded-xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 font-mono text-base tracking-[0.25em] text-center"
              />
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setPending2faToken(null);
                    setTotpCode('');
                    setMode('login');
                  }}
                  className="min-h-[46px] px-4 rounded-xl border border-neutral-200 dark:border-neutral-800 text-sm font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="flex-1 min-h-[46px] rounded-xl bg-[#F97316] hover:bg-[#EA580C] disabled:opacity-60 text-white font-semibold text-sm cursor-pointer"
                >
                  {loading ? 'Verifying...' : 'Verify & Sign In'}
                </button>
              </div>
            </form>
          )}

          <div className="pt-4 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between text-xs text-neutral-500">
            <span>Child device enrollment?</span>
            <button
              type="button"
              onClick={onOpenPairCode}
              className="font-semibold text-neutral-900 dark:text-white hover:text-[#F97316] transition-colors cursor-pointer"
            >
              Enter 6-digit pairing code →
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
