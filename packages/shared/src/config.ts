import type { Rng } from './rng'

/** Product name, kept in one place. */
export const APP_NAME = 'DEN'

/** Characters used for private lobby codes. Excludes 0/O and 1/I/L. */
export const LOBBY_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

/** Length of a private lobby code. */
export const LOBBY_CODE_LENGTH = 6

/** Minimum username length after trimming. */
export const MIN_USERNAME_LENGTH = 3

/** Maximum username length after trimming. */
export const MAX_USERNAME_LENGTH = 16

/** Allowed username characters (letters, digits, underscore, space, dot, hyphen). */
export const USERNAME_PATTERN = /^[A-Za-z0-9_ .-]+$/

/** Accuracy worse than this (metres) is flagged and never used to eliminate. */
export const MAX_ACCURACY_M = 50

/**
 * Slurs and strong profanity rejected in usernames. Matched as substrings of the
 * leetspeak-normalised name, so "f4gg0t" is caught. Deliberately short.
 */
export const BLOCKED_NAME_TERMS: readonly string[] = [
  'asshole',
  'beaner',
  'bitch',
  'chink',
  'coon',
  'cunt',
  'faggot',
  'fagot',
  'fuck',
  'kike',
  'nigga',
  'nigger',
  'raghead',
  'retard',
  'shit',
  'slut',
  'tranny',
  'wetback',
  'whore',
]

const LEET_REPLACEMENTS: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '9': 'g',
  '@': 'a',
  '$': 's',
  '!': 'i',
}

/**
 * Lowercases a name, maps common leetspeak characters and drops separators so
 * padded variants ("f.u.c.k") match the same blocklist entries.
 */
export function normalizeForBlocklist(name: string): string {
  let out = ''
  for (const ch of name.toLowerCase()) {
    if (ch === '_' || ch === ' ' || ch === '.' || ch === '-') continue
    out += LEET_REPLACEMENTS[ch] ?? ch
  }
  return out
}

/** True when the name uses only allowed characters and contains no blocked term. */
export function containsBlockedTerm(name: string): boolean {
  const normalized = normalizeForBlocklist(name)
  return BLOCKED_NAME_TERMS.some((term) => normalized.includes(term))
}

/**
 * Validates a display name: 3-16 characters after trimming, restricted character
 * set, no blocked terms. Whitespace around the name is ignored.
 */
export function isValidUsername(name: string): boolean {
  const trimmed = name.trim()
  if (trimmed.length < MIN_USERNAME_LENGTH || trimmed.length > MAX_USERNAME_LENGTH) return false
  if (!USERNAME_PATTERN.test(trimmed)) return false
  return !containsBlockedTerm(trimmed)
}

/** Generates a private lobby code using the supplied seeded RNG. */
export function generateLobbyCode(rng: Rng): string {
  let code = ''
  for (let i = 0; i < LOBBY_CODE_LENGTH; i++) {
    code += LOBBY_CODE_ALPHABET.charAt(rng.int(0, LOBBY_CODE_ALPHABET.length))
  }
  return code
}
