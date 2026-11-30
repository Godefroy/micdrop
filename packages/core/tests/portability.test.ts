import { buildSync } from 'esbuild'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

// The main entry runs in the browser, React Native, Node and Workers alike.
// A runtime of one platform, onnxruntime for instance, goes in a package of
// its own, such as `@micdrop/silero`.
const MAX_BYTES = 50_000
const ALLOWED_PACKAGES = ['eventemitter3']

describe('main entry', () => {
  const result = buildSync({
    entryPoints: [new URL('../src/index.ts', import.meta.url).pathname],
    bundle: true,
    platform: 'browser',
    format: 'esm',
    minify: true,
    write: false,
    metafile: true,
    logLevel: 'silent',
  })

  it('bundles for the browser without any Node module', () => {
    assert.deepEqual(result.errors, [])
  })

  it('depends on no other package than the allowed ones', () => {
    const packages = new Set(
      Object.keys(result.metafile.inputs)
        // The last node_modules of a path holds the package, pnpm or not
        .map((path) => path.split('node_modules/').slice(1).pop())
        .filter((path) => path !== undefined)
        .map((path) =>
          path
            .split('/')
            .slice(0, path.startsWith('@') ? 2 : 1)
            .join('/')
        )
    )
    assert.deepEqual([...packages].sort(), ALLOWED_PACKAGES)
  })

  it(`stays under ${MAX_BYTES / 1000} kB once minified`, () => {
    const size = result.outputFiles[0].contents.length
    assert.ok(size < MAX_BYTES, `${size} bytes`)
  })
})
