type PgError = { code?: unknown; constraint?: unknown; cause?: unknown };

/** Drizzle wraps driver errors, so walk the cause chain to find the Postgres one. */
export function findPgError(error: unknown): { code: string; constraint: string | null } | null {
  let current = error as PgError | undefined;
  for (let depth = 0; current && depth < 5; depth += 1) {
    if (typeof current.code === 'string') {
      const constraint = typeof current.constraint === 'string' ? current.constraint : null;
      return { code: current.code, constraint };
    }
    current = current.cause as PgError | undefined;
  }
  return null;
}

export function violatedConstraint(error: unknown): string | null {
  const found = findPgError(error);
  return found?.code === '23505' ? found.constraint : null;
}
