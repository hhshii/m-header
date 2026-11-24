import { describe, expect, it } from 'vitest';
import { hostToUrlRegex } from './current-host';

describe('hostToUrlRegex', () => {
  it('builds a Chrome DNR regex for the current host and subdomains', () => {
    expect(hostToUrlRegex('docs.example.com')).toBe(
      '^https?://(?:[^/]+\\.)?docs\\.example\\.com(?::[0-9]+)?(?:/|$)',
    );
  });

  it('normalizes empty and dotted hosts', () => {
    expect(hostToUrlRegex(' .Example.COM. ')).toBe(
      '^https?://(?:[^/]+\\.)?example\\.com(?::[0-9]+)?(?:/|$)',
    );
    expect(hostToUrlRegex('')).toBe('');
  });
});
