export interface Recording {
  /** Mono, between -1 and 1. */
  samples: Float32Array
  sampleRate: number
}

const FORMAT_PCM = 1
const FORMAT_FLOAT = 3
const FORMAT_EXTENSIBLE = 0xfffe

/** Reads a wav file, PCM or float, its channels mixed down to one. */
export function readWav(file: Buffer): Recording {
  if (
    file.length < 12 ||
    file.toString('latin1', 0, 4) !== 'RIFF' ||
    file.toString('latin1', 8, 12) !== 'WAVE'
  ) {
    throw new Error('Not a wav file')
  }

  let format = 0
  let channels = 0
  let sampleRate = 0
  let bits = 0
  let data: Buffer | undefined
  for (let offset = 12; offset + 8 <= file.length;) {
    const id = file.toString('latin1', offset, offset + 4)
    const size = file.readUInt32LE(offset + 4)
    const chunk = file.subarray(offset + 8, offset + 8 + size)
    if (id === 'fmt ') {
      format = chunk.readUInt16LE(0)
      channels = chunk.readUInt16LE(2)
      sampleRate = chunk.readUInt32LE(4)
      bits = chunk.readUInt16LE(14)
      if (format === FORMAT_EXTENSIBLE) format = chunk.readUInt16LE(24)
    } else if (id === 'data') {
      data = chunk
      break
    }
    // Chunks start on an even byte
    offset += 8 + size + (size % 2)
  }
  if (!data || !channels) throw new Error('Wav file without audio')

  const readSample = getReader(format, bits)
  const bytes = bits / 8
  const length = Math.floor(data.length / (bytes * channels))
  const samples = new Float32Array(length)
  for (let i = 0; i < length; i++) {
    let sum = 0
    for (let channel = 0; channel < channels; channel++) {
      sum += readSample(data, (i * channels + channel) * bytes)
    }
    samples[i] = sum / channels
  }
  return { samples, sampleRate }
}

function getReader(
  format: number,
  bits: number
): (data: Buffer, offset: number) => number {
  if (format === FORMAT_PCM && [16, 24, 32].includes(bits)) {
    const scale = 2 ** (bits - 1)
    return (data, offset) => data.readIntLE(offset, bits / 8) / scale
  }
  if (format === FORMAT_FLOAT && bits === 32) {
    return (data, offset) => data.readFloatLE(offset)
  }
  throw new Error(`Wav format not supported: ${bits} bits, format ${format}`)
}
