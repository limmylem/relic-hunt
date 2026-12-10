import { BLOCKED_WORDS } from '@relic/shared';

const patterns = BLOCKED_WORDS.map(
  (w) =>
    new RegExp(
      `\\b${w
        .split('')
        .map((c) => `${c}+`)
        .join('')}(s|es|ed|ing|er)?\\b`,
      'gi',
    ),
);

/** Mask blocked words with asterisks. */
export function maskProfanity(text: string): string {
  return patterns.reduce((t, re) => t.replace(re, (m) => '*'.repeat(m.length)), text);
}
