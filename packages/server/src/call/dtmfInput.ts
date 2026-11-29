import type { MicdropServer } from '../MicdropServer'

export interface DtmfInputOptions {
  /**
   * Key that ends the input at once, `#` by default, or `false` to end it
   * only by `maxDigits` or `timeout`. It is left out of the digits.
   */
  endKey?: string | false

  /** Ends the input once this many digits were typed */
  maxDigits?: number

  /**
   * How long to wait for the next key before the input counts as complete,
   * in ms. 3000 by default.
   */
  timeout?: number

  /**
   * Stops the assistant when the user starts typing, as speaking over it
   * does. True by default.
   */
  interrupt?: boolean

  /**
   * Adds the input to the conversation as a user message, and answers it.
   * True by default. Off, only `onInput` hears of it.
   */
  answer?: boolean

  /**
   * Writes the user message, `The user typed 1234 on the keypad.` by default.
   * The digits also go in its metadata, as `dtmf`.
   */
  format?: (digits: string) => string

  /**
   * Called with each complete input, before it goes in the conversation.
   * Returning `false` keeps it out.
   */
  onInput?: (digits: string) => void | boolean
}

const DEFAULT_TIMEOUT = 3000 // ms

const defaultFormat = (digits: string) =>
  `The user typed ${digits} on the keypad.`

/**
 * Turns the keys the user presses on a phone keypad into what they said: the
 * digits are gathered until the end key, a count or a pause, then added to
 * the conversation and answered.
 *
 * Reads the `Dtmf` events of the transport, which the telephony transports
 * emit.
 *
 * @param server - The call to listen to
 * @param options - When an input ends, and what is done with it
 * @returns A function that stops listening
 */
export function dtmfInput(
  server: MicdropServer,
  options: DtmfInputOptions = {}
): () => void {
  const transport = server.transport
  if (!transport) throw new Error('dtmfInput: the call is already over')
  const endKey = options.endKey ?? '#'
  const timeout = options.timeout ?? DEFAULT_TIMEOUT
  const interrupt = options.interrupt ?? true
  const answer = options.answer ?? true
  const format = options.format ?? defaultFormat

  let digits = ''
  let timer: ReturnType<typeof setTimeout> | undefined

  const complete = () => {
    clearTimeout(timer)
    timer = undefined
    const input = digits
    digits = ''
    if (!input || server.isEnded) return
    if (options.onInput?.(input) === false || !answer) return
    server.addUserMessage(format(input), { dtmf: input })
    server.answer()
  }

  const onDtmf = (digit: string) => {
    if (server.isEnded) return
    if (interrupt && !digits) {
      server.cancel()
      transport.clearAudio()
    }
    if (endKey !== false && digit === endKey) return complete()
    digits += digit
    if (options.maxDigits && digits.length >= options.maxDigits) {
      return complete()
    }
    clearTimeout(timer)
    timer = setTimeout(complete, timeout)
  }

  transport.on('Dtmf', onDtmf)
  server.on('End', stop)

  function stop() {
    clearTimeout(timer)
    transport!.off('Dtmf', onDtmf)
    server.off('End', stop)
  }
  return stop
}
