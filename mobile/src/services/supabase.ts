import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || '';
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

export function subscribeToFamilyEvents(
  parentId: string,
  onEvent: (event: { table: string; payload: unknown }) => void
) {
  return supabase
    .channel(`family:${parentId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'child_devices', filter: `parent_id=eq.${parentId}` },
      (payload) => onEvent({ table: 'child_devices', payload })
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'device_pairing_requests', filter: `parent_id=eq.${parentId}` },
      (payload) => onEvent({ table: 'device_pairing_requests', payload })
    )
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'device_notifications', filter: `parent_id=eq.${parentId}` },
      (payload) => onEvent({ table: 'device_notifications', payload })
    )
    .subscribe();
}
