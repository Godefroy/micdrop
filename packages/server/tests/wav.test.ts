import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { float32ToPcm16 } from '../src/audio/pcm16'
import { decodeWav, mixToMono } from '../src/audio/wav'

describe('decodeWav', () => {
  function wav(format: number, channels: number, bits: number, data: Buffer) {
    const header = Buffer.alloc(44)
    header.write('RIFF', 0)
    header.writeUInt32LE(36 + data.length, 4)
    header.write('WAVEfmt ', 8)
    header.writeUInt32LE(16, 16)
    header.writeUInt16LE(format, 20)
    header.writeUInt16LE(channels, 22)
    header.writeUInt32LE(16000, 24)
    header.writeUInt16LE(bits, 34)
    header.write('data', 36)
    header.writeUInt32LE(data.length, 40)
    return Buffer.concat([header, data])
  }

  it('gives back every sample of a PCM16 file', () => {
    const data = Buffer.alloc(65536 * 2)
    for (let i = 0; i < 65536; i++) data.writeInt16LE(i - 32768, i * 2)
    const { samples, sampleRate, channels } = decodeWav(wav(1, 2, 16, data))
    assert.equal(sampleRate, 16000)
    assert.equal(channels, 2)
    assert.ok(float32ToPcm16(samples).equals(data))
  })

  it('mixes channels down to one', () => {
    const stereo = new Float32Array([0.5, 0, -1, -0.5])
    assert.deepEqual([...mixToMono(stereo, 2)], [0.25, -0.75])
    assert.equal(mixToMono(stereo, 1), stereo)
  })

  it('reads 24 bits and float files', () => {
    const pcm = Buffer.alloc(3)
    pcm.writeIntLE(-(2 ** 23 - 1), 0, 3)
    assert.deepEqual([...decodeWav(wav(1, 1, 24, pcm)).samples], [-1])
    const float = Buffer.alloc(4)
    float.writeFloatLE(0.5)
    assert.deepEqual([...decodeWav(wav(3, 1, 32, float)).samples], [0.5])
  })

  it('refuses another file', () => {
    assert.throws(
      () => decodeWav(Buffer.from('ID3 not a wav file')),
      /Not a WAV/
    )
    assert.throws(
      () => decodeWav(wav(7, 1, 8, Buffer.alloc(2))),
      /not supported/
    )
  })
})
