import { AssemblyAISTT } from '@micdrop/assemblyai'
import { key } from '../../src/env.js'
import { describeSTT } from '../../src/scenarios/stt.js'

describeSTT('AssemblyAISTT', {
  keys: ['ASSEMBLYAI_API_KEY'],
  websocket: true,
  create: (overrides = {}) =>
    new AssemblyAISTT({ apiKey: key('ASSEMBLYAI_API_KEY'), ...overrides }),
})
