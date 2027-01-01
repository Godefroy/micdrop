import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { strToU8, zipSync } from 'fflate'
import { NEUTTS_LANGUAGES } from '../src/protocol'
import { extractRuntime, findWheel } from '../src/runtime'
import { baseLanguage, parseLanguage, splitText } from '../src/text'
import { NEUTTS_VOICES } from '../src/voices'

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
