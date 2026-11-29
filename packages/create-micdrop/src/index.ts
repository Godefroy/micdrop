import * as p from '@clack/prompts'
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { parseArgs, styleText } from 'node:util'
import { generate, toPackageName } from './generate'
import {
  detectPackageManager,
  install,
  PACKAGE_MANAGERS,
  PackageManager,
  runCommand,
} from './packageManager'
import {
  AiChoice,
  findProvider,
  KIND_LABELS,
  PRESETS,
  ProviderKind,
  providersOf,
} from './providers'
import {
  findTelephony,
  findTemplate,
  TELEPHONY_PROVIDERS,
  TEMPLATES,
} from './templates'
import { version } from '../package.json'

const HELP = `Usage: npm create micdrop@latest [directory] [options]

Creates a voice AI app with Micdrop. Asks for whatever the options leave out.

Options:
  -t, --template <id>   ${TEMPLATES.map((t) => t.id).join(', ')}
      --ai <preset>     ${Object.keys(PRESETS).join(', ')}
      --stt <id>        Speech to text: ${ids('stt')}
      --agent <id>      Agent: ${ids('agent')}
      --tts <id>        Text to speech: ${ids('tts')}
      --realtime <id>   Speech to speech model: ${ids('realtime')}
      --telephony <id>  Phone template: ${TELEPHONY_PROVIDERS.map((t) => t.id).join(', ')}
      --pm <name>       ${PACKAGE_MANAGERS.join(', ')}, the one running this by default
      --install         Installs the dependencies
      --no-install      Leaves the install to you
  -y, --yes             Takes the defaults instead of asking
  -h, --help            Shows this help
  -v, --version         Shows the version

Examples:
  npm create micdrop@latest my-agent
  npm create micdrop@latest my-agent -- --template phone --telephony twilio --ai openai
  pnpm create micdrop my-app --template nextjs --stt gladia --agent mistral --tts elevenlabs
`

function ids(kind: ProviderKind) {
  return providersOf(kind)
    .map((provider) => provider.id)
    .join(', ')
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      template: { type: 'string', short: 't' },
      ai: { type: 'string' },
      stt: { type: 'string' },
      agent: { type: 'string' },
      tts: { type: 'string' },
      realtime: { type: 'string' },
      telephony: { type: 'string' },
      pm: { type: 'string' },
      install: { type: 'boolean' },
      'no-install': { type: 'boolean' },
      yes: { type: 'boolean', short: 'y' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  })

  if (values.help) {
    console.log(HELP)
    return
  }
  if (values.version) {
    console.log(version)
    return
  }

  // Wrong options fail before any question
  if (values.template) findTemplate(values.template)
  if (values.telephony) findTelephony(values.telephony)
  if (values.ai && !PRESETS[values.ai]) {
    throw new Error(
      `Unknown preset "${values.ai}", pick one of: ${Object.keys(PRESETS).join(', ')}`
    )
  }
  if (values.realtime && (values.stt || values.agent || values.tts)) {
    throw new Error(
      '--realtime replaces --stt, --agent and --tts, give one or the others'
    )
  }
  if (values.stt) findProvider('stt', values.stt)
  if (values.agent) findProvider('agent', values.agent)
  if (values.tts) findProvider('tts', values.tts)
  if (values.realtime) findProvider('realtime', values.realtime)
  if (values.pm && !PACKAGE_MANAGERS.includes(values.pm as PackageManager)) {
    throw new Error(`Unknown package manager "${values.pm}"`)
  }

  const yes = Boolean(values.yes) || !process.stdin.isTTY
  p.intro(styleText(['bgMagenta', 'white'], ' 🖐️🎤 create-micdrop '))

  // Folder
  let dir = positionals[0]
  if (!dir) {
    dir = yes
      ? 'micdrop-app'
      : ask(
          await p.text({
            message: 'Where should the project go?',
            placeholder: 'micdrop-app',
            defaultValue: 'micdrop-app',
            validate: (value) =>
              value && isNotEmpty(value)
                ? `${value} already holds files`
                : undefined,
          })
        )
  }
  const targetDir = path.resolve(dir)
  if (isNotEmpty(targetDir)) {
    throw new Error(`${dir} already holds files, pick another folder`)
  }

  // Template
  const templateId =
    values.template ??
    (yes
      ? 'nextjs'
      : ask(
          await p.select({
            message: 'Which template?',
            options: TEMPLATES.map((t) => ({
              value: t.id,
              label: t.label,
              hint: t.hint,
            })),
          })
        ))
  const template = findTemplate(templateId)

  // Telephony provider
  let telephony = values.telephony
  if (template.telephony && !telephony) {
    telephony = yes
      ? 'twilio'
      : ask(
          await p.select({
            message: 'Which telephony provider carries the calls?',
            options: TELEPHONY_PROVIDERS.map((t) => ({
              value: t.id,
              label: t.label,
              hint: t.hint,
            })),
          })
        )
  }

  // AI providers
  const ai = await chooseAi(values, yes)

  // Package manager and install
  const pm = (values.pm as PackageManager) ?? detectPackageManager()
  const shouldInstall = values['no-install']
    ? false
    : values.install
      ? true
      : yes
        ? false
        : ask(
            await p.confirm({
              message: `Install the dependencies with ${pm}?`,
              initialValue: true,
            })
          )

  const spinner = p.spinner()
  spinner.start('Writing the project')
  await generate({
    targetDir,
    name: toPackageName(targetDir),
    template: template.id,
    ai,
    telephony,
    packageManager: pm,
  })
  spinner.stop(
    `Project written in ${path.relative(process.cwd(), targetDir) || '.'}`
  )

  if (shouldInstall) {
    p.log.step(`Installing the dependencies with ${pm}`)
    await install(pm, targetDir)
  }

  const relative = path.relative(process.cwd(), targetDir)
  const envFile = path.join(
    relative,
    template.envDir === '.' ? '' : template.envDir,
    '.env'
  )
  const steps = [
    relative && `cd ${relative}`,
    !shouldInstall && (pm === 'yarn' ? 'yarn' : `${pm} install`),
    `Fill ${envFile}`,
    template.id === 'expo'
      ? `${runCommand(pm, 'ios')}  # or ${runCommand(pm, 'android')}`
      : runCommand(pm, 'dev'),
  ].filter(Boolean)
  p.note(steps.join('\n'), 'Next steps')
  p.outro(`${template.nextStep}. Docs: https://micdrop.dev/docs`)
}

