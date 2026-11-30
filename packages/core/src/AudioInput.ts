import { EventEmitter } from 'eventemitter3'
import { concatFloat32, pcm16ToFloat } from './pcm'
import { resample } from './resampler'
import { AudioSource, AudioSourceEvents } from './types'
import { VOLUME_SAMPLE_RATE, VolumeMeter } from './volume'

// Audio worth this much time is measured at once before reporting a level,
// which is also the pace at which the volume VAD makes decisions.
const VOLUME_INTERVAL = 100 // ms
// Samples the measurement looks at, at VOLUME_SAMPLE_RATE
const VOLUME_WINDOW = 512

/**
 * Turns a stream of audio into the level a volume VAD and a level meter read,
 * about ten times a second.
 */
export class LevelTracker {
  private meter = new VolumeMeter()
  private pending: Float32Array[] = []
  private pendingLength = 0
  private pendingRate = VOLUME_SAMPLE_RATE

  /** Last level measured, in decibels, between -Infinity and 0 */
  public volume = -Infinity

  /**
   * Adds audio, and measures it once enough has gathered
   * @param frames - Mono samples, in the -1..1 range
   * @param sampleRate - Sample rate of `frames`, in Hz
   * @returns The new level, or undefined until there is enough audio for one
   */
  push(frames: Float32Array, sampleRate: number): number | undefined {
    if (sampleRate !== this.pendingRate) {
      this.pending = []
      this.pendingLength = 0
      this.pendingRate = sampleRate
      this.meter.reset()
    }

    this.pending.push(frames)
    this.pendingLength += frames.length

    const interval = Math.round((VOLUME_INTERVAL / 1000) * sampleRate)
    if (this.pendingLength < interval) return undefined

    // Measure the end of what was gathered, which is what the room sounds like
    // right now
    const needed = Math.ceil((VOLUME_WINDOW * sampleRate) / VOLUME_SAMPLE_RATE)
    const gathered = concatFloat32(this.pending)
    const window = gathered.subarray(Math.max(0, gathered.length - needed))
    this.pending = []
    this.pendingLength = 0

    this.volume = this.meter.measure(
      resample(window, sampleRate, VOLUME_SAMPLE_RATE)
    )
    return this.volume
  }

  /** Forgets everything, for when the audio stops and starts again */
  reset() {
    this.pending = []
    this.pendingLength = 0
    this.meter.reset()
    this.volume = -Infinity
  }
}

/**
 * An {@link AudioSource} fed by hand, with audio that comes from anywhere: a
 * phone line, a WebRTC track, a file in a test.
 *
 * A server hands it what it receives, and runs a VAD and a
 * {@link MicRecorder} on it as the client does on its microphone.
 */
export class AudioInput
  extends EventEmitter<AudioSourceEvents>
  implements AudioSource
{
  private level = new LevelTracker()

  /** Last level measured, in decibels, between -Infinity and 0 */
  get volume(): number {
    return this.level.volume
  }

  /**
   * Adds samples
   * @param frames - Mono samples, in the -1..1 range
   * @param sampleRate - Sample rate of `frames`, in Hz
   */
  push(frames: Float32Array, sampleRate: number) {
    if (frames.length === 0) return
    this.emit('Frames', frames, sampleRate)
    const volume = this.level.push(frames, sampleRate)
    if (volume !== undefined) this.emit('Volume', volume)
  }

  /**
   * Adds 16 bits samples, the format audio travels in
   * @param pcm - Mono PCM16, little endian
   * @param sampleRate - Sample rate of `pcm`, in Hz
   */
  pushPcm16(pcm: Int16Array, sampleRate: number) {
    this.push(pcm16ToFloat(pcm), sampleRate)
  }

  /** Forgets the level, for when the audio stops and starts again */
  reset() {
    this.level.reset()
  }
}
