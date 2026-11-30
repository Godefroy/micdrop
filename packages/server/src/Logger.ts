// The logger is shared with the client, through @micdrop/core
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
} from '@micdrop/core'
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
} from '@micdrop/core'