type Values = Record<string, string | boolean | undefined>

async function chooseAi(values: Values, yes: boolean): Promise<AiChoice> {
  const preset = values.ai as string | undefined
  if (values.realtime) {
    return { mode: 'realtime', realtime: values.realtime as string }
  }
  const given = values.stt || values.agent || values.tts
  if (preset && !given) return PRESETS[preset]

  // A preset, then any provider given on its own replaces its part
  const presetChoice = preset ? PRESETS[preset] : undefined
  const base =
    presetChoice?.mode === 'cascade'
      ? presetChoice
      : { stt: 'openai', agent: 'openai', tts: 'openai' }
  if (given || yes) {
    return {
      mode: 'cascade',
      stt: (values.stt as string) ?? base.stt,
      agent: (values.agent as string) ?? base.agent,
      tts: (values.tts as string) ?? base.tts,
    }
  }

  const picked = ask(
    await p.select({
      message: 'Which AI runs the call?',
      options: [
        ...Object.entries(PRESETS).map(([value, preset]) => ({
          value,
          label: preset.label,
          hint: preset.hint,
        })),
        {
          value: 'custom',
          label: 'Pick each provider',
          hint: 'speech to text, LLM and text to speech, or a realtime model',
        },
      ],
    })
  )
  if (picked !== 'custom') return PRESETS[picked]

  const mode = ask(
    await p.select({
      message: 'How does the call run?',
      options: [
        {
          value: 'cascade' as const,
          label: 'Cascade',
          hint: 'speech to text, then an LLM, then text to speech',
        },
        {
          value: 'realtime' as const,
          label: 'Realtime',
          hint: 'one speech to speech model',
        },
      ],
    })
  )
  if (mode === 'realtime') {
    return { mode, realtime: await pickProvider('realtime') }
  }
  return {
    mode,
    stt: await pickProvider('stt'),
    agent: await pickProvider('agent'),
    tts: await pickProvider('tts'),
  }
}

async function pickProvider(kind: ProviderKind): Promise<string> {
  return ask(
    await p.select({
      message: `Which ${KIND_LABELS[kind]}?`,
      options: providersOf(kind).map((provider) => ({
        value: provider.id,
        label: provider.label,
        hint: provider.hint,
      })),
    })
  )
}

/** The answer to a prompt, or the end of the program when it was cancelled */
function ask<T>(answer: T): Exclude<T, symbol> {
  if (p.isCancel(answer)) {
    p.cancel('Cancelled, nothing was written')
    process.exit(0)
  }
  return answer as Exclude<T, symbol>
}

function isNotEmpty(dir: string): boolean {
  return existsSync(dir) && readdirSync(dir).length > 0
}

main().catch((error) => {
  p.cancel(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
