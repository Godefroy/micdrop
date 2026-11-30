// Each platform has its own entry, which loads its ONNX runtime and hands the
// model to `vad: 'silero'`: `@micdrop/silero/web`, `@micdrop/silero/node` or
// `@micdrop/silero/react-native`. The detector itself lives in
// `@micdrop/core`, the same on every platform.
export { DEFAULT_SILERO_MODEL_URL } from './model'
