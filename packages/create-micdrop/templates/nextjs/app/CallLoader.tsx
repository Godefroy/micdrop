'use client'

import dynamic from 'next/dynamic'

// The call needs the microphone and the Web Audio API, which only exist in
// the browser, so it is never rendered on the server
export const CallLoader = dynamic(() => import('./VoiceCall'), {
  ssr: false,
  loading: () => <p className="status">Loading</p>,
})
