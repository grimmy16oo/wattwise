import Constants from 'expo-constants';
import { Platform } from 'react-native';

/**
 * Prefer the current Expo Metro host in development so a changing LAN IP does
 * not leave the app pointed at the previous address. An explicit URL remains
 * available for web and standalone builds.
 */
export function getApiBaseUrl(): string {
  const hostUri = Constants.expoConfig?.hostUri;
  if (hostUri) {
    const host = hostUri.split(':')[0];
    if (host && host !== 'localhost' && host !== '127.0.0.1') {
      return `http://${host}:5000`;
    }
  }

  if (process.env.EXPO_PUBLIC_API_URL) {
    return process.env.EXPO_PUBLIC_API_URL.replace(/\/+$/, '');
  }

  if (Platform.OS === 'web') return 'http://localhost:5000';
  return 'http://wattwise-backend.local:5000';
}

export const API_BASE_URL = getApiBaseUrl();
