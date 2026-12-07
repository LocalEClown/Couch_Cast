export interface LoggedErrorEntry {
  timestamp: string;
  operation: string;
  message: string;
  context?: Record<string, unknown>;
}

/**
 * Normalizes any thrown value into a safe, human-readable error message.
 */
export function normalizeErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message || error.name;
  }
  if (typeof error === 'string') {
    return error;
  }
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

/**
 * Logs structured diagnostics for failed operations without exposing secrets.
 */
export function logOperationError(
  operation: string,
  error: unknown,
  context?: Record<string, unknown>
): LoggedErrorEntry {
  const entry: LoggedErrorEntry = {
    timestamp: new Date().toISOString(),
    operation,
    message: normalizeErrorMessage(error),
    ...(context ? { context } : {}),
  };

  console.error(`[CouchCast:${operation}] ${entry.message}`, {
    timestamp: entry.timestamp,
    ...(context ? { context } : {}),
    ...(error instanceof Error && error.stack ? { stack: error.stack } : {}),
  });

  return entry;
}

/**
 * Runs a synchronous operation inside try/catch, logs any error, and returns a fallback.
 */
export function runWithErrorHandling<T>(
  operation: string,
  fn: () => T,
  fallback: T,
  context?: Record<string, unknown>
): T {
  try {
    return fn();
  } catch (error: unknown) {
    logOperationError(operation, error, context);
    return fallback;
  }
}
