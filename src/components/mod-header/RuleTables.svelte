<script lang="ts">
  import Clock3Icon from '@lucide/svelte/icons/clock-3';
  import CookieIcon from '@lucide/svelte/icons/cookie';
  import GlobeIcon from '@lucide/svelte/icons/globe';
  import Trash2Icon from '@lucide/svelte/icons/trash-2';
  import type { Snippet } from 'svelte';
  import Badge from '@/components/ui/Badge.svelte';
  import Button from '@/components/ui/Button.svelte';
  import Checkbox from '@/components/ui/Checkbox.svelte';
  import Input from '@/components/ui/Input.svelte';
  import SelectControl from '@/components/ui/Select.svelte';
  import { getCurrentHostRegex } from '@/lib/browser-scope';
  import { isRequestHeaderAppendSupported } from '@/lib/dnr';
  import { isRegexFilterTarget } from '@/lib/regex-filters';
  import {
    REQUEST_METHODS,
    RESOURCE_TYPES,
    requestMethodLabel,
    resourceTypeLabel,
    type CookieEntry,
    type DomainFilter,
    type HeaderGroup,
    type HeaderOperation,
    type UrlFilter,
    type UrlRedirect,
  } from '@/lib/types';
  import { isNamedHeader, patchItem, setProfileTimer, toggleOrdered, toggleResourceType, upsertNamedHeader } from './editor-utils';

  type ListKey =
    | 'requestHeaders' | 'responseHeaders' | 'filters' | 'redirects'
    | 'requestCookies' | 'responseCookies' | 'cspDirectives' | 'domainFilters' | 'browserFilters';

  const toOpts = (v: string[]) => v.map((value) => ({ value, label: value }));
  const OPTS = {
    match: toOpts(['contains', 'regex']),
    target: toOpts(['request', 'response']),
    cookieOp: toOpts(['append', 'set']),
    domTarget: toOpts(['request', 'tab']),
    domIncl: toOpts(['include', 'exclude']),
    headerOp: toOpts(['set', 'append', 'remove']),
  };
  const COOKIE_SHORTCUTS = [
    { name: 'Cookie', key: 'requestHeaders' as const, placeholder: 'session=local; debug=true' },
    { name: 'Set-Cookie', key: 'responseHeaders' as const, placeholder: 'session=local; Path=/; HttpOnly' },
  ];

  let {
    kind, group, issues, now, headerTarget = 'request', onchange, onCurrentHost, onerror,
  }: {
    kind: 'headers' | 'cookies' | 'cookie-shortcuts' | 'csp' | 'filters' | 'redirects' | 'domains' | 'scopes' | 'methods' | 'resources' | 'auto-off';
    group: HeaderGroup;
    issues: Map<string, string>;
    now: number;
    headerTarget?: 'request' | 'response';
    onchange: (group: HeaderGroup, coalesceKey?: string) => void;
    onCurrentHost?: (groupId: string, filterId: string, pattern: string) => void;
    onerror?: (message: string) => void;
  } = $props();

  const patchGroup = (patch: Partial<HeaderGroup>, ck?: string) => onchange({ ...group, ...patch }, ck);
  const errorId = (id: string) => `row-error-${id}`;
  const isNameIssue = (m?: string) => Boolean(m && /(header name|append|cookie name|directive)/i.test(m));
  const isSourceIssue = (m?: string) => Boolean(m && /source/i.test(m));
  const patchList = <K extends ListKey>(key: K, id: string, patch: Partial<NonNullable<HeaderGroup[K]>[number]>, ck?: string) =>
    patchGroup({ [key]: patchItem((group[key] || []) as Array<{ id: string }>, id, patch as Partial<{ id: string }>) } as Partial<HeaderGroup>, ck);
  const removeList = (key: ListKey, id: string) =>
    patchGroup({ [key]: ((group[key] || []) as Array<{ id: string }>).filter((i) => i.id !== id) } as Partial<HeaderGroup>);

  async function useCurrentHost(filter: UrlFilter) {
    const groupId = group.id;
    const apply = onCurrentHost;
    try {
      const pattern = await getCurrentHostRegex();
      if (!pattern) return onerror?.('Current tab does not have an HTTP(S) hostname.');
      onerror?.('');
      apply?.(groupId, filter.id, pattern);
    } catch (e) {
      onerror?.(e instanceof Error ? e.message : String(e));
    }
  }

  function autoOffLabel(at: number | undefined, cur: number): string {
    if (!at || at <= cur) return 'Expired';
    const m = Math.max(1, Math.ceil((at - cur) / 60_000));
    return `${m} ${m === 1 ? 'minute' : 'minutes'} remaining`;
  }
