import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RTCPeerConnection, RTCView } from 'react-native-webrtc';
import { Colors } from '../theme/tokens';
import { supabase } from '../services/supabase';

const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL || 'https://api.parentalcontrol.local';

export function LiveScreenMonitorScreen({
  route,
}: {
  route: { params: { deviceId: string; deviceName: string } };
}) {
  const { deviceId, deviceName } = route.params;
  const [streamUrl, setStreamUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'requested' | 'active' | 'ended'>('idle');
  const pcRef = useRef<RTCPeerConnection | null>(null);

  useEffect(() => {
    return () => {
      pcRef.current?.close();
      pcRef.current = null;
    };
  }, []);

  const requestSession = async () => {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;

    setStatus('requested');
    await fetch(`${API_BASE_URL}/api/screen-share/request`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ deviceId, qualityPreset: 'auto' }),
    });
  };

  const stopSession = () => {
    pcRef.current?.close();
    pcRef.current = null;
    setStreamUrl(null);
    setStatus('ended');
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>{deviceName}</Text>
        <Text style={styles.subtitle}>Status: {status} · MediaProjection consent required</Text>
      </View>

      <View style={styles.videoBox}>
        {streamUrl ? (
          <RTCView streamURL={streamUrl} style={styles.rtcView} objectFit="contain" />
        ) : (
          <Text style={styles.placeholderText}>
            {status === 'requested'
              ? 'Waiting for child device user to approve Android MediaProjection dialog...'
              : 'Tap Request Live Screen to initiate an encrypted WebRTC session.'}
          </Text>
        )}
      </View>

      <TouchableOpacity
        style={[styles.button, status === 'active' ? styles.stopButton : styles.startButton]}
        onPress={status === 'active' ? stopSession : requestSession}
      >
        <Text style={styles.buttonText}>{status === 'active' ? 'Stop Sharing' : 'Request Live Screen'}</Text>
      </TouchableOpacity>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.black, padding: 20, gap: 16 },
  header: { gap: 4 },
  title: { fontSize: 20, fontWeight: '700', color: Colors.white },
  subtitle: { fontSize: 12, color: Colors.dark.muted },
  videoBox: {
    flex: 1,
    borderRadius: 16,
    backgroundColor: Colors.dark.surface,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  rtcView: { width: '100%', height: '100%' },
  placeholderText: { color: Colors.dark.muted, textAlign: 'center', fontSize: 13 },
  button: { borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  startButton: { backgroundColor: Colors.orange },
  stopButton: { backgroundColor: '#DC2626' },
  buttonText: { color: Colors.white, fontWeight: '600', fontSize: 14 },
});
