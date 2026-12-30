// The range of each Micdrop package a new project depends on. The versions
// are read from the packages of the repository when create-micdrop is built,
// so a release always scaffolds projects on the packages published with it.
import { version as aiSdk } from '../../ai-sdk/package.json'
import { version as assemblyai } from '../../assemblyai/package.json'
import { version as cartesia } from '../../cartesia/package.json'
import { version as client } from '../../client/package.json'
import { version as core } from '../../core/package.json'
import { version as deepgram } from '../../deepgram/package.json'
import { version as elevenlabs } from '../../elevenlabs/package.json'
import { version as gemini } from '../../gemini/package.json'
import { version as gladia } from '../../gladia/package.json'
import { version as gradium } from '../../gradium/package.json'
import { version as grok } from '../../grok/package.json'
import { version as inworld } from '../../inworld/package.json'
import { version as kokoro } from '../../kokoro/package.json'
import { version as mastra } from '../../mastra/package.json'
import { version as mistral } from '../../mistral/package.json'
import { version as openai } from '../../openai/package.json'
import { version as openaiAgents } from '../../openai-agents/package.json'
import { version as react } from '../../react/package.json'
import { version as reactNative } from '../../react-native/package.json'
import { version as server } from '../../server/package.json'
import { version as silero } from '../../silero/package.json'
import { version as speechmatics } from '../../speechmatics/package.json'
import { version as telephony } from '../../telephony/package.json'
import { version as tinyasr } from '../../tinyasr/package.json'
import { version as web } from '../../web/package.json'
import { version as whisper } from '../../whisper/package.json'

export const MICDROP_VERSIONS: Record<string, string> = {
  '@micdrop/ai-sdk': aiSdk,
  '@micdrop/assemblyai': assemblyai,
  '@micdrop/cartesia': cartesia,
  '@micdrop/client': client,
  '@micdrop/core': core,
  '@micdrop/deepgram': deepgram,
  '@micdrop/elevenlabs': elevenlabs,
  '@micdrop/gemini': gemini,
  '@micdrop/gladia': gladia,
  '@micdrop/gradium': gradium,
  '@micdrop/grok': grok,
  '@micdrop/inworld': inworld,
  '@micdrop/kokoro': kokoro,
  '@micdrop/mastra': mastra,
  '@micdrop/mistral': mistral,
  '@micdrop/openai': openai,
  '@micdrop/openai-agents': openaiAgents,
  '@micdrop/react': react,
  '@micdrop/react-native': reactNative,
  '@micdrop/server': server,
  '@micdrop/silero': silero,
  '@micdrop/speechmatics': speechmatics,
  '@micdrop/telephony': telephony,
  '@micdrop/tinyasr': tinyasr,
  '@micdrop/web': web,
  '@micdrop/whisper': whisper,
}

/** The range a project depends on, such as `^2.14.0` */
export function micdropRange(name: string): string {
  const version = MICDROP_VERSIONS[name]
  if (!version) throw new Error(`No known version for ${name}`)
  return `^${version}`
}
