export async function getCurrentHostRegex(): Promise<string> {
  const host = await getCurrentTabHost();
  return host ? hostToUrlRegex(host) : '';
}

export function hostToUrlRegex(host: string): string {
  const trimmed = host.trim();
  if (!trimmed) return '';

  const bracketedIpv6 = trimmed.startsWith('[') && trimmed.endsWith(']');
  if (bracketedIpv6 || trimmed.includes(':')) {
    const rawIpv6 = bracketedIpv6 ? trimmed.slice(1, -1).trim() : trimmed;
    if (!rawIpv6 || !rawIpv6.includes(':')) return '';
    return `^https?://\\[${escapeRegex(rawIpv6.toLowerCase())}\\](?::[0-9]+)?(?:/|$)`;
  }

  const normalized = trimmed.replace(/^\.+|\.+$/g, '').toLowerCase();
  if (!normalized) return '';

  const escapedHost = normalized.split('.').map(escapeRegex).join('\\.');
  return `^https?://(?:[^/]+\\.)?${escapedHost}(?::[0-9]+)?(?:/|$)`;
}

async function getCurrentTabHost(): Promise<string> {
  if (typeof chrome === 'undefined' || !chrome.tabs?.query) {
    return window.location.hostname;
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url) return '';

  try {
    const url = new URL(tab.url);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.hostname;
  } catch {
    return '';
  }
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
