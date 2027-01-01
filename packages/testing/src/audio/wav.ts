import { readFileSync, writeFileSync } from 'node:fs'
import {
  decodeWav as decodeWavSamples,
  DEFAULT_SAMPLE_RATE,
  float32ToPcm16,
  Pcm16Resampler,
} from '@micdrop/server'

/** The audio of a WAV file */
export interface WavAudio {
  /** Samples, PCM16 little endian, channels interleaved */
  pcm: Buffer
  /** Rate, in Hz */
  sampleRate: number
  channels: number
}

/**
 * Reads a WAV file in the format the server hears: PCM16 mono at 16 kHz,
 * whatever the format, the rate and the channels of the file
 * @param source - Path of the file, or its bytes
 * @returns PCM16 mono at 16 kHz
 */
export function readWav(source: string | Buffer | Uint8Array): Buffer {
  const bytes = typeof source === 'string' ? readFileSync(source) : source
  const { pcm, sampleRate, channels } = decodeWav(Buffer.from(bytes))
  return toUserAudio(pcm, sampleRate, channels)
}

/**
 * Reads the samples of a WAV file, whatever their format, as PCM16
 * @throws When the file is not a WAV file, or is a compressed one
 */
export function decodeWav(bytes: Buffer): WavAudio {
  const { samples, ...audio } = decodeWavSamples(bytes)
  return { pcm: float32ToPcm16(samples), ...audio }
}

/**
 * Writes PCM16 mono as a WAV file, to listen to what a test heard
 * @param pcm - PCM16 mono, little endian
 * @param sampleRate - Rate of `pcm`, in Hz
 * @param path - Where to write it, or nowhere to get the bytes only
 */
export function encodeWav(
  pcm: Buffer,
  sampleRate = DEFAULT_SAMPLE_RATE,
  path?: string
): Buffer {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVE', 8, 'ascii')
  header.write('fmt ', 12, 'ascii')
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36, 'ascii')
  header.writeUInt32LE(pcm.length, 40)
  const wav = Buffer.concat([header, pcm])
  if (path) writeFileSync(path, wav)
  return wav
}

/** Brings PCM16 to mono at 16 kHz, the audio the server hears */
export function toUserAudio(
  pcm: Buffer,
  sampleRate: number,
  channels = 1
): Buffer {
  let mono = pcm
  if (channels > 1) {
    const frames = Math.floor(pcm.length / 2 / channels)
    mono = Buffer.alloc(frames * 2)
    for (let i = 0; i < frames; i++) {
      let sum = 0
      for (let c = 0; c < channels; c++) {
        sum += pcm.readInt16LE((i * channels + c) * 2)
      }
      mono.writeInt16LE(Math.round(sum / channels), i * 2)
    }
  }
  if (sampleRate === DEFAULT_SAMPLE_RATE) return mono
  return new Pcm16Resampler(sampleRate, DEFAULT_SAMPLE_RATE).process(mono)
}
