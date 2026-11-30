import type { MicdropServer } from '../MicdropServer'

export interface IdleTimeoutOptions {
  /**
   * How long the user may stay silent once the assistant is done speaking,
   * in ms, before the assistant checks in. 10000 by default.
   */
  timeout?: number

  /**
   * What the assistant says each time the user stays silent, in order. Their
   * count is the number of times it asks before ending the call. One
   * "Are you still there?" by default.
   *
   * `{ generate: true }` lets the agent word it, from a note added to the
   * conversation, as many times as `attempts` says.
   */
  prompts?: string[] | { generate: true }

  /** How many times a generated prompt is asked, 1 by default */
  attempts?: number

  /**
   * Said before hanging up once every prompt went unanswered, or `false` to
   * hang up without a word
   */
  goodbye?: string | false

  /**
   * Ends the call once every prompt went unanswered, true by default. Off,
   * the call goes on and `onIdle` keeps being called.
   */
  endCall?: boolean

  /**
   * Called each time the user stays silent, with the number of the attempt,
   * from 1. Returning `false` skips what the helper would do for it.
   */
  onIdle?: (attempt: number) => void | boolean
}

const DEFAULT_TIMEOUT = 10000 // ms
const DEFAULT_PROMPTS = ['Are you still there?']
const DEFAULT_GOODBYE = 'It seems you are no longer there. Goodbye!'
const GENERATE_NOTE =
  'The user has said nothing for a while. Check briefly whether they are still there.'

// How often the helper looks at the call
const TICK = 250 // ms

/**
 * Checks in when the user stays silent, and ends the call after the prompts
 * went unanswered.
 *
 * The silence counts from the moment the assistant is done: its answer
 * written, spoken and played to the user. Any turn of the user starts the
 * count again, and brings the prompts back to the first one. Works on any
 * transport, a phone line or a browser.
 *
 * @param server - The call to watch
 * @param options - How long to wait, and what to say
 * @returns A function that stops watching
 */
export function idleTimeout(
  server: MicdropServer,
  options: IdleTimeoutOptions = {}
): () => void {
  const timeout = options.timeout ?? DEFAULT_TIMEOUT
  if (!Number.isFinite(timeout) || timeout <= 0) {
    throw new Error(`idleTimeout: timeout must be a positive number of ms`)
  }
  const prompts = options.prompts ?? DEFAULT_PROMPTS
  const generate = !Array.isArray(prompts)
  const attempts = generate ? (options.attempts ?? 1) : prompts.length
  const goodbye = options.goodbye ?? DEFAULT_GOODBYE
  const endCall = options.endCall ?? true

  let attempt = 0
  let userSpeaking = false
  let ending = false
  // When the user or the assistant last did something
  let lastActivity = Date.now()
  // When the voice sent so far will be done playing
  let playbackEnd = 0

  const onUserStart = () => {
    userSpeaking = true
    attempt = 0
    lastActivity = Date.now()
    // An interrupted answer stops playing
    playbackEnd = 0
  }
  const onUserStop = () => {
    userSpeaking = false
    lastActivity = Date.now()
  }
  const onAssistantAudio = (audio: Buffer, sampleRate: number) => {
    const duration = (audio.byteLength / 2 / sampleRate) * 1000
    playbackEnd = Math.max(playbackEnd, Date.now()) + duration
  }

  const tick = () => {
    if (server.isEnded) return stop()
    const now = Date.now()
    if (userSpeaking || server.isBusy || ending) {
      lastActivity = now
      return
    }
    if (now - Math.max(lastActivity, playbackEnd) < timeout) return
    lastActivity = now
    attempt++

    if (options.onIdle?.(attempt) === false) return
    if (attempt <= attempts) {
      if (generate) {
        server.addSystemMessage(GENERATE_NOTE)
        server.answer()
      } else {
        server.say(prompts[attempt - 1])
      }
      return
    }
    if (!endCall) return
    ending = true
    if (goodbye) server.say(goodbye)
    server.endCall()
  }

  server.on('UserStartSpeaking', onUserStart)
  server.on('UserStopSpeaking', onUserStop)
  server.on('AssistantAudio', onAssistantAudio)
  server.on('End', stop)
  const interval = setInterval(tick, TICK)
  interval.unref?.()

  function stop() {
    clearInterval(interval)
    server.off('UserStartSpeaking', onUserStart)
    server.off('UserStopSpeaking', onUserStop)
    server.off('AssistantAudio', onAssistantAudio)
    server.off('End', stop)
  }
  return stop
}
