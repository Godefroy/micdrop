import { DeepgramFluxSTT, DeepgramSTT } from '@micdrop/deepgram'
import { key } from '../../src/env.js'
import { describeSTT } from '../../src/scenarios/stt.js'

describeSTT('DeepgramSTT', {
  keys: ['DEEPGRAM_API_KEY'],
  websocket: true,
  create: (overrides = {}) =>
    new DeepgramSTT({ apiKey: key('DEEPGRAM_API_KEY'), ...overrides }),
})

describeSTT('DeepgramFluxSTT', {
  keys: ['DEEPGRAM_API_KEY'],
  websocket: true,
  create: (overrides = {}) =>
    new DeepgramFluxSTT({ apiKey: key('DEEPGRAM_API_KEY'), ...overrides }),
})
