import { Mic, Speaker } from '@micdrop/client'

// How long to wait before resuming a context that stopped by itself. A device
// that keeps failing stops it again each time, which must not become a loop.
const RESUME_DELAY = 500 // ms

/**
 * Resumes a context that does not run.
 *
 * Not awaited: a browser that wants a gesture first leaves the promise pending,
 * and one interrupted by a phone call rejects it.
 */
export function resumeContext(context: AudioContext): void {
  if (context.state === 'running' || context.state === 'closed') return
  context.resume().catch((error) => {
    Speaker.logger.warn('Resuming the audio context failed', {
      error,
      state: context.state,
    })
  })
}

/**
 * Keeps the context running for as long as a call uses it.
 *
 * Chrome suspends a context whose output fails, which a phone does as it moves
 * the sound to another route, and a phone call interrupts it. Nothing resumes
 * it afterwards, so the microphone and the assistant would both go silent.
 */
export function keepRunning(context: AudioContext): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const resumeInUse = () => {
    if (Mic.isStarted || Speaker.isPlaying) resumeContext(context)
  }

  context.addEventListener('statechange', () => {
    if (context.state === 'running' || timer !== undefined) return
    timer = setTimeout(() => {
      timer = undefined
      resumeInUse()
    }, RESUME_DELAY)
  })

  // A browser may refuse to resume outside of a gesture
  for (const event of ['touchend', 'mousedown', 'keydown']) {
    document.addEventListener(event, resumeInUse, {
      capture: true,
      passive: true,
    })
  }
}
