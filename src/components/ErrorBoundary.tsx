import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { FIREBASE_META, FirestoreErrorInfo } from '../lib/firebase';

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error) {
    console.error('ErrorBoundary captured error:', error);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const rawMessage = this.state.error?.message || 'An unexpected error occurred.';
    let parsedInfo: FirestoreErrorInfo | null = null;
    try {
      const candidate = JSON.parse(rawMessage) as FirestoreErrorInfo;
      if (candidate && typeof candidate.operationType === 'string' && 'authInfo' in candidate) {
        parsedInfo = candidate;
      }
    } catch {
      // plain runtime error
    }

    const isQuotaError =
      rawMessage.includes('Quota exceeded') ||
      (parsedInfo?.error && parsedInfo.error.includes('Quota exceeded'));

    const upgradeUrl = `https://console.firebase.google.com/project/${FIREBASE_META.projectId}/firestore/databases/${FIREBASE_META.firestoreDatabaseId}/data?openUpgradeDialog=true`;

    return (
      <div className="min-h-screen bg-neutral-50 dark:bg-[#111111] text-neutral-900 dark:text-neutral-100 flex items-center justify-center p-6">
        <div className="w-full max-w-lg p-6 sm:p-8 rounded-2xl bg-white dark:bg-[#141417] border border-neutral-200 dark:border-neutral-800 space-y-5">
          <div className="w-12 h-12 rounded-2xl bg-red-50 dark:bg-red-950/40 text-red-600 flex items-center justify-center">
            <AlertTriangle className="w-6 h-6" />
          </div>

          <div className="space-y-1.5">
            <h1 className="text-xl font-bold tracking-tight">
              {isQuotaError ? 'Firestore Daily Quota Reached' : 'Workspace Sync Interrupted'}
            </h1>
            <p className="text-sm text-neutral-500 dark:text-neutral-400">
              {isQuotaError
                ? 'The project reached its free-tier daily Firestore read limit. Quota resets automatically tomorrow, or you can upgrade the database in Firebase Console.'
                : parsedInfo
                ? `Firestore ${parsedInfo.operationType} failed on path "${parsedInfo.path || 'unknown'}": ${parsedInfo.error}`
                : rawMessage}
            </p>
          </div>

          {isQuotaError && (
            <a
              href={upgradeUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center min-h-[44px] px-4 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 text-xs font-semibold"
            >
              Open Firestore Upgrade Console
            </a>
          )}

          {parsedInfo && (
            <div className="p-3.5 rounded-xl bg-neutral-100 dark:bg-neutral-900 text-xs font-mono space-y-1 text-neutral-600 dark:text-neutral-300 overflow-x-auto">
              <p>User: {parsedInfo.authInfo?.email || parsedInfo.authInfo?.userId || 'unauthenticated'}</p>
              <p>Email Verified: {String(Boolean(parsedInfo.authInfo?.emailVerified))}</p>
              <p>Operation: {parsedInfo.operationType}</p>
              <p>Path: {parsedInfo.path || 'N/A'}</p>
            </div>
          )}

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, error: null })}
              className="min-h-[44px] px-4 rounded-xl border border-neutral-200 dark:border-neutral-800 text-sm font-semibold cursor-pointer"
            >
              Try Again
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[44px] px-5 rounded-xl bg-[#F97316] hover:bg-[#EA580C] text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Reload Console</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
