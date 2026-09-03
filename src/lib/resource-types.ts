import type { ResourceType } from './types';

export const RESOURCE_TYPES: ResourceType[] = [
  'main_frame',
  'sub_frame',
  'stylesheet',
  'script',
  'image',
  'font',
  'object',
  'xmlhttprequest',
  'ping',
  'csp_report',
  'media',
  'websocket',
  'webtransport',
  'webbundle',
  'other',
];

export const DEFAULT_RESOURCE_TYPES = RESOURCE_TYPES;

const RESOURCE_TYPE_LABELS: Record<ResourceType, string> = {
  main_frame: 'Main frame',
  sub_frame: 'Sub frame',
  stylesheet: 'Stylesheet',
  script: 'Script',
  image: 'Image',
  font: 'Font',
  object: 'Object',
  xmlhttprequest: 'XHR',
  ping: 'Ping',
  csp_report: 'CSP report',
  media: 'Media',
  websocket: 'WebSocket',
  webtransport: 'WebTransport',
  webbundle: 'WebBundle',
  other: 'Other',
};

export function normalizeResourceTypes(value: unknown): ResourceType[] {
  if (!Array.isArray(value)) return [...DEFAULT_RESOURCE_TYPES];

  const allowed = new Set<ResourceType>(RESOURCE_TYPES);
  const normalized = value.filter((item): item is ResourceType => allowed.has(item));

  return uniqueResourceTypes(normalized);
}

export function resourceTypeLabel(resourceType: ResourceType): string {
  return RESOURCE_TYPE_LABELS[resourceType];
}

function uniqueResourceTypes(resourceTypes: ResourceType[]): ResourceType[] {
  const selected = new Set(resourceTypes);
  return RESOURCE_TYPES.filter((resourceType) => selected.has(resourceType));
}
