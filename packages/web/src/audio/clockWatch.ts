// How often the clock of the context is read while a call uses it
const WATCH_INTERVAL = 500 // ms
// How long the clock may stand still before the context counts as stuck. An
// output that moves to another route pauses it for a moment, which is not yet
// a reason to bother the user.
const STALL_DELAY = 1500 // ms

export interface ClockWatchOptions {
  /** Whether a call needs the context to run right now */
  isInUse: () => boolean
  /** Called when the context gets stuck (true) and when it runs again (false) */
  onBlockedChange: (blocked: boolean) => void
  /** Tries to run the context again, called at every read while it is stuck */
  resume: () => void
  /** Whether the page is hidden, where a platform may stop the sound freely */
  isHidden?: () => boolean
  interval?: number
  stallDelay?: number
}

/**
 * Notices a context whose clock stands still while a call uses it.
 *
 * Sound is scheduled on the clock of the context, so a context the browser
 * keeps suspended plays nothing and never reports the end of what it was
 * given: the assistant seems to speak forever, and the microphone, which
 * records through the same context, hears nothing. The browsers of apps (an
 * Android WebView) do that until the page is tapped, and their state may even
 * read "running".
 * @param context - Anything with the clock of an audio context
 * @param options - What to watch, and who to tell
 * @returns Stops watching
 */
export function watchClock(
  context: Pick<BaseAudioContext, 'currentTime'>,
  options: ClockWatchOptions
): () => void {
  const interval = options.interval ?? WATCH_INTERVAL
  const stallDelay = options.stallDelay ?? STALL_DELAY
  let lastTime = context.currentTime
  let stillFor = 0
  let blocked = false

  const setBlocked = (value: boolean) => {
    if (blocked === value) return
    blocked = value
    options.onBlockedChange(value)
  }

  const timer = setInterval(() => {
    const time = context.currentTime
    const moved = time !== lastTime
    lastTime = time

    if (moved || !options.isInUse() || options.isHidden?.()) {
      stillFor = 0
      setBlocked(false)
      return
    }

    stillFor += interval
    if (stillFor < stallDelay) return
    setBlocked(true)
    options.resume()
  }, interval)

  return () => {
    clearInterval(timer)
    setBlocked(false)
  }
}
