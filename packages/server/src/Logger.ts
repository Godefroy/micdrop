// The logger is shared with the client, through @micdrop/vad
export {
  ComponentLogger,
  consoleOutput,
  deprecate,
  resetDeprecations,
  envLevel,
  formatLine,
  getDefaultLogger,
  LOG_LEVELS,
  Logger,
  setDefaultLogger,
  toLogger,
} from '@micdrop/vad'
export type {
  ConsoleOutputOptions,
  ExternalLogger,
  LegacyLogger,
  LogEntry,
  LogFields,
  LoggerOptions,
  LogLevel,
  LogOutput,
  LogSink,
  LogThreshold,
  MicdropLoggerInput,
} from '@micdrop/vad'
