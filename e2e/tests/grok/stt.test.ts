import { GrokSTT } from '@micdrop/grok'
import { key } from '../../src/env.js'
import { describeSTT } from '../../src/scenarios/stt.js'

describeSTT('GrokSTT', {
  keys: ['XAI_API_KEY'],
  websocket: true,
  create: (overrides = {}) =>
    new GrokSTT({ apiKey: key('XAI_API_KEY'), language: 'en', ...overrides }),
})
