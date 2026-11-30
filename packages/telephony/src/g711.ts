/**
 * G.711, the codec of the phone network: one byte per sample at 8 kHz, with a
 * logarithmic scale that keeps quiet speech as precise as loud speech.
 *
 * μ-law is the variant of North America and Japan, A-law that of the rest of
 * the world. Both take and give PCM16 mono, little endian.
 */

const MULAW_BIAS = 0x84
const MULAW_CLIP = 32635

// Decoding is a table lookup, built once
const MULAW_TO_PCM = new Int16Array(256)
const ALAW_TO_PCM = new Int16Array(256)
for (let i = 0; i < 256; i++) {
  MULAW_TO_PCM[i] = decodeMulawSample(i)
  ALAW_TO_PCM[i] = decodeAlawSample(i)
}

function decodeMulawSample(byte: number): number {
  const value = ~byte & 0xff
  const sign = value & 0x80
  const exponent = (value >> 4) & 0x07
  const mantissa = value & 0x0f
  const magnitude = ((mantissa << 3) + MULAW_BIAS) << exponent
  return sign ? MULAW_BIAS - magnitude : magnitude - MULAW_BIAS
}

function encodeMulawSample(sample: number): number {
  const sign = sample < 0 ? 0x80 : 0
  let magnitude = Math.min(Math.abs(sample), MULAW_CLIP) + MULAW_BIAS
  let exponent = 7
  for (
    let mask = 0x4000;
    (magnitude & mask) === 0 && exponent > 0;
    mask >>= 1
  ) {
    exponent--
  }
  const mantissa = (magnitude >> (exponent + 3)) & 0x0f
  return ~(sign | (exponent << 4) | mantissa) & 0xff
}

function decodeAlawSample(byte: number): number {
  const value = byte ^ 0x55
  const sign = value & 0x80
  const exponent = (value >> 4) & 0x07
  const mantissa = value & 0x0f
  let magnitude =
    exponent === 0
      ? (mantissa << 4) + 8
      : ((mantissa << 4) + 0x108) << (exponent - 1)
  return sign ? magnitude : -magnitude
}

function encodeAlawSample(sample: number): number {
  const sign = sample >= 0 ? 0x80 : 0
  let magnitude = Math.min(Math.abs(sample), 32767)
  let byte: number
  if (magnitude >= 256) {
    let exponent = 7
    for (let mask = 0x4000; (magnitude & mask) === 0; mask >>= 1) exponent--
    const mantissa = (magnitude >> (exponent + 3)) & 0x0f
    byte = (exponent << 4) | mantissa
  } else {
    byte = magnitude >> 4
  }
  return (byte | sign) ^ 0x55
}

/**
 * Decodes μ-law bytes
 * @param bytes - One byte per sample
 * @returns PCM16 mono, little endian
 */
export function mulawToPcm16(bytes: Uint8Array): Buffer {
  const pcm = Buffer.alloc(bytes.length * 2)
  for (let i = 0; i < bytes.length; i++) {
    pcm.writeInt16LE(MULAW_TO_PCM[bytes[i]], i * 2)
  }
  return pcm
}

/**
 * Encodes PCM16 as μ-law
 * @param pcm - PCM16 mono, little endian
 * @returns One byte per sample
 */
export function pcm16ToMulaw(pcm: Buffer): Buffer {
  const count = pcm.length >> 1
  const bytes = Buffer.alloc(count)
  for (let i = 0; i < count; i++) {
    bytes[i] = encodeMulawSample(pcm.readInt16LE(i * 2))
  }
  return bytes
}

/**
 * Decodes A-law bytes
 * @param bytes - One byte per sample
 * @returns PCM16 mono, little endian
 */
export function alawToPcm16(bytes: Uint8Array): Buffer {
  const pcm = Buffer.alloc(bytes.length * 2)
  for (let i = 0; i < bytes.length; i++) {
    pcm.writeInt16LE(ALAW_TO_PCM[bytes[i]], i * 2)
  }
  return pcm
}

/**
 * Encodes PCM16 as A-law
 * @param pcm - PCM16 mono, little endian
 * @returns One byte per sample
 */
export function pcm16ToAlaw(pcm: Buffer): Buffer {
  const count = pcm.length >> 1
  const bytes = Buffer.alloc(count)
  for (let i = 0; i < count; i++) {
    bytes[i] = encodeAlawSample(pcm.readInt16LE(i * 2))
  }
  return bytes
}
