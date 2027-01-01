import { keepRunning, resumeContext } from './keepRunning'
import { playSilence, unlock } from './unlock'

export let audioContext: AudioContext

export function createAudioContext() {
  return new (window.AudioContext || (window as any).webkitAudioContext)()
}

declare global {
  interface Window {
    micdropAudioContext: AudioContext
  }
}

/**
 * Whether the browser offers the Web Audio API. Without it, starting the
 * microphone or the speaker fails with an error that says so, rather than the
 * import of the package breaking the whole page.
 */
export let isWebAudioSupported = true

if (typeof window !== 'undefined' && window.micdropAudioContext) {
  audioContext = window.micdropAudioContext
} else {
  try {
    window.micdropAudioContext = audioContext = createAudioContext()

    // Hack to unlock audio context on some browsers
    unlock(audioContext)
    keepRunning(audioContext)
  } catch {
    isWebAudioSupported = false
  }
}

/** Throws the error a start gives when the browser has no Web Audio API */
export function assertWebAudio() {
  if (!isWebAudioSupported || !audioContext) {
    throw new Error('This browser does not support the Web Audio API')
  }
}

/**
 * Lets the sound play, from the handler of a tap or a click.
 *
 * A browser runs audio only after a gesture, and the browser of an app (an
 * Android WebView) often only within the handler of that gesture. Starting the
 * microphone does this already, but its first await leaves the gesture: call
 * this first thing in the handler of the button that starts a call or
 * unblocks the sound, before anything is awaited.
 */
export function unlockAudio(): void {
  if (!audioContext) return
  resumeContext(audioContext)
  try {
    playSilence(audioContext)
  } catch {
    // A closed context, there is nothing to unlock
  }
}
