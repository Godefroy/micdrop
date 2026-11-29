import { readFileSync, writeFileSync } from 'node:fs'
import { DEFAULT_SAMPLE_RATE, Pcm16Resampler } from '@micdrop/server'

/** The audio of a WAV file */
export interface WavAudio {
  /** Samples, PCM16 little endian, channels interleaved */
  pcm: Buffer
  /** Rate, in Hz */
  sampleRate: number
  channels: number
}

/**
 * Reads a WAV file holding PCM16, in the format the server hears: mono at
 * 16 kHz, whatever the rate and channels of the file
 * @param source - Path of the file, or its bytes
 * @returns PCM16 mono at 16 kHz
 */
export function readWav(source: string | Buffer | Uint8Array): Buffer {
  const bytes = typeof source === 'string' ? readFileSync(source) : source
  const { pcm, sampleRate, channels } = decodeWav(Buffer.from(bytes))
  return toUserAudio(pcm, sampleRate, channels)
}

/**
 * Reads the samples of a WAV file
 * @throws When the file holds anything but PCM16
 */
export function decodeWav(bytes: Buffer): WavAudio {
  if (
    bytes.toString('ascii', 0, 4) !== 'RIFF' ||
    bytes.toString('ascii', 8, 12) !== 'WAVE'
  ) {
    throw new Error('Not a WAV file')
  }
  let offset = 12
  let format:
    | {
        audioFormat: number
        channels: number
        sampleRate: number
        bits: number
      }
    | undefined
  while (offset + 8 <= bytes.length) {
    const id = bytes.toString('ascii', offset, offset + 4)
    const size = bytes.readUInt32LE(offset + 4)
    const body = offset + 8
    if (id === 'fmt ') {
      format = {
        audioFormat: bytes.readUInt16LE(body),
        channels: bytes.readUInt16LE(body + 2),
        sampleRate: bytes.readUInt32LE(body + 4),
        bits: bytes.readUInt16LE(body + 14),
      }
    } else if (id === 'data') {
      if (!format) throw new Error('The WAV file has no format before its data')
      // 0xfffe is WAVE_FORMAT_EXTENSIBLE, PCM when its bits say so
      const isPcm = format.audioFormat === 1 || format.audioFormat === 0xfffe
      if (!isPcm || format.bits !== 16) {
        throw new Error(
          `Only PCM16 WAV files are read, this one has format ${format.audioFormat} with ${format.bits} bits`
        )
      }
      const end = Math.min(bytes.length, body + size)
      return {
        pcm: bytes.subarray(body, end - ((end - body) % 2)),
        sampleRate: format.sampleRate,
        channels: format.channels,
      }
    }
    // Chunks are padded to an even size
    offset = body + size + (size % 2)
  }
  throw new Error('The WAV file has no data')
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
