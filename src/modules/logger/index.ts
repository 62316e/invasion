import type { LogLevel, Logger } from "../../contracts/index.ts";

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export interface LoggerOptions {
  readonly minLevel?: LogLevel;
  readonly sink?: (entry: string, level: LogLevel) => void;
  readonly context?: Record<string, unknown>;
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const minLevel = options.minLevel ?? "info";
  const baseContext = options.context ?? {};
  const sink =
    options.sink ??
    ((entry: string, level: LogLevel) => {
      if (level === "error" || level === "warn") {
        console.error(entry);
      } else {
        console.log(entry);
      }
    });

  const emit = (level: LogLevel, message: string, meta?: Record<string, unknown>): void => {
    if (LEVEL_PRIORITY[level] < LEVEL_PRIORITY[minLevel]) {
      return;
    }
    const payload = {
      ts: new Date().toISOString(),
      level,
      ...baseContext,
      ...meta,
      msg: message,
    };
    sink(JSON.stringify(payload), level);
  };

  return {
    debug(message, meta) {
      emit("debug", message, meta);
    },
    info(message, meta) {
      emit("info", message, meta);
    },
    warn(message, meta) {
      emit("warn", message, meta);
    },
    error(message, meta) {
      emit("error", message, meta);
    },
    child(context) {
      return createLogger({
        minLevel,
        sink,
        context: { ...baseContext, ...context },
      });
    },
  };
}
