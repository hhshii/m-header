<script module lang="ts">
  import type { RuleList, HeaderGroup, Row } from '@/lib/types';
  import * as model from '@/lib/types';
  import * as editor from './editor-utils';

  export type Preset = 'requestMethods' | 'resourceTypes' | 'autoOffAt';
  const titles = {
    requestHeaders: 'Request headers', responseHeaders: 'Response headers', requestCookies: 'Cookies',
    cspDirectives: 'Content Security Policy', shortcuts: 'Cookie headers', filters: 'URL filters',
    domainFilters: 'Domain filters', browserFilters: 'Browser scopes', requestMethods: 'Request methods',
    autoOffAt: 'Auto off', redirects: 'URL redirects', resourceTypes: 'Resource types',
  };
  type Section = keyof typeof titles;
  type Item = Row & Partial<model.RequestHeaderEntry & model.UrlFilter & model.DomainFilter & model.UrlRedirect & model.BrowserScopeFilter> & { attributes?: string };
  export type SectionMenu = { title: string; slug: string; sort?: () => void; clear: () => void };
  const shortcuts = { requestHeaders: 'Cookie', responseHeaders: 'Set-Cookie' } as const;
  const modes = ['contains', 'regex'], domTargets = ['request', 'tab'], inclusions = ['include', 'exclude'], cookieTargets = ['request', 'response'], cookieOps = ['append', 'set'];

  export const visibleSections = (g: HeaderGroup) => (Object.keys(titles) as Section[]).filter(k =>
    k === 'shortcuts' ? g.requestHeaders.some(h => editor.isNamedHeader(h, 'Cookie')) || g.responseHeaders.some(h => editor.isNamedHeader(h, 'Set-Cookie')) :
    k === 'requestCookies' ? g.requestCookies?.length || g.responseCookies?.length :
    k === 'resourceTypes' ? editor.isResourceFilterVisible(g.resourceTypes) :
    k === 'autoOffAt' ? g.autoOffAt : g[k]?.length);
