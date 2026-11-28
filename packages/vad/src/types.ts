export interface AudioSourceEvents {
  /** A batch of mono samples, in the -1..1 range, with its sample rate */
  Frames: [Float32Array, number]
  /** Level of the audio, in decibels, emitted about ten times a second */
  Volume: [number]
}

/**
 * What a {@link VAD} and a {@link MicRecorder} listen to.
 *
 * The microphone of the client implements it, and so does an
 * {@link AudioInput} fed with the audio a server receives, which is how the
 * same turn taking runs on both sides of a call.
 */
export interface AudioSource {
  on<E extends keyof AudioSourceEvents>(
    event: E,
    listener: (...args: AudioSourceEvents[E]) => void
  ): unknown
  off<E extends keyof AudioSourceEvents>(
    event: E,
    listener: (...args: AudioSourceEvents[E]) => void
  ): unknown
}

/**
 * Hears whether a sentence has landed, where voice activity detection only
 * hears whether someone is speaking.
 *
 * `SmartTurn` from `@micdrop/smart-turn` implements it, and so can anything
 * else, a call to a service included. Both sides of a call can hold one, the
 * client to decide when its turn ends and the server to decide when to answer.
 */
export interface TurnDetector {
  /**
   * Feeds the audio received since the last call
   * @param samples - Mono samples, in the -1..1 range
   * @param sampleRate - Sample rate of `samples`, in Hz
   */
  push(samples: Float32Array, sampleRate?: number): void

  /** Answers whether the turn pushed so far sounds finished */
  predict(): Promise<{ complete: boolean }>

  /** Starts a new turn, forgetting the previous one */
  reset(): void
}
