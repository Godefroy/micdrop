import { GrokTTS } from '@micdrop/grok'
import { key } from '../../src/env.js'
import { describeTTS } from '../../src/scenarios/tts.js'

describeTTS('GrokTTS', {
  keys: ['XAI_API_KEY'],
  websocket: true,
  create: (overrides = {}) =>
    new GrokTTS({ apiKey: key('XAI_API_KEY'), language: 'en', ...overrides }),
})
