import { NeuTTS } from '@micdrop/neutts'
import { hasHubToken, LOCAL_TIMEOUT } from '../../src/local.js'
import { describeTTS } from '../../src/scenarios/tts.js'

// The model is gated, its terms are accepted on Hugging Face first
describeTTS('NeuTTS', {
  available: hasHubToken(),
  timeout: LOCAL_TIMEOUT,
  create: () => new NeuTTS({ voice: 'arthur' }),
})
