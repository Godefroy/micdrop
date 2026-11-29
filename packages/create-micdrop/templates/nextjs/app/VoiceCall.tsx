'use client'

// A whole voice call in one component. Micdrop takes care of the microphone,
// the voice activity detection, the speaker and the WebSocket, so this only
// reads a state and draws it.
// https://micdrop.dev/docs/client

import {
  useMicdropEndCall,
  useMicdropError,
  useMicdropState,
} from '@micdrop/react'
import { Micdrop, MicdropState } from '@micdrop/web'
import { useCallback, useState } from 'react'

const SERVER_URL = process.env.NEXT_PUBLIC_MICDROP_URL || 'ws://localhost:3001'

export default function VoiceCall() {
  // Everything about the call lives in this one state
  // https://micdrop.dev/docs/client/react-hooks
  const state = useMicdropState()
  const [error, setError] = useState<string>()
  const isOn = state.isStarted || state.isStarting

  const handleCall = useCallback(async () => {
    setError(undefined)
    try {
      if (isOn) await Micdrop.stop()
      // Asks for the microphone, connects and starts listening
      else await Micdrop.start({ url: SERVER_URL })
    } catch {
      // Reported by useMicdropError below
    }
  }, [isOn])

  // The assistant hangs up once the user says goodbye
  useMicdropEndCall(useCallback(() => Micdrop.stopAfterAnswer(), []))

  // Microphone refused, server unreachable, and so on
  // https://micdrop.dev/docs/client/error-handling
  useMicdropError(
    useCallback((micdropError) => {
      setError(micdropError.message || micdropError.code)
    }, [])
  )

  return (
    <section>
      <button onClick={handleCall}>{isOn ? 'Stop call' : 'Start call'}</button>
      <p className="status">{error ?? getStatus(state)}</p>
      <ul className="conversation">
        {state.conversation.map((item, index) =>
          item.role === 'user' || item.role === 'assistant' ? (
            <li key={index} className={item.role}>
              {item.content}
            </li>
          ) : null
        )}
      </ul>
    </section>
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
