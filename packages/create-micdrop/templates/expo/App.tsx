// A whole voice call in one screen. Micdrop takes care of the microphone
// permission, the voice activity detection, the audio session and the
// WebSocket, so this only reads a state and draws it.
// https://micdrop.dev/docs/react-native

import {
  useMicdropEndCall,
  useMicdropError,
  useMicdropState,
} from '@micdrop/react'
import { Micdrop, MicdropState } from '@micdrop/react-native'
import { StatusBar } from 'expo-status-bar'
import { useCallback, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context'
import { getServerUrl } from './src/serverUrl'

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Call />
    </SafeAreaProvider>
  )
}

function Call() {
  const insets = useSafeAreaInsets()
  // Everything about the call lives in this one state
  // https://micdrop.dev/docs/react-native/hooks
  const state = useMicdropState()
  const [error, setError] = useState<string>()
  const isOn = state.isStarted || state.isStarting

  const handleCall = useCallback(async () => {
    setError(undefined)
    try {
      if (isOn) await Micdrop.stop()
      // Asks for the microphone, connects and starts listening
      else await Micdrop.start({ url: getServerUrl() })
    } catch {
      // Reported by useMicdropError below
    }
  }, [isOn])

  // The assistant hangs up once the user says goodbye
  useMicdropEndCall(useCallback(() => Micdrop.stopAfterAnswer(), []))

  // Microphone refused, server unreachable, and so on
  useMicdropError(
    useCallback((micdropError) => {
      setError(micdropError.message || micdropError.code)
    }, [])
  )

  return (
    <View
      style={[
        styles.screen,
        { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 },
      ]}
    >
      <Text style={styles.title}>🖐️🎤 {{ name }}</Text>
      <Text style={styles.status}>{error ?? getStatus(state)}</Text>

      <ScrollView contentContainerStyle={styles.conversation}>
        {state.conversation.map((item, index) =>
          item.role === 'user' || item.role === 'assistant' ? (
            <Text
              key={index}
              style={[
                styles.message,
                item.role === 'user' ? styles.user : styles.assistant,
              ]}
            >
              {item.content}
            </Text>
          ) : null
        )}
      </ScrollView>

      <Pressable
        accessibilityRole="button"
        onPress={handleCall}
        style={[styles.button, isOn && styles.buttonStop]}
      >
        <Text style={styles.buttonText}>
          {isOn ? 'End the call' : 'Start a call'}
        </Text>
      </Pressable>
    </View>
  )
}

function getStatus(state: MicdropState) {
  if (state.isStarting) return 'Starting the call'
  if (!state.isStarted) return 'Ready'
  if (state.isUserSpeaking) return 'Listening to you'
  if (state.isAssistantSpeaking) return 'Assistant is speaking'
  if (state.isProcessing) return 'Assistant is thinking'
  return 'Your turn'
}

const styles = StyleSheet.create({
  screen: { flex: 1, gap: 12, paddingHorizontal: 20, backgroundColor: '#fff' },
  title: { fontSize: 28, fontWeight: '800' },
  status: { color: '#666' },
  conversation: { gap: 8, paddingVertical: 8 },
  message: { padding: 10, borderRadius: 12, maxWidth: '85%' },
  user: { alignSelf: 'flex-end', backgroundColor: '#ede9fe' },
  assistant: { alignSelf: 'flex-start', backgroundColor: '#f3f4f6' },
  button: {
    alignItems: 'center',
    padding: 16,
    borderRadius: 999,
    backgroundColor: '#6d28d9',
  },
  buttonStop: { backgroundColor: '#dc2626' },
  buttonText: { color: '#fff', fontSize: 17, fontWeight: '700' },
})
