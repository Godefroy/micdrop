// The range of each Micdrop package a new project depends on. The versions
// are read from the packages of the repository when create-micdrop is built,
// so a release always scaffolds projects on the packages published with it.
import { version as aiSdk } from '../../ai-sdk/package.json'
import { version as cartesia } from '../../cartesia/package.json'
import { version as client } from '../../client/package.json'
import { version as elevenlabs } from '../../elevenlabs/package.json'
import { version as gemini } from '../../gemini/package.json'
import { version as gladia } from '../../gladia/package.json'
import { version as kokoro } from '../../kokoro/package.json'
import { version as mistral } from '../../mistral/package.json'
import { version as openai } from '../../openai/package.json'
import { version as react } from '../../react/package.json'
import { version as reactNative } from '../../react-native/package.json'
import { version as server } from '../../server/package.json'
import { version as telephony } from '../../telephony/package.json'
import { version as vad } from '../../vad/package.json'
import { version as web } from '../../web/package.json'
import { version as whisper } from '../../whisper/package.json'

export const MICDROP_VERSIONS: Record<string, string> = {
  '@micdrop/ai-sdk': aiSdk,
  '@micdrop/cartesia': cartesia,
  '@micdrop/client': client,
  '@micdrop/elevenlabs': elevenlabs,
  '@micdrop/gemini': gemini,
  '@micdrop/gladia': gladia,
  '@micdrop/kokoro': kokoro,
  '@micdrop/mistral': mistral,
  '@micdrop/openai': openai,
  '@micdrop/react': react,
  '@micdrop/react-native': reactNative,
  '@micdrop/server': server,
  '@micdrop/telephony': telephony,
  '@micdrop/vad': vad,
  '@micdrop/web': web,
  '@micdrop/whisper': whisper,
}

/** The range a project depends on, such as `^2.14.0` */
export function micdropRange(name: string): string {
  const version = MICDROP_VERSIONS[name]
  if (!version) throw new Error(`No known version for ${name}`)
  return `^${version}`
}
