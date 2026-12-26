import Constants from 'expo-constants';
import { Platform } from 'react-native';

/**
 * Set EXPO_PUBLIC_API_URL to switch between a development LAN backend and the
 * deployed Render backend. When unset, Expo's current LAN host is used during
 * development, with localhost as the web fallback.
 */
export function getApiBaseUrl(): string {
  const configuredUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (configuredUrl) {
    return configuredUrl.replace(/\/+$/, '');
  }

  const hostUri = Constants.expoConfig?.hostUri;
  if (hostUri) {
    const host = hostUri.split(':')[0];
    if (host && host !== 'localhost' && host !== '127.0.0.1') {
      return `http://${host}:5000`;
    }
  }

  if (Platform.OS === 'web') return 'http://localhost:5000';
  return 'http://wattwise-backend.local:5000';
}

export const API_BASE_URL = getApiBaseUrl();
