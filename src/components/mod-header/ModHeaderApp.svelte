<script lang="ts">
  import Menu from '@/components/ui/Menu.svelte';
  import { onMount, tick } from 'svelte';
  import * as theme from '@/lib/theme';
  import { isProfileEnabled, type RuleList, type HeaderGroup, type BrowserScopeType } from '@/lib/types';
  import { countEnabledGroupRules } from '@/lib/dnr';
  import { captureCurrentBrowserScope, getCurrentHostRegex } from '@/lib/browser-scope';
  import { createId, toErrorMessage } from '@/lib/utils';
  import type { EditorSession } from './editor-session.svelte';
  import * as edit from './editor-utils';
  import ToolsDialog, { type Action } from './ToolsDialog.svelte';
  import RuleTables, { visibleSections, type SectionMenu, type Preset } from './RuleTables.svelte';

  let { surface, session }: { surface: 'popup' | 'options'; session: EditorSession } = $props();
  const group = $derived(session.activeGroup), activeId = $derived(session.state.activeGroupId), profiles = $derived(session.state.groups);
  const anyEnabled = $derived(profiles.some(p => isProfileEnabled(p, session.clockNow))), enabled = $derived(isProfileEnabled(group, session.clockNow));
  let prevSec: ReturnType<typeof visibleSections> = [];
  const sections = $derived.by(() => { const n = visibleSections(group); return n.length === prevSec.length && n.every((k, i) => k === prevSec[i]) ? prevSec : (prevSec = n); });
  const match = $derived(surface === 'popup' ? session.tabMatch : null), problem = $derived(session.loadError || session.actionError || session.saveError);
  const status = { saving: 'Saving...', error: 'Save failed', pending: 'Unsaved', idle: '', saved: '' };
  const tabLabel = { unavailable: 'No web page', paused: 'Profiles paused', 'no-rules': 'No enabled rules', unmatched: 'No page match' };
  let preference = $state(theme.getCachedThemePreference()), menu: Menu, target = $state.raw<SectionMenu | string | null>(null), workspace = $state<HTMLDivElement>();

  onMount(() => { const stop = theme.watchTheme(v => (preference = v)); return () => { stop(); session.destroy(); }; });
  async function setTheme(value: theme.ThemePreference) {
    preference = value; theme.applyThemePreference(value);
    try { await theme.persistThemePreference(value); } catch (e) {
      if (preference === value) { theme.applyThemePreference((preference = theme.getCachedThemePreference())); session.actionError = 'Could not save theme: ' + toErrorMessage(e); }
    }
  }
  function pulse(e: PointerEvent & { currentTarget: HTMLImageElement }) {
    if (surface !== 'options' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const img = e.currentTarget;
    img.getAnimations().forEach(a => a.cancel());
    img.style.transformOrigin = `${e.offsetX}px ${e.offsetY}px`;
    img.animate([{ scale: '0.9' }, { scale: '1.17', filter: 'brightness(1.25)' }, { scale: '1' }], { duration: 480, easing: 'cubic-bezier(.17,.8,.24,1)' });
  }
  function shortcut(e: KeyboardEvent) {
    if (!e.ctrlKey && !e.metaKey) { if (e.key === 'Tab' || e.key.startsWith('Arrow')) document.documentElement.dataset.inputMode = 'keyboard'; return; }
    if (session.actionPickerMode || session.transferMode !== 'idle' || !session.loaded) return;
    const k = e.key.toLowerCase();
    if (k === 's') { e.preventDefault(); session.flush(); }
    if (k !== 'z' || (e.target instanceof HTMLElement && e.target.matches('input:not([type=checkbox]),textarea,[contenteditable]'))) return;
    e.preventDefault(); if (e.shiftKey) session.redo(); else session.undo();
  }
  const open = (e: MouseEvent | KeyboardEvent, choice: typeof target = null) => {
    if (e instanceof KeyboardEvent && !['ArrowDown', 'ArrowUp', 'ContextMenu', 'F10'].includes(e.key)) return;
    target = choice; void menu.open(e);
  };
  const profileKey = (e: KeyboardEvent, p: HeaderGroup, i: number) => {
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) return open(e, p.id);
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault(); const other = profiles[i + (e.key === 'ArrowUp' ? -1 : 1)]; if (other) session.moveGroup(p.id, other.id);
  };
  const append = (p: HeaderGroup) => session.commit(s => ({ ...s, activeGroupId: p.id, groups: [...s.groups, p] }));
  $effect(() => { if (workspace && activeId) workspace.scrollTop = 0; });
  async function focus(id: string, preset = false) {
    await tick();
    const row = workspace?.querySelector<HTMLElement>(`[${preset ? 'data-preset' : 'data-row-id'}="${CSS.escape(id)}"]`);
    row?.scrollIntoView({ block: 'nearest' });
    (row?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? row?.querySelector<HTMLElement>('input:enabled:not([type=checkbox])') ?? row?.querySelector<HTMLElement>(':enabled'))?.focus();
  }
  function preset(key: Preset) {
    if (key === 'autoOffAt') session.updateActive(g => edit.setProfileTimer(g, Date.now() + 1800000));
    if (key === 'requestMethods' && !group.requestMethods?.length) session.updateActive(g => ({ ...g, requestMethods: ['get'] }));
    if (key === 'resourceTypes' && (!edit.isResourceFilterVisible(group.resourceTypes) || !group.resourceTypes.length)) session.updateActive(g => ({ ...g, resourceTypes: ['main_frame'] }));
    session.actionPickerMode = null; void focus(key, true);
  }
  async function add(key: RuleList, opt?: BrowserScopeType | 'host' | 'exclude') {
    const orig = group.id, picker = session.actionPickerMode, same = () => orig === group.id && picker === session.actionPickerMode;
    session.actionError = '';
    try {
      const defs: Partial<Record<RuleList, Record<string, unknown>>> = {
        domainFilters: { domain: '', target: opt === 'tab' ? 'tab' : 'request', excluded: opt === 'exclude' }, redirects: { sourcePattern: '', sourceType: 'contains', targetUrl: '' },
        cspDirectives: { name: 'default-src', value: "'self'" }, requestCookies: { name: '', value: '', attributes: '', operation: 'append' }, responseCookies: { name: '', value: '', attributes: '', operation: 'set' },
      };
      let fields: Record<string, unknown>;
      if (key === 'browserFilters') fields = await captureCurrentBrowserScope((opt ?? 'tab') as BrowserScopeType);
      else if (key === 'filters') { const p = await getCurrentHostRegex().catch(() => ''); if (!p && opt === 'host') throw new Error('Current tab does not have an HTTP(S) hostname.'); fields = edit.createFilter(p); }
      else fields = defs[key] ?? { name: '', value: '', operation: 'set' };
      if (!same()) return;
      const row = 'id' in fields ? fields : { id: createId('row'), enabled: true, ...fields };
      session.updateActive(g => ({ ...g, [key]: [...(g[key] ?? []), row] })); session.actionPickerMode = null; void focus(String(row.id));
    } catch (e) { if (same()) { session.actionError = toErrorMessage(e); session.actionPickerMode = null; } }
  }
  const actions: Record<'mods' | 'filters', Action[]> = {
    mods: [
      ['Request header', 'Modify headers before a request leaves Chrome', 'Headers', 'icon-[lucide--arrow-up-right]', () => add('requestHeaders')],
      ['Response header', 'Rewrite headers returned by a server', 'Headers', 'icon-[lucide--arrow-down-left]', () => add('responseHeaders')],
      ['Request cookie', 'Append or set a structured Cookie value', 'Cookies', 'icon-[lucide--cookie]', () => add('requestCookies')],
      ['Response cookie', 'Create or replace a Set-Cookie header', 'Cookies', 'icon-[lucide--sliders-horizontal]', () => add('responseCookies')],
      ['Redirect URL', 'Route matching requests to another URL', 'Routing & Security', 'icon-[lucide--route]', () => add('redirects')],
      ['Content-Security-Policy', 'Build and test a CSP response header', 'Routing & Security', 'icon-[lucide--shield-check]', () => add('cspDirectives')],
    ],
    filters: [
      ['URL filter', 'Match request URLs with current host or custom pattern', 'URL & Domain', 'icon-[lucide--funnel]', () => add('filters')],
      ['Current host', 'Start with a regex for the active hostname', 'URL & Domain', 'icon-[lucide--crosshair]', () => add('filters', 'host')],
      ['Request domain', 'Include one request hostname', 'URL & Domain', 'icon-[lucide--globe]', () => add('domainFilters')],
      ['Page domain', 'Filter by the request initiator hostname', 'URL & Domain', 'icon-[lucide--app-window]', () => add('domainFilters', 'tab')],
      ['Excluded domain', 'Deactivate on a request hostname', 'URL & Domain', 'icon-[lucide--ban]', () => add('domainFilters', 'exclude')],
      ['Current tab', 'Restrict rules to the active tab', 'Browser Scope', 'icon-[lucide--layers]', () => add('browserFilters', 'tab')],
      ['Tab group', 'Restrict rules to the active tab group', 'Browser Scope', 'icon-[lucide--folder]', () => add('browserFilters', 'tab-group')],
      ['Browser window', 'Restrict rules to the current window', 'Browser Scope', 'icon-[lucide--monitor]', () => add('browserFilters', 'window')],
      ['HTTP methods', 'Start with GET requests and refine', 'Request Criteria', 'icon-[lucide--braces]', () => preset('requestMethods')],
      ['Resource type', 'Start with main-frame requests only', 'Request Criteria', 'icon-[lucide--file-code]', () => preset('resourceTypes')],
      ['Auto-off timer', 'Deactivate this profile after 30 minutes', 'Automation', 'icon-[lucide--clock-3]', () => preset('autoOffAt')],
    ],
  };
