import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PackageManager, runCommand } from './packageManager'
import {
  AiChoice,
  providerDependencies,
  renderAiFile,
  renderEnvVars,
  resolveProviders,
} from './providers'
import { findTemplate, Template } from './templates'
import { micdropRange } from './versions'

export interface GenerateOptions {
  /** Folder to create, absolute */
  targetDir: string
  /** Name of the package, written in package.json */
  name: string
  template: string
  ai: AiChoice
  /** Telephony provider, for the phone template */
  telephony?: string
  packageManager: PackageManager
  /**
   * Replaces the range of the Micdrop packages, such as a `link:` to the
   * packages of the repository in the tests
   */
  micdropVersion?: (name: string) => string
}

/** Where the templates are, next to `dist` or `src` */
export function templatesDir(): string {
  return path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    'templates'
  )
}

// Files npm leaves out of a package, renamed in the templates
const RENAMED: Record<string, string> = {
  _gitignore: '.gitignore',
}

// Folders of a template that are not copied as they are
const SKIPPED = new Set(['telephony', '_env.example'])

const TEXT_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.json',
  '.md',
  '.html',
  '.css',
  '.example',
  '',
])

/** Writes a new project, and returns what the README asks to run */
export async function generate(options: GenerateOptions): Promise<Template> {
  const template = findTemplate(options.template)
  if (template.telephony && !options.telephony) {
    throw new Error(`The ${template.id} template needs a telephony provider`)
  }
  const sourceDir = path.join(templatesDir(), template.id)
  const { targetDir } = options

  if (existsSync(targetDir) && (await readdir(targetDir)).length > 0) {
    throw new Error(`${targetDir} is not empty`)
  }
  await mkdir(targetDir, { recursive: true })

  const tokens = buildTokens(options, template)
  await copyDir(sourceDir, targetDir, tokens, true)

  // The telephony provider brings its own module, setup notes and variables
  let telephonyEnv = ''
  if (template.telephony && options.telephony) {
    const variantDir = path.join(sourceDir, 'telephony', options.telephony)
    if (!existsSync(variantDir)) {
      throw new Error(`No telephony variant ${options.telephony}`)
    }
    await writeFile(
      path.join(targetDir, 'src/telephony.ts'),
      await readFile(path.join(variantDir, 'telephony.ts'), 'utf8')
    )
    telephonyEnv = (
      await readFile(path.join(variantDir, 'env.example'), 'utf8')
    ).trim()
    const setup = (
      await readFile(path.join(variantDir, 'setup.md'), 'utf8')
    ).trim()
    const readmePath = path.join(targetDir, 'README.md')
    const readme = await readFile(readmePath, 'utf8')
    await writeFile(readmePath, readme.replace('{{telephonySetup}}', setup))
  }

  // The providers of the call
  await mkdir(path.dirname(path.join(targetDir, template.aiFile)), {
    recursive: true,
  })
  await writeFile(
    path.join(targetDir, template.aiFile),
    renderAiFile(options.ai)
  )

  // .env.example, and a .env to fill, which git ignores
  const baseEnvPath = path.join(sourceDir, '_env.example')
  const baseEnv = existsSync(baseEnvPath)
    ? (await readFile(baseEnvPath, 'utf8')).trim()
    : ''
  const env =
    [baseEnv, telephonyEnv, renderEnvVars(options.ai)]
      .filter(Boolean)
      .join('\n\n') + '\n'
  await mkdir(path.join(targetDir, template.envDir), { recursive: true })
  await writeFile(path.join(targetDir, template.envDir, '.env.example'), env)
  await writeFile(path.join(targetDir, template.envDir, '.env'), env)

  await writePackageJson(options, template)
  return template
}

function buildTokens(
  options: GenerateOptions,
  template: Template
): Record<string, string> {
  const pm = options.packageManager
  const providers = resolveProviders(options.ai)
    .map((provider) => `- [${provider.label}](${provider.docs})`)
    .join('\n')
  return {
    name: options.name,
    // For the iOS bundle identifier and the Android package
    bundleName: options.name.replace(/[^a-z0-9]/g, '') || 'micdropapp',
    install: pm === 'yarn' ? 'yarn' : `${pm} install`,
    'run:dev': runCommand(pm, 'dev'),
    'run:build': runCommand(pm, 'build'),
    'run:start': runCommand(pm, 'start'),
    'run:ios': runCommand(pm, 'ios'),
    'run:android': runCommand(pm, 'android'),
    'run:typecheck': runCommand(pm, 'typecheck'),
    providers,
    envDir: template.envDir === '.' ? '' : `${template.envDir}/`,
  }
}

async function copyDir(
  from: string,
  to: string,
  tokens: Record<string, string>,
  isRoot: boolean
) {
  await mkdir(to, { recursive: true })
  for (const entry of await readdir(from, { withFileTypes: true })) {
    if (isRoot && SKIPPED.has(entry.name)) continue
    if (entry.name === 'node_modules') continue
    const source = path.join(from, entry.name)
    const target = path.join(to, RENAMED[entry.name] ?? entry.name)
    if (entry.isDirectory()) {
      await copyDir(source, target, tokens, false)
    } else if (TEXT_EXTENSIONS.has(path.extname(entry.name))) {
      const content = await readFile(source, 'utf8')
      await writeFile(target, replaceTokens(content, tokens))
    } else {
      await copyFile(source, target)
    }
  }
}

/**
 * Replaces `{{token}}`, or `{{ token }}` as Prettier writes it in JSX, and
 * leaves the other double braces, such as a JSX style object, untouched
 */
export function replaceTokens(
  content: string,
  tokens: Record<string, string>
): string {
  return content.replace(/\{\{\s*([a-zA-Z:]+)\s*\}\}/g, (match, key: string) =>
    key in tokens ? tokens[key] : match
  )
}

async function writePackageJson(options: GenerateOptions, template: Template) {
  const file = path.join(options.targetDir, 'package.json')
  const pkg = JSON.parse(await readFile(file, 'utf8'))
  pkg.name = options.name

  const field = template.dependencyField
  pkg[field] = { ...pkg[field], ...providerDependencies(options.ai) }

  const version = options.micdropVersion ?? micdropRange
  for (const key of ['dependencies', 'devDependencies'] as const) {
    if (!pkg[key]) continue
    const sorted: Record<string, string> = {}
    for (const name of Object.keys(pkg[key]).sort()) {
      sorted[name] = name.startsWith('@micdrop/')
        ? version(name)
        : pkg[key][name]
    }
    pkg[key] = sorted
  }
  await writeFile(file, JSON.stringify(pkg, null, 2) + '\n')
}

/** A valid npm package name from a folder name */
export function toPackageName(dir: string): string {
  return (
    path
      .basename(path.resolve(dir))
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '-')
      .replace(/^[._]/, '')
      .replace(/[^a-z0-9-~]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'micdrop-app'
  )
}