</script>

{#snippet textInput(cls: string, label: string, value: string, placeholder: string, oninput: (v: string) => void, opts: { invalid?: boolean; errId?: string; disabled?: boolean } = {})}
  <Input
    class={`field-control font-mono text-[12px] ${cls}`}
    aria-label={label}
    aria-invalid={opts.invalid ? 'true' : undefined}
    aria-describedby={opts.errId}
    {placeholder}
    spellcheck="false"
    {value}
    disabled={opts.disabled}
    oninput={(e) => oninput(e.currentTarget.value)}
  />
{/snippet}

{#snippet ruleRow(rowClass: string, id: string | undefined, enabled: boolean, rowLabel: string, rowError: string | undefined, onToggle: (v: boolean) => void, onDelete: () => void, fields: Snippet, opts: { deleteDisabled?: boolean; extra?: Snippet; deleteLabel?: string } = {})}
  <div class={`rule-row ${rowClass}`} class:has-error={Boolean(rowError)} class:is-disabled={!enabled} aria-disabled={!enabled ? 'true' : undefined} data-row-id={id}>
    <Checkbox ariaLabel={`Enable ${rowLabel}`} checked={enabled} onchange={onToggle} />
    {@render fields()}
    <Button kind="dangerGhost" icon class="row-delete" ariaLabel={opts.deleteLabel ?? `Delete ${rowLabel}`} disabled={opts.deleteDisabled} onclick={onDelete}>
      <Trash2Icon size={15} />
    </Button>
    {@render opts.extra?.()}
    {#if rowError && id}
      <p id={errorId(id)} role="alert" class="col-[2/-1] m-0 text-[12px] leading-[1.35] font-medium text-destructive">{rowError}</p>
    {/if}
  </div>
{/snippet}

{#if kind === 'headers'}
  {@const key = headerTarget === 'request' ? 'requestHeaders' : 'responseHeaders'}
  <div class="flex flex-col">
    {#each group[key] as h, i (h.id)}
      {@const err = issues.get(h.id)}
      {@const errId = err ? errorId(h.id) : undefined}
      {@const label = h.name.trim() || `${headerTarget} header ${i + 1}`}
      {#snippet fields()}
        {@render textInput('name-field', 'Header name', h.name, 'Header name', (name) => patchList(key, h.id, { name, ...(headerTarget === 'request' && h.operation === 'append' && !isRequestHeaderAppendSupported(name) ? { operation: 'set' as const } : {}) }, `header-name:${h.id}`), { invalid: isNameIssue(err), errId })}
        <SelectControl class="field-control op-field" ariaLabel="Header operation" value={h.operation} onchange={(v) => patchList(key, h.id, { operation: v as HeaderOperation })} options={[{ value: 'set', label: 'set' }, { value: 'append', label: 'append', disabled: headerTarget === 'request' && !isRequestHeaderAppendSupported(h.name) }, { value: 'remove', label: 'remove' }]} />
        {@render textInput('value-field', 'Header value', h.value, h.operation === 'remove' ? 'No value needed' : 'Value', (value) => patchList(key, h.id, { value }, `header-value:${h.id}`), { invalid: Boolean(err && !isNameIssue(err)), errId, disabled: h.operation === 'remove' })}
      {/snippet}
      {#snippet extra()}
        {#if h.operation !== 'remove' && (!h.value.trim() || Boolean(h.allowEmptyValue))}
          <label class="col-[2/-1] inline-flex w-fit cursor-pointer items-center gap-[6px] pt-[2px] text-[12px] text-secondary-foreground">
            <Checkbox ariaLabel={`Allow empty value for ${label}`} checked={Boolean(h.allowEmptyValue)} onchange={(allowEmptyValue) => patchList(key, h.id, { allowEmptyValue })} />
            <span>Allow empty value</span>
          </label>
        {/if}
      {/snippet}
      {@render ruleRow('header-row', h.id, h.enabled, label, err, (enabled) => patchList(key, h.id, { enabled }), () => removeList(key, h.id), fields, { extra })}
    {/each}
  </div>
{:else if kind === 'filters'}
  <div class="flex flex-col">
    {#each group.filters as f, i (f.id)}
      {@const err = issues.get(f.id)}
      {@const errId = err ? errorId(f.id) : undefined}
      {#snippet fields()}
        <SelectControl class="field-control op-field" ariaLabel="URL match mode" value={f.matchType || 'contains'} onchange={(v) => patchList('filters', f.id, { matchType: v as UrlFilter['matchType'] })} options={OPTS.match} />
        {@render textInput('value-field', 'URL filter', f.pattern, 'example.com/api', (pattern) => patchList('filters', f.id, { pattern }, `filter:${f.id}`), { invalid: Boolean(err), errId })}
        <Button kind="ghost" icon class="row-host-action" ariaLabel="Use current tab host regex" onclick={() => void useCurrentHost(f)}><GlobeIcon size={15} /></Button>
      {/snippet}
      {@render ruleRow('filter-row', f.id, f.enabled, f.pattern.trim() || `URL filter ${i + 1}`, err, (enabled) => patchList('filters', f.id, { enabled }), () => removeList('filters', f.id), fields)}
    {/each}
  </div>
{:else if kind === 'redirects'}
  <div class="flex flex-col">
    {#if !group.filters.some((f) => f.enabled && f.pattern.trim()) && !group.redirects.some((r) => r.sourcePattern?.trim())}
      <p class="m-0 border-b border-border bg-[hsl(var(--warning)/0.08)] px-[10px] py-2 text-[12px] text-secondary-foreground">Add a URL filter or source pattern before this redirect can run.</p>
    {/if}
    {#each group.redirects as r, i (r.id)}
      {@const err = issues.get(r.id)}
      {@const errId = err ? errorId(r.id) : undefined}
      {#snippet fields()}
        <SelectControl class="field-control op-field" ariaLabel="Redirect source mode" value={r.sourceType ?? (isRegexFilterTarget(r.sourcePattern || '') ? 'regex' : 'contains')} onchange={(v) => patchList('redirects', r.id, { sourceType: v as UrlRedirect['sourceType'] })} options={OPTS.match} />
        {@render textInput('source-field', 'Redirect source pattern', r.sourcePattern || '', 'Source pattern (optional)', (sourcePattern) => patchList('redirects', r.id, { sourcePattern }, `redirect-src:${r.id}`), { invalid: isSourceIssue(err), errId })}
        {@render textInput('value-field', 'Redirect target URL', r.targetUrl, 'https://example.com/new-path', (targetUrl) => patchList('redirects', r.id, { targetUrl }, `redirect-target:${r.id}`), { invalid: Boolean(err && !isSourceIssue(err)), errId })}
      {/snippet}
      {@render ruleRow('redirect-row', r.id, r.enabled, r.targetUrl.trim() || `redirect ${i + 1}`, err, (enabled) => patchList('redirects', r.id, { enabled }), () => removeList('redirects', r.id), fields)}
    {/each}
  </div>
{:else if kind === 'cookies'}
  <div class="flex flex-col">
    {#each [...(group.requestCookies || []).map((c) => ({ c, target: 'request' as const })), ...(group.responseCookies || []).map((c) => ({ c, target: 'response' as const }))] as row, i (row.c.id)}
      {@const c = row.c}
      {@const key = row.target === 'request' ? 'requestCookies' : 'responseCookies'}
      {@const err = issues.get(c.id)}
      {@const errId = err ? errorId(c.id) : undefined}
      {#snippet fields()}
        <SelectControl class="field-control target-field" ariaLabel="Cookie target" value={row.target} onchange={(v) => { const req = (group.requestCookies || []).filter((x) => x.id !== c.id); const res = (group.responseCookies || []).filter((x) => x.id !== c.id); (v === 'request' ? req : res).push(c); patchGroup({ requestCookies: req, responseCookies: res }); }} options={OPTS.target} />
        <SelectControl class="field-control op-field" ariaLabel="Cookie operation" value={c.operation} onchange={(v) => patchList(key, c.id, { operation: v as CookieEntry['operation'] })} options={OPTS.cookieOp} />
        {@render textInput('name-field', 'Cookie name', c.name, 'Cookie name', (name) => patchList(key, c.id, { name }, `cookie-name:${c.id}`), { invalid: isNameIssue(err), errId })}
        {@render textInput('value-field', 'Cookie value', c.value, 'Value', (value) => patchList(key, c.id, { value }, `cookie-value:${c.id}`), { invalid: Boolean(err && !isNameIssue(err)), errId })}
      {/snippet}
      {#snippet extra()}
        {#if row.target === 'response'}
          {@render textInput('attributes-field', 'Cookie attributes', c.attributes, 'Attributes (e.g. Path=/; HttpOnly; Secure)', (attributes) => patchList('responseCookies', c.id, { attributes }, `cookie-attr:${c.id}`))}
        {/if}
      {/snippet}
      {@render ruleRow('cookie-row', c.id, c.enabled, c.name.trim() || `${row.target} cookie ${i + 1}`, err, (enabled) => patchList(key, c.id, { enabled }), () => removeList(key, c.id), fields, { extra })}
    {/each}
  </div>
{:else if kind === 'cookie-shortcuts'}
  <div class="flex flex-col">
    {#each COOKIE_SHORTCUTS as sc (sc.name)}
      {@const list = group[sc.key]}
      {@const h = list.find((i) => isNamedHeader(i, sc.name))}
      {@const upsert = (p: Partial<HeaderGroup['requestHeaders'][number]>, ck?: string) => patchGroup({ [sc.key]: upsertNamedHeader(list, sc.name, p) }, ck)}
      {#snippet fields()}
        <span class="shortcut-label inline-flex items-center gap-[6px] font-mono text-[12px] font-medium whitespace-nowrap text-foreground"><CookieIcon size={14} /><span>{sc.name}</span></span>
        <SelectControl class="field-control op-field" ariaLabel={`${sc.name} operation`} value={h?.operation || 'set'} onchange={(v) => upsert({ operation: v as HeaderOperation })} options={OPTS.headerOp} />
        {@render textInput('value-field', `${sc.name} value`, h?.value || '', sc.placeholder, (value) => upsert({ value }, `cookie-shortcut:${sc.name}`), { disabled: h?.operation === 'remove' })}
      {/snippet}
      {@render ruleRow('shortcut-row', h?.id, h?.enabled || false, sc.name, undefined, (enabled) => upsert({ enabled }), () => h && removeList(sc.key, h.id), fields, { deleteDisabled: !h, deleteLabel: `Delete ${sc.name} header` })}
    {/each}
  </div>
{:else if kind === 'csp'}
  <div class="flex flex-col">
    {#each group.cspDirectives || [] as d, i (d.id)}
      {@const err = issues.get(d.id)}
      {@const errId = err ? errorId(d.id) : undefined}
      {#snippet fields()}
        {@render textInput('name-field', 'CSP directive', d.name, 'default-src', (name) => patchList('cspDirectives', d.id, { name }, `csp-name:${d.id}`), { invalid: isNameIssue(err), errId })}
        {@render textInput('value-field', 'CSP value', d.value, "'self' https:", (value) => patchList('cspDirectives', d.id, { value }, `csp-value:${d.id}`), { invalid: Boolean(err && !isNameIssue(err)), errId })}
      {/snippet}
      {@render ruleRow('csp-row', d.id, d.enabled, d.name.trim() || `CSP directive ${i + 1}`, err, (enabled) => patchList('cspDirectives', d.id, { enabled }), () => removeList('cspDirectives', d.id), fields)}
    {/each}
  </div>
{:else if kind === 'domains'}
  <div class="flex flex-col">
    {#each group.domainFilters || [] as f, i (f.id)}
      {@const err = issues.get(f.id)}
      {@const errId = err ? errorId(f.id) : undefined}
      {#snippet fields()}
        <SelectControl class="field-control target-field" ariaLabel="Domain target" value={f.target} onchange={(v) => patchList('domainFilters', f.id, { target: v as DomainFilter['target'] })} options={OPTS.domTarget} />
        <SelectControl class="field-control op-field" ariaLabel="Domain inclusion" value={f.excluded ? 'exclude' : 'include'} onchange={(v) => patchList('domainFilters', f.id, { excluded: v === 'exclude' })} options={OPTS.domIncl} />
        {@render textInput('value-field', 'Domain', f.domain, 'api.example.com', (domain) => patchList('domainFilters', f.id, { domain }, `domain:${f.id}`), { invalid: Boolean(err), errId })}
      {/snippet}
      {@render ruleRow('domain-row', f.id, f.enabled, f.domain.trim() || `domain filter ${i + 1}`, err, (enabled) => patchList('domainFilters', f.id, { enabled }), () => removeList('domainFilters', f.id), fields)}
    {/each}
  </div>
{:else if kind === 'scopes'}
  <div class="flex flex-col">
    {#each group.browserFilters || [] as f, i (f.id)}
      {#snippet fields()}
        <Badge>{f.type}</Badge>
        <span class="min-w-0 truncate text-[12px] text-foreground" title={f.label}>{f.label}</span>
      {/snippet}
      {@render ruleRow('scope-row', f.id, f.enabled, f.label || `${f.type} scope ${i + 1}`, undefined, (enabled) => patchList('browserFilters', f.id, { enabled }), () => removeList('browserFilters', f.id), fields)}
    {/each}
  </div>
{:else if kind === 'methods' || kind === 'resources'}
  {@const resourceError = kind === 'resources' ? issues.get(group.id) : undefined}
  <div data-row-id={kind === 'resources' ? group.id : undefined}>
    <div class="grid grid-cols-[repeat(auto-fill,minmax(124px,1fr))] gap-x-3 gap-y-2 p-[10px]">
      {#if kind === 'methods'}
        {#each REQUEST_METHODS as m (m)}
          <label class="inline-flex cursor-pointer items-center gap-[7px] text-[12px] text-foreground">
            <Checkbox checked={(group.requestMethods || []).includes(m)} onchange={(on) => patchGroup({ requestMethods: toggleOrdered(REQUEST_METHODS, group.requestMethods || [], m, on) })} />
            <span>{requestMethodLabel(m)}</span>
          </label>
        {/each}
      {:else}
        {#each RESOURCE_TYPES as rt (rt)}
          <label class="inline-flex cursor-pointer items-center gap-[7px] text-[12px] text-foreground">
            <Checkbox checked={group.resourceTypes.includes(rt)} onchange={(on) => patchGroup({ resourceTypes: toggleResourceType(group.resourceTypes, rt, on) })} />
            <span>{resourceTypeLabel(rt)}</span>
          </label>
        {/each}
      {/if}
    </div>
    {#if resourceError}
      <p id={errorId(group.id)} role="alert" class="m-0 px-[10px] pb-[10px] text-[12px] leading-[1.35] font-medium text-destructive">{resourceError}</p>
    {/if}
  </div>
{:else if kind === 'auto-off'}
  <div class="flex flex-wrap items-center gap-2 p-[10px] text-[12px] text-secondary-foreground">
    <Clock3Icon size={16} />
    <span class="mr-auto font-medium text-foreground tabular-nums">{autoOffLabel(group.autoOffAt, now)}</span>
    <div class="inline-flex items-center gap-[6px]">
      {#each [15, 30, 60] as m (m)}
        <Button kind="secondary" size="sm" onclick={() => onchange(setProfileTimer(group, Date.now() + m * 60_000))}>{m}m</Button>
      {/each}
      <Button kind="ghost" size="sm" onclick={() => onchange(setProfileTimer(group, undefined))}>Off</Button>
    </div>
  </div>
{/if}
