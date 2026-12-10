import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { loadEnv } from './env';

describe('loadEnv', () => {
  it('treats blank values as unset, so .env.example works as-is', () => {
    const example = readFileSync(new URL('../../../.env.example', import.meta.url), 'utf8');
    const vars = Object.fromEntries(
      example
        .split('\n')
        .filter((l) => /^[A-Z_]+=/.test(l))
        .map((l) => {
          const i = l.indexOf('=');
          return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, '')];
        }),
    );
    const env = loadEnv(vars);
    expect(env.DISCORD_WEBHOOK_URL).toBeUndefined();
    expect(env.ERROR_WEBHOOK_URL).toBeUndefined();
    expect(env.PORT).toBe(3000);
  });

  it('still rejects a malformed URL', () => {
    expect(() => loadEnv({ DISCORD_WEBHOOK_URL: 'not a url' })).toThrow();
  });
});
