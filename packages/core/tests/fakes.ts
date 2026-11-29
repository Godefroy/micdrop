import { EventEmitter } from 'eventemitter3'
import { AudioSourceEvents, TurnDetector } from '../src/types'
import { VAD } from '../src/vad/VAD'

/** A source of Volume and Frames events, without any device behind it */
export class FakeMicSource extends EventEmitter<AudioSourceEvents> {
  volume(...volumes: number[]) {
    for (const volume of volumes) this.emit('Volume', volume)
  }
}

/** A VAD driven by the test rather than by the audio */
export class ManualVAD extends VAD {
  public readonly name = 'ManualVAD'
  public delay = 100
  private started = false
  private paused = false

  get isStarted() {
    return this.started
  }

  get isPaused() {
    return this.paused
  }

  async start() {
    this.started = true
  }

  async stop() {
    this.started = false
  }

  async pause() {
    this.paused = true
  }

  async resume() {
    this.paused = false
  }
}

/**
 * Builds samples of a sine wave
 * @param seconds - How long the wave lasts
 * @param options - Amplitude, frequency and sample rate of the wave
 */
export function sine(
  seconds: number,
  {
    amplitude = 0.5,
    frequency = 220,
    sampleRate = 16000,
  }: { amplitude?: number; frequency?: number; sampleRate?: number } = {}
): Float32Array {
  const length = Math.round(seconds * sampleRate)
  const samples = new Float32Array(length)
  for (let i = 0; i < length; i++) {
    samples[i] =
      amplitude * Math.sin((2 * Math.PI * frequency * i) / sampleRate)
  }
  return samples
}

/** Builds silent samples */
export function silence(seconds: number, sampleRate = 16000): Float32Array {
  return new Float32Array(Math.round(seconds * sampleRate))
}

/** A turn detector that answers from a script, and remembers what it heard */
export class FakeTurnDetector implements TurnDetector {
  public heard: Float32Array[] = []
  public questions = 0
  public resets = 0

  /** Answers to give in order, the last one repeating for good */
  constructor(public answers: boolean[] = [true]) {}

  /** How much audio it was given since the last reset, in seconds */
  get seconds() {
    return (
      this.heard.reduce((total, frames) => total + frames.length, 0) / 16000
    )
  }

  push(samples: Float32Array) {
    this.heard.push(samples)
  }

  async predict() {
    const index = Math.min(this.questions, this.answers.length - 1)
    this.questions++
    return { complete: this.answers[index] }
  }

  reset() {
    this.resets++
    this.heard = []
  }
}