</script>

<svelte:window onkeydown={shortcut} onpointerdown={() => (document.documentElement.dataset.inputMode = 'pointer')} onpagehide={session.flush}/>
<svelte:document onvisibilitychange={() => document.hidden && session.flush()}/>
{#snippet tool(icon: string, label: string, click: (e: MouseEvent) => void, id?: string, disabled = false)}<button class="size-8" aria-label={label} title={label} data-testid={id} {disabled} onclick={click}><i class={icon} aria-hidden="true"></i></button>{/snippet}
{#snippet actionsBar(full: boolean)}<button class="primary" data-testid={full ? undefined : 'open-action-picker'} onclick={() => (session.actionPickerMode = 'mods')}><i class="icon-[lucide--list-plus]" aria-hidden="true"></i>{full ? 'Add modification' : 'Mod'}</button><button class="secondary" onclick={() => (session.actionPickerMode = 'filters')}><i class="icon-[lucide--funnel]" aria-hidden="true"></i>{full ? 'Add filter' : 'Filter'}</button>{/snippet}
{#snippet mi(icon: string, label: string, click: () => void, cls?: string, id?: string, disabled = false)}<button role="menuitem" class={cls} data-testid={id} {disabled} onclick={click}><i class={icon} aria-hidden="true"></i>{label}</button>{/snippet}

<h1 class="sr-only">GHC — Global Header Control</h1>
<div class="app-frame flex w-full overflow-hidden bg-popover max-[480px]:flex-col" inert={!session.loaded && !session.loadError}>
  <nav aria-label="Profiles" class="flex w-[58px] shrink-0 flex-col border-r border-border min-[900px]:w-56 max-[480px]:w-full max-[480px]:flex-row max-[480px]:items-center max-[480px]:border-r-0 max-[480px]:border-b">
    <div class="flex min-h-12 items-center justify-center gap-2 p-2 min-[900px]:justify-start min-[900px]:px-4"><img src="./icon.svg" alt="" width="32" height="32" draggable="false" onpointerup={pulse} class={['size-8 shrink-0 [[data-theme=light]_&]:brightness-75', surface === 'options' && 'cursor-pointer motion-safe:transition-transform motion-safe:hover:scale-110 motion-safe:active:scale-90']} /><strong class="hidden tracking-wide min-[900px]:inline">GHC</strong></div>
    <div class="flex items-center justify-center gap-1.5 min-[481px]:border-b min-[481px]:border-border min-[481px]:pb-2.5 min-[481px]:max-[900px]:flex-col [&_button]:rounded-md [&_button]:border [&_button]:border-input [&_button]:bg-background min-[900px]:px-3 min-[900px]:[&_button]:flex-1">
      {@render tool(anyEnabled ? 'icon-[lucide--pause]' : 'icon-[lucide--play]', anyEnabled ? 'Pause all profiles' : 'Resume all profiles', () => { const n = !anyEnabled; session.commit(s => edit.setAllGroupsEnabled(s, n)); session.showUndoNotice(n ? 'Resumed all profiles' : 'Paused all profiles'); }, 'toggle-all-profiles')}
      {@render tool('icon-[lucide--plus]', 'Add profile', () => append(edit.createGroup(profiles.length + 1)), 'add-profile')}
    </div>
    <ol class="flex min-h-0 min-w-0 flex-1 flex-col gap-1.5 overflow-auto p-2 min-[900px]:p-3 max-[480px]:flex-row">
      {#each profiles as profile, i (profile.id)}
        {const active = $derived(isProfileEnabled(profile, session.clockNow))}
        {const number = $derived(countEnabledGroupRules(profile, session.clockNow))}
        {const errors = $derived(session.issues.totals.get(profile.id) ?? 0)}
        {const label = $derived(`${profile.name}, ${active ? edit.pluralize(number, 'active rule') : 'paused'}`)}
        <li class="min-w-[38px]" ondragover={e => e.preventDefault()} ondrop={e => session.moveGroup(e.dataTransfer?.getData('text/plain') ?? '', profile.id)}><button class={['min-h-9 w-full border text-left hover:border-muted-foreground min-[900px]:justify-start min-[900px]:p-2', profile.id === group.id ? 'border-primary/70 bg-primary/10' : errors ? 'border-destructive' : 'border-border bg-background', !active && 'text-muted-foreground']} aria-label={`${label}, profile ${i + 1} of ${profiles.length}`} title={label} aria-current={profile.id === group.id} draggable="true" ondragstart={e => e.dataTransfer?.setData('text/plain', profile.id)} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" onclick={() => session.selectGroup(profile.id)} onkeydown={e => profileKey(e, profile, i)} oncontextmenu={e => open(e, profile.id)} aria-haspopup="menu"><span class="relative grid size-[26px] shrink-0 place-items-center rounded text-[13px] font-semibold min-[900px]:bg-muted/70">{i + 1}<span class={['absolute top-0.5 right-px size-1.5 rounded-full', errors ? 'bg-destructive' : active ? 'bg-success' : 'bg-muted-foreground/50']}></span></span><span class="hidden min-w-0 flex-col leading-tight min-[900px]:flex"><strong class="truncate text-[13px]">{profile.name}</strong><small class={errors ? 'text-destructive' : 'text-muted-foreground'}>{errors ? edit.pluralize(errors, 'issue') : active ? edit.pluralize(number, 'rule') : 'Paused'}</small></span></button></li>
      {/each}
    </ol>
  </nav>
  <main class="workspace @container flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
    <header class="flex min-h-[54px] shrink-0 items-center gap-2 border-b border-border bg-popover px-[14px] py-[10px] @max-[431px]:flex-wrap">
      <input class="h-[34px] flex-1 border-transparent bg-transparent text-[16px] font-semibold hover:border-border focus:bg-background" aria-label="Profile name" value={group.name} oninput={e => session.updateActive(g => ({ ...g, name: e.currentTarget.value }), 'name:' + group.id)} />
      {#if session.issueList.length}<button class="h-[26px] rounded-full border border-destructive/45 bg-destructive/10 px-2.5 text-[11px] text-destructive @max-[431px]:order-last @max-[431px]:basis-full" title="Jump to first validation issue" data-testid="validation-issue-pill" onclick={() => { const f = session.issueList[0]; session.selectGroup(f.groupId); void focus(f.itemId); }}><i class="icon-[lucide--circle-alert]" aria-hidden="true"></i> Not applied · {edit.pluralize(session.issueList.length, 'issue')}</button>
      {:else if status[session.saveState]}<span class="text-[11px] text-secondary-foreground" role="status">{status[session.saveState]}</span>{/if}
      <button role="switch" aria-checked={enabled} aria-label="Enable profile" title={enabled ? 'Pause this profile' : 'Enable this profile'} class="h-5 w-[34px] justify-start rounded-full border border-input bg-muted p-px aria-checked:justify-end aria-checked:border-primary aria-checked:bg-primary" onclick={() => session.updateActive(g => edit.setProfileEnabled(g, !enabled))}><span class={['size-4 rounded-full', enabled ? 'bg-primary-foreground' : 'bg-secondary-foreground']}></span></button>
      {@render tool('icon-[lucide--undo-2]', 'Undo', session.undo, undefined, !session.history.past.length)}{@render tool('icon-[lucide--redo-2]', 'Redo', session.redo, undefined, !session.history.future.length)}
      {#if surface === 'popup' && typeof chrome !== 'undefined' && chrome.runtime?.openOptionsPage}{@render tool('icon-[lucide--maximize-2]', 'Open full editor', () => void chrome.runtime.openOptionsPage(), 'open-options-page')}{/if}
      <button class="size-8" aria-label="Profile and workspace actions" title="Profile and workspace actions" data-testid="workspace-menu" aria-controls="actions" aria-haspopup="menu" onclick={e => open(e)} onkeydown={e => open(e)}><i class="icon-[lucide--ellipsis]" aria-hidden="true"></i></button>
    </header>
    {#if problem}<div role="alert" class="mx-3 mt-2 flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-2 text-sm text-destructive"><i class="icon-[lucide--circle-alert]" aria-hidden="true"></i><span class="min-w-0 flex-1 wrap-anywhere">{problem}</span>{#if session.actionError && !session.loadError}<button onclick={() => (session.actionError = '')}>Dismiss</button>{:else}<button onclick={() => (session.loadError ? session.initialize(surface === 'popup') : session.retry())}><i class="icon-[lucide--refresh-cw]" aria-hidden="true"></i> Retry</button>{/if}</div>{/if}
    {#if session.undoNotice}<div role="status" data-testid="undo-banner" class="mx-3 mt-2 flex items-center gap-2 rounded-md border border-input bg-card p-2 text-[12px]"><span class="mr-auto">{session.undoNotice.message}</span>{#if session.undoNotice.canUndo && session.history.past.length}<button class="secondary" onclick={session.undo}>Undo</button>{/if}{@render tool('icon-[lucide--x]', 'Dismiss notice', () => (session.undoNotice = null))}</div>{/if}
    {#if session.loaded}
      <div class="min-h-0 flex-1 overflow-y-auto px-[14px] pt-3 pb-4" bind:this={workspace}><div class="flex max-w-[960px] flex-col gap-3">
        {#each sections as kind (kind)}<RuleTables {kind} {session} {add} menu={open}/>{:else}
          <div class="mx-auto my-5 flex max-w-[380px] flex-col items-center gap-3 rounded-xl border border-dashed border-input p-5 text-center"><i class="icon-[lucide--braces] text-[22px]" aria-hidden="true"></i><strong>No rules in this profile</strong><p class="text-sm text-muted-foreground">Add a modification, then narrow it with filters.</p><div class="flex gap-2">{@render actionsBar(true)}</div><small class="text-muted-foreground">Changes save automatically</small></div>
        {/each}
      </div></div>
      <footer class="flex shrink-0 items-center gap-1.5 border-t border-border bg-popover px-[14px] py-[9px]">
        {@render actionsBar(false)}
        {#if match}<span class="ml-auto min-w-0 truncate text-[11px] text-secondary-foreground" role="status" title={match.kind === 'matched' ? match.profileNames.join(', ') : match.kind === 'unavailable' ? 'Open an HTTP or HTTPS page to check profile matches.' : undefined}><span class={match.kind === 'matched' ? 'text-success' : ''}>{match.kind === 'matched' ? edit.pluralize(match.profileNames.length, 'matching profile') : tabLabel[match.kind]}</span>{#if 'hostname' in match} · {match.hostname}{/if}</span>{/if}
      </footer>
    {:else if !session.loadError}<div class="m-4 h-14 rounded-md bg-muted motion-safe:animate-pulse" aria-busy="true"></div>{/if}
  </main>
</div>

<Menu bind:this={menu} label={target === null ? 'Profile and workspace actions' : typeof target === 'string' ? 'Profile quick actions' : target.title + ' options'}>
  {#if target && typeof target === 'object'}
    {#if target.sort}{@render mi('icon-[lucide--arrow-down-a-z]', 'Sort ' + target.title.toLowerCase(), target.sort)}<hr/>{/if}
    {@render mi('icon-[lucide--trash-2]', 'Clear section', target.clear, 'text-destructive', 'clear-' + target.slug)}
  {:else}
    {const item = $derived(target === null ? group : profiles.find(g => g.id === target))}
    {#if item}
      {#if target !== null}
        {const on = $derived(isProfileEnabled(item, session.clockNow))}
        {@render mi('icon-[lucide--crosshair]', 'Enable only this profile', () => session.commit(s => edit.enableOnlyGroup(s, item.id)))}
        {@render mi(on ? 'icon-[lucide--power-off]' : 'icon-[lucide--power]', (on ? 'Disable' : 'Enable') + ' profile', () => session.updateGroup(item.id, g => edit.setProfileEnabled(g, !on)))}
      {/if}
      {@render mi('icon-[lucide--copy]', 'Duplicate profile', () => append(edit.duplicateGroup(item)))}
      {@render mi('icon-[lucide--trash-2]', 'Delete profile', () => { if (profiles.length > 1) { session.commit(s => edit.removeGroup(s, item.id)); session.showUndoNotice('Deleted ' + item.name); } }, 'text-destructive', undefined, profiles.length === 1)}
    {/if}
    {#if target === null}
      <hr/>{@render mi('icon-[lucide--upload]', 'Import profiles', () => session.openImport(), undefined, 'local-import')}{@render mi('icon-[lucide--download]', 'Export profiles', () => session.openExport(), undefined, 'local-export')}{@render mi('icon-[lucide--code]', 'Inspect compiled rules', () => session.inspectRules(), undefined, 'inspect-compiled-rules')}<hr/>
      <button role="menuitemcheckbox" aria-checked={!!session.state.syncEnabled} onclick={() => session.commit(s => ({ ...s, syncEnabled: !s.syncEnabled }))}><i class="icon-[lucide--cloud]" aria-hidden="true"></i> Browser sync {#if session.state.syncEnabled}<i class="icon-[lucide--check] ml-auto" aria-hidden="true"></i>{/if}</button><hr/>
      <div role="group" aria-label="Theme"><p class="px-2 py-1 font-semibold">Theme</p>{#each [['light', 'Light', 'icon-[lucide--sun]'], ['dark', 'Dark', 'icon-[lucide--moon]'], ['system', 'System', 'icon-[lucide--monitor]']] as const as [value, label, icon]}<button role="menuitemradio" aria-checked={preference === value} onclick={() => setTheme(value)}><i class={icon} aria-hidden="true"></i> {label} {#if preference === value}<i class="icon-[lucide--check] ml-auto" aria-hidden="true"></i>{/if}</button>{/each}</div>
    {/if}
  {/if}
</Menu>
{#if session.actionPickerMode || session.transferMode !== 'idle'}<ToolsDialog {session} {actions}/>{/if}
