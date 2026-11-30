import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { before, describe, it } from 'node:test'
import { Pcm16Resampler } from '@micdrop/server'
import { setSileroOptions } from '../../silero/src/node'
import { alawToPcm16, mulawToPcm16, pcm16ToAlaw, pcm16ToMulaw } from '../src'

/**
 * Silero on a voice that went through a phone line: 8 kHz, G.711, then back
 * to the 16 kHz the model reads. Runs the real model, shipped in the repo.
 */

const ROOT = join(__dirname, '..', '..', '..')
const WINDOW = 512 // samples at 16 kHz, 32 ms
// The thresholds and the pause SileroVAD uses by default
const POSITIVE = 0.18
const NEGATIVE = 0.11
const REDEMPTION = 8 // windows

/** Two sentences of speech at 16 kHz, with silence around them */
function speech(): Buffer {
  const silence = Buffer.alloc(16000)
  const chunk = (name: string) =>
    readFileSync(join(ROOT, 'examples/advanced/client/public', name))
  return Buffer.concat([
    silence,
    chunk('chunk-1.wav'),
    silence,
    chunk('chunk-2.wav'),
    silence,
  ])
}

// The two resamplers delay the voice by 3 ms each. Taken back, so the windows
// of 32 ms cut the speech at the same place as in the original: shifting the
// original alone by 4 ms moves a soft onset across the threshold.
const LINE_DELAY = 96 // samples at 16 kHz

/** The voice as the caller of a phone line sends it to the server */
function throughPhone(pcm: Buffer, codec: 'mulaw' | 'alaw'): Buffer {
  const line = new Pcm16Resampler(16000, 8000).process(pcm)
  const decoded =
    codec === 'mulaw'
      ? mulawToPcm16(pcm16ToMulaw(line))
      : alawToPcm16(pcm16ToAlaw(line))
  return new Pcm16Resampler(8000, 16000)
    .process(decoded)
    .subarray(LINE_DELAY * 2)
}

async function probabilities(pcm: Buffer): Promise<number[]> {
  const model = await (globalThis as any).micdropSileroLoader()
  const result: number[] = []
  for (
    let offset = 0;
    offset + WINDOW * 2 <= pcm.length;
    offset += WINDOW * 2
  ) {
    const frame = new Float32Array(WINDOW)
    for (let i = 0; i < WINDOW; i++) {
      frame[i] = pcm.readInt16LE(offset + i * 2) / 32768
    }
    result.push(await model.process(frame))
  }
  return result
}

/** The turns the thresholds find, as [first, last] windows of speech */
function turns(probs: number[], positive = POSITIVE, negative = NEGATIVE) {
  const found: [number, number][] = []
  let start = -1
  let lastSpeech = -1
  probs.forEach((probability, index) => {
    if (probability >= positive) {
      if (start === -1) start = index
      lastSpeech = index
    } else if (
      start !== -1 &&
      probability < negative &&
      index - lastSpeech >= REDEMPTION
    ) {
      found.push([start, lastSpeech])
      start = -1
    }
  })
  if (start !== -1) found.push([start, lastSpeech])
  return found
}

describe('Silero on a phone line', () => {
  let original: number[]

  before(async () => {
    setSileroOptions({
      model: join(ROOT, 'packages/web/assets/silero_vad_v5.onnx'),
    })
    original = await probabilities(speech())
  })

  for (const codec of ['mulaw', 'alaw'] as const) {
    it(`finds the same turns in ${codec} at 8 kHz as at 16 kHz`, async () => {
      const phone = await probabilities(throughPhone(speech(), codec))
      const expected = turns(original)
      const found = turns(phone)
      assert.equal(expected.length, 2)
      assert.equal(found.length, expected.length, JSON.stringify(found))
      found.forEach(([start, end], index) => {
        assert.ok(Math.abs(start - expected[index][0]) <= 2, `start ${start}`)
        assert.ok(Math.abs(end - expected[index][1]) <= 2, `end ${end}`)
      })
    })
  }

  it('hears less certainty on the line, which a threshold of 0.5 would miss', async () => {
    const phone = await probabilities(throughPhone(speech(), 'mulaw'))
    const sure = (probs: number[]) => probs.filter((p) => p >= 0.5).length
    const heard = (probs: number[]) => probs.filter((p) => p >= POSITIVE).length
    // The windows above 0.5 drop on the line, those above the default stay
    assert.ok(sure(phone) < sure(original) * 0.9, `${sure(phone)} sure windows`)
    assert.ok(Math.abs(heard(phone) - heard(original)) <= 2)
  })
})
