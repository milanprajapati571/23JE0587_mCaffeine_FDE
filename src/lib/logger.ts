import crypto from "crypto";

export type LogLevel = "INFO" | "WARN" | "ERROR";

export interface LogContext {
  requestId?: string;
  route?: string;
  userId?: string;
  poId?: string;
  [key: string]: unknown;
}

export function createRequestId(): string {
  return crypto.randomBytes(6).toString("hex");
}

function writeLog(level: LogLevel, message: string, context?: LogContext) {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...context,
  };
  const serialized = JSON.stringify(entry);
  if (level === "ERROR") {
    console.error(serialized);
  } else if (level === "WARN") {
    console.warn(serialized);
  } else {
    console.log(serialized);
  }
}

export const logger = {
  info(message: string, context?: LogContext) {
    writeLog("INFO", message, context);
  },
  warn(message: string, context?: LogContext) {
    writeLog("WARN", message, context);
  },
  error(message: string, error?: unknown, context?: LogContext) {
    const errDetails =
      error instanceof Error
        ? { errorName: error.name, errorMessage: error.message }
        : error !== undefined
          ? { errorMessage: String(error) }
          : {};
    writeLog("ERROR", message, { ...context, ...errDetails });
  },
};
