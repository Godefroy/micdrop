import { GrokVoice } from '@micdrop/grok'
import { key } from '../../src/env.js'
import { describeRealtime } from '../../src/scenarios/realtime.js'

describeRealtime('GrokVoice', {
  keys: ['XAI_API_KEY'],
  create: (options) =>
    new GrokVoice({
      apiKey: key('XAI_API_KEY'),
      language: 'en',
      reasoningEffort: 'none',
      ...options,
    }),
})
