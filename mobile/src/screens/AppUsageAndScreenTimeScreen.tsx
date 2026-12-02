import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AndroidAppUsageEntry, AndroidParentalBridge } from '../services/nativeBridge';
import { Colors } from '../theme/tokens';

export function AppUsageAndScreenTimeScreen() {
  const [hasPermission, setHasPermission] = useState(false);
  const [usageList, setUsageList] = useState<AndroidAppUsageEntry[]>([]);

  const loadUsage = async () => {
    const granted = await AndroidParentalBridge.checkUsageAccess();
    setHasPermission(granted);
    if (granted) {
      const entries = await AndroidParentalBridge.fetchDailyAppUsage();
      setUsageList(entries);
    }
  };

  useEffect(() => {
    void loadUsage();
  }, []);

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>Application Usage</Text>
        <Text style={styles.subtitle}>
          Powered by Android UsageStatsManager. Collects app durations only.
        </Text>

        {!hasPermission && (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>
              Android Usage Access permission is required to display installed application usage.
            </Text>
            <TouchableOpacity
              style={styles.primaryButton}
              onPress={() => AndroidParentalBridge.promptUsageAccess()}
            >
              <Text style={styles.primaryButtonText}>Grant Usage Access</Text>
            </TouchableOpacity>
          </View>
        )}

        {usageList.map((item) => (
          <View key={item.packageName} style={styles.row}>
            <View>
              <Text style={styles.appName}>{item.appName}</Text>
              <Text style={styles.pkg}>{item.packageName}</Text>
            </View>
            <Text style={styles.duration}>{item.totalTimeMinutes}m</Text>
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.light.background },
  content: { padding: 20, gap: 12 },
  title: { fontSize: 22, fontWeight: '700', color: Colors.black },
  subtitle: { fontSize: 13, color: Colors.light.muted },
  banner: {
    backgroundColor: Colors.white,
    borderWidth: 1,
    borderColor: Colors.orange,
    borderRadius: 16,
    padding: 16,
    gap: 10,
  },
  bannerText: { fontSize: 13, color: Colors.black },
  primaryButton: { backgroundColor: Colors.orange, borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  primaryButtonText: { color: Colors.white, fontWeight: '600', fontSize: 13 },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: Colors.white,
    borderWidth: 1,
    borderColor: Colors.light.border,
    borderRadius: 14,
    padding: 14,
  },
  appName: { fontSize: 14, fontWeight: '600', color: Colors.black },
  pkg: { fontSize: 11, color: Colors.light.muted },
  duration: { fontSize: 15, fontWeight: '700', color: Colors.orange },
});
