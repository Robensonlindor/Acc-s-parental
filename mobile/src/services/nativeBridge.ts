import { NativeModules, Platform } from 'react-native';

export interface AndroidAppUsageEntry {
  packageName: string;
  appName: string;
  totalTimeMinutes: number;
  lastUsedTimestamp: number;
}

interface ParentalControlNativeInterface {
  hasUsageStatsPermission(): Promise<boolean>;
  openUsageAccessSettings(): Promise<void>;
  queryDailyAppUsage(): Promise<AndroidAppUsageEntry[]>;
  requestMediaProjectionScreenShare(sessionId: string, signalingUrl: string, deviceToken: string, quality: string): Promise<boolean>;
  stopMediaProjectionScreenShare(): Promise<void>;
  isDeviceAdminActive(): Promise<boolean>;
  requestDeviceAdminActivation(): Promise<void>;
  lockDeviceNow(): Promise<boolean>;
  setSuspendedPackages(packages: string[], suspended: boolean): Promise<boolean>;
}

const NativeModule: ParentalControlNativeInterface | undefined =
  Platform.OS === 'android' ? NativeModules.ParentalControlModule : undefined;

export const AndroidParentalBridge = {
  async checkUsageAccess(): Promise<boolean> {
    if (!NativeModule) return false;
    return NativeModule.hasUsageStatsPermission();
  },

  async promptUsageAccess(): Promise<void> {
    if (!NativeModule) return;
    await NativeModule.openUsageAccessSettings();
  },

  async fetchDailyAppUsage(): Promise<AndroidAppUsageEntry[]> {
    if (!NativeModule) return [];
    return NativeModule.queryDailyAppUsage();
  },

  async startVisibleScreenShare(
    sessionId: string,
    signalingUrl: string,
    deviceToken: string,
    quality: 'auto' | '720p' | '480p' | '360p' = 'auto'
  ): Promise<boolean> {
    if (!NativeModule) return false;
    return NativeModule.requestMediaProjectionScreenShare(sessionId, signalingUrl, deviceToken, quality);
  },

  async stopScreenShare(): Promise<void> {
    if (!NativeModule) return;
    await NativeModule.stopMediaProjectionScreenShare();
  },

  async checkDeviceAdmin(): Promise<boolean> {
    if (!NativeModule) return false;
    return NativeModule.isDeviceAdminActive();
  },

  async promptDeviceAdmin(): Promise<void> {
    if (!NativeModule) return;
    await NativeModule.requestDeviceAdminActivation();
  },

  async lockDevice(): Promise<boolean> {
    if (!NativeModule) return false;
    return NativeModule.lockDeviceNow();
  },

  async applyAppSuspension(packages: string[], suspended: boolean): Promise<boolean> {
    if (!NativeModule) return false;
    return NativeModule.setSuspendedPackages(packages, suspended);
  },
};
