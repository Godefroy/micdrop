import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { strToU8, zipSync } from 'fflate'
import { NEUTTS_LANGUAGES } from '../src/protocol'
import { extractRuntime, findWheel } from '../src/runtime'
import { baseLanguage, parseLanguage, splitText } from '../src/text'
import { NEUTTS_VOICES } from '../src/voices'
import { readWav } from '../src/wav'

describe('parseLanguage', () => {
  it('reads a locale as its language', () => {
    assert.equal(parseLanguage('fr'), 'fr')
    assert.equal(parseLanguage('fr-FR'), 'fr')
    assert.equal(parseLanguage('pt_BR'), 'pt')
    assert.equal(parseLanguage('en-US'), 'en')
  })

  it('keeps British English, whose dates read another way', () => {
    assert.equal(parseLanguage('en-gb'), 'en-GB')
    assert.equal(baseLanguage('en-GB'), 'en')
  })

  it('refuses a language the model does not speak', () => {
    assert.throws(() => parseLanguage('nl-NL'), /does not speak "nl-NL"/)
  })
})

describe('splitText', () => {
  it('leaves a sentence of a usual length whole', () => {
    assert.deepEqual(splitText(' Hello there. ', 'en'), ['Hello there.'])
    assert.deepEqual(splitText('  ', 'en'), [])
  })

  it('cuts after a comma, then at a space', () => {
    const clause = 'word '.repeat(39).trim()
    const parts = splitText(`${clause}, ${clause}`, 'en')
    assert.deepEqual(parts, [`${clause},`, clause])
    for (const part of splitText('word '.repeat(200), 'en')) {
      assert.ok(part.length <= 250)
      assert.match(part, /^word( word)*$/)
    }
  })

  it('does not cut inside a number', () => {
    const text = `${'a'.repeat(200)} 1,250 ${'b'.repeat(100)}`
    assert.deepEqual(splitText(text, 'en'), [
      `${'a'.repeat(200)} 1,250`,
      'b'.repeat(100),
    ])
  })

  it('cuts a language written without spaces, losing nothing', () => {
    const text = '今日はとても良い天気です。'.repeat(20)
    const parts = splitText(text, 'ja')
    assert.equal(parts.join(''), text)
    assert.ok(parts.every((part) => part.length <= 80 && part.endsWith('。')))
    const plain = '天'.repeat(200)
    assert.equal(splitText(plain, 'zh').join(''), plain)
  })
})

describe('voices', () => {
  it('has a voice for every language', () => {
    for (const language of NEUTTS_LANGUAGES) {
      assert.ok(NEUTTS_VOICES.some((voice) => voice.language === language))
    }
  })
})

describe('runtime', () => {
  it('names the platforms it has when one is missing', () => {
    assert.equal(findWheel('linux', 'x64').library, 'libneutts.so')
    assert.throws(() => findWheel('darwin', 'x64'), /darwin-x64.*linux-x64/)
  })

  it('takes the runtime and its licenses out of the wheel', () => {
    const file = strToU8('x')
    const wheel = zipSync({
      'neutts/libneutts.so': file,
      'neutts/neutts.py': file,
      'neutts/neutts-data/french/acronyms.txt': file,
      'neutts/voices/camille.mtv': file,
      'neutts/samples/paul.pt': file,
      'neutts-2.1.0.dist-info/licenses/LICENSE': file,
    })
    assert.deepEqual(
      Object.keys(extractRuntime(wheel, 'libneutts.so')).sort(),
      [
        'libneutts.so',
        'licenses/LICENSE',
        'neutts-data/french/acronyms.txt',
        'voices/camille.mtv',
      ]
    )
    assert.throws(() => extractRuntime(wheel, 'neutts.dll'), /neutts\.dll/)
  })
})

describe('readWav', () => {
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

  it('mixes the channels of a PCM file', () => {
    const data = Buffer.alloc(8)
    ;[16384, 0, -32768, -32768].forEach((s, i) => data.writeInt16LE(s, i * 2))
    const { samples, sampleRate } = readWav(wav(1, 2, 16, data))
    assert.equal(sampleRate, 16000)
    assert.deepEqual([...samples], [0.25, -1])
  })

  it('reads 24 bits and float files', () => {
    const pcm = Buffer.alloc(3)
    pcm.writeIntLE(-(2 ** 22), 0, 3)
    assert.deepEqual([...readWav(wav(1, 1, 24, pcm)).samples], [-0.5])
    const float = Buffer.alloc(4)
    float.writeFloatLE(0.5)
    assert.deepEqual([...readWav(wav(3, 1, 32, float)).samples], [0.5])
  })

  it('refuses another file', () => {
    assert.throws(() => readWav(Buffer.from('ID3 not a wav file')), /Not a wav/)
    assert.throws(() => readWav(wav(7, 1, 8, Buffer.alloc(2))), /not supported/)
  })
})
