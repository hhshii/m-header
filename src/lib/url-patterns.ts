import { CONTROL_CHARS } from './utils';

// Keep the editor preview and the RE2 equivalent of Chrome's URL filter in sync.
export function splitUrlFilter(pattern: string) {
  const prefix = pattern.startsWith('||')
    ? '^[a-z][a-z0-9+.-]*://(?:[^/?#:]+?\\.)??'
    : pattern.startsWith('|')
      ? '^'
      : '';
  const suffix = pattern.endsWith('|') ? '$' : '';
  const parts = pattern
    .replace(/^\|\|?|\|$/g, '')
    .split('*')
    .map((part) =>
      part.replace(/[.*+?${}()|[\]\\]/g, '\\$&').replace(/\^/g, '(?:[^a-z0-9_.%-]|$)'),
    );
  return { prefix, parts, suffix };
}

export function isValidRedirectTarget(value: string): boolean {
  // Chrome expands captures before parsing the URL, including in the host or port.
  const preview = value
    .trim()
    .replace(/\\[0-9]/g, (match, offset: number, url: string) =>
      url[offset - 1] === ':' ? '1' : 'example',
    );
  return (
    !CONTROL_CHARS.test(value) &&
    !preview.includes('\\') &&
    /^https?:\/\/[^/?#\s]/i.test(preview) &&
    URL.canParse(preview)
  );
}
