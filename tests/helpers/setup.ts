import { afterAll, beforeAll, beforeEach } from 'vitest';
import { createHarness, type Harness } from './harness.js';

/** One database per test file, emptied and reseeded before every test. */
export function useHarness(source: Record<string, string> = {}): Harness {
  const holder = {} as Harness;
  beforeAll(async () => void Object.assign(holder, await createHarness(source)));
  beforeEach(() => holder.reset());
  afterAll(() => holder.close());
  return holder;
}
