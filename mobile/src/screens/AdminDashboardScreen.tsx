import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Colors } from '../theme/tokens';
import { subscribeToFamilyEvents, supabase } from '../services/supabase';

interface DeviceRow {
  id: string;
  device_name: string;
  child_name: string;
  online_status: string;
  battery_level: number;
  last_sync_at: string;
}

export function AdminDashboardScreen({ navigation }: { navigation: { navigate: (screen: string, params?: unknown) => void } }) {
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [pendingCount, setPendingCount] = useState(0);

  const loadData = async () => {
    const { data: userRes } = await supabase.auth.getUser();
    if (!userRes.user) return;

    const { data: devRows } = await supabase
      .from('child_devices')
      .select('id, device_name, child_name, online_status, battery_level, last_sync_at')
      .eq('parent_id', userRes.user.id);

    const { count } = await supabase
      .from('device_pairing_requests')
      .select('id', { count: 'exact', head: true })
      .eq('parent_id', userRes.user.id)
      .eq('status', 'pending_authorization');

    setDevices(devRows || []);
    setPendingCount(count || 0);
  };

  useEffect(() => {
    void loadData();
    let sub: ReturnType<typeof subscribeToFamilyEvents> | null = null;
    supabase.auth.getUser().then(({ data }) => {
      if (data.user) {
        sub = subscribeToFamilyEvents(data.user.id, () => void loadData());
      }
    });
    return () => {
      sub?.unsubscribe();
    };
  }, []);

  const online = devices.filter((d) => d.online_status === 'online').length;

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.headerRow}>
          <View>
            <Text style={styles.title}>PARENTAL ACCESS</Text>
            <Text style={styles.subtitle}>PA Family Supervision</Text>
          </View>
          <TouchableOpacity
            style={styles.primaryButton}
            onPress={() => navigation.navigate('DevicePairing')}
          >
            <Text style={styles.primaryButtonText}>Add Device</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.kpiGrid}>
          <View style={styles.card}>
            <Text style={styles.cardLabel}>Connected Devices</Text>
            <Text style={styles.cardValue}>{devices.length}</Text>
            <Text style={styles.cardMeta}>{online} online</Text>
          </View>
          <View style={styles.card}>
            <Text style={styles.cardLabel}>Pending Approvals</Text>
            <Text style={[styles.cardValue, { color: Colors.orange }]}>{pendingCount}</Text>
            <Text style={styles.cardMeta}>Awaiting review</Text>
          </View>
        </View>

        {devices.map((device) => (
          <View key={device.id} style={styles.deviceCard}>
            <View style={styles.headerRow}>
              <View>
                <Text style={styles.deviceName}>{device.device_name}</Text>
                <Text style={styles.cardMeta}>
                  {device.child_name} · Battery {device.battery_level}%
                </Text>
              </View>
              <Text style={device.online_status === 'online' ? styles.onlineText : styles.offlineText}>
                {device.online_status}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.secondaryButton}
              onPress={() =>
                navigation.navigate('LiveScreen', {
                  deviceId: device.id,
                  deviceName: device.device_name,
                })
              }
            >
              <Text style={styles.secondaryButtonText}>Request Live Screen</Text>
            </TouchableOpacity>
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.light.background },
  content: { padding: 20, gap: 16 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 24, fontWeight: '700', color: Colors.black },
  subtitle: { fontSize: 13, color: Colors.light.muted },
  primaryButton: { backgroundColor: Colors.orange, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 12 },
  primaryButtonText: { color: Colors.white, fontWeight: '600', fontSize: 13 },
  kpiGrid: { flexDirection: 'row', gap: 12 },
  card: {
    flex: 1,
    backgroundColor: Colors.white,
    borderWidth: 1,
    borderColor: Colors.light.border,
    borderRadius: 16,
    padding: 16,
  },
  cardLabel: { fontSize: 12, color: Colors.light.muted },
  cardValue: { fontSize: 26, fontWeight: '700', color: Colors.black, marginTop: 4 },
  cardMeta: { fontSize: 12, color: Colors.light.muted, marginTop: 4 },
  deviceCard: {
    backgroundColor: Colors.white,
    borderWidth: 1,
    borderColor: Colors.light.border,
    borderRadius: 16,
    padding: 16,
    gap: 12,
  },
  deviceName: { fontSize: 16, fontWeight: '600', color: Colors.black },
  onlineText: { fontSize: 12, fontWeight: '600', color: '#16A34A', textTransform: 'capitalize' },
  offlineText: { fontSize: 12, fontWeight: '600', color: Colors.light.muted, textTransform: 'capitalize' },
  secondaryButton: {
    backgroundColor: Colors.black,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  secondaryButtonText: { color: Colors.white, fontSize: 13, fontWeight: '600' },
});
