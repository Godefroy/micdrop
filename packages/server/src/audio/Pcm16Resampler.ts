import { Resampler } from '@micdrop/core'

/**
 * Streaming resampler for PCM16 mono audio, as Buffers.
 *
 * It reads the bytes, keeping half a sample a network chunk split for the next
 * one, and hands the samples to the `Resampler` of `@micdrop/core`, the one
 * every Micdrop package uses: going down, it removes what the lower rate
 * cannot hold, so a voice at 24 kHz brought down to a phone line at 8 kHz
 * keeps no metallic hiss; going up, it adds nothing above the band of the
 * input, so a phone line brought to the 16 kHz of a speech to text keeps its
 * consonants. Feeding a stream chunk by chunk gives the same audio as feeding
 * it at once, 1 to 2 ms later.
 *
 * Providers use it to bridge the 16 kHz PCM16 the Micdrop client records with
 * the rate their API reads, like OpenaiSTT (16 kHz to 24 kHz, the GA Realtime
 * API requires 24 kHz at least), and telephony transports to bring a voice to
 * the 8 kHz of a phone line.
 */
export class Pcm16Resampler {
  private readonly resampler: Resampler
  // Half a sample left by a chunk that split it
  private oddByte?: number

  constructor(inRate: number, outRate: number) {
    try {
      this.resampler = new Resampler(inRate, outRate)
    } catch {
      throw new Error(`Pcm16Resampler: invalid rates ${inRate} -> ${outRate}`)
    }
  }

  // Reset to the initial state, to resample a new independent stream
  // (e.g. resending buffered audio after a reconnection).
  reset() {
    this.oddByte = undefined
    this.resampler.reset()
  }

  process(chunk: Buffer): Buffer {
    const samples = this.readSamples(chunk)
    if (samples.length === 0) return Buffer.alloc(0)
    return toBuffer(this.resampler.process(samples))
  }

  /** Reads whole samples, keeping a split one for the next chunk */
  private readSamples(chunk: Buffer): Float32Array {
    let bytes = chunk
    if (this.oddByte !== undefined) {
      bytes = Buffer.concat([Buffer.from([this.oddByte]), chunk])
      this.oddByte = undefined
    }
    const count = Math.floor(bytes.length / 2)
    if (bytes.length % 2 === 1) this.oddByte = bytes[bytes.length - 1]
    const samples = new Float32Array(count)
    for (let i = 0; i < count; i++) samples[i] = bytes.readInt16LE(i * 2)
    return samples
  }
}

function toBuffer(samples: Float32Array): Buffer {
  const buffer = Buffer.alloc(samples.length * 2)
  for (let i = 0; i < samples.length; i++) {
    const value = Math.round(samples[i])
    buffer.writeInt16LE(Math.max(-32768, Math.min(32767, value)), i * 2)
  }
  return buffer
}
