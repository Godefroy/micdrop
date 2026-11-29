// Generates every template into a temporary folder and typechecks it.
//
// By default the projects run on the packages of this repository, linked in
// place of an install, and only their server is typechecked: build the
// repository first (`pnpm build` at its root). Nothing is downloaded and no
// AI provider is called.
//
// With --install, each project installs its dependencies from npm, as a user
// would, and runs its own typecheck, client included, then its build when it
// has one. It needs the network, still calls no AI provider, and checks the
// published packages rather than the ones of this repository.
//
//   pnpm test:templates                      # every template, linked
//   pnpm test:templates --install nextjs     # one template, installed
//   pnpm test:templates --keep               # keeps the projects to look at

import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, realpathSync } from 'node:fs'
import { mkdir, readFile, rm, symlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { generate } from '../src/generate'
import { AiChoice, PRESETS, providersOf } from '../src/providers'
import { TELEPHONY_PROVIDERS, TEMPLATES } from '../src/templates'

const packageDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
)
const repoDir = path.resolve(packageDir, '../..')

interface Case {
  name: string
  template: string
  ai: AiChoice
  telephony?: string
}

/**
 * Each template once, then every provider and every preset in the smallest
 * template
 */
function cases(): Case[] {
  const list: Case[] = []
  for (const template of TEMPLATES) {
    if (template.telephony) {
      for (const telephony of TELEPHONY_PROVIDERS) {
        list.push({
          name: `${template.id}-${telephony.id}`,
          template: template.id,
          ai: PRESETS.openai,
          telephony: telephony.id,
        })
      }
      list.push({
        name: `${template.id}-realtime`,
        template: template.id,
        ai: PRESETS['openai-realtime'],
        telephony: 'twilio',
      })
    } else {
      list.push({
        name: template.id,
        template: template.id,
        ai: PRESETS.openai,
      })
    }
  }
  const base = { stt: 'openai', agent: 'openai', tts: 'openai' }
  for (const kind of ['stt', 'agent', 'tts'] as const) {
    for (const provider of providersOf(kind)) {
      if (provider.id === 'openai') continue
      list.push({
        name: `node-${kind}-${provider.id}`,
        template: 'node',
        ai: { mode: 'cascade', ...base, [kind]: provider.id },
      })
    }
  }
  for (const provider of providersOf('realtime')) {
    list.push({
      name: `node-realtime-${provider.id}`,
      template: 'node',
      ai: { mode: 'realtime', realtime: provider.id },
    })
  }
  // The presets that mix providers no case above puts together
  for (const [id, preset] of Object.entries(PRESETS)) {
    if (preset.mode !== 'cascade' || id === 'openai') continue
    list.push({ name: `node-preset-${id}`, template: 'node', ai: preset })
  }
  return list
}

// Folders of the repository whose node_modules can lend a dependency
// The packages come before the root, whose hoisted copies can be older: a
// project typed against two copies of zod, one for its own tools and one for
// the packages, makes the compiler run out of memory
const lenders = [
  ...['packages', 'examples'].flatMap((group) =>
    readdirSync(path.join(repoDir, group)).map((dir) =>
      path.join(repoDir, group, dir)
    )
  ),
  repoDir,
]

/** Finds a dependency installed somewhere in the repository */
function findInstalled(name: string): string | undefined {
  for (const dir of lenders) {
    const candidate = path.join(dir, 'node_modules', name)
    if (existsSync(candidate)) return realpathSync(candidate)
  }
  return undefined
}

/** Links each dependency of a project to a copy in the repository */
async function linkDependencies(projectDir: string) {
  const pkg = JSON.parse(
    await readFile(path.join(projectDir, 'package.json'), 'utf8')
  )
  const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
  const missing: string[] = []
  for (const name of names) {
    const source = name.startsWith('@micdrop/')
      ? path.join(repoDir, 'packages', name.slice('@micdrop/'.length))
      : findInstalled(name)
    if (!source || !existsSync(source)) {
      missing.push(name)
      continue
    }
    const target = path.join(projectDir, 'node_modules', name)
    await mkdir(path.dirname(target), { recursive: true })
    await symlink(source, target, 'dir')
  }
  return missing
}

function run(command: string, args: string[], cwd: string) {
  execFileSync(command, args, { cwd, stdio: 'inherit' })
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      install: { type: 'boolean' },
      keep: { type: 'boolean' },
    },
  })

  const selected = cases().filter(
    (c) =>
      positionals.length === 0 ||
      positionals.includes(c.name) ||
      positionals.includes(c.template)
  )
  // An install takes minutes, so it runs each template once
  const todo = values.install
    ? selected.filter(
        (c, index) =>
          selected.findIndex((o) => o.template === c.template) === index
      )
    : selected

  const root = mkdtempSync(path.join(os.tmpdir(), 'create-micdrop-'))
  const tsc = path.join(packageDir, 'node_modules/.bin/tsc')
  const failures: string[] = []

  for (const testCase of todo) {
    const projectDir = path.join(root, testCase.name)
    const template = TEMPLATES.find((t) => t.id === testCase.template)!
    console.log(`\n▶ ${testCase.name}`)
    try {
      await generate({
        targetDir: projectDir,
        name: testCase.name,
        template: testCase.template,
        ai: testCase.ai,
        telephony: testCase.telephony,
        packageManager: 'npm',
      })
      if (values.install) {
        run('npm', ['install', '--no-audit', '--no-fund'], projectDir)
        run('npm', ['run', 'typecheck'], projectDir)
        const pkg = JSON.parse(
          await readFile(path.join(projectDir, 'package.json'), 'utf8')
        )
        if (pkg.scripts?.build) run('npm', ['run', 'build'], projectDir)
      } else {
        const missing = await linkDependencies(projectDir)
        if (missing.length) {
          console.log(
            `  not in the repository, left out: ${missing.join(', ')}`
          )
        }
        run(tsc, ['-p', template.serverTsconfig, '--noEmit'], projectDir)
      }
      console.log(`✔ ${testCase.name}`)
    } catch (error) {
      console.log(`✘ ${testCase.name}`)
      failures.push(testCase.name)
    }
  }

  if (values.keep) console.log(`\nProjects kept in ${root}`)
  else await rm(root, { recursive: true, force: true })

  if (failures.length) {
    console.log(`\n${failures.length} failed: ${failures.join(', ')}`)
    process.exit(1)
  }
  console.log(`\nAll ${todo.length} passed`)
}

main()
