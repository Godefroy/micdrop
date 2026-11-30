import { DEFAULT_SAMPLE_RATE } from '@micdrop/server'

/** Bytes of PCM16 mono at 16 kHz in a ms */
const BYTES_PER_MS = (DEFAULT_SAMPLE_RATE * 2) / 1000

/** Duration of PCM16 mono at 16 kHz, in ms */
export function audioDuration(pcm: Buffer): number {
  return pcm.length / BYTES_PER_MS
}

/** Silence, PCM16 mono at 16 kHz */
export function silence(ms: number): Buffer {
  return Buffer.alloc(Math.round(ms * (DEFAULT_SAMPLE_RATE / 1000)) * 2)
}

/**
 * A steady tone, PCM16 mono at 16 kHz: loud enough for a volume VAD to take
 * it for speech, where no recording is needed
 */
export function tone(
  ms: number,
  {
    frequency = 220,
    amplitude = 0.4,
  }: { frequency?: number; amplitude?: number } = {}
): Buffer {
  const samples = Math.round(ms * (DEFAULT_SAMPLE_RATE / 1000))
  const pcm = Buffer.alloc(samples * 2)
  for (let i = 0; i < samples; i++) {
    const value = Math.sin((2 * Math.PI * frequency * i) / DEFAULT_SAMPLE_RATE)
    pcm.writeInt16LE(Math.round(value * amplitude * 32767), i * 2)
  }
  return pcm
}
