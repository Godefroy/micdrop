import { SpeechmaticsSTT } from '@micdrop/speechmatics'
import { key } from '../../src/env.js'
import { describeSTT } from '../../src/scenarios/stt.js'

describeSTT('SpeechmaticsSTT', {
  keys: ['SPEECHMATICS_API_KEY'],
  websocket: true,
  create: (overrides = {}) =>
    new SpeechmaticsSTT({
      apiKey: key('SPEECHMATICS_API_KEY'),
      language: 'en',
      ...overrides,
    }),
})
