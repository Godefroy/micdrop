import { ElevenLabsSTT } from '@micdrop/elevenlabs'
import { key } from '../../src/env.js'
import { describeSTT } from '../../src/scenarios/stt.js'

describeSTT('ElevenLabsSTT', {
  keys: ['ELEVENLABS_API_KEY'],
  websocket: true,
  create: (overrides = {}) =>
    new ElevenLabsSTT({
      apiKey: key('ELEVENLABS_API_KEY'),
      language: 'en',
      ...overrides,
    }),
})
