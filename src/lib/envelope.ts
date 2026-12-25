import type { AppError } from './errors.js';

export type Meta = { total: number; page: number; limit: number };

export function success<T>(data: T, meta?: Meta) {
  return { success: true as const, data, error: null, ...(meta ? { meta } : {}) };
}

export function failure(error: AppError) {
  const { code, message, fields } = error;
  return {
    success: false as const,
    data: null,
    error: { code, message, ...(fields ? { fields } : {}) },
  };
}
