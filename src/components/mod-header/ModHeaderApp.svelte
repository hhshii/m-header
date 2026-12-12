<script lang="ts">
  import { ContextMenu, DropdownMenu } from 'bits-ui';
  import AppWindowIcon from '@lucide/svelte/icons/app-window';
  import ArrowDownAZIcon from '@lucide/svelte/icons/arrow-down-a-z';
  import ArrowDownLeftIcon from '@lucide/svelte/icons/arrow-down-left';
  import ArrowUpRightIcon from '@lucide/svelte/icons/arrow-up-right';
  import BanIcon from '@lucide/svelte/icons/ban';
  import BracesIcon from '@lucide/svelte/icons/braces';
  import CheckIcon from '@lucide/svelte/icons/check';
  import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
  import Clock3Icon from '@lucide/svelte/icons/clock-3';
  import CloudIcon from '@lucide/svelte/icons/cloud';
  import CodeIcon from '@lucide/svelte/icons/code';
  import CookieIcon from '@lucide/svelte/icons/cookie';
  import CopyIcon from '@lucide/svelte/icons/copy';
  import CrosshairIcon from '@lucide/svelte/icons/crosshair';
  import DownloadIcon from '@lucide/svelte/icons/download';
  import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
  import FileCodeIcon from '@lucide/svelte/icons/file-code';
  import FolderIcon from '@lucide/svelte/icons/folder';
  import FunnelIcon from '@lucide/svelte/icons/funnel';
  import GlobeIcon from '@lucide/svelte/icons/globe';
  import LayersIcon from '@lucide/svelte/icons/layers';
  import ListPlusIcon from '@lucide/svelte/icons/list-plus';
  import Maximize2Icon from '@lucide/svelte/icons/maximize-2';
  import MonitorIcon from '@lucide/svelte/icons/monitor';
  import MoonIcon from '@lucide/svelte/icons/moon';
  import PauseIcon from '@lucide/svelte/icons/pause';
  import PlayIcon from '@lucide/svelte/icons/play';
  import PlusIcon from '@lucide/svelte/icons/plus';
  import PowerIcon from '@lucide/svelte/icons/power';
  import PowerOffIcon from '@lucide/svelte/icons/power-off';
  import Redo2Icon from '@lucide/svelte/icons/redo-2';
  import RefreshCwIcon from '@lucide/svelte/icons/refresh-cw';
  import RouteIcon from '@lucide/svelte/icons/route';
  import ShieldCheckIcon from '@lucide/svelte/icons/shield-check';
  import SlidersHorizontalIcon from '@lucide/svelte/icons/sliders-horizontal';
  import SunIcon from '@lucide/svelte/icons/sun';
  import Trash2Icon from '@lucide/svelte/icons/trash-2';
  import Undo2Icon from '@lucide/svelte/icons/undo-2';
  import UploadIcon from '@lucide/svelte/icons/upload';
  import XIcon from '@lucide/svelte/icons/x';
  import { onMount, tick, type ComponentProps } from 'svelte';
  import Alert from '@/components/ui/Alert.svelte';
  import Badge from '@/components/ui/Badge.svelte';
  import Button from '@/components/ui/Button.svelte';
  import Checkbox from '@/components/ui/Checkbox.svelte';
  import Input from '@/components/ui/Input.svelte';
  import Switch from '@/components/ui/Switch.svelte';
  import { MENU_CHECK_ITEM, MENU_CONTENT, MENU_HEADING, MENU_INDICATOR, MENU_ITEM, MENU_SEP } from '@/components/ui/menu';
  import { captureCurrentBrowserScope, getCurrentHostRegex } from '@/lib/browser-scope';
  import { countEnabledGroupRules, countEnabledHeaderEntries, countEnabledRedirectEntries } from '@/lib/dnr';
  import { applyThemePreference, getCachedThemePreference, loadThemePreference, persistThemePreference, subscribeThemePreference, type ThemePreference } from '@/lib/theme';
  import { DEFAULT_RESOURCE_TYPES, REQUEST_METHODS, RESOURCE_TYPES, type BrowserScopeType, type DomainFilter, type HeaderGroup } from '@/lib/types';
  import { createId } from '@/lib/utils';
  import ActionPicker, { type PickerAction } from './ActionPicker.svelte';
  import { EditorSession } from './editor-session.svelte';
  import { createCookie, createCspDirective, createFilter, createGroup, createHeader, createRedirect, duplicateGroup, enableOnlyGroup, isNamedHeader, isProfileEnabled, isResourceFilterVisible, pluralize, removeGroup, setAllGroupsEnabled, setProfileEnabled, setProfileTimer, sortBy, sortHeaders, sortResourceTypes, upsertNamedHeader, type TabMatchSummary } from './editor-utils';
  import PixelBrandMark from './PixelBrandMark.svelte';
  import RuleTables from './RuleTables.svelte';
  import WorkspaceTransferDialog from './WorkspaceTransferDialog.svelte';

  type SectionConfig = {
    title: string;
    kind: ComponentProps<typeof RuleTables>['kind'];
    headerTarget?: 'request' | 'response';
    enabled: boolean;
    badge: string;
    issues?: number;
    onToggle: (v: boolean) => void;
    onAdd: () => void;
    onSort?: () => void;
    onClear: () => void;
  };

  const SAVE_LABELS = { saving: 'Saving...', error: 'Save failed', pending: 'Unsaved' } as const;
  const TAB_MATCH_LABELS = { unavailable: 'No web page', paused: 'Profiles paused', 'no-rules': 'No enabled rules', unmatched: 'No page match' } as const;
  const NAV_KEYS = new Set(['Tab', 'Escape', 'Enter', ' ', 'Home', 'End']);

  let { surface }: { surface: 'popup' | 'options' } = $props();
  const session = new EditorSession();
  let pickerTrigger = $state<HTMLElement | null>(null);
  let moreOpen = $state(false);
  let workspaceMenuTrigger = $state<HTMLButtonElement | null>(null);
  let workspaceScroll = $state<HTMLDivElement>();
  let profileChangeGen = 0;
  let themePreference = $state<ThemePreference>(getCachedThemePreference());
  let themeSelectionChanged = false;

  const group = $derived(session.activeGroup);
  const issues = $derived(session.issues);
  const issueList = $derived(session.issueList);
  const anyProfileEnabled = $derived(session.state.groups.some((i) => isProfileEnabled(i, session.clockNow)));
  const activeProfileEnabled = $derived(isProfileEnabled(group, session.clockNow));
  const canOpenOptionsPage = $derived(surface === 'popup' && typeof chrome !== 'undefined' && typeof chrome.runtime?.openOptionsPage === 'function');
  const saveStatusLabel = $derived(SAVE_LABELS[session.saveState as keyof typeof SAVE_LABELS] ?? '');
  const tabMatch = $derived(surface === 'popup' ? session.tabMatch : undefined);
  const countIssues = (items: Array<{ id: string }>) => items.filter((i) => issues.has(i.id)).length;
  const setEnabled = <T extends { enabled: boolean }>(arr: T[] | undefined, enabled: boolean) => (arr || []).map((i) => ({ ...i, enabled }));

  onMount(() => {
    void session.initialize();
    const ac = new AbortController();
    const root = document.documentElement;
    let lastX = 0, lastY = 0, hasOrigin = false;
    const isEditable = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable);
    const setPointer = () => { if (root.dataset.inputMode !== 'pointer') root.dataset.inputMode = 'pointer'; };

    root.dataset.inputMode = 'pointer';
    document.addEventListener('pointerdown', (e) => { lastX = e.clientX; lastY = e.clientY; hasOrigin = true; setPointer(); }, { capture: true, signal: ac.signal });
    document.addEventListener('pointermove', (e) => {
      if (!hasOrigin || Math.hypot(e.clientX - lastX, e.clientY - lastY) > 8) {
        if (hasOrigin) setPointer();
        lastX = e.clientX; lastY = e.clientY; hasOrigin = true;
      }
    }, { capture: true, passive: true, signal: ac.signal });
    document.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (isEditable(e.target) && e.key !== 'Tab' && e.key !== 'Escape')) return;
      if (NAV_KEYS.has(e.key) || e.key.startsWith('Arrow')) { root.dataset.inputMode = 'keyboard'; hasOrigin = false; }
    }, { capture: true, signal: ac.signal });

    const sysTheme = window.matchMedia('(prefers-color-scheme: dark)');
    const applyTheme = () => applyThemePreference(themePreference, sysTheme.matches);
    const unsubTheme = subscribeThemePreference((pref) => { themePreference = pref; applyTheme(); });
    void loadThemePreference().then((pref) => { if (!themeSelectionChanged) { themePreference = pref; applyTheme(); } }).catch(() => undefined);
    sysTheme.addEventListener('change', () => themePreference === 'system' && applyTheme(), { signal: ac.signal });
    window.addEventListener('pagehide', () => session.flush(), { signal: ac.signal });
    document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && session.flush(), { signal: ac.signal });
    window.addEventListener('keydown', (e) => {
      if (!(e.metaKey || e.ctrlKey) || !session.loaded || session.actionPickerMode || session.transferMode !== 'idle') return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !isEditable(e.target)) { e.preventDefault(); if (e.shiftKey) session.redo(); else session.undo(); }
      else if (k === 's') { e.preventDefault(); session.flush(); }
    }, { signal: ac.signal });

    return () => { ac.abort(); delete root.dataset.inputMode; unsubTheme(); profileChangeGen++; session.destroy(); };
  });

  async function setThemePreference(preference: ThemePreference) {
    themeSelectionChanged = true;
    themePreference = preference;
    applyThemePreference(preference);
    moreOpen = false;
    try {
      await persistThemePreference(preference);
    } catch (e) {
      if (themePreference !== preference) return;
      themePreference = getCachedThemePreference();
      applyThemePreference(themePreference);
      session.actionError = `Theme preference could not be saved: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  async function changeProfile(change: () => void) {
    const gen = ++profileChangeGen;
    change();
    await tick();
    if (gen === profileChangeGen && workspaceScroll) workspaceScroll.scrollTop = 0;
  }

  async function focusRowById(rowId: string) {
    await tick();
    const esc = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(rowId) : rowId;
    const row = workspaceScroll?.querySelector<HTMLElement>(`[data-row-id="${esc}"]`);
    if (!row) return;
    row.scrollIntoView({ block: 'nearest' });
    (row.querySelector<HTMLElement>('input:not([disabled]):not([type="checkbox"])') ?? row.querySelector<HTMLElement>('button:not([disabled]), [tabindex="0"]'))?.focus();
  }

  async function jumpToFirstIssue() {
    const first = issueList[0];
    if (!first) return;
    if (first.groupId !== session.state.activeGroupId) session.selectGroup(first.groupId);
    await focusRowById(first.itemId);
  }

  const update = (next: HeaderGroup, ck?: string) => session.updateGroup(next.id, () => next, ck ? { coalesceKey: ck } : undefined);
  const updateCurrentHost = (groupId: string, filterId: string, pattern: string) =>
    session.updateGroup(groupId, (cur) => ({ ...cur, filters: cur.filters.map((f) => (f.id === filterId ? { ...f, pattern, matchType: 'regex' } : f)) }));
  const closePicker = (restoreFocus = true) => {
    session.actionPickerMode = null;
    if (restoreFocus) void tick().then(() => pickerTrigger?.isConnected && pickerTrigger.focus());
  };
  const openPicker = (mode: 'mods' | 'filters') => {
    pickerTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    moreOpen = false;
    session.actionError = '';
    session.actionPickerMode = mode;
  };
  const appendItem = <K extends keyof HeaderGroup, T extends { id: string }>(key: K, entry: T) => {
    session.updateActive((v) => ({ ...v, [key]: [...((v[key] as unknown[]) || []), entry] }));
    closePicker(false);
    void focusRowById(entry.id);
  };
  const applyPreset = (updater: (v: HeaderGroup) => HeaderGroup) => { session.updateActive(updater); closePicker(); };

  async function addAsyncItem(fn: (groupId: string) => Promise<string | undefined>) {
    let id: string | undefined;
    try { id = await fn(group.id); } catch (e) { session.actionError = e instanceof Error ? e.message : String(e); }
    closePicker(!id);
    if (id) void focusRowById(id);
  }

  const addUrlFilter = (requireHost = false) =>
    addAsyncItem(async (groupId) => {
      let pattern = '';
      try { pattern = await getCurrentHostRegex(); } catch (e) { if (requireHost) throw e; }
      if (!pattern && requireHost) { session.actionError = 'Current tab does not have an HTTP(S) hostname.'; return undefined; }
      session.actionError = '';
      const entry = createFilter(pattern);
      session.updateGroup(groupId, (v) => ({ ...v, filters: [...v.filters, entry] }));
      return entry.id;
    });

  const addScope = (type: BrowserScopeType) =>
    addAsyncItem(async (groupId) => {
      const captured = await captureCurrentBrowserScope(type);
      const id = createId('scope');
      session.updateGroup(groupId, (v) => ({ ...v, browserFilters: [...(v.browserFilters || []), { id, enabled: true, ...captured }] }));
      return id;
    });

  const addDomain = (target: DomainFilter['target'], excluded = false) => appendItem('domainFilters', { id: createId('domain'), enabled: true, domain: '', target, excluded });
  const addCookie = (t: 'request' | 'response') => appendItem(t === 'request' ? 'requestCookies' : 'responseCookies', createCookie(t === 'request' ? 'append' : 'set'));
  const addMethods = () => applyPreset((v) => ({ ...v, requestMethods: v.requestMethods?.length ? v.requestMethods : ['get'] }));
  const addResources = () => applyPreset((v) => isResourceFilterVisible(v.resourceTypes) && v.resourceTypes.length ? v : { ...v, resourceTypes: ['main_frame'] });
  const addAutoOff = () => applyPreset((v) => setProfileTimer(v, Date.now() + 30 * 60_000));

  const toActions = (rows: Array<[string, string, string, PickerAction['icon'], () => void]>): PickerAction[] =>
    rows.map(([title, description, category, icon, run]) => ({ title, description, category, icon, run }));

  const mods = toActions([
    ['Request header', 'Modify headers before a request leaves Chrome', 'Headers', ArrowUpRightIcon, () => appendItem('requestHeaders', createHeader())],
    ['Response header', 'Rewrite headers returned by a server', 'Headers', ArrowDownLeftIcon, () => appendItem('responseHeaders', createHeader())],
    ['Request cookie', 'Append or set a structured Cookie value', 'Cookies', CookieIcon, () => addCookie('request')],
    ['Response cookie', 'Create or replace a Set-Cookie header', 'Cookies', SlidersHorizontalIcon, () => addCookie('response')],
    ['Redirect URL', 'Route matching requests to another URL', 'Routing & Security', RouteIcon, () => appendItem('redirects', createRedirect())],
    ['Content-Security-Policy', 'Build and test a CSP response header', 'Routing & Security', ShieldCheckIcon, () => appendItem('cspDirectives', createCspDirective())],
  ]);

  const filters = toActions([
    ['URL filter', 'Match request URLs with current host or custom pattern', 'URL & Domain', FunnelIcon, () => void addUrlFilter()],
    ['Current host', 'Start with a regex for the active hostname', 'URL & Domain', CrosshairIcon, () => void addUrlFilter(true)],
    ['Request domain', 'Include one request hostname', 'URL & Domain', GlobeIcon, () => addDomain('request')],
    ['Page domain', 'Filter by the request initiator hostname', 'URL & Domain', AppWindowIcon, () => addDomain('tab')],
    ['Excluded domain', 'Deactivate on a request hostname', 'URL & Domain', BanIcon, () => addDomain('request', true)],
    ['Current tab', 'Restrict rules to the active tab', 'Browser Scope', LayersIcon, () => void addScope('tab')],
    ['Tab group', 'Restrict rules to the active tab group', 'Browser Scope', FolderIcon, () => void addScope('tab-group')],
    ['Browser window', 'Restrict rules to the current window', 'Browser Scope', MonitorIcon, () => void addScope('window')],
    ['HTTP methods', 'Start with GET requests and refine', 'Request Criteria', BracesIcon, addMethods],
    ['Resource type', 'Start with main-frame requests only', 'Request Criteria', FileCodeIcon, addResources],
    ['Auto-off timer', 'Deactivate this profile after 30 minutes', 'Automation', Clock3Icon, addAutoOff],
  ]);

  const appendProfile = (next: HeaderGroup) => {
    moreOpen = false;
    void changeProfile(() => session.commit((s) => ({ ...s, activeGroupId: next.id, groups: [...s.groups, next] })));
  };
  const toggleAllProfiles = () => {
    const next = !anyProfileEnabled;
    session.commit((s) => setAllGroupsEnabled(s, next));
    session.showUndoNotice(next ? 'Resumed all profiles' : 'Paused all profiles', true);
  };
  const deleteProfile = (groupId = group.id) => {
    if (session.state.groups.length === 1) return;
    const removed = session.state.groups.find((i) => i.id === groupId);
    moreOpen = false;
    void changeProfile(() => session.commit((s) => removeGroup(s, groupId)));
    session.showUndoNotice(`Deleted ${removed?.name || 'profile'}`, true);
  };
  const clearSection = (label: string, updater: (v: HeaderGroup) => HeaderGroup) => {
    session.updateActive(updater);
    session.showUndoNotice(`Cleared ${label}`, true);
  };

  function onProfileKeydown(e: KeyboardEvent & { currentTarget: HTMLButtonElement }, item: HeaderGroup, index: number, propKeydown?: unknown) {
    if (typeof propKeydown === 'function') (propKeydown as (ev: KeyboardEvent) => void)(e);
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      return e.currentTarget.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.right, clientY: r.top, button: 2 }));
    }
    const target = e.altKey ? session.state.groups[index + (e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0)] : undefined;
    if (target && target.id !== item.id) { e.preventDefault(); session.moveGroup(item.id, target.id); }
  }

  const describeTabMatch = (m: TabMatchSummary) =>
    m.kind === 'matched' ? `Page match preview for ${m.hostname} · ${m.profileNames.join(', ')}` : m.kind === 'unmatched' ? `No page match for ${m.hostname}` : m.kind === 'unavailable' ? 'Open an HTTP or HTTPS page to check profile matches.' : undefined;

  const sections = $derived.by<SectionConfig[]>(() => {
    if (!group) return [];
    const list: SectionConfig[] = [];
    const listSec = <K extends 'requestHeaders' | 'responseHeaders' | 'cspDirectives' | 'filters' | 'domainFilters' | 'browserFilters' | 'redirects'>(
      key: K, title: string, kind: SectionConfig['kind'], badge: string, onAdd: () => void,
      sortFn: (items: NonNullable<HeaderGroup[K]>) => NonNullable<HeaderGroup[K]>, headerTarget?: 'request' | 'response',
    ) => {
      const items = (group[key] || []) as Array<{ id: string; enabled: boolean }>;
      if (items.length) list.push({
        title, kind, headerTarget, enabled: items.some((i) => i.enabled), badge, issues: countIssues(items),
        onToggle: (on) => session.updateActive((v) => ({ ...v, [key]: setEnabled(v[key] as Array<{ enabled: boolean }>, on) })),
        onAdd, onSort: () => session.updateActive((v) => ({ ...v, [key]: sortFn((v[key] || []) as NonNullable<HeaderGroup[K]>) })),
        onClear: () => clearSection(title, (v) => ({ ...v, [key]: [] })),
      });
    };

    listSec('requestHeaders', 'Request headers', 'headers', `${countEnabledHeaderEntries(group.requestHeaders, 'request')} active`, () => appendItem('requestHeaders', createHeader()), sortHeaders, 'request');
    listSec('responseHeaders', 'Response headers', 'headers', `${countEnabledHeaderEntries(group.responseHeaders, 'response')} active`, () => appendItem('responseHeaders', createHeader()), sortHeaders, 'response');

    const cookies = [...(group.requestCookies || []), ...(group.responseCookies || [])];
    if (cookies.length) list.push({
      title: 'Cookies', kind: 'cookies', enabled: cookies.some((i) => i.enabled),
      badge: `${cookies.filter((i) => i.enabled && i.name.trim()).length} active`, issues: countIssues(cookies),
      onToggle: (on) => session.updateActive((v) => ({ ...v, requestCookies: setEnabled(v.requestCookies, on), responseCookies: setEnabled(v.responseCookies, on) })),
      onAdd: () => addCookie('request'),
      onSort: () => session.updateActive((v) => ({ ...v, requestCookies: sortBy(v.requestCookies || [], (i) => i.name), responseCookies: sortBy(v.responseCookies || [], (i) => i.name) })),
      onClear: () => clearSection('Cookies', (v) => ({ ...v, requestCookies: [], responseCookies: [] })),
    });

    listSec('cspDirectives', 'Content Security Policy', 'csp', `${(group.cspDirectives || []).filter((i) => i.enabled && i.name.trim()).length} active`, () => appendItem('cspDirectives', createCspDirective()), (xs) => sortBy(xs, (i) => i.name));

    if (group.requestHeaders.some((i) => isNamedHeader(i, 'Cookie')) || group.responseHeaders.some((i) => isNamedHeader(i, 'Set-Cookie'))) list.push({
      title: 'Cookie headers', kind: 'cookie-shortcuts', badge: 'shortcut',
      enabled: group.requestHeaders.some((i) => i.enabled && isNamedHeader(i, 'Cookie')) || group.responseHeaders.some((i) => i.enabled && isNamedHeader(i, 'Set-Cookie')),
      onToggle: (on) => session.updateActive((v) => ({ ...v, requestHeaders: v.requestHeaders.map((i) => (isNamedHeader(i, 'Cookie') ? { ...i, enabled: on } : i)), responseHeaders: v.responseHeaders.map((i) => (isNamedHeader(i, 'Set-Cookie') ? { ...i, enabled: on } : i)) })),
      onAdd: () => session.updateActive((v) => ({ ...v, requestHeaders: upsertNamedHeader(v.requestHeaders, 'Cookie', { enabled: true }) })),
      onClear: () => clearSection('Cookie headers', (v) => ({ ...v, requestHeaders: v.requestHeaders.filter((i) => !isNamedHeader(i, 'Cookie')), responseHeaders: v.responseHeaders.filter((i) => !isNamedHeader(i, 'Set-Cookie')) })),
    });

    listSec('filters', 'URL filters', 'filters', group.filters.some((i) => i.enabled) ? 'limited' : 'all requests', () => void addUrlFilter(), (xs) => sortBy(xs, (i) => i.pattern));
    listSec('domainFilters', 'Domain filters', 'domains', `${(group.domainFilters || []).filter((i) => i.enabled && i.domain.trim()).length} active`, () => addDomain('request'), (xs) => sortBy(xs, (i) => i.domain));
    listSec('browserFilters', 'Browser scopes', 'scopes', `${(group.browserFilters || []).filter((i) => i.enabled).length} active`, () => void addScope('tab'), (xs) => sortBy(xs, (i) => i.label));

    if (group.requestMethods?.length) list.push({
      title: 'Request methods', kind: 'methods', enabled: true, badge: `${group.requestMethods.length} active`,
      onToggle: (on) => session.updateActive((v) => ({ ...v, requestMethods: on ? ['get'] : [] })),
      onAdd: addMethods,
      onSort: () => session.updateActive((v) => ({ ...v, requestMethods: REQUEST_METHODS.filter((m) => v.requestMethods?.includes(m)) })),
      onClear: () => clearSection('Request methods', (v) => ({ ...v, requestMethods: [] })),
    });

    if (group.autoOffAt) {
      const scheduled = group.autoOffAt > session.clockNow;
      list.push({
        title: 'Auto off', kind: 'auto-off', enabled: scheduled, badge: scheduled ? 'scheduled' : 'expired',
        onToggle: (on) => session.updateActive((v) => setProfileTimer(v, on ? Date.now() + 30 * 60_000 : undefined)),
        onAdd: addAutoOff,
        onClear: () => clearSection('Auto off timer', (v) => setProfileTimer(v, undefined)),
      });
    }

    listSec('redirects', 'URL redirects', 'redirects', group.filters.some((i) => i.enabled && i.pattern.trim()) || group.redirects.some((i) => i.sourcePattern?.trim()) ? `${countEnabledRedirectEntries(group.redirects)} active` : 'needs filter', () => appendItem('redirects', createRedirect()), (xs) => sortBy(xs, (i) => i.targetUrl));

    if (isResourceFilterVisible(group.resourceTypes)) list.push({
      title: 'Resource types', kind: 'resources', enabled: group.resourceTypes.length > 0,
      badge: group.resourceTypes.length === RESOURCE_TYPES.length ? 'all' : `${group.resourceTypes.length} active`,
      issues: issues.has(group.id) ? 1 : 0,
      onToggle: (on) => session.updateActive((v) => ({ ...v, resourceTypes: on ? [...DEFAULT_RESOURCE_TYPES] : [] })),
      onAdd: addResources,
      onSort: () => session.updateActive((v) => ({ ...v, resourceTypes: sortResourceTypes(v.resourceTypes) })),
      onClear: () => clearSection('Resource types', (v) => ({ ...v, resourceTypes: [...DEFAULT_RESOURCE_TYPES] })),
    });

    return list;
  });
</script>

<div class:options-surface={surface === 'options'} class:popup-surface={surface === 'popup'} class="app-shell">
  <h1 class="sr-only">GHC — Global Header Control</h1>
  {#if session.loadError}
    <div class="absolute inset-0 z-10 flex items-center justify-center bg-background p-4">
      <Alert class="max-w-lg" title="Could not load profiles" description={session.loadError}>
        {#snippet action()}
          <Button class="col-start-2 w-fit" kind="secondary" size="sm" onclick={() => void session.initialize()}>Retry</Button>
        {/snippet}
      </Alert>
    </div>
  {/if}
  <div class="app-frame" aria-hidden={session.actionPickerMode || session.transferMode !== 'idle' ? 'true' : undefined} inert={!session.loaded || session.actionPickerMode || session.transferMode !== 'idle' ? true : undefined}>
    <nav class="profile-rail" aria-label="Profiles">
      <div class="brand-mark"><PixelBrandMark interactive={surface === 'options'} /><span class="brand-title">GHC</span></div>
      <div class="rail-controls">
        <Button kind="ghost" icon class={anyProfileEnabled ? 'rail-control-btn' : 'rail-control-btn is-paused'} ariaLabel={anyProfileEnabled ? 'Pause all profiles' : 'Resume all profiles'} dataTestid="toggle-all-profiles" onclick={toggleAllProfiles}>
          {#if anyProfileEnabled}<PauseIcon size={15} />{:else}<PlayIcon size={15} />{/if}
        </Button>
        <Button kind="ghost" icon class="rail-control-btn" ariaLabel="Add profile" dataTestid="add-profile" onclick={() => appendProfile(createGroup(session.state.groups.length + 1))}>
          <PlusIcon size={16} />
        </Button>
      </div>

      <div class="profile-list" role="list">
        {#each session.state.groups as item, index (item.id)}
          {@const ruleCount = countEnabledGroupRules(item, session.clockNow)}
          {@const enabled = isProfileEnabled(item, session.clockNow)}
          {@const groupIssues = issueList.filter((e) => e.groupId === item.id).length}
          <div class="profile-card" class:active={item.id === session.state.activeGroupId} class:has-issues={groupIssues > 0} data-enabled={enabled} role="listitem" ondragover={(e) => e.preventDefault()} ondrop={(e) => session.moveGroup(e.dataTransfer?.getData('text/plain') || '', item.id)}>
            <ContextMenu.Root>
              <ContextMenu.Trigger>
                {#snippet child({ props })}
                  <Button
                    {...props}
                    variant="ghost"
                    class="profile-select"
                    draggable="true"
                    aria-current={item.id === session.state.activeGroupId ? 'true' : undefined}
                    aria-label={`${item.name}, ${enabled ? pluralize(ruleCount, 'active rule') : 'paused'}, profile ${index + 1} of ${session.state.groups.length}`}
                    title={`${item.name} · ${enabled ? pluralize(ruleCount, 'active rule') : 'Paused'}`}
                    aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                    ondragstart={(e) => e.dataTransfer?.setData('text/plain', item.id)}
                    onkeydown={(e) => onProfileKeydown(e, item, index, props.onkeydown)}
                    onclick={() => item.id !== session.state.activeGroupId && void changeProfile(() => session.selectGroup(item.id))}
                  >
                    <span class="profile-badge-wrap">
                      <span>{index + 1}</span>
                      <span class="profile-status-dot" class:is-enabled={enabled} class:is-error={groupIssues > 0} aria-hidden="true"></span>
                    </span>
                    <span class="profile-copy">
                      <strong>{item.name}</strong>
                      <span class="profile-meta">{groupIssues > 0 ? pluralize(groupIssues, 'issue') : !enabled ? 'Paused' : pluralize(ruleCount, 'rule')}</span>
                    </span>
                  </Button>
                {/snippet}
              </ContextMenu.Trigger>
              <ContextMenu.Portal>
                <ContextMenu.Content data-slot="context-menu-content" class={`${MENU_CONTENT} profile-menu`} aria-label={`${item.name} quick actions`}>
                  <ContextMenu.Group>
                    <ContextMenu.Item class={MENU_ITEM} onSelect={() => void changeProfile(() => session.commit((s) => enableOnlyGroup(s, item.id)))}><CrosshairIcon size={14} /> Enable only this profile</ContextMenu.Item>
                    <ContextMenu.Item class={MENU_ITEM} onSelect={() => session.updateGroup(item.id, (v) => setProfileEnabled(v, !enabled))}>
                      {#if enabled}<PowerOffIcon size={14} /> Disable profile{:else}<PowerIcon size={14} /> Enable profile{/if}
                    </ContextMenu.Item>
                    <ContextMenu.Item class={MENU_ITEM} onSelect={() => appendProfile(duplicateGroup(item))}><CopyIcon size={14} /> Duplicate profile</ContextMenu.Item>
                    <ContextMenu.Item class={MENU_ITEM} data-variant="destructive" disabled={session.state.groups.length === 1} onSelect={() => deleteProfile(item.id)}><Trash2Icon size={14} /> Delete profile</ContextMenu.Item>
                  </ContextMenu.Group>
                </ContextMenu.Content>
              </ContextMenu.Portal>
            </ContextMenu.Root>
          </div>
        {/each}
      </div>
    </nav>

    <main class="workspace">
      <header class="flex min-h-[54px] flex-none items-center gap-2 border-b border-border bg-popover px-[14px] py-[10px]">
        <div class="profile-title min-w-0 flex-1">
          <Input aria-label="Profile name" value={group?.name || ''} oninput={(e) => session.updateActive((v) => ({ ...v, name: e.currentTarget.value }), { coalesceKey: `profile-name:${group?.id || ''}` })} />
        </div>

        {#if issueList.length}
          <button type="button" class="issue-pill" data-testid="validation-issue-pill" title="Jump to first validation issue" onclick={() => void jumpToFirstIssue()}>
            <CircleAlertIcon size={13} /><span>Not applied · {pluralize(issueList.length, 'issue')}</span>
          </button>
        {:else if saveStatusLabel}
          <span class="flex-none text-[11px] font-medium whitespace-nowrap text-secondary-foreground" role="status" aria-live="polite">{saveStatusLabel}</span>
        {/if}

        <Switch ariaLabel="Enable profile" title={activeProfileEnabled ? 'Pause this profile' : 'Enable this profile'} checked={activeProfileEnabled} onchange={(enabled) => session.updateActive((v) => setProfileEnabled(v, enabled))} />

        <div class="inline-flex flex-none items-center gap-[2px]">
          <Button kind="ghost" icon ariaLabel="Undo" title="Undo" disabled={!session.history.past.length} onclick={() => session.undo()}><Undo2Icon size={15} /></Button>
          <Button kind="ghost" icon ariaLabel="Redo" title="Redo" disabled={!session.history.future.length} onclick={() => session.redo()}><Redo2Icon size={15} /></Button>
        </div>

        {#if canOpenOptionsPage}
          <Button kind="ghost" icon ariaLabel="Open full editor" title="Open full editor in a tab" dataTestid="open-options-page" onclick={() => void chrome.runtime?.openOptionsPage?.()}><Maximize2Icon size={15} /></Button>
        {/if}

        <DropdownMenu.Root bind:open={moreOpen}>
          <DropdownMenu.Trigger bind:ref={workspaceMenuTrigger}>
            {#snippet child({ props })}
              <Button {...props} kind="ghost" icon ariaLabel="Profile and workspace actions" title="Profile and workspace actions" dataTestid="workspace-menu"><EllipsisIcon size={16} /></Button>
            {/snippet}
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content data-slot="dropdown-menu-content" sideOffset={4} class={`${MENU_CONTENT} profile-menu max-h-(--bits-dropdown-menu-content-available-height)`} align="end" onCloseAutoFocus={(e) => session.transferMode !== 'idle' && e.preventDefault()}>
              <DropdownMenu.Group>
                <DropdownMenu.Item class={MENU_ITEM} onSelect={() => appendProfile(duplicateGroup(group))}><CopyIcon size={14} /> Duplicate profile</DropdownMenu.Item>
                <DropdownMenu.Item class={MENU_ITEM} data-variant="destructive" disabled={session.state.groups.length === 1} onSelect={() => deleteProfile()}><Trash2Icon size={14} /> Delete profile</DropdownMenu.Item>
              </DropdownMenu.Group>
              <DropdownMenu.Separator class={MENU_SEP} />
              <DropdownMenu.Group>
                <DropdownMenu.Item class={MENU_ITEM} data-testid="local-import" onSelect={() => session.openImport()}><UploadIcon size={14} /> Import profiles</DropdownMenu.Item>
                <DropdownMenu.Item class={MENU_ITEM} data-testid="local-export" onSelect={() => session.openExport()}><DownloadIcon size={14} /> Export profiles</DropdownMenu.Item>
                <DropdownMenu.Item class={MENU_ITEM} data-testid="inspect-compiled-rules" onSelect={() => session.inspectRules()}><CodeIcon size={14} /> Inspect compiled rules</DropdownMenu.Item>
              </DropdownMenu.Group>
              <DropdownMenu.Separator class={MENU_SEP} />
              <DropdownMenu.Group>
                <DropdownMenu.GroupHeading class={MENU_HEADING}>Sync</DropdownMenu.GroupHeading>
                <DropdownMenu.CheckboxItem class={MENU_CHECK_ITEM} checked={session.state.syncEnabled === true} onCheckedChange={(syncEnabled) => session.commit((s) => ({ ...s, syncEnabled: Boolean(syncEnabled) }))}>
                  {#snippet children({ checked })}<span class={MENU_INDICATOR}>{#if checked}<CheckIcon />{/if}</span><CloudIcon size={14} /> Browser sync{/snippet}
                </DropdownMenu.CheckboxItem>
              </DropdownMenu.Group>
              <DropdownMenu.Separator class={MENU_SEP} />
              <DropdownMenu.Group>
                <DropdownMenu.GroupHeading class={MENU_HEADING}>Theme</DropdownMenu.GroupHeading>
                <DropdownMenu.RadioGroup value={themePreference} onValueChange={(v) => void setThemePreference(v as ThemePreference)}>
                  {#each [['light', 'Light', SunIcon], ['dark', 'Dark', MoonIcon], ['system', 'System', MonitorIcon]] as const as [val, label, Icon]}
                    <DropdownMenu.RadioItem value={val} class={MENU_CHECK_ITEM}>
                      {#snippet children({ checked })}<span class={MENU_INDICATOR}>{#if checked}<CheckIcon />{/if}</span><Icon size={14} /> {label}{/snippet}
                    </DropdownMenu.RadioItem>
                  {/each}
                </DropdownMenu.RadioGroup>
              </DropdownMenu.Group>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </header>

      {#if session.actionError || (session.saveState === 'error' && session.saveError)}
        <Alert class="error-banner" title={session.actionError ? 'Action failed' : 'Save failed'} description={session.actionError || session.saveError}>
          {#snippet action()}
            {#if session.actionError}
              <Button kind="ghost" size="sm" onclick={() => (session.actionError = '')}>Dismiss</Button>
            {:else}
              <Button kind="dangerGhost" size="sm" onclick={() => session.retry()}><RefreshCwIcon size={14} /> Retry</Button>
            {/if}
          {/snippet}
        </Alert>
      {/if}

      {#if session.undoNotice}
        <div class="undo-banner" role="status" aria-live="polite" data-testid="undo-banner">
          <span>{session.undoNotice.message}</span>
          <div class="inline-flex flex-none items-center gap-1">
            {#if session.undoNotice.canUndo && session.history.past.length}
              <Button kind="secondary" size="sm" onclick={() => session.undo()}><Undo2Icon size={13} /> Undo</Button>
            {/if}
            <Button kind="ghost" icon ariaLabel="Dismiss notice" onclick={() => session.dismissUndoNotice()}><XIcon size={14} /></Button>
          </div>
        </div>
      {/if}

      {#if !session.loaded}
        <div class="flex flex-1 flex-col gap-[10px] p-[14px]" aria-busy="true">
          {#each [0, 1, 2] as idx (idx)}
            <div data-slot="skeleton" class="h-14 flex-none rounded-(--radius-control) bg-muted animate-pulse"></div>
          {/each}
        </div>
      {:else if group}
        <div class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-[14px] pt-3 pb-4" bind:this={workspaceScroll}>
          {#if !sections.length}
            <div data-slot="empty" class="mx-auto my-6 flex w-full max-w-[380px] min-w-0 flex-1 flex-col items-center justify-center gap-4 rounded-(--radius-panel) border border-dashed border-input bg-[hsl(var(--surface-shell)/0.55)] px-4 py-5 text-center text-balance">
              <div data-slot="empty-header" class="flex max-w-sm flex-col items-center gap-2">
                <div data-slot="empty-icon" class="mb-2 flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground"><BracesIcon size={22} /></div>
                <div data-slot="empty-title" class="text-sm font-medium tracking-tight">No rules in this profile</div>
                <div data-slot="empty-description" class="text-sm/relaxed text-muted-foreground">Add a modification, then narrow it with filters when you need precise control.</div>
              </div>
              <div data-slot="empty-content" class="flex w-full max-w-sm min-w-0 flex-col items-center gap-2.5 text-sm text-balance">
                <div class="flex flex-wrap justify-center gap-2">
                  <Button kind="primary" onclick={() => openPicker('mods')}><ListPlusIcon size={15} /> Add modification</Button>
                  <Button kind="secondary" onclick={() => openPicker('filters')}><FunnelIcon size={15} /> Add filter</Button>
                </div>
                <small class="text-[12px] text-muted-foreground">Changes save automatically</small>
              </div>
            </div>
          {/if}

          <div class="flex max-w-[960px] flex-col gap-3">
            {#each sections as sec (sec.title)}
              {@const slug = sec.title.toLowerCase().replaceAll(' ', '-')}
              <section class="overflow-hidden rounded-lg border border-border bg-popover">
                <div class="section-toolbar flex min-h-[42px] items-center gap-2 border-b border-border bg-card px-[10px] py-[6px]">
                  <Checkbox ariaLabel={`Enable ${sec.title}`} checked={sec.enabled} onchange={sec.onToggle} />
                  <h2 class="m-0 min-w-0 flex-1 text-[13px] leading-[1.3] font-semibold text-foreground">{sec.title}</h2>
                  <Badge tone={sec.issues ? 'danger' : 'neutral'}>{sec.issues ? pluralize(sec.issues, 'issue') : sec.badge}</Badge>
                  <Button kind="toolbar" icon ariaLabel={`Add ${sec.title}`} dataTestid={`add-${slug}`} onclick={sec.onAdd}><PlusIcon size={15} /></Button>
                  <DropdownMenu.Root>
                    <DropdownMenu.Trigger>
                      {#snippet child({ props })}
                        <Button {...props} kind="ghost" icon ariaLabel={`${sec.title} options`} dataTestid={`section-menu-${slug}`}><EllipsisIcon size={15} /></Button>
                      {/snippet}
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Portal>
                      <DropdownMenu.Content data-slot="dropdown-menu-content" sideOffset={4} align="end" class={`${MENU_CONTENT} profile-menu`}>
                        <DropdownMenu.Group>
                          {#if sec.onSort}
                            <DropdownMenu.Item class={MENU_ITEM} onSelect={sec.onSort}><ArrowDownAZIcon size={14} /> Sort {sec.title.toLowerCase()}</DropdownMenu.Item>
                            <DropdownMenu.Separator class={MENU_SEP} />
                          {/if}
                          <DropdownMenu.Item class={MENU_ITEM} data-variant="destructive" data-testid={`clear-${slug}`} onSelect={sec.onClear}><Trash2Icon size={14} /> Clear section</DropdownMenu.Item>
                        </DropdownMenu.Group>
                      </DropdownMenu.Content>
                    </DropdownMenu.Portal>
                  </DropdownMenu.Root>
                </div>
                <RuleTables kind={sec.kind} headerTarget={sec.headerTarget} {group} {issues} now={session.clockNow} onchange={update} onCurrentHost={sec.kind === 'filters' ? updateCurrentHost : undefined} onerror={sec.kind === 'filters' ? (m) => (session.actionError = m) : undefined} />
              </section>
            {/each}
          </div>
        </div>

        <footer class="flex-none border-t border-border bg-popover px-[14px] py-[9px]">
          <div class="quick-actions flex items-center gap-[6px]">
            <Button kind="primary" dataTestid="open-action-picker" onclick={() => openPicker('mods')}><ListPlusIcon size={15} /><span>Mod</span></Button>
            <Button kind="secondary" onclick={() => openPicker('filters')}><FunnelIcon size={15} /><span>Filter</span></Button>
            {#if tabMatch}
              <span class="tab-match-indicator ms-auto flex min-w-0 items-center gap-[6px] text-[11px] whitespace-nowrap text-secondary-foreground" class:is-matched={tabMatch.kind === 'matched'} role="status" aria-atomic="true" title={describeTabMatch(tabMatch)}>
                <span class="tab-match-label flex-none font-medium">{tabMatch.kind === 'matched' ? pluralize(tabMatch.profileNames.length, 'matching profile') : TAB_MATCH_LABELS[tabMatch.kind]}</span>
                {#if 'hostname' in tabMatch}<span aria-hidden="true">·</span><span class="min-w-0 truncate">{tabMatch.hostname}</span>{/if}
              </span>
            {/if}
          </div>
        </footer>
      {/if}
    </main>
  </div>

  {#if session.actionPickerMode}
    <ActionPicker mode={session.actionPickerMode} onmode={(m) => (session.actionPickerMode = m)} onclose={() => closePicker()} {mods} {filters} />
  {/if}
  {#if session.transferMode !== 'idle'}
    <WorkspaceTransferDialog {session} onCloseAutoFocus={(e) => { e.preventDefault(); workspaceMenuTrigger?.focus(); }} />
  {/if}
</div>
