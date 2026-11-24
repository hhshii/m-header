<script lang="ts">
  import { Input } from '@/components/ui/input/index.js';
  import SelectControl from '@/components/ui/Select.svelte';
  import { Clock3, Cookie, Globe2, Trash2 } from 'lucide-svelte';
  import Button from '@/components/ui/Button.svelte';
  import Checkbox from '@/components/ui/Checkbox.svelte';
  import Badge from '@/components/ui/Badge.svelte';
  import { getCurrentHostRegex } from '@/lib/current-host';
  import { isRequestHeaderAppendSupported } from '@/lib/dnr';
  import { REQUEST_METHODS, requestMethodLabel } from '@/lib/request-methods';
  import { RESOURCE_TYPES, resourceTypeLabel } from '@/lib/resource-types';
  import type {
    CookieEntry,
    CspDirective,
    DomainFilter,
    HeaderGroup,
    HeaderOperation,
    RequestHeaderEntry,
    RequestMethod,
    ResourceType,
    UrlFilter,
    UrlRedirect,
  } from '@/lib/types';
  import { createFilter, isNamedHeader, patchItem, toggleResourceType, upsertNamedHeader } from './editor-utils';

  type Props = {
    kind: 'headers' | 'cookies' | 'cookie-shortcuts' | 'csp' | 'filters' | 'redirects' | 'domains' | 'scopes' | 'methods' | 'resources' | 'auto-off';
    group: HeaderGroup;
    issues: Map<string, string>;
    now: number;
    headerTarget?: 'request' | 'response';
    onchange: (group: HeaderGroup) => void;
    onCurrentHost?: (groupId: string, filterId: string, pattern: string) => void;
    onerror?: (message: string) => void;
  };

  let {
    kind,
    group,
    issues,
    now,
    headerTarget = 'request',
    onchange,
    onCurrentHost,
    onerror,
  }: Props = $props();

  function patchGroup(patch: Partial<HeaderGroup>) {
    onchange({ ...group, ...patch });
  }

  function issue(id: string): string | undefined {
    return issues.get(id);
  }

  function updateHeaders(items: RequestHeaderEntry[]) {
    patchGroup(headerTarget === 'request' ? { requestHeaders: items } : { responseHeaders: items });
  }

  async function useCurrentHost(filter: UrlFilter) {
    try {
      const pattern = await getCurrentHostRegex();
      if (!pattern) {
        onerror?.('Current tab does not have an HTTP(S) hostname.');
        return;
      }
      onerror?.('');
      onCurrentHost?.(group.id, filter.id, pattern);
    } catch (error) {
      onerror?.(error instanceof Error ? error.message : String(error));
    }
  }

  function autoOffLabel(autoOffAt: number | undefined, currentNow: number): string {
    if (!autoOffAt || autoOffAt <= currentNow) return 'Expired';
    const minutes = Math.max(1, Math.ceil((autoOffAt - currentNow) / 60_000));
    return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} remaining`;
  }
</script>

{#if kind === 'headers'}
  {@const headers = headerTarget === 'request' ? group.requestHeaders : group.responseHeaders}
  <div class="rule-table">
    {#each headers as header (header.id)}
      <div class="rule-row header-row" class:has-error={issue(header.id)}>
        <Checkbox ariaLabel="Enable header" checked={header.enabled} onchange={(enabled) => updateHeaders(patchItem(headers, header.id, { enabled }))} />
        <Input class="field-control name-field" aria-label="Header name" placeholder="Header name" value={header.name} oninput={(event) => updateHeaders(patchItem(headers, header.id, { name: event.currentTarget.value, ...(headerTarget === 'request' && header.operation === 'append' && !isRequestHeaderAppendSupported(event.currentTarget.value) ? { operation: 'set' as const } : {}) }))} />
        <SelectControl class="field-control op-field" ariaLabel="Header operation" value={header.operation} onchange={(value) => updateHeaders(patchItem(headers, header.id, { operation: value as HeaderOperation }))} options={[{ value: 'set', label: 'set' }, { value: 'append', label: 'append', disabled: headerTarget === 'request' && !isRequestHeaderAppendSupported(header.name) }, { value: 'remove', label: 'remove' }]} />
        <Input class="field-control value-field" aria-label="Header value" aria-invalid={issue(header.id) ? 'true' : undefined} placeholder={header.operation === 'remove' ? 'No value needed' : 'Value'} value={header.value} disabled={header.operation === 'remove'} oninput={(event) => updateHeaders(patchItem(headers, header.id, { value: event.currentTarget.value }))} />
        <Button kind="dangerGhost" icon class="row-delete" ariaLabel="Delete header" onclick={() => updateHeaders(headers.filter((item) => item.id !== header.id))}><Trash2 size={15} /></Button>

        {#if issue(header.id)}<p class="row-error">{issue(header.id)}</p>{/if}
      </div>
    {/each}
  </div>
{:else if kind === 'filters'}
  <div class="rule-table">
    {#each group.filters as filter (filter.id)}
      <div class="rule-row filter-row" class:has-error={issue(filter.id)}>
        <Checkbox ariaLabel="Enable URL filter" checked={filter.enabled} onchange={(enabled) => patchGroup({ filters: patchItem(group.filters, filter.id, { enabled }) })} />
        <SelectControl class="field-control op-field" ariaLabel="URL match mode" value={filter.matchType || 'contains'} onchange={(value) => patchGroup({ filters: patchItem(group.filters, filter.id, { matchType: value as UrlFilter['matchType'] }) })} options={[{ value: 'contains', label: 'contains' }, { value: 'regex', label: 'regex' }]} />
        <Input class="field-control value-field" aria-label="URL filter" aria-invalid={issue(filter.id) ? 'true' : undefined} placeholder="example.com/api" value={filter.pattern} spellcheck="false" oninput={(event) => patchGroup({ filters: patchItem(group.filters, filter.id, { pattern: event.currentTarget.value }) })} />
        <Button kind="ghost" icon class="row-host-action" ariaLabel="Use current host regex" onclick={() => void useCurrentHost(filter)}><Globe2 size={15} /></Button>
        <Button kind="dangerGhost" icon class="row-delete" ariaLabel="Delete URL filter" onclick={() => patchGroup({ filters: group.filters.filter((item) => item.id !== filter.id) })}><Trash2 size={15} /></Button>
        {#if issue(filter.id)}<p class="row-error">{issue(filter.id)}</p>{/if}
      </div>
    {/each}
  </div>
{:else if kind === 'redirects'}
  <div class="rule-table">
    {#if !group.filters.some((filter) => filter.enabled && filter.pattern.trim()) && !group.redirects.some((redirect) => redirect.sourcePattern?.trim())}
      <p class="section-note">Add a URL filter or source pattern before this redirect can run.</p>
    {/if}
    {#each group.redirects as redirect (redirect.id)}
      <div class="rule-row redirect-row" class:has-error={issue(redirect.id)}>
        <Checkbox ariaLabel="Enable redirect" checked={redirect.enabled} onchange={(enabled) => patchGroup({ redirects: patchItem(group.redirects, redirect.id, { enabled }) })} />
        <SelectControl class="field-control op-field" ariaLabel="Redirect source mode" value={redirect.sourceType || 'contains'} onchange={(value) => patchGroup({ redirects: patchItem(group.redirects, redirect.id, { sourceType: value as UrlRedirect['sourceType'] }) })} options={[{ value: 'contains', label: 'contains' }, { value: 'regex', label: 'regex' }]} />
        <Input class="field-control source-field" aria-label="Redirect source pattern" placeholder="Source pattern (optional)" value={redirect.sourcePattern || ''} oninput={(event) => patchGroup({ redirects: patchItem(group.redirects, redirect.id, { sourcePattern: event.currentTarget.value }) })} />
        <Input class="field-control value-field" aria-label="Redirect target URL" aria-invalid={issue(redirect.id) ? 'true' : undefined} placeholder="https://example.com/new-path" value={redirect.targetUrl} oninput={(event) => patchGroup({ redirects: patchItem(group.redirects, redirect.id, { targetUrl: event.currentTarget.value }) })} />
        <Button kind="dangerGhost" icon class="row-delete" ariaLabel="Delete redirect" onclick={() => patchGroup({ redirects: group.redirects.filter((item) => item.id !== redirect.id) })}><Trash2 size={15} /></Button>
        {#if issue(redirect.id)}<p class="row-error">{issue(redirect.id)}</p>{/if}
      </div>
    {/each}
  </div>
{:else if kind === 'cookies'}
  <div class="rule-table">
    {#each [...(group.requestCookies || []).map((cookie) => ({ cookie, target: 'request' as const })), ...(group.responseCookies || []).map((cookie) => ({ cookie, target: 'response' as const }))] as row (row.cookie.id)}
      {@const cookie = row.cookie}
      <div class="rule-row cookie-row" class:has-error={issue(cookie.id)}>
        <Checkbox ariaLabel="Enable cookie" checked={cookie.enabled} onchange={(enabled) => { const key = row.target === 'request' ? 'requestCookies' : 'responseCookies'; patchGroup({ [key]: patchItem(group[key] || [], cookie.id, { enabled }) }); }} />
        <SelectControl class="field-control target-field" ariaLabel="Cookie target" value={row.target} onchange={(value) => { const request = (group.requestCookies || []).filter((item) => item.id !== cookie.id); const response = (group.responseCookies || []).filter((item) => item.id !== cookie.id); if (value === 'request') request.push(cookie); else response.push(cookie); patchGroup({ requestCookies: request, responseCookies: response }); }} options={[{ value: 'request', label: 'request' }, { value: 'response', label: 'response' }]} />
        <SelectControl class="field-control op-field" ariaLabel="Cookie operation" value={cookie.operation} onchange={(value) => { const key = row.target === 'request' ? 'requestCookies' : 'responseCookies'; patchGroup({ [key]: patchItem(group[key] || [], cookie.id, { operation: value as CookieEntry['operation'] }) }); }} options={[{ value: 'append', label: 'append' }, { value: 'set', label: 'set' }]} />
        <Input class="field-control name-field" aria-label="Cookie name" aria-invalid={issue(cookie.id) ? 'true' : undefined} placeholder="Cookie name" value={cookie.name} oninput={(event) => { const key = row.target === 'request' ? 'requestCookies' : 'responseCookies'; patchGroup({ [key]: patchItem(group[key] || [], cookie.id, { name: event.currentTarget.value }) }); }} />
        <Input class="field-control value-field" aria-label="Cookie value" placeholder="Value" value={cookie.value} oninput={(event) => { const key = row.target === 'request' ? 'requestCookies' : 'responseCookies'; patchGroup({ [key]: patchItem(group[key] || [], cookie.id, { value: event.currentTarget.value }) }); }} />
        <Button kind="dangerGhost" icon class="row-delete" ariaLabel="Delete cookie" onclick={() => patchGroup({ requestCookies: (group.requestCookies || []).filter((item) => item.id !== cookie.id), responseCookies: (group.responseCookies || []).filter((item) => item.id !== cookie.id) })}><Trash2 size={15} /></Button>
        {#if row.target === 'response'}
          <Input class="field-control attributes-field" aria-label="Cookie attributes" placeholder="Attributes (e.g. Path=/; HttpOnly; Secure)" value={cookie.attributes} oninput={(event) => patchGroup({ responseCookies: patchItem(group.responseCookies || [], cookie.id, { attributes: event.currentTarget.value }) })} />
        {/if}
        {#if issue(cookie.id)}<p class="row-error">{issue(cookie.id)}</p>{/if}
      </div>
    {/each}
  </div>
{:else if kind === 'cookie-shortcuts'}
  <div class="rule-table">
    {#each [{ name: 'Cookie', target: 'request' as const, placeholder: 'session=local; debug=true' }, { name: 'Set-Cookie', target: 'response' as const, placeholder: 'session=local; Path=/; HttpOnly' }] as shortcut}
      {@const list = shortcut.target === 'request' ? group.requestHeaders : group.responseHeaders}
      {@const header = list.find((item) => isNamedHeader(item, shortcut.name))}
      <div class="rule-row shortcut-row">
        <Checkbox ariaLabel={`Enable ${shortcut.name}`} checked={header?.enabled || false} onchange={(enabled) => patchGroup(shortcut.target === 'request' ? { requestHeaders: upsertNamedHeader(list, shortcut.name, { enabled }) } : { responseHeaders: upsertNamedHeader(list, shortcut.name, { enabled }) })} />
        <span class="shortcut-label"><Cookie size={15} />{shortcut.name}</span>
        <SelectControl class="field-control op-field" ariaLabel={`${shortcut.name} operation`} value={header?.operation || 'set'} onchange={(value) => patchGroup(shortcut.target === 'request' ? { requestHeaders: upsertNamedHeader(list, shortcut.name, { operation: value as HeaderOperation }) } : { responseHeaders: upsertNamedHeader(list, shortcut.name, { operation: value as HeaderOperation }) })} options={[{ value: 'set', label: 'set' }, { value: 'append', label: 'append' }, { value: 'remove', label: 'remove' }]} />
        <Input class="field-control value-field" aria-label={`${shortcut.name} value`} placeholder={shortcut.placeholder} value={header?.value || ''} disabled={header?.operation === 'remove'} oninput={(event) => patchGroup(shortcut.target === 'request' ? { requestHeaders: upsertNamedHeader(list, shortcut.name, { value: event.currentTarget.value }) } : { responseHeaders: upsertNamedHeader(list, shortcut.name, { value: event.currentTarget.value }) })} />
        <Button kind="dangerGhost" icon class="row-delete" ariaLabel={`Delete ${shortcut.name}`} disabled={!header} onclick={() => patchGroup(shortcut.target === 'request' ? { requestHeaders: list.filter((item) => !isNamedHeader(item, shortcut.name)) } : { responseHeaders: list.filter((item) => !isNamedHeader(item, shortcut.name)) })}><Trash2 size={15} /></Button>
      </div>
    {/each}
  </div>
{:else if kind === 'csp'}
  <div class="rule-table">
    {#each group.cspDirectives || [] as directive (directive.id)}
      <div class="rule-row csp-row" class:has-error={issue(directive.id)}>
        <Checkbox ariaLabel="Enable CSP directive" checked={directive.enabled} onchange={(enabled) => patchGroup({ cspDirectives: patchItem(group.cspDirectives || [], directive.id, { enabled }) })} />
        <Input class="field-control name-field" aria-label="CSP directive" aria-invalid={issue(directive.id) ? 'true' : undefined} placeholder="default-src" value={directive.name} oninput={(event) => patchGroup({ cspDirectives: patchItem(group.cspDirectives || [], directive.id, { name: event.currentTarget.value }) })} />
        <Input class="field-control value-field" aria-label="CSP value" placeholder="'self' https:" value={directive.value} oninput={(event) => patchGroup({ cspDirectives: patchItem(group.cspDirectives || [], directive.id, { value: event.currentTarget.value }) })} />
        <Button kind="dangerGhost" icon class="row-delete" ariaLabel="Delete CSP directive" onclick={() => patchGroup({ cspDirectives: (group.cspDirectives || []).filter((item) => item.id !== directive.id) })}><Trash2 size={15} /></Button>
        {#if issue(directive.id)}<p class="row-error">{issue(directive.id)}</p>{/if}
      </div>
    {/each}
  </div>
{:else if kind === 'domains'}
  <div class="rule-table">
    {#each group.domainFilters || [] as filter (filter.id)}
      <div class="rule-row domain-row" class:has-error={issue(filter.id)}>
        <Checkbox ariaLabel="Enable domain filter" checked={filter.enabled} onchange={(enabled) => patchGroup({ domainFilters: patchItem(group.domainFilters || [], filter.id, { enabled }) })} />
        <SelectControl class="field-control target-field" ariaLabel="Domain target" value={filter.target} onchange={(value) => patchGroup({ domainFilters: patchItem(group.domainFilters || [], filter.id, { target: value as DomainFilter['target'] }) })} options={[{ value: 'request', label: 'request' }, { value: 'tab', label: 'tab' }]} />
        <SelectControl class="field-control op-field" ariaLabel="Domain inclusion" value={filter.excluded ? 'exclude' : 'include'} onchange={(value) => patchGroup({ domainFilters: patchItem(group.domainFilters || [], filter.id, { excluded: value === 'exclude' }) })} options={[{ value: 'include', label: 'include' }, { value: 'exclude', label: 'exclude' }]} />
        <Input class="field-control value-field" aria-label="Domain" aria-invalid={issue(filter.id) ? 'true' : undefined} placeholder="api.example.com" value={filter.domain} oninput={(event) => patchGroup({ domainFilters: patchItem(group.domainFilters || [], filter.id, { domain: event.currentTarget.value }) })} />
        <Button kind="dangerGhost" icon class="row-delete" ariaLabel="Delete domain filter" onclick={() => patchGroup({ domainFilters: (group.domainFilters || []).filter((item) => item.id !== filter.id) })}><Trash2 size={15} /></Button>
        {#if issue(filter.id)}<p class="row-error">{issue(filter.id)}</p>{/if}
      </div>
    {/each}
  </div>
{:else if kind === 'scopes'}
  <div class="rule-table">
    {#each group.browserFilters || [] as filter (filter.id)}
      <div class="rule-row scope-row"><Checkbox ariaLabel="Enable browser scope" checked={filter.enabled} onchange={(enabled) => patchGroup({ browserFilters: patchItem(group.browserFilters || [], filter.id, { enabled }) })} /><Badge>{filter.type}</Badge><span class="scope-label" title={filter.label}>{filter.label}</span><Button kind="dangerGhost" icon class="row-delete" ariaLabel="Delete browser scope" onclick={() => patchGroup({ browserFilters: (group.browserFilters || []).filter((item) => item.id !== filter.id) })}><Trash2 size={15} /></Button></div>
    {/each}
  </div>
{:else if kind === 'methods'}
  <div class="choice-grid methods-grid">
    {#each REQUEST_METHODS as method}
      <label><Checkbox insideLabel checked={(group.requestMethods || []).includes(method)} onchange={(enabled) => { const selected = new Set(group.requestMethods || []); if (enabled) selected.add(method); else selected.delete(method); patchGroup({ requestMethods: REQUEST_METHODS.filter((item) => selected.has(item)) }); }} /><span>{requestMethodLabel(method)}</span></label>
    {/each}
  </div>
{:else if kind === 'resources'}
  <div class="choice-grid resource-grid">
    {#each RESOURCE_TYPES as resourceType}
      <label><Checkbox insideLabel checked={group.resourceTypes.includes(resourceType)} onchange={(enabled) => patchGroup({ resourceTypes: toggleResourceType(group.resourceTypes, resourceType, enabled) })} /><span>{resourceTypeLabel(resourceType)}</span></label>
    {/each}
  </div>
{:else if kind === 'auto-off'}
  <div class="auto-off-editor"><Clock3 size={16} /><span>{autoOffLabel(group.autoOffAt, now)}</span>{#each [15, 30, 60] as minutes}<Button kind="secondary" onclick={() => patchGroup({ autoOffAt: Date.now() + minutes * 60_000 })}>{minutes}m</Button>{/each}<Button kind="ghost" onclick={() => patchGroup({ autoOffAt: undefined })}>Off</Button></div>
{/if}
