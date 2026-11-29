/** Keys a phone keypad sends, and the pauses providers accept between them */
export const DTMF_DIGITS = /^[0-9A-D*#wW]+$/

const ROWS = [697, 770, 852, 941]
const COLUMNS = [1209, 1336, 1477, 1633]
const KEYPAD = ['123A', '456B', '789C', '*0#D']

// Long enough for any receiver, ITU-T Q.24 asks for 40 ms at least
const TONE = 120 // ms
const GAP = 80 // ms
// Each of the two tones, about -9 dBm0 on a phone line
const AMPLITUDE = 0.25 * 32767

/**
 * Checks keys to send, and fails loudly on anything a keypad cannot send
 * @param digits - Keys, with `w` for a pause of 0.5 s and `W` for 1 s
 */
export function checkDtmfDigits(digits: string): string {
  if (typeof digits !== 'string' || !DTMF_DIGITS.test(digits)) {
    throw new Error(
      `Invalid DTMF digits "${digits}": use 0-9, *, #, A-D, and w or W to pause`
    )
  }
  return digits
}

/**
 * Synthesizes keys as the dual tones of a keypad, for a line that carries
 * them in its audio
 * @param digits - Keys, with `w` for a pause of 0.5 s and `W` for 1 s
 * @param sampleRate - Rate of the audio, in Hz
 * @returns PCM16 mono
 */
export function dtmfTones(digits: string, sampleRate: number): Buffer {
  checkDtmfDigits(digits)
  const parts: Buffer[] = []
  const samples = (ms: number) => Math.round((sampleRate * ms) / 1000)
  for (const digit of digits) {
    if (digit === 'w' || digit === 'W') {
      parts.push(Buffer.alloc(samples(digit === 'w' ? 500 : 1000) * 2))
      continue
    }
    const row = KEYPAD.findIndex((keys) => keys.includes(digit))
    const column = KEYPAD[row].indexOf(digit)
    const low = ROWS[row]
    const high = COLUMNS[column]
    const count = samples(TONE)
    const tone = Buffer.alloc(count * 2)
    for (let i = 0; i < count; i++) {
      const t = i / sampleRate
      const value =
        AMPLITUDE *
        (Math.sin(2 * Math.PI * low * t) + Math.sin(2 * Math.PI * high * t))
      tone.writeInt16LE(Math.round(value), i * 2)
    }
    parts.push(tone, Buffer.alloc(samples(GAP) * 2))
  }
  return Buffer.concat(parts)
}
