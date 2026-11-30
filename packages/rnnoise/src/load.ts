import { readFile } from 'fs/promises'
import { RnnoiseModule } from './wasm'

export type RnnoiseWasmSource = WebAssembly.Module | ArrayBuffer | Uint8Array

let loading: Promise<RnnoiseModule> | undefined
let loaded: RnnoiseModule | undefined

/** RNNoise, once compiled, for the filters created after that */
export function getLoadedRnnoise(): RnnoiseModule | undefined {
  return loaded
}

/**
 * Compiles RNNoise once for the whole process, and returns it to every call
 * that asks.
 *
 * `RnnoiseFilter` calls it on its own. Awaiting it when the server starts
 * moves the compilation, a few tens of milliseconds, out of the first call,
 * and makes a broken install fail there rather than during a call.
 * @param source - The WebAssembly of RNNoise, for a runtime that cannot read
 *   it from the package. Only the first call reads it.
 */
export function loadRnnoise(
  source?: RnnoiseWasmSource
): Promise<RnnoiseModule> {
  if (loading) return loading
  const current = compile(source).then((module) => {
    loaded = new RnnoiseModule(module)
    return loaded
  })
  loading = current
  // A failed load is tried again by the next call
  current.catch(() => {
    if (loading === current) loading = undefined
  })
  return current
}

async function compile(
  source?: RnnoiseWasmSource
): Promise<WebAssembly.Module> {
  if (source instanceof WebAssembly.Module) return source
  const bytes =
    source ?? (await readFile(new URL('../wasm/rnnoise.wasm', import.meta.url)))
  return WebAssembly.compile(bytes as BufferSource)
}
