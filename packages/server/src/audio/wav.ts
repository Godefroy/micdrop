export interface WavAudio {
  /** Samples in the [-1, 1] range, channels interleaved. */
  samples: Float32Array
  /** Rate, in Hz */
  sampleRate: number
  channels: number
}

const FORMAT_PCM = 1
const FORMAT_FLOAT = 3
const FORMAT_EXTENSIBLE = 0xfffe

/**
 * Reads a WAV file, PCM in 16, 24 or 32 bits or float in 32 bits.
 *
 * Samples are scaled as `pcm16ToFloat32` does, so `float32ToPcm16` gives back
 * the exact samples of a PCM16 file.
 */
export function decodeWav(file: Buffer): WavAudio {
  if (
    file.toString('latin1', 0, 4) !== 'RIFF' ||
    file.toString('latin1', 8, 12) !== 'WAVE'
  ) {
    throw new Error('Not a WAV file')
  }

  let format:
    | { code: number; channels: number; sampleRate: number; bits: number }
    | undefined
  for (let offset = 12; offset + 8 <= file.length;) {
    const id = file.toString('latin1', offset, offset + 4)
    const size = file.readUInt32LE(offset + 4)
    const chunk = file.subarray(offset + 8, offset + 8 + size)
    if (id === 'fmt ') {
      const code = chunk.readUInt16LE(0)
      format = {
        // The extensible format names the actual one further on
        code:
          code === FORMAT_EXTENSIBLE && chunk.length >= 26
            ? chunk.readUInt16LE(24)
            : code,
        channels: chunk.readUInt16LE(2),
        sampleRate: chunk.readUInt32LE(4),
        bits: chunk.readUInt16LE(14),
      }
    } else if (id === 'data') {
      if (!format?.channels) {
        throw new Error('The WAV file has no format before its data')
      }
      const { code, bits, channels, sampleRate } = format
      return { samples: readSamples(chunk, code, bits), sampleRate, channels }
    }
    // Chunks are padded to an even size
    offset += 8 + size + (size % 2)
  }
  throw new Error('The WAV file has no data')
}

function readSamples(data: Buffer, code: number, bits: number): Float32Array {
  const bytes = bits / 8
  let read: (offset: number) => number
  if (code === FORMAT_PCM && [16, 24, 32].includes(bits)) {
    const max = 2 ** (bits - 1) - 1
    read = (offset) => data.readIntLE(offset, bytes) / max
  } else if (code === FORMAT_FLOAT && bits === 32) {
    read = (offset) => data.readFloatLE(offset)
  } else {
    throw new Error(`WAV format not supported: ${bits} bits, format ${code}`)
  }
  const samples = new Float32Array(Math.floor(data.length / bytes))
  for (let i = 0; i < samples.length; i++) samples[i] = read(i * bytes)
  return samples
}

/** Mixes interleaved channels down to one. */
export function mixToMono(
  samples: Float32Array,
  channels: number
): Float32Array {
  if (channels === 1) return samples
  const mono = new Float32Array(Math.floor(samples.length / channels))
  for (let i = 0; i < mono.length; i++) {
    let sum = 0
    for (let c = 0; c < channels; c++) sum += samples[i * channels + c]
    mono[i] = sum / channels
  }
  return mono
}
