import Constants from 'expo-constants'
import { Platform } from 'react-native'

const PORT = 3001

/**
 * Where the WebSocket of a call connects.
 *
 * Expo knows the address the app was loaded from, the machine running the
 * server, so a simulator and a phone on the same Wi-Fi reach it with nothing
 * to configure. An Android emulator has its own loopback, and reaches its
 * host through 10.0.2.2.
 */
export function getServerUrl(): string {
  let host = Constants.expoConfig?.hostUri?.split(':')[0] ?? 'localhost'
  if (Platform.OS === 'android' && ['localhost', '127.0.0.1'].includes(host)) {
    host = '10.0.2.2'
  }
  return `ws://${host}:${PORT}`
}
