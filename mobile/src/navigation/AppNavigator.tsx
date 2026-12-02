import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { Activity, Home, Settings, Smartphone } from 'lucide-react-native';
import { Colors } from '../theme/tokens';
import { AdminDashboardScreen } from '../screens/AdminDashboardScreen';
import { DevicePairingScreen } from '../screens/DevicePairingScreen';
import { LiveScreenMonitorScreen } from '../screens/LiveScreenMonitorScreen';
import { AppUsageAndScreenTimeScreen } from '../screens/AppUsageAndScreenTimeScreen';
import { PermissionsScreen } from '../screens/PermissionsScreen';
import { SettingsScreen } from '../screens/SettingsScreen';

export type RootStackParamList = {
  MainTabs: undefined;
  DevicePairing: undefined;
  Permissions: undefined;
  LiveScreen: { deviceId: string; deviceName: string };
};

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator<RootStackParamList>();

function MainTabs() {
  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: Colors.orange,
        tabBarInactiveTintColor: Colors.light.muted,
        tabBarStyle: { height: 64, paddingBottom: 8, paddingTop: 6 },
      }}
    >
      <Tab.Screen
        name="Home"
        component={AdminDashboardScreen}
        options={{ tabBarIcon: ({ color, size }: { color: string; size: number }) => <Home color={color} size={size} /> }}
      />
      <Tab.Screen
        name="Devices"
        component={DevicePairingScreen}
        options={{ tabBarIcon: ({ color, size }: { color: string; size: number }) => <Smartphone color={color} size={size} /> }}
      />
      <Tab.Screen
        name="Activity"
        component={AppUsageAndScreenTimeScreen}
        options={{ tabBarIcon: ({ color, size }: { color: string; size: number }) => <Activity color={color} size={size} /> }}
      />
      <Tab.Screen
        name="Settings"
        component={SettingsScreen}
        options={{
          title: 'Settings',
          tabBarIcon: ({ color, size }: { color: string; size: number }) => <Settings color={color} size={size} />,
        }}
      />
    </Tab.Navigator>
  );
}

export function AppNavigator() {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="MainTabs" component={MainTabs} />
      <Stack.Screen name="DevicePairing" component={DevicePairingScreen} />
      <Stack.Screen name="Permissions" component={PermissionsScreen} />
      <Stack.Screen name="LiveScreen" component={LiveScreenMonitorScreen} />
    </Stack.Navigator>
  );
}
