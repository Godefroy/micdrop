import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  findModel,
  listLanguages,
  resolveLanguage,
  TINYASR_MODELS,
} from '../src/models'

describe('findModel', () => {
  it('finds the model holding a language', () => {
    assert.equal(findModel('fr'), 'fr-de')
    assert.equal(findModel('de'), 'fr-de')
    assert.equal(findModel('es'), 'en-es-it-pt')
    assert.equal(findModel('ja'), 'ja')
  })

  it('takes English from the model benchmarked on it', () => {
    assert.equal(findModel('en'), 'en-ru-uk')
  })

  it('prefers the model of Bengali alone', () => {
    assert.equal(findModel('bn'), 'bn')
  })

  it('reads regional codes and any case', () => {
    assert.equal(findModel('pt-BR'), 'en-es-it-pt')
    assert.equal(findModel('EN_us'), 'en-ru-uk')
    assert.equal(findModel('zh-TW'), 'zh')
  })

  it('reads the codes in common use the models name another way', () => {
    assert.equal(findModel('nb'), 'nl-sv-no-da-is-af')
    assert.equal(findModel('no'), 'nl-sv-no-da-is-af')
    assert.equal(findModel('ckb'), 'ku')
  })

  it('finds nothing for a language no model has', () => {
    assert.equal(findModel('sw'), undefined)
    assert.equal(findModel(''), undefined)
  })
})

describe('resolveLanguage', () => {
  it('keeps the exact code of the model', () => {
    assert.equal(resolveLanguage('zh-Hant', TINYASR_MODELS.zh), 'zh-Hant')
    assert.equal(
      resolveLanguage('sr-Latn', TINYASR_MODELS['bg-sr-hr-bs-sl-mk']),
      'sr_latn'
    )
  })

  it('takes the first code of a language written several ways', () => {
    assert.equal(resolveLanguage('zh', TINYASR_MODELS.zh), 'zh-Hans')
    assert.equal(resolveLanguage('uz', TINYASR_MODELS.uz), 'uz-Latn')
    assert.equal(resolveLanguage('ku', TINYASR_MODELS.ku), 'ku-Kurmanji')
  })

  it('falls back to the language of a regional code', () => {
    assert.equal(resolveLanguage('fr-CA', ['fr', 'de']), 'fr')
    assert.equal(resolveLanguage('ar-SA', TINYASR_MODELS.ar), 'ar')
    assert.equal(resolveLanguage('ar-eg', TINYASR_MODELS.ar), 'ar-EG')
  })

  it('maps aliases to the code of the model', () => {
    assert.equal(resolveLanguage('zh-TW', TINYASR_MODELS.zh), 'zh-Hant')
    assert.equal(resolveLanguage('zh-CN', TINYASR_MODELS.zh), 'zh-Hans')
    assert.equal(
      resolveLanguage('nn', TINYASR_MODELS['nl-sv-no-da-is-af']),
      'no-Nynorsk'
    )
    assert.equal(resolveLanguage('ckb', TINYASR_MODELS.ku), 'ku-Sorani')
  })

  it('gives nothing for a language the model lacks', () => {
    assert.equal(resolveLanguage('en', ['fr', 'de']), undefined)
    assert.equal(resolveLanguage('', ['fr', 'de']), undefined)
  })

  it('reads the languages a loaded model names, catalog or not', () => {
    assert.equal(resolveLanguage('en', ['en', 'es', 'it', 'pt']), 'en')
  })
})

describe('listLanguages', () => {
  it('lists each language once', () => {
    const languages = listLanguages()
    assert.equal(new Set(languages).size, languages.length)
    assert.ok(languages.includes('fr'))
    assert.equal(languages.filter((code) => code === 'bn').length, 1)
  })
})
