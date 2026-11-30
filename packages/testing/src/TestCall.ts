import type { MicdropConfig, MicdropPipelineConfig, TTS } from '@micdrop/server'
import { TextSTT } from './fakes/TextSTT'
import { TextTTS } from './fakes/TextTTS'
import type { TurnRecord } from './records'
import {
  ConfigSource,
  resolveConfigSource,
  SimulatedCall,
  SimulatedCallOptions,
} from './SimulatedCall'
import { TestTransport } from './TestTransport'

export interface TestCallOptions extends SimulatedCallOptions {
  /** Hears what `say()` gives, a `TextSTT` with no delay by default */
  stt?: TextSTT

  /**
   * Speaks the answers, a `TextTTS` that speaks silence by default, so the
   * call runs its voiced path and its metrics. `false` keeps the call
   * textual.
   */
  tts?: TTS | false

  /**
   * Whether the transport ends the call itself when the agent hangs up, as a
   * phone line does. False by default.
   */
  hangsUp?: boolean
}

export interface SayOptions {
  /**
   * Waits for the answer before resolving, true by default. Off, `say()`
   * resolves as soon as the turn is sent, so the next one can speak over
   * the answer.
   */
  wait?: boolean
}

/**
 * A call to your own `MicdropServer` config, driven with text: the agent,
 * its tools, its handoffs and its first message run for real, while a fake
 * speech to text hears what the test says and a fake voice speaks the
 * answers. Nothing goes over the network but what your agent sends to its
 * model.
 *
 * ```ts
 * const call = await TestCall.start({ agent: createAgent(), firstMessage: 'Hi!' })
 * const turn = await call.say('Where is my order 42?')
 * expectToolCall(turn, 'lookup_order', { id: '42' })
 * await call.end()
 * ```
 */
export class TestCall extends SimulatedCall {
  readonly stt: TextSTT

  private constructor(
    config: MicdropPipelineConfig & { stt: TextSTT },
    options: TestCallOptions
  ) {
    super(
      new TestTransport({ clientTurns: true, hangsUp: options.hangsUp }),
      config,
      options
    )
    this.stt = config.stt
  }

  /**
   * Starts a call, once the agent has said its first message or handed the
   * first turn to the user
   * @param config - The config of your server, or a function building it.
   *   Its `stt` and `tts` are replaced, and destroyed: build it without them
   *   when they open a connection.
   * @param options - Fakes and limits of the simulation
   */
  static async start(
    config: ConfigSource,
    options: TestCallOptions = {}
  ): Promise<TestCall> {
    const call = new TestCall(
      textConfig(await resolveConfigSource(config), options),
      options
    )
    await call.waitUntilSettled('the opening of the call')
    return call
  }

  /**
   * The user says something, and the agent answers
   * @param text - What the user says, as the speech to text hears it
   * @returns The turn, once the call settled, with what the agent said and
   *   did
   */
  async say(text: string, options: SayOptions = {}): Promise<TurnRecord> {
    this.assertOpen()
    const turn = this.openTurn(text)
    this.stt.queue(text)
    this.isProcessing = false
    this.transport.command('StartSpeaking')
    // 20 ms of audio, which makes it a turn worth transcribing
    this.transport.pushAudio(Buffer.alloc(640))
    this.isProcessing = true
    this.transport.command('StopSpeaking')
    if (options.wait ?? true) await this.settle(turn)
    return turn
  }
}

/**
 * The config of a text simulation: the fakes replace the speech to text and
 * the voice, and whatever reads audio goes
 */
function textConfig(
  config: MicdropConfig,
  options: TestCallOptions
): MicdropPipelineConfig & { stt: TextSTT } {
  if (config.realtime) {
    throw new Error(
      'A realtime model hears audio: test it with AudioTestCall, TestCall needs an agent'
    )
  }
  const {
    stt,
    tts,
    turns,
    vad: _vad,
    turnDetector: _turnDetector,
    audioFilters: _audioFilters,
    ...rest
  } = config
  if (stt && stt !== options.stt) stt.destroy()
  if (tts && tts !== options.tts) tts.destroy()
  return {
    ...rest,
    ...(turns?.maxWait !== undefined
      ? { turns: { maxWait: turns.maxWait } }
      : {}),
    stt: options.stt ?? new TextSTT(),
    tts: options.tts === false ? undefined : (options.tts ?? new TextTTS()),
  }
}
