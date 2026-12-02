import React, { useCallback, useEffect, useState } from 'react';
import {
  Linking,
  PermissionsAndroid,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AndroidParentalBridge } from '../services/nativeBridge';
import { Colors } from '../theme/tokens';

interface PermissionItemState {
  granted: boolean;
  label: string;
}

export function PermissionsScreen() {
  const [usageGranted, setUsageGranted] = useState(false);
  const [notificationsGranted, setNotificationsGranted] = useState(false);
  const [deviceAdminActive, setDeviceAdminActive] = useState(false);
  const [locationParentEnabled, setLocationParentEnabled] = useState(false);
  const [locationGranted, setLocationGranted] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  const refreshPermissionStates = useCallback(async () => {
    const usage = await AndroidParentalBridge.checkUsageAccess();
    setUsageGranted(usage);

    const admin = await AndroidParentalBridge.checkDeviceAdmin();
    setDeviceAdminActive(admin);

    if (Platform.OS === 'android') {
      if (Number(Platform.Version) >= 33) {
        const notifRes = await PermissionsAndroid.check(
          PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS
        );
        setNotificationsGranted(notifRes);
      } else {
        setNotificationsGranted(true);
      }
      const locRes = await PermissionsAndroid.check(
        PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION
      );
      setLocationGranted(locRes);
    }
  }, []);

  useEffect(() => {
    void refreshPermissionStates();
  }, [refreshPermissionStates]);

  const requestNotificationPermission = async () => {
    if (Platform.OS !== 'android') return;
    if (Number(Platform.Version) < 33) {
      setNotificationsGranted(true);
      setStatusBanner('Notifications are enabled on this Android version.');
      return;
    }
    const result = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
      {
        title: 'Family Alerts & Active Status Notifications',
        message:
          'Allows PARENTAL ACCESS to alert you about pairing approvals, screen-time limits, and display a visible notification whenever screen sharing is active.',
        buttonPositive: 'Allow Notifications',
        buttonNegative: 'Not Now',
      }
    );
    const ok = result === PermissionsAndroid.RESULTS.GRANTED;
    setNotificationsGranted(ok);
    setStatusBanner(
      ok
        ? 'Notification alerts enabled.'
        : 'Notifications declined. You can enable them anytime in Android App Settings.'
    );
  };

  const requestLocationIfEnabled = async (nextValue: boolean) => {
    setLocationParentEnabled(nextValue);
    if (!nextValue) {
      setStatusBanner(
        'Optional location check-in disabled by parent control. Revoke OS permission in Android Settings -> Apps -> Permissions if previously granted.'
      );
      return;
    }
    if (Platform.OS !== 'android') return;
    const result = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
      {
        title: 'Optional Family Check-In Location',
        message:
          'Only requested because the parent administrator enabled Safety Check-In. Location is never collected silently in the background without visible policy consent.',
        buttonPositive: 'Allow While Using App',
        buttonNegative: 'Decline',
      }
    );
    const ok = result === PermissionsAndroid.RESULTS.GRANTED;
    setLocationGranted(ok);
    setStatusBanner(
      ok
        ? 'Optional Safety Check-In location granted.'
        : 'Location permission declined; only device status and app durations will sync.'
    );
  };

  const renderBadge = (granted: boolean, customLabel?: string): PermissionItemState => ({
    granted,
    label: customLabel || (granted ? 'GRANTED' : 'REQUIRED / OFF'),
  });

  const usageBadge = renderBadge(usageGranted);
  const notifBadge = renderBadge(notificationsGranted);
  const adminBadge = renderBadge(deviceAdminActive, deviceAdminActive ? 'ACTIVE' : 'OPTIONAL');

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <Text style={styles.title}>Permissions & Transparency</Text>
          <Text style={styles.subtitle}>
            Every Android permission is explained before requesting and can be revoked at any time in System Settings. Zero Accessibility Services or hidden recording are used.
          </Text>
        </View>

        {statusBanner && (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>{statusBanner}</Text>
          </View>
        )}

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>1. App Usage Access (UsageStatsManager)</Text>
            <Text style={usageBadge.granted ? styles.badgeOk : styles.badgePending}>
              {usageBadge.label}
            </Text>
          </View>
          <Text style={styles.cardBody}>
            Reads aggregate daily usage minutes per installed app so parents can enforce app limits and screen-time reports. Never accesses messages, passwords, or keystrokes.
          </Text>
          <View style={styles.actionsRow}>
            <TouchableOpacity
              style={styles.primaryButton}
              onPress={() => AndroidParentalBridge.promptUsageAccess()}
            >
              <Text style={styles.primaryButtonText}>Open Usage Access Settings</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.revokeHint}>
            Revoke anytime: Android Settings → Apps → Special app access → Usage access.
          </Text>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>2. Notifications & Foreground Alerts</Text>
            <Text style={notifBadge.granted ? styles.badgeOk : styles.badgePending}>
              {notifBadge.label}
            </Text>
          </View>
          <Text style={styles.cardBody}>
            Delivers pairing confirmations, screen-time reminders, and the mandatory visible status indicator whenever a parent views a consented live screen session.
          </Text>
          <TouchableOpacity style={styles.primaryButton} onPress={requestNotificationPermission}>
            <Text style={styles.primaryButtonText}>Allow Notifications</Text>
          </TouchableOpacity>
          <Text style={styles.revokeHint}>
            Revoke anytime: Android Settings → Apps → PARENTAL ACCESS → Notifications.
          </Text>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>3. Live Screen Share (MediaProjection)</Text>
            <Text style={styles.badgeConsent}>ON-DEMAND CONSENT</Text>
          </View>
          <Text style={styles.cardBody}>
            Android requires explicit per-session dialog approval before capturing the screen and shows a persistent notification with a Stop button while streaming.
          </Text>
          <Text style={styles.revokeHint}>
            Stop or revoke anytime from the active notification or system cast icon.
          </Text>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>4. Device Policy Lock (Device Admin)</Text>
            <Text style={adminBadge.granted ? styles.badgeOk : styles.badgePending}>
              {adminBadge.label}
            </Text>
          </View>
          <Text style={styles.cardBody}>
            Optional permission allowing guardians to trigger a remote bedtime or time-limit screen lock on managed child devices.
          </Text>
          <TouchableOpacity
            style={styles.secondaryButton}
            onPress={() => AndroidParentalBridge.promptDeviceAdmin()}
          >
            <Text style={styles.secondaryButtonText}>Configure Device Admin</Text>
          </TouchableOpacity>
          <Text style={styles.revokeHint}>
            Revoke anytime: Android Settings → Security → Device admin apps.
          </Text>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>5. Safety Check-In Location (Parent-Controlled)</Text>
            <Switch
              value={locationParentEnabled}
              onValueChange={requestLocationIfEnabled}
              trackColor={{ false: '#D4D4D8', true: Colors.orange }}
            />
          </View>
          <Text style={styles.cardBody}>
            Disabled by default. Only activates if the parent turns on Safety Check-In and the child device grants foreground location permission ({locationGranted ? 'Granted' : 'Off'}).
          </Text>
        </View>

        <View style={styles.footerActions}>
          <TouchableOpacity style={styles.secondaryButton} onPress={refreshPermissionStates}>
            <Text style={styles.secondaryButtonText}>Refresh Permission Status</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.outlineButton}
            onPress={() => Linking.openSettings()}
          >
            <Text style={styles.outlineButtonText}>Open System App Settings</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.light.background },
  content: { padding: 20, gap: 14 },
  header: { gap: 4 },
  title: { fontSize: 22, fontWeight: '700', color: Colors.black },
  subtitle: { fontSize: 13, color: Colors.light.muted, lineHeight: 18 },
  banner: {
    backgroundColor: '#FFF7ED',
    borderColor: Colors.orange,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  bannerText: { fontSize: 12, color: Colors.black },
  card: {
    backgroundColor: Colors.white,
    borderWidth: 1,
    borderColor: Colors.light.border,
    borderRadius: 16,
    padding: 16,
    gap: 10,
  },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: '600', color: Colors.black, flex: 1 },
  cardBody: { fontSize: 13, color: Colors.light.muted, lineHeight: 18 },
  badgeOk: { fontSize: 11, fontWeight: '700', color: '#16A34A' },
  badgePending: { fontSize: 11, fontWeight: '700', color: Colors.orange },
  badgeConsent: { fontSize: 10, fontWeight: '700', color: Colors.black },
  actionsRow: { flexDirection: 'row', gap: 8 },
  primaryButton: { backgroundColor: Colors.orange, borderRadius: 10, paddingVertical: 12, paddingHorizontal: 14, alignItems: 'center' },
  primaryButtonText: { color: Colors.white, fontWeight: '600', fontSize: 13 },
  secondaryButton: { backgroundColor: Colors.black, borderRadius: 10, paddingVertical: 12, paddingHorizontal: 14, alignItems: 'center' },
  secondaryButtonText: { color: Colors.white, fontWeight: '600', fontSize: 13 },
  outlineButton: {
    borderWidth: 1,
    borderColor: Colors.light.border,
    backgroundColor: Colors.white,
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  outlineButtonText: { color: Colors.black, fontWeight: '600', fontSize: 13 },
  revokeHint: { fontSize: 11, color: Colors.light.muted },
  footerActions: { gap: 10, marginTop: 4, marginBottom: 20 },
});
