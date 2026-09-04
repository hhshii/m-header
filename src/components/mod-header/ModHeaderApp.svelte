<script lang="ts">
  import { onMount, tick } from 'svelte';
  import {
    Braces,
    CircleAlert,
    Clock3,
    Cookie,
    Copy,
    Crosshair,
    Check,
    ExternalLink,
    Filter,
    Folder,
    Globe2,
    ListPlus,
    Monitor,
    MoreHorizontal,
    Moon,
    Plus,
    Redo2,
    RefreshCw,
    ScrollText,
    ShieldCheck,
    Sun,
    Trash2,
    Undo2,
  } from 'lucide-svelte';
  import Button from '@/components/ui/Button.svelte';
  import Badge from '@/components/ui/Badge.svelte';
  import Switch from '@/components/ui/Switch.svelte';
  import Checkbox from '@/components/ui/Checkbox.svelte';
  import { captureCurrentBrowserScope } from '@/lib/browser-scope';
  import { countEnabledHeaderEntries, countEnabledRedirectEntries } from '@/lib/dnr';
  import { getCurrentHostRegex } from '@/lib/current-host';
  import { createId } from '@/lib/ids';
  import { REQUEST_METHODS } from '@/lib/request-methods';
  import { DEFAULT_RESOURCE_TYPES, RESOURCE_TYPES } from '@/lib/resource-types';
  import {
    applyThemePreference,
    getCachedThemePreference,
    loadThemePreference,
    persistThemePreference,
    subscribeThemePreference,
    type ThemePreference,
  } from '@/lib/theme';
  import type { BrowserScopeType, DomainFilter, HeaderGroup } from '@/lib/types';
  import ActionPicker from './ActionPicker.svelte';
  import { EditorSession } from './editor-session.svelte';
  import PixelBrandMark from './PixelBrandMark.svelte';
  import {
    createCookie,
    createCspDirective,
    createFilter,
    createGroup,
    createHeader,
    createRedirect,
    duplicateGroup,
    enableOnlyGroup,
    isNamedHeader,
    isResourceFilterVisible,
    removeGroup,
    setAllGroupsEnabled,
    sortBy,
    sortHeaders,
    sortResourceTypes,
    upsertNamedHeader,
  } from './editor-utils';
  import RuleSection from './RuleSection.svelte';
  import RuleTables from './RuleTables.svelte';
  import WorkspaceFooter from './WorkspaceFooter.svelte';

  let { surface }: { surface: 'popup' | 'options' } = $props();
  const session = new EditorSession();
  let pickerTrigger = $state<HTMLElement | null>(null);
  let moreOpen = $state(false);
  let moreMenu = $state<HTMLDivElement>();
  let appFrame = $state<HTMLDivElement>();
  let workspaceScroll = $state<HTMLDivElement>();
  let heightAnimationFrame: number | undefined;
  let heightAnimationGeneration = 0;
  let themePreference = $state<ThemePreference>(getCachedThemePreference());
  let themeSelectionChanged = false;

  const group = $derived(session.activeGroup);
  const issues = $derived(session.issues);
  const profilesEnabled = $derived(session.state.groups.some((item) => item.enabled));
  const hasRules = $derived(Boolean(
    group && (
      group.requestHeaders.length || group.responseHeaders.length || group.filters.length ||
      group.redirects.length || (group.domainFilters?.length || 0) || (group.browserFilters?.length || 0) ||
      (group.requestCookies?.length || 0) || (group.responseCookies?.length || 0) ||
      (group.cspDirectives?.length || 0) || (group.requestMethods?.length || 0) ||
      group.autoOffAt || isResourceFilterVisible(group.resourceTypes)
    )
  ));

  onMount(() => {
    void session.initialize();
    const flush = () => session.flush();
    const visibility = () => { if (document.visibilityState === 'hidden') flush(); };
    const shortcuts = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      if (event.target instanceof HTMLTextAreaElement && session.transferMode === 'import') return;
      if (event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) session.redo();
        else session.undo();
      }
      if (event.key.toLowerCase() === 's') {
        event.preventDefault();
        session.flush();
      }
    };
    const dismissMenu = (event: PointerEvent) => {
      if (moreOpen && !moreMenu?.contains(event.target as Node)) moreOpen = false;
    };
    const dismissMenuWithKeyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && moreOpen) {
        moreOpen = false;
        moreMenu?.querySelector<HTMLButtonElement>('[aria-label="Profile actions"]')?.focus();
      }
    };
    const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
    const applyCurrentTheme = () => applyThemePreference(themePreference, systemTheme.matches);
    const handleSystemThemeChange = () => {
      if (themePreference === 'system') applyCurrentTheme();
    };
    const unsubscribeTheme = subscribeThemePreference((preference) => {
      themePreference = preference;
      applyCurrentTheme();
    });
    void loadThemePreference()
      .then((preference) => {
        if (themeSelectionChanged) return;
        themePreference = preference;
        applyCurrentTheme();
      })
      .catch(() => undefined);
    systemTheme.addEventListener('change', handleSystemThemeChange);
    window.addEventListener('pagehide', flush);
    window.addEventListener('keydown', shortcuts);
    document.addEventListener('visibilitychange', visibility);
    document.addEventListener('pointerdown', dismissMenu);
    document.addEventListener('keydown', dismissMenuWithKeyboard);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('keydown', shortcuts);
      document.removeEventListener('visibilitychange', visibility);
      document.removeEventListener('pointerdown', dismissMenu);
      document.removeEventListener('keydown', dismissMenuWithKeyboard);
      systemTheme.removeEventListener('change', handleSystemThemeChange);
      unsubscribeTheme();
      if (heightAnimationFrame) cancelAnimationFrame(heightAnimationFrame);
      session.destroy();
    };
  });

  async function setThemePreference(preference: ThemePreference) {
    themeSelectionChanged = true;
    themePreference = preference;
    applyThemePreference(preference);
    moreOpen = false;
    try {
      await persistThemePreference(preference);
    } catch (error) {
      session.actionError = `Theme preference could not be saved: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  async function animateProfileChange(change: () => void) {
    if (surface !== 'popup' || !appFrame || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      change();
      if (workspaceScroll) workspaceScroll.scrollTop = 0;
      return;
    }

    const generation = ++heightAnimationGeneration;
    if (heightAnimationFrame) cancelAnimationFrame(heightAnimationFrame);

    const frame = appFrame;
    const fromHeight = frame.getBoundingClientRect().height;
    frame.style.transition = 'none';
    frame.style.height = `${fromHeight}px`;
    change();
    await tick();
    if (generation !== heightAnimationGeneration) return;
    if (workspaceScroll) workspaceScroll.scrollTop = 0;

    // Read the new natural height without letting the intermediate auto layout paint.
    frame.style.height = 'auto';
    const toHeight = frame.getBoundingClientRect().height;
    frame.style.height = `${fromHeight}px`;
    void frame.offsetHeight;

    if (Math.abs(toHeight - fromHeight) < 1) {
      frame.style.removeProperty('height');
      frame.style.removeProperty('transition');
      return;
    }

    heightAnimationFrame = requestAnimationFrame(() => {
      if (generation !== heightAnimationGeneration) return;
      frame.style.removeProperty('transition');
      frame.style.height = 'auto';
      heightAnimationFrame = undefined;
    });
  }

  function selectProfile(groupId: string) {
    if (groupId === session.state.activeGroupId) return;
    void animateProfileChange(() => session.selectGroup(groupId));
  }

  function update(next: HeaderGroup) { session.updateGroup(next.id, () => next); }
  function updateCurrentHost(groupId: string, filterId: string, pattern: string) {
    session.updateGroup(groupId, (current) => ({
      ...current,
      filters: current.filters.some((filter) => filter.id === filterId)
        ? current.filters.map((filter) =>
            filter.id === filterId ? { ...filter, pattern, matchType: 'regex' } : filter,
          )
        : current.filters,
    }));
  }
  function closePicker() { session.actionPickerMode = null; }
  function openPicker(mode: 'mods' | 'filters') {
    pickerTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    moreOpen = false;
    session.actionError = '';
    session.actionPickerMode = mode;
  }
  async function toggleMore() {
    moreOpen = !moreOpen;
    if (moreOpen) {
      await tick();
      moreMenu?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    }
  }

  function addRequestHeader() { session.updateActive((value) => ({ ...value, requestHeaders: [...value.requestHeaders, createHeader()] })); closePicker(); }
  function addResponseHeader() { session.updateActive((value) => ({ ...value, responseHeaders: [...value.responseHeaders, createHeader()] })); closePicker(); }
  function addCookie(target: 'request' | 'response') { session.updateActive((value) => target === 'request' ? { ...value, requestCookies: [...(value.requestCookies || []), createCookie('append')] } : { ...value, responseCookies: [...(value.responseCookies || []), createCookie('set')] }); closePicker(); }
  function addCsp() { session.updateActive((value) => ({ ...value, cspDirectives: [...(value.cspDirectives || []), createCspDirective()] })); closePicker(); }
  function addRedirect() { session.updateActive((value) => ({ ...value, redirects: [...value.redirects, createRedirect()] })); closePicker(); }
  async function addUrlFilter() {
    const groupId = group.id;
    try {
      const pattern = await getCurrentHostRegex();
      session.updateGroup(groupId, (value) => ({ ...value, filters: [...value.filters, createFilter(pattern)] }));
    } catch (error) {
      session.actionError = error instanceof Error ? error.message : String(error);
    }
    closePicker();
  }
  function addDomain(target: DomainFilter['target'], excluded = false) { session.updateActive((value) => ({ ...value, domainFilters: [...(value.domainFilters || []), { id: createId('domain'), enabled: true, domain: '', target, excluded }] })); closePicker(); }
  async function addScope(type: BrowserScopeType) {
    const groupId = group.id;
    try {
      const captured = await captureCurrentBrowserScope(type);
      session.updateGroup(groupId, (value) => ({ ...value, browserFilters: [...(value.browserFilters || []), { id: createId('scope'), enabled: true, ...captured }] }));
    } catch (error) { session.actionError = error instanceof Error ? error.message : String(error); }
    closePicker();
  }
  function addMethods() { session.updateActive((value) => ({ ...value, requestMethods: value.requestMethods?.length ? value.requestMethods : ['get'] })); closePicker(); }
  function addResources() { session.updateActive((value) => ({ ...value, resourceTypes: ['main_frame'] })); closePicker(); }
  function addAutoOff() { session.clockNow = Date.now(); session.updateActive((value) => ({ ...value, autoOffAt: Date.now() + 30 * 60_000 })); closePicker(); }

  const mods = $derived([
    { title: 'Request header', description: 'Modify headers before a request leaves Chrome', icon: ScrollText, popular: true, run: addRequestHeader },
    { title: 'Response header', description: 'Rewrite headers returned by a server', icon: ScrollText, popular: true, run: addResponseHeader },
    { title: 'Redirect URL', description: 'Route matching requests to another URL', icon: ExternalLink, run: addRedirect },
    { title: 'Content-Security-Policy', description: 'Build and test a CSP response header', icon: ShieldCheck, run: addCsp },
    { title: 'Request cookie', description: 'Append a structured Cookie value', icon: Cookie, run: () => addCookie('request') },
    { title: 'Response cookie', description: 'Create or replace a Set-Cookie value', icon: Cookie, run: () => addCookie('response') },
  ]);
  const filters = $derived([
    { title: 'Current tab', description: 'Restrict rules to the active tab', icon: Folder, popular: true, run: () => void addScope('tab') },
    { title: 'Current host', description: 'Start with a regex for the active hostname', icon: Globe2, popular: true, run: () => void addUrlFilter() },
    { title: 'Request domain', description: 'Include one request hostname', icon: Filter, run: () => addDomain('request') },
    { title: 'Tab group', description: 'Restrict rules to the active tab group', icon: Folder, run: () => void addScope('tab-group') },
    { title: 'Browser window', description: 'Restrict rules to the current window', icon: Monitor, run: () => void addScope('window') },
    { title: 'Page domain', description: 'Filter by the request initiator hostname', icon: Globe2, run: () => addDomain('tab') },
    { title: 'Resource type', description: 'Start with main-frame requests only', icon: Filter, run: addResources },
    { title: 'Excluded domain', description: 'Deactivate on a request hostname', icon: Globe2, run: () => addDomain('request', true) },
    { title: 'HTTP methods', description: 'Start with GET requests and refine', icon: Braces, run: addMethods },
    { title: 'Auto-off timer', description: 'Deactivate this profile after 30 minutes', icon: Clock3, run: addAutoOff },
  ]);

  function addProfile() {
    const next = createGroup(session.state.groups.length + 1);
    void animateProfileChange(() => session.commit((state) => ({ activeGroupId: next.id, groups: [...state.groups, next], syncEnabled: state.syncEnabled })));
  }
  function duplicateProfile() {
    const copy = duplicateGroup(group);
    moreOpen = false;
    void animateProfileChange(() => session.commit((state) => ({ ...state, activeGroupId: copy.id, groups: [...state.groups, copy] })));
  }
  function enableOnlyProfile(groupId: string) {
    void animateProfileChange(() => session.commit((state) => enableOnlyGroup(state, groupId)));
  }
  function toggleAllProfiles(enabled: boolean) {
    session.commit((state) => setAllGroupsEnabled(state, enabled));
  }
  function toggleProfile(groupId: string, enabled: boolean) {
    session.updateGroup(groupId, (value) => ({ ...value, enabled }));
  }
  function deleteProfile(groupId = group.id) {
    if (session.state.groups.length === 1) return;
    moreOpen = false;
    void animateProfileChange(() => session.commit((state) => removeGroup(state, groupId)));
  }
  function statusLabel() { if (session.saveState === 'pending') return 'Editing'; if (session.saveState === 'saving') return 'Saving'; if (session.saveState === 'error') return 'Save failed'; return `${session.activeRules.length} rules`; }
  function countIssuesFor(items: Array<{ id: string }>) { return items.filter((item) => issues.has(item.id)).length; }
</script>

<main class:options-surface={surface === 'options'} class:popup-surface={surface === 'popup'} class="app-shell">
  <div class="app-frame" bind:this={appFrame} aria-hidden={session.actionPickerMode ? 'true' : undefined} inert={!session.loaded || session.actionPickerMode ? true : undefined}>
    <aside class="profile-rail" aria-label="Profiles">
      <div class="brand-mark"><PixelBrandMark /><strong>GHC</strong></div>
      <label class="profile-master-switch" title={profilesEnabled ? 'Disable all profiles' : 'Enable all profiles'}>
        <span>Profiles</span>
        <Switch insideLabel ariaLabel={profilesEnabled ? 'Disable all profiles' : 'Enable all profiles'} checked={profilesEnabled} onchange={toggleAllProfiles} />
      </label>
      <Button kind="ghost" icon ariaLabel="Add profile" onclick={addProfile}><Plus size={18} /></Button>
      <div class="profile-list" role="list">
        {#each session.state.groups as item, index (item.id)}
          <div class="profile-card" class:active={item.id === session.state.activeGroupId} data-enabled={item.enabled} role="listitem" ondragover={(event) => event.preventDefault()} ondrop={(event) => session.moveGroup(event.dataTransfer?.getData('text/plain') || '', item.id)}>
            <button class="profile-select" draggable="true" aria-current={item.id === session.state.activeGroupId ? 'true' : undefined} aria-label={`${item.name}, ${item.enabled ? 'enabled' : 'disabled'}, profile ${index + 1} of ${session.state.groups.length}`} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" title={`Open ${item.name}`} ondragstart={(event) => event.dataTransfer?.setData('text/plain', item.id)} onkeydown={(event) => { if (!event.altKey) return; if (event.key === 'ArrowUp' && index > 0) session.moveGroup(item.id, session.state.groups[index - 1].id); if (event.key === 'ArrowDown' && index < session.state.groups.length - 1) session.moveGroup(item.id, session.state.groups[index + 1].id); }} onclick={() => selectProfile(item.id)}>
              <span class="profile-number">{index + 1}</span><span class="profile-copy"><strong>{item.name}</strong><small><i class:enabled={item.enabled}></i>{item.enabled ? 'Enabled' : 'Paused'}</small></span>
            </button>
            <div class="profile-actions" aria-label={`${item.name} quick actions`}>
              <button class="profile-action" aria-label={`Enable only ${item.name}`} title="Enable only this profile" onclick={() => enableOnlyProfile(item.id)}><Crosshair size={14} /></button>
              <Switch class="profile-switch" ariaLabel={`${item.enabled ? 'Disable' : 'Enable'} ${item.name}`} checked={item.enabled} title={`${item.enabled ? 'Disable' : 'Enable'} profile`} onchange={(enabled) => toggleProfile(item.id, enabled)} />
              <button class="profile-action profile-delete" disabled={session.state.groups.length === 1} aria-label={`Delete ${item.name}`} title={session.state.groups.length === 1 ? 'At least one profile is required' : 'Delete profile'} onclick={() => deleteProfile(item.id)}><Trash2 size={14} /></button>
            </div>
          </div>
        {/each}
      </div>
    </aside>

    <section class="workspace">
      <header class="command-bar">
        <span class="profile-index">{session.activeGroupNumber}</span>
        <div class="profile-title"><input aria-label="Profile name" value={group?.name || ''} oninput={(event) => session.updateActive((value) => ({ ...value, name: event.currentTarget.value }))} /><small>Request workspace</small></div>
        <Badge tone={session.saveState === 'error' ? 'danger' : 'success'} live><i class={`save-dot ${session.saveState}`}></i>{statusLabel()}</Badge>
        <Switch ariaLabel="Enable profile" checked={group?.enabled || false} onchange={(enabled) => session.updateActive((value) => ({ ...value, enabled }))} />
        <div class="history-actions"><Button kind="ghost" icon ariaLabel="Undo" disabled={!session.history.past.length} onclick={() => session.undo()}><Undo2 size={16} /></Button><Button kind="ghost" icon ariaLabel="Redo" disabled={!session.history.future.length} onclick={() => session.redo()}><Redo2 size={16} /></Button></div>
        <Button kind="primary" icon ariaLabel="Add configuration" dataTestid="open-action-picker" onclick={() => openPicker('mods')}><Plus size={17} /></Button>
        <div class="more-menu" bind:this={moreMenu}><Button kind="ghost" icon ariaLabel="Profile actions" aria-haspopup="menu" aria-expanded={moreOpen} onclick={toggleMore}><MoreHorizontal size={18} /></Button>{#if moreOpen}<div class="menu-popover" role="menu"><button role="menuitem" onclick={duplicateProfile}><Copy size={14} />Duplicate profile</button><button role="menuitem" class="danger" disabled={session.state.groups.length === 1} onclick={() => deleteProfile()}><Trash2 size={14} />Delete profile</button><div class="menu-separator"></div><span class="menu-label">Theme</span><button role="menuitemradio" aria-checked={themePreference === 'light'} onclick={() => void setThemePreference('light')}><Sun size={14} />Light{#if themePreference === 'light'}<Check class="menu-check" size={14} />{/if}</button><button role="menuitemradio" aria-checked={themePreference === 'dark'} onclick={() => void setThemePreference('dark')}><Moon size={14} />Dark{#if themePreference === 'dark'}<Check class="menu-check" size={14} />{/if}</button><button role="menuitemradio" aria-checked={themePreference === 'system'} onclick={() => void setThemePreference('system')}><Monitor size={14} />System{#if themePreference === 'system'}<Check class="menu-check" size={14} />{/if}</button></div>{/if}</div>
      </header>

      {#if session.actionError || (session.saveState === 'error' && session.saveError)}
        <div class="error-banner" role="alert"><CircleAlert size={16} /><span><strong>{session.actionError ? 'Action failed' : 'Save failed'}</strong>{session.actionError || session.saveError}</span>{#if session.actionError}<Button kind="dangerGhost" onclick={() => session.actionError = ''}>Dismiss</Button>{:else}<Button kind="dangerGhost" onclick={() => session.retry()}><RefreshCw size={14} />Retry</Button>{/if}</div>
      {/if}

      {#if !session.loaded}
        <div class="loading-state" aria-busy="true"><span></span><span></span><span></span></div>
      {:else if group}
        <div class="workspace-scroll" bind:this={workspaceScroll}>
            <div class="workspace-intro"><div><small>ACTIVE PROFILE</small><strong>{group.name}</strong></div><p>Changes are validated, saved, and applied to Chrome automatically.</p></div>
            {#if !hasRules}
              <div class="empty-state"><div class="empty-icon"><Braces size={24} /></div><h2>No rules in this profile</h2><p>Add a modification, then narrow it with filters when you need precise control.</p><div><Button kind="primary" onclick={() => openPicker('mods')}><ListPlus size={15} />Add modification</Button><Button kind="secondary" onclick={() => openPicker('filters')}><Filter size={15} />Add filter</Button></div><small>Changes save automatically</small></div>
            {/if}
            <div class="rule-list">
              {#if group.requestHeaders.length}<RuleSection title="Request headers" enabled={group.requestHeaders.some((item) => item.enabled)} badge={`${countEnabledHeaderEntries(group.requestHeaders, 'request')} active`} issues={countIssuesFor(group.requestHeaders)} onToggle={(enabled) => session.updateActive((value) => ({ ...value, requestHeaders: value.requestHeaders.map((item) => ({ ...item, enabled })) }))} onAdd={addRequestHeader} onSort={() => session.updateActive((value) => ({ ...value, requestHeaders: sortHeaders(value.requestHeaders) }))} onClear={() => session.updateActive((value) => ({ ...value, requestHeaders: [] }))}><RuleTables kind="headers" {group} {issues} now={session.clockNow} headerTarget="request" onchange={update} onCurrentHost={updateCurrentHost} onerror={(message) => session.actionError = message} /></RuleSection>{/if}
              {#if group.responseHeaders.length}<RuleSection title="Response headers" enabled={group.responseHeaders.some((item) => item.enabled)} badge={`${countEnabledHeaderEntries(group.responseHeaders, 'response')} active`} issues={countIssuesFor(group.responseHeaders)} onToggle={(enabled) => session.updateActive((value) => ({ ...value, responseHeaders: value.responseHeaders.map((item) => ({ ...item, enabled })) }))} onAdd={addResponseHeader} onSort={() => session.updateActive((value) => ({ ...value, responseHeaders: sortHeaders(value.responseHeaders) }))} onClear={() => session.updateActive((value) => ({ ...value, responseHeaders: [] }))}><RuleTables kind="headers" {group} {issues} now={session.clockNow} headerTarget="response" onchange={update} /></RuleSection>{/if}
              {#if (group.requestCookies?.length || 0) + (group.responseCookies?.length || 0)}<RuleSection title="Cookies" enabled={[...(group.requestCookies || []), ...(group.responseCookies || [])].some((item) => item.enabled)} badge={`${[...(group.requestCookies || []), ...(group.responseCookies || [])].filter((item) => item.enabled && item.name.trim()).length} active`} issues={countIssuesFor([...(group.requestCookies || []), ...(group.responseCookies || [])])} onToggle={(enabled) => session.updateActive((value) => ({ ...value, requestCookies: (value.requestCookies || []).map((item) => ({ ...item, enabled })), responseCookies: (value.responseCookies || []).map((item) => ({ ...item, enabled })) }))} onAdd={() => addCookie('request')} onSort={() => session.updateActive((value) => ({ ...value, requestCookies: sortBy(value.requestCookies || [], (item) => item.name), responseCookies: sortBy(value.responseCookies || [], (item) => item.name) }))} onClear={() => session.updateActive((value) => ({ ...value, requestCookies: [], responseCookies: [] }))}><RuleTables kind="cookies" {group} {issues} now={session.clockNow} onchange={update} /></RuleSection>{/if}
              {#if group.cspDirectives?.length}<RuleSection title="Content Security Policy" enabled={group.cspDirectives.some((item) => item.enabled)} badge={`${group.cspDirectives.filter((item) => item.enabled && item.name.trim()).length} active`} issues={countIssuesFor(group.cspDirectives)} onToggle={(enabled) => session.updateActive((value) => ({ ...value, cspDirectives: (value.cspDirectives || []).map((item) => ({ ...item, enabled })) }))} onAdd={addCsp} onSort={() => session.updateActive((value) => ({ ...value, cspDirectives: sortBy(value.cspDirectives || [], (item) => item.name) }))} onClear={() => session.updateActive((value) => ({ ...value, cspDirectives: [] }))}><RuleTables kind="csp" {group} {issues} now={session.clockNow} onchange={update} /></RuleSection>{/if}
              {#if group.requestHeaders.some((item) => isNamedHeader(item, 'Cookie')) || group.responseHeaders.some((item) => isNamedHeader(item, 'Set-Cookie'))}<RuleSection title="Cookie headers" enabled={[...group.requestHeaders, ...group.responseHeaders].some((item) => item.enabled && (isNamedHeader(item, 'Cookie') || isNamedHeader(item, 'Set-Cookie')))} badge="shortcut" onToggle={(enabled) => session.updateActive((value) => ({ ...value, requestHeaders: value.requestHeaders.map((item) => isNamedHeader(item, 'Cookie') ? { ...item, enabled } : item), responseHeaders: value.responseHeaders.map((item) => isNamedHeader(item, 'Set-Cookie') ? { ...item, enabled } : item) }))} onAdd={() => session.updateActive((value) => ({ ...value, requestHeaders: upsertNamedHeader(value.requestHeaders, 'Cookie', { enabled: true }) }))} onSort={() => session.updateActive((value) => ({ ...value, requestHeaders: sortHeaders(value.requestHeaders), responseHeaders: sortHeaders(value.responseHeaders) }))} onClear={() => session.updateActive((value) => ({ ...value, requestHeaders: value.requestHeaders.filter((item) => !isNamedHeader(item, 'Cookie')), responseHeaders: value.responseHeaders.filter((item) => !isNamedHeader(item, 'Set-Cookie')) }))}><RuleTables kind="cookie-shortcuts" {group} {issues} now={session.clockNow} onchange={update} /></RuleSection>{/if}
              {#if group.filters.length}<RuleSection title="URL filters" enabled={group.filters.some((item) => item.enabled)} badge={group.filters.some((item) => item.enabled) ? 'limited' : 'all requests'} issues={countIssuesFor(group.filters)} onToggle={(enabled) => session.updateActive((value) => ({ ...value, filters: value.filters.map((item) => ({ ...item, enabled })) }))} onAdd={() => void addUrlFilter()} onSort={() => session.updateActive((value) => ({ ...value, filters: sortBy(value.filters, (item) => item.pattern) }))} onClear={() => session.updateActive((value) => ({ ...value, filters: [] }))}><RuleTables kind="filters" {group} {issues} now={session.clockNow} onchange={update} onCurrentHost={updateCurrentHost} onerror={(message) => session.actionError = message} /></RuleSection>{/if}
              {#if group.domainFilters?.length}<RuleSection title="Domain filters" enabled={group.domainFilters.some((item) => item.enabled)} badge={`${group.domainFilters.filter((item) => item.enabled && item.domain.trim()).length} active`} issues={countIssuesFor(group.domainFilters)} onToggle={(enabled) => session.updateActive((value) => ({ ...value, domainFilters: (value.domainFilters || []).map((item) => ({ ...item, enabled })) }))} onAdd={() => addDomain('request')} onSort={() => session.updateActive((value) => ({ ...value, domainFilters: sortBy(value.domainFilters || [], (item) => item.domain) }))} onClear={() => session.updateActive((value) => ({ ...value, domainFilters: [] }))}><RuleTables kind="domains" {group} {issues} now={session.clockNow} onchange={update} /></RuleSection>{/if}
              {#if group.browserFilters?.length}<RuleSection title="Browser scopes" enabled={group.browserFilters.some((item) => item.enabled)} badge={`${group.browserFilters.filter((item) => item.enabled).length} active`} onToggle={(enabled) => session.updateActive((value) => ({ ...value, browserFilters: (value.browserFilters || []).map((item) => ({ ...item, enabled })) }))} onAdd={() => void addScope('tab')} onSort={() => session.updateActive((value) => ({ ...value, browserFilters: sortBy(value.browserFilters || [], (item) => item.label) }))} onClear={() => session.updateActive((value) => ({ ...value, browserFilters: [] }))}><RuleTables kind="scopes" {group} {issues} now={session.clockNow} onchange={update} /></RuleSection>{/if}
              {#if group.requestMethods?.length}<RuleSection title="Request methods" enabled={group.requestMethods.length > 0} badge={`${group.requestMethods.length} active`} onToggle={(enabled) => session.updateActive((value) => ({ ...value, requestMethods: enabled ? ['get'] : [] }))} onAdd={addMethods} onSort={() => session.updateActive((value) => ({ ...value, requestMethods: REQUEST_METHODS.filter((item) => value.requestMethods?.includes(item)) }))} onClear={() => session.updateActive((value) => ({ ...value, requestMethods: [] }))}><RuleTables kind="methods" {group} {issues} now={session.clockNow} onchange={update} /></RuleSection>{/if}
              {#if group.autoOffAt}<RuleSection title="Auto off" enabled={group.autoOffAt > session.clockNow} badge={group.autoOffAt > session.clockNow ? 'scheduled' : 'expired'} onToggle={(enabled) => session.updateActive((value) => ({ ...value, autoOffAt: enabled ? Date.now() + 30 * 60_000 : undefined }))} onAdd={addAutoOff} onSort={() => undefined} onClear={() => session.updateActive((value) => ({ ...value, autoOffAt: undefined }))}><RuleTables kind="auto-off" {group} {issues} now={session.clockNow} onchange={update} /></RuleSection>{/if}
              {#if group.redirects.length}<RuleSection title="URL redirects" enabled={group.redirects.some((item) => item.enabled)} badge={group.filters.some((item) => item.enabled && item.pattern.trim()) || group.redirects.some((item) => item.sourcePattern?.trim()) ? `${countEnabledRedirectEntries(group.redirects)} active` : 'needs filter'} issues={countIssuesFor(group.redirects)} onToggle={(enabled) => session.updateActive((value) => ({ ...value, redirects: value.redirects.map((item) => ({ ...item, enabled })) }))} onAdd={addRedirect} onSort={() => session.updateActive((value) => ({ ...value, redirects: sortBy(value.redirects, (item) => item.targetUrl) }))} onClear={() => session.updateActive((value) => ({ ...value, redirects: [] }))}><RuleTables kind="redirects" {group} {issues} now={session.clockNow} onchange={update} /></RuleSection>{/if}
              {#if isResourceFilterVisible(group.resourceTypes)}<RuleSection title="Resource types" enabled={group.resourceTypes.length > 0} badge={group.resourceTypes.length === RESOURCE_TYPES.length ? 'all' : `${group.resourceTypes.length} active`} issues={issues.has(group.id) ? 1 : 0} onToggle={(enabled) => session.updateActive((value) => ({ ...value, resourceTypes: enabled ? [...DEFAULT_RESOURCE_TYPES] : [] }))} onAdd={addResources} onSort={() => session.updateActive((value) => ({ ...value, resourceTypes: sortResourceTypes(value.resourceTypes) }))} onClear={() => session.updateActive((value) => ({ ...value, resourceTypes: [...DEFAULT_RESOURCE_TYPES] }))}><RuleTables kind="resources" {group} {issues} now={session.clockNow} onchange={update} /></RuleSection>{/if}
            </div>
        </div>
        <WorkspaceFooter {session} onmod={() => openPicker('mods')} onfilter={() => openPicker('filters')} />
      {/if}
    </section>
  </div>
  {#if session.actionPickerMode}<ActionPicker mode={session.actionPickerMode} onmode={(mode) => session.actionPickerMode = mode} onclose={closePicker} {mods} {filters} restoreFocus={pickerTrigger} />{/if}
</main>
