import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { alawToPcm16, mulawToPcm16, pcm16ToAlaw, pcm16ToMulaw } from '../src/g711'

function pcm(values: number[]) {
  const buffer = Buffer.alloc(values.length * 2)
  values.forEach((value, i) => buffer.writeInt16LE(value, i * 2))
  return buffer
}

function samples(buffer: Buffer) {
  return Array.from({ length: buffer.length / 2 }, (_, i) =>
    buffer.readInt16LE(i * 2)
  )
}

const codecs = [
  { name: 'μ-law', encode: pcm16ToMulaw, decode: mulawToPcm16 },
  { name: 'A-law', encode: pcm16ToAlaw, decode: alawToPcm16 },
]

for (const { name, encode, decode } of codecs) {
  describe(name, () => {
    it('gives one byte per sample', () => {
      assert.equal(encode(pcm([0, 100, -100, 32767])).length, 4)
    })

    it('decodes every byte back to itself once encoded again', () => {
      const all = Uint8Array.from({ length: 256 }, (_, i) => i)
      const decoded = decode(all)
      const reencoded = encode(decoded)
      // Both zero codes of μ-law decode to 0, which encodes to one of them
      assert.deepEqual(decode(reencoded), decoded)
    })

    it('keeps each sample within the precision of its scale', () => {
      const values = [0, 1, 7, 50, -50, 300, -300, 1000, -4000, 12000, -32768, 32767]
      const decoded = samples(decode(encode(pcm(values))))
      values.forEach((value, i) => {
        const error = Math.abs(decoded[i] - value)
        // The step grows with the level, about 1/16 of it at most
        assert.ok(error <= Math.max(16, Math.abs(value) / 15), `${value} -> ${decoded[i]}`)
      })
    })

    it('keeps the sign of the signal', () => {
      const decoded = samples(decode(encode(pcm([5000, -5000]))))
      assert.ok(decoded[0] > 0 && decoded[1] < 0)
    })
  })
}

describe('G.711 against the reference values', () => {
  it('encodes silence and full scale as the standard says', () => {
    assert.deepEqual([...pcm16ToMulaw(pcm([0, 32767, -32768]))], [0xff, 0x80, 0x00])
    assert.deepEqual([...pcm16ToAlaw(pcm([0, 32767, -32768]))], [0xd5, 0xaa, 0x2a])
  })
})