</script>
<script lang="ts">
  import Select from '@/components/ui/Select.svelte';
  import { isRequestHeaderAppendSupported } from '@/lib/dnr';
  import { isRegexFilterTarget } from '@/lib/regex-filters';
  import { getCurrentHostRegex } from '@/lib/browser-scope';
  import { CONTROL_CHARS, toErrorMessage } from '@/lib/utils';
  import type { EditorSession } from './editor-session.svelte';

  let { kind, session, add, menu }: { kind: Section; session: EditorSession; add: (key: RuleList) => void; menu: (e: MouseEvent | KeyboardEvent, t: SectionMenu) => void } = $props();
  const group = $derived(session.activeGroup), title = $derived(titles[kind]), slug = $derived(title.toLowerCase().replaceAll(' ', '-')), shortcut = $derived(kind === 'shortcuts');
  const keys = $derived<RuleList[]>(kind === 'shortcuts' ? ['requestHeaders', 'responseHeaders'] : kind === 'requestCookies' ? ['requestCookies', 'responseCookies'] : kind === 'autoOffAt' || kind === 'requestMethods' || kind === 'resourceTypes' ? [] : [kind]);
  const items = (k: RuleList): Item[] => group[k] ?? [], cookieName = (k: RuleList) => shortcuts[k as keyof typeof shortcuts];
  const matching = (k: RuleList, i: Item) => editor.isNamedHeader(i as model.RequestHeaderEntry, cookieName(k));
  const rows = (k: RuleList) => !shortcut ? items(k) : [items(k).find(i => matching(k, i)) ?? ({ id: '', enabled: false, name: cookieName(k), operation: 'set' } as Item)];
  const messages = $derived(session.issues.messages), expired = $derived((group.autoOffAt ?? 0) <= session.clockNow);
  const count = $derived.by(() => {
    if (kind === 'autoOffAt') return { enabled: !expired, badge: expired ? 'expired' : 'scheduled', issues: 0 };
    const choices = kind === 'resourceTypes' || kind === 'requestMethods' ? group[kind] : undefined;
    if (choices) return { enabled: !!choices.length, badge: choices.length + ' active', issues: Number(kind === 'resourceTypes' && messages.has(group.id)) };
    let enabled = 0, issues = 0; const hasErr = messages.size > 0;
    for (const k of keys) for (const item of items(k)) { if (shortcut && !matching(k, item)) continue; if (item.enabled) enabled++; if (hasErr && messages.has(item.id)) issues++; }
    return { enabled: !!enabled, badge: kind === 'filters' ? (enabled ? 'limited' : 'all requests') : shortcut ? 'shortcut' : (enabled - issues) + ' active', issues };
  });

  const patch = (data: Partial<HeaderGroup>, edit?: string) => session.updateActive(c => ({ ...c, ...data }), edit);
  const timer = (m: number) => session.updateActive(c => editor.setProfileTimer(c, m ? Date.now() + m * 60000 : undefined));
  function changeSection(action: boolean | 'sort' | 'clear') {
    if (kind === 'autoOffAt') return timer(action === true ? 30 : 0);
    if (kind === 'requestMethods') return patch({ requestMethods: action === true ? ['get'] : [] });
    if (kind === 'resourceTypes') return patch({ resourceTypes: action === false ? [] : [...model.RESOURCE_TYPES] });
    const updates: Partial<HeaderGroup> = {};
    for (const k of keys) {
      const keep = (item: Item) => shortcut && !matching(k, item), list = items(k);
      Object.assign(updates, { [k]: action === 'clear' ? list.filter(keep) : action === 'sort' && k.endsWith('Headers') ? editor.sortHeaders(list as model.RequestHeaderEntry[]) : action === 'sort' ? editor.sortBy(list, r => r.name ?? r.pattern ?? r.label ?? r.domain ?? r.targetUrl ?? '') : list.map(r => (keep(r) ? r : { ...r, enabled: action })) });
    }
    patch(updates);
  }
  const openMenu = (e: MouseEvent | KeyboardEvent) => menu(e, { title, slug, sort: keys.length && !shortcut ? () => changeSection('sort') : undefined, clear: () => { changeSection('clear'); session.showUndoNotice('Cleared ' + title); } });
  function modify(key: RuleList, row: Item, change?: Partial<Item>, field?: string) {
    const edit = field && `${key}:${row.id || row.name}:${field}`;
    if (!change) return patch({ [key]: items(key).filter(i => i.id !== row.id) });
    if (shortcut) return patch({ [key]: editor.upsertNamedHeader(group[key as keyof typeof shortcuts], cookieName(key), change) }, edit);
    if (key === 'requestHeaders' && change.name !== undefined && row.operation === 'append' && !isRequestHeaderAppendSupported(change.name)) change.operation = 'set';
    const next = items(key).slice(), idx = next.findIndex(i => i.id === row.id);
    if (idx >= 0) next[idx] = { ...next[idx], ...change };
    patch({ [key]: next }, edit);
  }
  const moveCookie = (row: Item, target: string) => { const [from, to]: [RuleList, RuleList] = target === 'request' ? ['responseCookies', 'requestCookies'] : ['requestCookies', 'responseCookies']; patch({ [from]: items(from).filter(i => i.id !== row.id), [to]: [...items(to), row] }); };
  async function replaceHost(row: Item) {
    const orig = group.id;
    try {
      const pattern = await getCurrentHostRegex();
      if (orig !== group.id || !group.filters.some(f => f.id === row.id)) return;
      if (!pattern) throw new Error('Current tab does not have an HTTP(S) hostname.');
      session.actionError = ''; modify('filters', row, { pattern, matchType: 'regex' });
    } catch (error) { if (orig === group.id) session.actionError = toErrorMessage(error); }
  }
  const rowLabel = (r: Item) => r.name?.trim() || r.pattern || r.domain || r.targetUrl || r.label || title;
  const isInvalid = (err: string | undefined, prop: keyof Item, r: Item) => !err ? false : prop === 'pattern' || prop === 'domain' ? true : (() => { const bad = /name|append/.test(err) ? 'name' : /source/i.test(err) ? 'sourcePattern' : 'value'; return prop === 'attributes' ? bad === 'value' && CONTROL_CHARS.test(r.attributes ?? '') : bad === prop || (prop === 'targetUrl' && bad === 'value'); })();
</script>

