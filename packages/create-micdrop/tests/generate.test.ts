import assert from 'node:assert/strict'
import { existsSync, mkdtempSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import * as prettier from 'prettier'
import { generate, replaceTokens, toPackageName } from '../src/generate'
import { detectPackageManager, runCommand } from '../src/packageManager'
import {
  AiChoice,
  findProvider,
  PRESETS,
  PROVIDERS,
  providerDependencies,
  providersOf,
  renderAiFile,
  renderEnvVars,
} from '../src/providers'
import { TEMPLATES } from '../src/templates'
import { MICDROP_VERSIONS } from '../src/versions'

const root = mkdtempSync(path.join(os.tmpdir(), 'create-micdrop-test-'))
after(() => rm(root, { recursive: true, force: true }))

const PRETTIER = {
  semi: false,
  singleQuote: true,
  trailingComma: 'es5' as const,
}

function allChoices(): AiChoice[] {
  const choices: AiChoice[] = Object.values(PRESETS)
  for (const kind of ['stt', 'agent', 'tts'] as const) {
    for (const provider of providersOf(kind)) {
      choices.push({
        mode: 'cascade',
        stt: 'openai',
        agent: 'openai',
        tts: 'openai',
        [kind]: provider.id,
      })
    }
  }
  for (const provider of providersOf('realtime')) {
    choices.push({ mode: 'realtime', realtime: provider.id })
  }
  return choices
}

describe('renderAiFile', () => {
  it('writes code that Prettier leaves as it is, for every provider', async () => {
    for (const choice of allChoices()) {
      const code = renderAiFile(choice)
      const formatted = await prettier.format(code, {
        ...PRETTIER,
        parser: 'typescript',
      })
      assert.equal(code, formatted, JSON.stringify(choice))
    }
  })

  it('checks the keys when the server starts', () => {
    const code = renderAiFile(PRESETS.openai)
    assert.match(code, /^env\('OPENAI_API_KEY'\)$/m)
    assert.equal(code.match(/^env\(/gm)?.length, 1)
  })

  it('needs no key for the local models', () => {
    const code = renderAiFile(PRESETS.local)
    assert.doesNotMatch(code, /function env/)
    assert.match(code, /WhisperSTT/)
    assert.match(code, /AiSdkAgent/)
    assert.match(code, /KokoroTTS/)
  })

  it('returns a realtime model alone', () => {
    const code = renderAiFile(PRESETS['gemini-live'])
    assert.match(code, /realtime: new GeminiLive\(/)
    assert.doesNotMatch(code, /stt:/)
  })

  it('builds the agent of a framework before the call', () => {
    for (const agent of ['mastra', 'openai-agents']) {
      const code = renderAiFile({
        mode: 'cascade',
        stt: 'deepgram',
        agent,
        tts: 'inworld',
      })
      assert.match(code, /^const assistant = new Agent\(\{$/m, agent)
      assert.match(code, /agent: assistant,|\{ agent: assistant,/, agent)
      assert.match(code, /^env\('OPENAI_API_KEY'\)$/m, agent)
    }
  })

  it('runs the European preset on the EU endpoints', () => {
    const code = renderAiFile(PRESETS.europe)
    assert.match(code, /new SpeechmaticsSTT\(/)
    assert.match(code, /new MistralAgent\(/)
    assert.match(code, /new GradiumTTS\(/)
    assert.equal(code.match(/region: 'eu'/g)?.length, 2)
    assert.deepEqual(code.match(/^env\('\w+'\)$/gm), [
      "env('SPEECHMATICS_API_KEY')",
      "env('MISTRAL_API_KEY')",
      "env('GRADIUM_API_KEY')",
    ])
  })

  it('checks a key shared by two providers once', () => {
    const code = renderAiFile({
      mode: 'cascade',
      stt: 'grok',
      agent: 'openai',
      tts: 'grok',
    })
    assert.equal(code.match(/^env\('XAI_API_KEY'\)$/gm)?.length, 1)
    assert.match(code, /import \{ GrokSTT, GrokTTS \} from '@micdrop\/grok'/)
  })
})

describe('providers', () => {
  it('gives each Micdrop package a known version', () => {
    for (const provider of PROVIDERS) {
      for (const name of Object.keys(provider.dependencies)) {
        if (!name.startsWith('@micdrop/')) continue
        assert.ok(MICDROP_VERSIONS[name], `${name} has no version`)
      }
    }
  })

  it('installs the OpenAI package Grok builds on', () => {
    const deps = providerDependencies(PRESETS['grok-voice'])
    assert.ok(deps['@micdrop/grok'])
    assert.ok(deps['@micdrop/openai'])
  })

  it('offers each provider once per kind', () => {
    const keys = PROVIDERS.map((p) => `${p.kind}:${p.id}`)
    assert.equal(new Set(keys).size, keys.length)
  })
})

describe('renderEnvVars', () => {
  it('writes each variable once', () => {
    const env = renderEnvVars(PRESETS.openai)
    assert.equal(env.match(/OPENAI_API_KEY=/g)?.length, 1)
  })

  it('gives the defaults of the optional variables', () => {
    const env = renderEnvVars({
      mode: 'cascade',
      stt: 'openai',
      agent: 'ollama',
      tts: 'elevenlabs',
    })
    assert.match(env, /^OLLAMA_MODEL=qwen3:4b-instruct$/m)
    assert.match(env, /^ELEVENLABS_VOICE_ID=21m00Tcm4TlvDq8ikWAM$/m)
  })

  it('writes the voice of the European preset', () => {
    const env = renderEnvVars(PRESETS.europe)
    assert.match(env, /^SPEECHMATICS_API_KEY=$/m)
    assert.match(env, /^GRADIUM_VOICE_ID=Bla6SbVMczYnOhfK$/m)
  })
})

describe('findProvider', () => {
  it('lists the ids it accepts', () => {
    assert.throws(() => findProvider('tts', 'nope'), /openai, elevenlabs/)
  })
})

describe('generate', () => {
  for (const template of TEMPLATES) {
    it(`writes the ${template.id} template`, async () => {
      const targetDir = path.join(root, template.id)
      await generate({
        targetDir,
        name: `my-${template.id}`,
        template: template.id,
        ai: PRESETS.openai,
        telephony: template.telephony ? 'twilio' : undefined,
        packageManager: 'pnpm',
      })

      const pkg = JSON.parse(
        await readFile(path.join(targetDir, 'package.json'), 'utf8')
      )
      assert.equal(pkg.name, `my-${template.id}`)
      const deps = { ...pkg.dependencies, ...pkg.devDependencies }
      assert.equal(
        deps['@micdrop/openai'],
        `^${MICDROP_VERSIONS['@micdrop/openai']}`
      )
      for (const [name, range] of Object.entries(deps)) {
        assert.notEqual(range, '*', `${name} has no range`)
      }

      assert.ok(existsSync(path.join(targetDir, template.aiFile)))
      assert.ok(existsSync(path.join(targetDir, '.gitignore')))
      assert.ok(!existsSync(path.join(targetDir, '_gitignore')))
      assert.ok(!existsSync(path.join(targetDir, 'telephony')))
      const env = await readFile(
        path.join(targetDir, template.envDir, '.env.example'),
        'utf8'
      )
      assert.match(env, /OPENAI_API_KEY=/)
      assert.ok(existsSync(path.join(targetDir, template.envDir, '.env')))

      const readme = await readFile(path.join(targetDir, 'README.md'), 'utf8')
      assert.match(readme, new RegExp(`^# my-${template.id}$`, 'm'))
      assert.doesNotMatch(readme, /\{\{\s*[a-zA-Z:]+\s*\}\}/)
      assert.match(readme, /pnpm /)
    })
  }

  it('writes the module of the telephony provider picked', async () => {
    const targetDir = path.join(root, 'phone-telnyx')
    await generate({
      targetDir,
      name: 'phone-telnyx',
      template: 'phone',
      ai: PRESETS.openai,
      telephony: 'telnyx',
      packageManager: 'npm',
    })
    const telephony = await readFile(
      path.join(targetDir, 'src/telephony.ts'),
      'utf8'
    )
    assert.match(telephony, /TelnyxTransport/)
    const env = await readFile(path.join(targetDir, '.env.example'), 'utf8')
    assert.match(env, /TELNYX_API_KEY=/)
  })

  it('refuses a folder that holds files', async () => {
    const targetDir = path.join(root, 'node')
    await assert.rejects(
      generate({
        targetDir,
        name: 'node',
        template: 'node',
        ai: PRESETS.openai,
        packageManager: 'npm',
      }),
      /not empty/
    )
  })
})

describe('helpers', () => {
  it('turns a folder into a package name', () => {
    assert.equal(toPackageName('/tmp/My Voice App'), 'my-voice-app')
    assert.equal(toPackageName('.hidden'), 'hidden')
  })

  it('leaves unknown tokens, such as JSX, untouched', () => {
    assert.equal(
      replaceTokens('{{name}} {{ name }} {{ style }} {{other}}', {
        name: 'a',
      }),
      'a a {{ style }} {{other}}'
    )
  })

  it('finds the package manager that ran the command', () => {
    assert.equal(detectPackageManager('pnpm/10.0.0 npm/? node/v24'), 'pnpm')
    assert.equal(detectPackageManager(''), 'npm')
    assert.equal(runCommand('npm', 'dev'), 'npm run dev')
    assert.equal(runCommand('bun', 'dev'), 'bun dev')
  })
})
