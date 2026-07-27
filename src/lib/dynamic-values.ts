export type DynamicValueContext = {
  now?: number;
  uuid?: () => string;
  random?: () => number;
};

export function resolveDynamicValues(value: string, context: DynamicValueContext = {}): string {
  const now = new Date(context.now ?? Date.now());
  const uuid = context.uuid ?? (() => crypto.randomUUID());
  const random = context.random ?? Math.random;
  const replacements: Record<string, () => string> = {
    uuid,
    timestamp: () => String(Math.floor(now.getTime() / 1000)),
    iso_date: () => now.toISOString(),
    utc_date: () => now.toUTCString(),
    ip_v4: () => Array.from({ length: 4 }, () => Math.floor(random() * 256)).join('.'),
  };

  return value.replace(/\{\{([a-z0-9_]+)\}\}/gi, (token, name: string) => {
    return replacements[name.toLowerCase()]?.() ?? token;
  });
}