<section class="overflow-hidden">
  <div class="flex min-h-[42px] items-center gap-2 border-b border-border bg-card px-2.5 py-1.5">
    <input type="checkbox" aria-label={'Enable ' + title} checked={count.enabled} onchange={e => changeSection(e.currentTarget.checked)} />
    <h2 class="min-w-0 flex-1 text-[13px] font-semibold">{title}</h2>
    <span class="badge" data-danger={!!count.issues}>{count.issues ? editor.pluralize(count.issues, 'issue') : count.badge}</span>
    {#if keys.length}<button class="size-[26px] text-primary" title={'Add ' + title} aria-label={'Add ' + title} data-testid={'add-' + slug} onclick={() => (shortcut ? modify('requestHeaders', rows('requestHeaders')[0], { enabled: true }) : add(keys[0]))}><i class="icon-[lucide--plus]" aria-hidden="true"></i></button>{/if}
    <button class="size-[26px]" title={title + ' options'} aria-label={title + ' options'} data-testid={'section-menu-' + slug} aria-controls="actions" aria-haspopup="menu" onclick={openMenu} onkeydown={openMenu}><i class="icon-[lucide--ellipsis]" aria-hidden="true"></i></button>
  </div>
  {#if kind === 'autoOffAt'}
    <div data-preset={kind} class="flex items-center gap-1.5 p-2.5 text-[12px]"><span class="mr-auto">{expired ? 'Expired' : editor.pluralize(Math.ceil((group.autoOffAt! - session.clockNow) / 60000), 'minute') + ' remaining'}</span>{#each [15, 30, 60, 0] as m}<button class="secondary" onclick={() => timer(m)}>{m ? m + 'm' : 'Off'}</button>{/each}</div>
  {:else if kind === 'requestMethods' || kind === 'resourceTypes'}
    {const resources = $derived(kind === 'resourceTypes')}
    {const choices = $derived(resources ? model.RESOURCE_TYPES : model.REQUEST_METHODS)}
    <div data-preset={kind} data-row-id={resources ? group.id : undefined} class="grid grid-cols-[repeat(auto-fill,minmax(124px,1fr))] gap-2 p-2.5 text-[12px]">{#each choices as value}<label class="flex cursor-pointer items-center gap-2"><input type="checkbox" checked={(group[kind] as string[] | undefined)?.includes(value)} onchange={e => patch({ [kind]: editor.toggleOrdered<string>(choices, group[kind] ?? [], value, e.currentTarget.checked) })} />{resources ? model.resourceTypeLabel(value as model.ResourceType) : value.toUpperCase()}</label>{/each}{#if count.issues}<p class="col-span-full text-destructive" role="alert">{messages.get(group.id)}</p>{/if}</div>
  {:else}
    {#if kind === 'redirects' && !group.filters.some(f => f.enabled && f.pattern.trim()) && !group.redirects.some(r => r.sourcePattern?.trim())}<p class="px-2.5 py-2 text-[12px] text-warning">Add a URL filter or source pattern before this redirect can run.</p>{/if}
    {#each keys as key (key)}
      {#each rows(key) as row (shortcut ? key : row.id)}
        {const error = $derived(shortcut ? undefined : messages.get(row.id))}
        {#snippet field(prop: keyof Item, name: string, placeholder = name, disabled = false)}<input class="min-w-0 flex-1 font-mono @max-[431px]:basis-full" spellcheck="false" aria-label={name} aria-describedby={error ? 'row-error-' + row.id : undefined} aria-invalid={isInvalid(error, prop, row)} value={String(row[prop] ?? '')} {placeholder} {disabled} oninput={e => modify(key, row, { [prop]: e.currentTarget.value }, prop)} />{/snippet}
        <div class={['rule-row', error && 'bg-destructive/5']} data-row-id={row.id || undefined}>
          <input type="checkbox" checked={row.enabled} aria-label={'Enable ' + rowLabel(row)} onchange={e => modify(key, row, { enabled: e.currentTarget.checked })} />
          <div class={['flex min-w-0 flex-wrap items-center gap-1.5', !row.enabled && 'opacity-50']}>
            {#if key === 'requestHeaders' || key === 'responseHeaders'}
              {#if shortcut}<span class="w-24 font-mono">{row.name}</span>{:else}<input class="min-w-0 flex-1 font-mono @max-[431px]:basis-full" spellcheck="false" aria-label="Header name" placeholder="Header name" aria-describedby={error ? 'row-error-' + row.id : undefined} aria-invalid={!!error && /name|append/.test(error)} value={row.name ?? ''} oninput={e => modify(key, row, { name: e.currentTarget.value }, 'name')} />{/if}
              <select aria-label={shortcut ? row.name + ' operation' : 'Header operation'} value={row.operation} class="shrink-0 @max-[431px]:grow" onchange={e => modify(key, row, { operation: e.currentTarget.value as model.HeaderOperation })}><option value="set">set</option><option value="append" disabled={key === 'requestHeaders' && !isRequestHeaderAppendSupported(row.name!)}>append</option><option value="remove">remove</option></select>
              <input class="min-w-0 flex-1 font-mono @max-[431px]:basis-full" spellcheck="false" aria-label={shortcut ? row.name + ' value' : 'Header value'} placeholder={row.operation === 'remove' ? 'No value needed' : 'Value'} disabled={row.operation === 'remove'} aria-describedby={error ? 'row-error-' + row.id : undefined} aria-invalid={!!error && !/name|append/.test(error)} value={row.value ?? ''} oninput={e => modify(key, row, { value: e.currentTarget.value }, 'value')} />
            {:else if key === 'filters'}<Select label="URL match mode" value={row.matchType ?? 'contains'} choices={modes} change={v => modify(key, row, { matchType: v as model.FilterMatchType })} />{@render field('pattern', 'URL filter', 'example.com/api')}<button class="size-[26px]" aria-label="Use current tab host regex" onclick={() => replaceHost(row)}><i class="icon-[lucide--globe]" aria-hidden="true"></i></button>
            {:else if key === 'redirects'}<Select label="Redirect source mode" choices={modes} value={row.sourceType ?? (isRegexFilterTarget(row.sourcePattern ?? '') ? 'regex' : 'contains')} change={v => modify(key, row, { sourceType: v as model.FilterMatchType })} />{@render field('sourcePattern', 'Redirect source pattern', 'Source pattern (optional)')}{@render field('targetUrl', 'Redirect target URL', 'https://example.com/new-path')}
            {:else if key === 'domainFilters'}<Select label="Domain target" value={row.target!} choices={domTargets} change={v => modify(key, row, { target: v as model.DomainFilter['target'] })} /><Select label="Domain inclusion" value={row.excluded ? 'exclude' : 'include'} choices={inclusions} change={v => modify(key, row, { excluded: v === 'exclude' })} />{@render field('domain', 'Domain', 'api.example.com')}
            {:else if key === 'browserFilters'}<span class="badge">{row.type}</span><span class="min-w-0 flex-1 truncate" title={row.label}>{row.label}</span>
            {:else if key === 'cspDirectives'}{@render field('name', 'CSP directive', 'default-src')}{@render field('value', 'CSP value', "'self' https:")}
            {:else}<Select label="Cookie target" value={key === 'requestCookies' ? 'request' : 'response'} choices={cookieTargets} change={v => moveCookie(row, v)} /><Select label="Cookie operation" value={row.operation!} choices={cookieOps} change={v => modify(key, row, { operation: v as model.CookieEntry['operation'] })} />{@render field('name', 'Cookie name')}{@render field('value', 'Cookie value', 'Value')}{/if}
          </div>
          <button class="size-[26px] text-destructive hover:bg-destructive/15" disabled={!row.id} aria-label={'Delete ' + rowLabel(row) + (shortcut ? ' header' : '')} onclick={() => modify(key, row)}><i class="icon-[lucide--trash-2]" aria-hidden="true"></i></button>
          {#if key === 'responseCookies'}<div class="col-start-2 flex">{@render field('attributes', 'Cookie attributes', 'Attributes (e.g. Path=/; Secure)')}</div>{/if}
          {#if !shortcut && key.endsWith('Headers') && row.operation !== 'remove' && (!row.value?.trim() || row.allowEmptyValue)}<label class="col-[2/-1] flex w-fit cursor-pointer items-center gap-2 text-secondary-foreground"><input type="checkbox" checked={!!row.allowEmptyValue} aria-label={'Allow empty value for ' + rowLabel(row)} onchange={e => modify(key, row, { allowEmptyValue: e.currentTarget.checked })} /> Allow empty value</label>{/if}
          {#if error}<p id={'row-error-' + row.id} class="col-[2/-1] text-destructive" role="alert">{error}</p>{/if}
        </div>
      {/each}
    {/each}
  {/if}
</section>
