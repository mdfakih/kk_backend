import { findPgError } from './db-errors.js';

export type ErrorLog = { requestId: string; method: string; route: string; code: string };

/** Only the error code or class name: messages and stacks can carry query parameters (patient data). */
export function errorCode(error: unknown): string {
  return findPgError(error)?.code ?? (error instanceof Error ? error.name : 'UnknownError');
}

/** Who did what in the staff desk, by id only. Never pass names, phone numbers, emails or search terms. */
export type EventLog = { requestId: string; staffId?: string; method?: string; path?: string; status?: number };

export function logEvent(event: 'staff-write' | 'login-failed', entry: EventLog): void {
  console.info(JSON.stringify({ level: 'info', event, ...entry }));
}

export function logError(entry: ErrorLog): void {
  console.error(JSON.stringify({ level: 'error', ...entry }));
}
