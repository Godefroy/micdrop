import { InworldTTS } from '@micdrop/inworld'
import { key } from '../../src/env.js'
import { describeTTS } from '../../src/scenarios/tts.js'

describeTTS('InworldTTS', {
  keys: ['INWORLD_API_KEY'],
  websocket: true,
  create: (overrides = {}) =>
    new InworldTTS({ apiKey: key('INWORLD_API_KEY'), ...overrides }),
})
