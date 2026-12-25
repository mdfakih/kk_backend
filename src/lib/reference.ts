import { randomInt } from 'node:crypto';

/** No 0 O 1 I L, so a reference can be read out over the phone. */
export const REFERENCE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export function createReference(): string {
  const chars = Array.from({ length: 6 }, () => REFERENCE_ALPHABET[randomInt(REFERENCE_ALPHABET.length)]);
  return `KK-${chars.join('')}`;
}
