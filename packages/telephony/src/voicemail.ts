import type { MicdropServer } from '@micdrop/server'
import { MachineDetection, TelephonyTransport } from './TelephonyTransport'

export interface LeaveVoicemailOptions {
  /**
   * Message to leave. Without it, the agent words it from the conversation,
   * told it reached a voicemail.
   */
  message?: string
  /**
   * How long the line has to stay quiet for the greeting to count as over,
   * in ms, when the provider does not say when it ends. 1500 by default.
   */
  silence?: number
  /** How long to wait for the greeting to end at most, in ms, 20000 by default */
  maxWait?: number
}

const DEFAULT_SILENCE = 1500 // ms
const DEFAULT_MAX_WAIT = 20000 // ms
const VOICEMAIL_NOTE =
  'You reached a voicemail, and the recording has started. Leave a short message now, saying who you are and why you called, then say goodbye.'

/**
 * Leaves a message on the voicemail that picked up, then hangs up.
 *
 * The assistant stops talking over the greeting, waits for its end, then
 * speaks the message and ends the call once it has been played. The end of
 * the greeting comes from the provider when its detection reports it (the
 * beep), from a pause of the line otherwise.
 *
 * @param server - The call
 * @param options - The message, and how to find the end of the greeting
 */
export async function leaveVoicemail(
  server: MicdropServer,
  options: LeaveVoicemailOptions = {}
): Promise<void> {
  const transport = server.transport
  if (!transport || server.isEnded) return
  server.cancel()
  transport.clearAudio()
  await waitForGreetingEnd(server, options)
  if (server.isEnded) return
  if (options.message) {
    server.say(options.message)
  } else {
    server.addSystemMessage(VOICEMAIL_NOTE)
    server.answer()
  }
  server.endCall()
}

/** Resolves once the greeting of the machine is over */
function waitForGreetingEnd(
  server: MicdropServer,
  options: LeaveVoicemailOptions
): Promise<void> {
  const transport =
    server.transport instanceof TelephonyTransport
      ? server.transport
      : undefined
  const detected = transport?.machineDetection
  if (detected?.greetingEnded) return Promise.resolve()
  // The provider is listening for the beep: a pause in the greeting is not
  // its end yet, so the line has to stay quiet longer
  const silence =
    (options.silence ?? DEFAULT_SILENCE) *
    (detected?.answeredBy === 'machine' ? 2 : 1)
  const maxWait = options.maxWait ?? DEFAULT_MAX_WAIT

  return new Promise((resolve) => {
    let speaking = false
    let lastActivity = Date.now()
    const start = Date.now()
    const onStart = () => {
      speaking = true
      lastActivity = Date.now()
    }
    const onStop = () => {
      speaking = false
      lastActivity = Date.now()
    }
    const onDetection = (detection: MachineDetection) => {
      if (detection.greetingEnded) done()
    }
    const interval = setInterval(() => {
      const now = Date.now()
      if (server.isEnded || now - start >= maxWait) return done()
      if (!speaking && now - lastActivity >= silence) done()
    }, 100)
    function done() {
      clearInterval(interval)
      server.off('UserStartSpeaking', onStart)
      server.off('UserStopSpeaking', onStop)
      transport?.off('MachineDetection', onDetection)
      resolve()
    }
    server.on('UserStartSpeaking', onStart)
    server.on('UserStopSpeaking', onStop)
    transport?.on('MachineDetection', onDetection)
  })
}

export interface AnsweringMachineOptions {
  /**
   * Message to leave on a voicemail, worded by the agent when left out, or
   * `false` to hang up without one
   */
  message?: string | false
  /** Options of {@link leaveVoicemail} */
  silence?: number
  maxWait?: number
  /** Called when the provider found a person on the line */
  onHuman?: (detection: MachineDetection) => void
  /**
   * Called when it found a machine or a fax, before anything is done.
   * Returning `false` leaves the call to the application.
   */
  onMachine?: (detection: MachineDetection) => void | boolean
}

/**
 * Acts on the answering machine detection of the provider, for an outbound
 * call placed with it: leaves a message on a voicemail and hangs up, hangs
 * up on a fax, and lets the conversation go on with a person.
 *
 * @param server - The call, over a telephony transport
 * @param options - What to do with a machine
 * @returns A function that stops listening
 */
export function answeringMachine(
  server: MicdropServer,
  options: AnsweringMachineOptions = {}
): () => void {
  const transport = server.transport
  if (!(transport instanceof TelephonyTransport)) {
    throw new Error(
      `answeringMachine() needs a telephony transport, the call runs on ${transport?.constructor.name ?? 'nothing'}`
    )
  }
  let handled = false
  const onDetection = (detection: MachineDetection) => {
    if (handled || server.isEnded) return
    if (detection.answeredBy === 'human') {
      handled = true
      options.onHuman?.(detection)
      return
    }
    if (detection.answeredBy !== 'machine' && detection.answeredBy !== 'fax') {
      return
    }
    handled = true
    if (options.onMachine?.(detection) === false) return
    if (detection.answeredBy === 'fax' || options.message === false) {
      server.close('Answering machine')
      return
    }
    leaveVoicemail(server, {
      message: options.message,
      silence: options.silence,
      maxWait: options.maxWait,
    }).catch((error) =>
      console.error('[answeringMachine] Leaving the message failed:', error)
    )
  }
  transport.on('MachineDetection', onDetection)
  if (transport.machineDetection) onDetection(transport.machineDetection)
  const stop = () => transport.off('MachineDetection', onDetection)
  server.on('End', stop)
  return stop
}
