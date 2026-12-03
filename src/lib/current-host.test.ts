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

  it('handles IPv6 literals without prepending subdomain matching', () => {
    const loopbackRegex = hostToUrlRegex('[::1]');
    expect(loopbackRegex).toBe('^https?://\\[::1\\](?::[0-9]+)?(?:/|$)');
    expect(hostToUrlRegex('::1')).toBe(loopbackRegex);
    expect(new RegExp(loopbackRegex).test('http://[::1]:3000/api')).toBe(true);
    expect(new RegExp(loopbackRegex).test('https://[::1]')).toBe(true);
    expect(new RegExp(loopbackRegex).test('http://[::12]/')).toBe(false);

    expect(hostToUrlRegex('[2001:DB8::1]')).toBe('^https?://\\[2001:db8::1\\](?::[0-9]+)?(?:/|$)');
    expect(hostToUrlRegex('[]')).toBe('');
  });
});
