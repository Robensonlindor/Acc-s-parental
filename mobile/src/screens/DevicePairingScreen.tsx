import React, { useState } from 'react';
import { ScrollView, Share, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import QRCode from 'react-native-qrcode-svg';
import { Colors } from '../theme/tokens';
import { supabase } from '../services/supabase';

const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL || 'https://api.parentalcontrol.local';

export function DevicePairingScreen() {
  const [childName, setChildName] = useState('');
  const [pairingUrl, setPairingUrl] = useState<string | null>(null);
  const [oneTimeCode, setOneTimeCode] = useState<string | null>(null);

  const generatePairing = async () => {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;

    const res = await fetch(`${API_BASE_URL}/api/pairing/requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ childName }),
    });
    const json = (await res.json()) as { request?: { pairingUrl: string; oneTimeCode: string } };
    if (json.request) {
      setPairingUrl(json.request.pairingUrl);
      setOneTimeCode(json.request.oneTimeCode);
    }
  };

  const shareUrl = async () => {
    if (!pairingUrl) return;
    await Share.share({
      message: `Open this temporary link on your Android device to pair with our family account: ${pairingUrl}`,
    });
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>Pair New Child Device</Text>
        <Text style={styles.subtitle}>
          Generates an expiring 10-minute URL and QR code without permanent credentials.
        </Text>

        <TextInput
          value={childName}
          onChangeText={setChildName}
          placeholder="Child name (e.g. Maya)"
          style={styles.input}
        />

        <TouchableOpacity style={styles.primaryButton} onPress={generatePairing}>
          <Text style={styles.primaryButtonText}>Generate Temporary Pairing Link</Text>
        </TouchableOpacity>

        {pairingUrl && (
          <View style={styles.qrCard}>
            <QRCode value={pairingUrl} size={180} />
            <Text style={styles.codeLabel}>One-Time Code</Text>
            <Text style={styles.codeValue}>{oneTimeCode}</Text>
            <TouchableOpacity style={styles.shareButton} onPress={shareUrl}>
              <Text style={styles.shareButtonText}>Share Pairing Link</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.light.background },
  content: { padding: 20, gap: 16 },
  title: { fontSize: 22, fontWeight: '700', color: Colors.black },
  subtitle: { fontSize: 13, color: Colors.light.muted },
  input: {
    backgroundColor: Colors.white,
    borderWidth: 1,
    borderColor: Colors.light.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    minHeight: 48,
  },
  primaryButton: { backgroundColor: Colors.orange, borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  primaryButtonText: { color: Colors.white, fontWeight: '600', fontSize: 14 },
  qrCard: {
    backgroundColor: Colors.white,
    borderWidth: 1,
    borderColor: Colors.light.border,
    borderRadius: 16,
    padding: 20,
    alignItems: 'center',
    gap: 10,
  },
  codeLabel: { fontSize: 12, color: Colors.light.muted, marginTop: 6 },
  codeValue: { fontSize: 28, fontWeight: '700', color: Colors.orange, letterSpacing: 4 },
  shareButton: { backgroundColor: Colors.black, borderRadius: 10, paddingHorizontal: 20, paddingVertical: 12 },
  shareButtonText: { color: Colors.white, fontWeight: '600', fontSize: 13 },
});
