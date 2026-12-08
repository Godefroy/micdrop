import { ElevenLabsRealtime } from '@micdrop/elevenlabs/realtime'
import { key } from '../../src/env.js'
import { describeRealtime } from '../../src/scenarios/realtime.js'

describeRealtime('ElevenLabsRealtime', {
  keys: ['ELEVENLABS_API_KEY'],
  create: (options) =>
    new ElevenLabsRealtime({
      apiKey: key('ELEVENLABS_API_KEY'),
      model: 'eleven_realtime_v1_mini',
      language: 'en',
      ...options,
    }),
})
