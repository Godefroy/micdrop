import { createHash, randomUUID } from 'crypto'
import { unzipSync } from 'fflate'
import { existsSync } from 'fs'
import { mkdir, rename, rm, writeFile } from 'fs/promises'
import { homedir } from 'os'
import { dirname, join } from 'path'

/**
 * The NeuTTS runtime: its native library, the word lists it reads the text
 * with, and the stock voices.
 *
 * Neuphonic builds it for its Python package. The wheel of this platform is
 * downloaded from PyPI on first use, at a pinned version whose hash is
 * checked, and the files of the runtime are taken out of it. Python itself is
 * never needed.
 */

const VERSION = '2.1.0'
const PYPI = 'https://files.pythonhosted.org/packages'

interface Wheel {
  url: string
  sha256: string
  library: string
}

const WHEELS: Record<string, Wheel> = {
  'darwin-arm64': {
    url: `${PYPI}/e6/22/67c2cf8aa8804a9f613148eb25e2c89fae3fc2065f83087689a903ace57d/neutts-2.1.0-py3-none-macosx_11_0_arm64.whl`,
    sha256: 'db99aa1ba974dfe898a57bd8793dee80a1e4dd4c4c0a1d87296bb3bff03327ff',
    library: 'libneutts.dylib',
  },
  'linux-arm64': {
    url: `${PYPI}/20/52/051937cdf2b04d633c2668b68dcae0b8671f74417abc3f3158bc4fbd684e/neutts-2.1.0-py3-none-manylinux_2_27_aarch64.manylinux_2_28_aarch64.whl`,
    sha256: '2628246d7e900b8dcb6099f0dd5560b0a44ec24378bcfa710afae41e68a9be7b',
    library: 'libneutts.so',
  },
  'linux-x64': {
    url: `${PYPI}/d1/7d/2f4a2952399d52e008c78410a01d211873915c32c1d964f83cb9039b8361/neutts-2.1.0-py3-none-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl`,
    sha256: 'b12d06c9fa102ebe5b3802e87ce83573ff602e8aaad4ccd25e235c052cf9866f',
    library: 'libneutts.so',
  },
  'win32-x64': {
    url: `${PYPI}/b0/f1/0ab5be564a0d8c7bbaa2badea09201f3aa1eeefbc9b6f007061de644f3c9/neutts-2.1.0-py3-none-win_amd64.whl`,
    sha256: 'e4e5e45ad552a8fb56e870f89a181015cdc96ec1129daa2c2b536b0533f28d5c',
    library: 'neutts.dll',
  },
}

export interface Runtime {
  library: string
  dataDir: string
  voicesDir: string
}

/** Where the runtime and the cloned voices are kept. */
export function getCacheDir(): string {
  return join(
    process.env.XDG_CACHE_HOME || join(homedir(), '.cache'),
    'micdrop',
    'neutts'
  )
}

/** The wheel of a platform, or an error naming the ones there are. */
export function findWheel(
  platform: string = process.platform,
  arch: string = process.arch
): Wheel {
  const wheel = WHEELS[`${platform}-${arch}`]
  if (!wheel) {
    throw new Error(
      `NeuTTS has no runtime for ${platform}-${arch}, ` +
        `only for ${Object.keys(WHEELS).join(', ')}`
    )
  }
  return wheel
}

/** The files of a runtime folder, laid out as the Python package is. */
function runtimeFiles(dir: string, library: string): Runtime {
  return {
    library: join(dir, library),
    dataDir: join(dir, 'neutts-data'),
    voicesDir: join(dir, 'voices'),
  }
}

/** Takes the files of the runtime out of the wheel, licenses included. */
export function extractRuntime(
  wheel: Uint8Array,
  library: string
): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = {}
  const entries = unzipSync(wheel, {
    filter: ({ name }) =>
      !name.endsWith('/') &&
      (name === `neutts/${library}` ||
        /^neutts\/(neutts-data|voices)\//.test(name) ||
        /^neutts-[^/]+\.dist-info\/licenses\//.test(name)),
  })
  for (const [name, content] of Object.entries(entries)) {
    files[name.replace(/^(neutts|neutts-[^/]+\.dist-info)\//, '')] = content
  }
  if (!files[library]) throw new Error(`NeuTTS runtime without ${library}`)
  return files
}

// Shared by every instance, so two calls do not download it at once
let downloading: Promise<Runtime> | undefined

/**
 * The runtime of this platform, downloaded on first use.
 *
 * `runtimeDir` names a folder holding it already, for a machine without
 * access to PyPI.
 */
export function loadRuntime(runtimeDir?: string): Promise<Runtime> {
  if (runtimeDir) return Promise.resolve().then(() => checkRuntime(runtimeDir))
  downloading ??= downloadRuntime().catch((error) => {
    // The next sentence tries again
    downloading = undefined
    throw error
  })
  return downloading
}

function checkRuntime(dir: string): Runtime {
  const runtime = runtimeFiles(dir, findWheel().library)
  const missing = Object.values(runtime).filter((path) => !existsSync(path))
  if (missing.length) {
    throw new Error(`NeuTTS runtime files missing: ${missing.join(', ')}`)
  }
  return runtime
}

async function downloadRuntime(): Promise<Runtime> {
  const wheel = findWheel()
  // The library is linked against glibc, which Alpine does not have
  if (process.platform === 'linux' && !hasGlibc()) {
    throw new Error(
      'NeuTTS needs glibc 2.28 or later, which Alpine Linux does not have: ' +
        'use a Debian based image such as node:24-slim'
    )
  }

  const dir = join(
    getCacheDir(),
    `runtime-${VERSION}-${process.platform}-${process.arch}`
  )
  const runtime = runtimeFiles(dir, wheel.library)
  // The folder is put in place whole, so it holds either everything or nothing
  if (existsSync(dir)) return runtime

  const response = await fetch(wheel.url)
  if (!response.ok) {
    throw new Error(
      `Cannot download the NeuTTS runtime from PyPI: HTTP ${response.status}`
    )
  }
  const content = new Uint8Array(await response.arrayBuffer())
  const sha256 = createHash('sha256').update(content).digest('hex')
  if (sha256 !== wheel.sha256) {
    throw new Error(`NeuTTS runtime with an unexpected hash: ${sha256}`)
  }

  const temporary = `${dir}.${randomUUID()}`
  try {
    const files = extractRuntime(content, wheel.library)
    for (const [name, data] of Object.entries(files)) {
      const path = join(temporary, name)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, data)
    }
    await rename(temporary, dir).catch((error) => {
      // Another process was faster
      if (!existsSync(dir)) throw error
    })
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
  return runtime
}

function hasGlibc(): boolean {
  const report = process.report?.getReport() as
    { header?: { glibcVersionRuntime?: string } } | undefined
  return Boolean(report?.header?.glibcVersionRuntime)
}
