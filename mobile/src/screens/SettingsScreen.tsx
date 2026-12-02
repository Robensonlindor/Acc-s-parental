import React, { useState } from 'react';
import { Linking, ScrollView, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Colors } from '../theme/tokens';

export function SettingsScreen({
  navigation,
}: {
  navigation: { navigate: (screen: string, params?: unknown) => void };
}) {
  const [darkMode, setDarkMode] = useState(false);
  const [pushAlerts, setPushAlerts] = useState(true);
  const [soundAlerts, setSoundAlerts] = useState(true);
  const [autoSync, setAutoSync] = useState(true);

  const surface = darkMode ? Colors.dark.surface : Colors.light.surface;
  const bg = darkMode ? Colors.dark.background : Colors.light.background;
  const text = darkMode ? Colors.dark.text : Colors.light.text;
  const muted = darkMode ? Colors.dark.muted : Colors.light.muted;
  const border = darkMode ? Colors.dark.border : Colors.light.border;

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: bg }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.brandBanner}>
          <View style={styles.paBadge}>
            <Text style={styles.paBadgeText}>PA</Text>
          </View>
          <View style={styles.brandTextWrap}>
            <Text style={styles.brandTitle}>PARENTAL ACCESS</Text>
            <Text style={styles.brandSub}>Settings &amp; Protection Preferences · v1.0.0</Text>
          </View>
        </View>

        <View style={[styles.card, { backgroundColor: surface, borderColor: border }]}>
          <Text style={[styles.sectionTitle, { color: text }]}>Family &amp; Device Permissions</Text>
          <Text style={[styles.sectionDesc, { color: muted }]}>
            Review transparent Android Usage Access, Notifications, MediaProjection, and Device Admin permissions.
          </Text>
          <TouchableOpacity
            style={styles.primaryButton}
            onPress={() => navigation.navigate('Permissions')}
          >
            <Text style={styles.primaryButtonText}>Open Permissions &amp; Transparency</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.secondaryButton, { borderColor: border }]}
            onPress={() => navigation.navigate('DevicePairing')}
          >
            <Text style={[styles.secondaryButtonText, { color: text }]}>Pair New Android Device</Text>
          </TouchableOpacity>
        </View>

        <View style={[styles.card, { backgroundColor: surface, borderColor: border }]}>
          <Text style={[styles.sectionTitle, { color: text }]}>Notifications &amp; Sync</Text>
          <View style={styles.row}>
            <Text style={[styles.rowLabel, { color: text }]}>Push Notifications (FCM)</Text>
            <Switch
              value={pushAlerts}
              onValueChange={setPushAlerts}
              trackColor={{ false: '#D4D4D8', true: Colors.orange }}
            />
          </View>
          <View style={styles.row}>
            <Text style={[styles.rowLabel, { color: text }]}>Alert Sound</Text>
            <Switch
              value={soundAlerts}
              onValueChange={setSoundAlerts}
              trackColor={{ false: '#D4D4D8', true: Colors.orange }}
            />
          </View>
          <View style={styles.row}>
            <Text style={[styles.rowLabel, { color: text }]}>Automatic Telemetry Sync</Text>
            <Switch
              value={autoSync}
              onValueChange={setAutoSync}
              trackColor={{ false: '#D4D4D8', true: Colors.orange }}
            />
          </View>
          <View style={styles.row}>
            <Text style={[styles.rowLabel, { color: text }]}>Dark Mode Preview</Text>
            <Switch
              value={darkMode}
              onValueChange={setDarkMode}
              trackColor={{ false: '#D4D4D8', true: Colors.orange }}
            />
          </View>
        </View>

        <View style={[styles.card, { backgroundColor: surface, borderColor: border }]}>
          <Text style={[styles.sectionTitle, { color: text }]}>Help &amp; Support</Text>
          <Text style={[styles.sectionDesc, { color: muted }]}>
            Guardian support is available at playup566@gmail.com.
          </Text>
          <TouchableOpacity
            style={[styles.secondaryButton, { borderColor: border }]}
            onPress={() => Linking.openURL('mailto:playup566@gmail.com?subject=PARENTAL%20ACCESS%20Support')}
          >
            <Text style={[styles.secondaryButtonText, { color: text }]}>Contact Support (playup566@gmail.com)</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 20, gap: 16 },
  brandBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: Colors.black,
    padding: 16,
    borderRadius: 16,
  },
  paBadge: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: Colors.orange,
    alignItems: 'center',
    justifyContent: 'center',
  },
  paBadgeText: { color: Colors.white, fontWeight: '800', fontSize: 16 },
  brandTextWrap: { flex: 1 },
  brandTitle: { color: Colors.white, fontWeight: '800', fontSize: 17 },
  brandSub: { color: '#A1A1AA', fontSize: 12, marginTop: 2 },
  card: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    gap: 12,
  },
  sectionTitle: { fontSize: 15, fontWeight: '700' },
  sectionDesc: { fontSize: 12, lineHeight: 18 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  rowLabel: { fontSize: 14, fontWeight: '500' },
  primaryButton: {
    backgroundColor: Colors.orange,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryButtonText: { color: Colors.white, fontWeight: '600', fontSize: 13 },
  secondaryButton: {
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  secondaryButtonText: { fontWeight: '600', fontSize: 13 },
});
