import { DeepgramTTS } from '@micdrop/deepgram'
import { key } from '../../src/env.js'
import { describeTTS } from '../../src/scenarios/tts.js'

describeTTS('DeepgramTTS', {
  keys: ['DEEPGRAM_API_KEY'],
  websocket: true,
  create: (overrides = {}) =>
    new DeepgramTTS({
      apiKey: key('DEEPGRAM_API_KEY'),
      voice: 'aura-2-thalia-en',
      ...overrides,
    }),
})
