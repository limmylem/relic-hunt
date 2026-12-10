/**
 * Minimal profanity list for chat masking. Deliberately short; extend it or
 * swap in a maintained list before a public launch. Matching is whole-word,
 * case-insensitive, and tolerant of simple letter repeats.
 */
export const BLOCKED_WORDS: readonly string[] = [
  'fuck',
  'shit',
  'cunt',
  'bitch',
  'asshole',
  'bastard',
  'dick',
  'piss',
  'slut',
  'whore',
  'faggot',
  'nigger',
  'retard',
];
