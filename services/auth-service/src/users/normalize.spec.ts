import { describe, expect, it } from 'vitest';
import { normalizeEmail, normalizeUsername } from './normalize.js';

describe('normalize', () => {
  it('lowercases and trims emails', () => {
    expect(normalizeEmail('  Asha@Example.COM ')).toBe('asha@example.com');
  });

  it('lowercases and trims usernames', () => {
    expect(normalizeUsername(' Asha_N ')).toBe('asha_n');
  });
});