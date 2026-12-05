<script lang="ts">
  import AppWindowIcon from '@lucide/svelte/icons/app-window';
  import ArrowDownLeftIcon from '@lucide/svelte/icons/arrow-down-left';
  import ArrowUpRightIcon from '@lucide/svelte/icons/arrow-up-right';
  import BanIcon from '@lucide/svelte/icons/ban';
  import BracesIcon from '@lucide/svelte/icons/braces';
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
  import { onMount, tick } from 'svelte';
  import * as ContextMenu from '@/components/ui/context-menu/index.js';
  import * as DropdownMenu from '@/components/ui/dropdown-menu/index.js';
  import * as Alert from '@/components/ui/alert/index.js';
  import * as Empty from '@/components/ui/empty/index.js';
  import { Skeleton } from '@/components/ui/skeleton/index.js';
  import { Button as ProfileButton } from '@/components/ui/button/index.js';
  import { Input } from '@/components/ui/input/index.js';
  import Button from '@/components/ui/Button.svelte';
  import Switch from '@/components/ui/Switch.svelte';
  import { captureCurrentBrowserScope } from '@/lib/browser-scope';
  import {
    countEnabledGroupRules,
    countEnabledHeaderEntries,
    countEnabledRedirectEntries,
  } from '@/lib/dnr';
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
  import ActionPicker, { type PickerAction } from './ActionPicker.svelte';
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
    pluralize,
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
  import WorkspaceTransferDialog from './WorkspaceTransferDialog.svelte';

  let { surface }: { surface: 'popup' | 'options' } = $props();
  const session = new EditorSession();
  let pickerTrigger = $state<HTMLElement | null>(null);
  let moreOpen = $state(false);
  let workspaceMenuTrigger = $state<HTMLButtonElement | null>(null);
  let workspaceScroll = $state<HTMLDivElement>();
  let profileChangeGeneration = 0;
  let themePreference = $state<ThemePreference>(getCachedThemePreference());
  let themeSelectionChanged = false;

  const group = $derived(session.activeGroup);
  const issues = $derived(session.issues);
  const issueList = $derived(session.issueList);
  const anyProfileEnabled = $derived(session.state.groups.some((item) => item.enabled));
  const canOpenOptionsPage = $derived(
    surface === 'popup' &&
      typeof chrome !== 'undefined' &&
      typeof chrome.runtime?.openOptionsPage === 'function',
  );
  const hasRules = $derived(
    Boolean(
      group &&
        (group.requestHeaders.length ||
          group.responseHeaders.length ||
          group.filters.length ||
          group.redirects.length ||
          (group.domainFilters?.length || 0) ||
          (group.browserFilters?.length || 0) ||
          (group.requestCookies?.length || 0) ||
          (group.responseCookies?.length || 0) ||
          (group.cspDirectives?.length || 0) ||
          (group.requestMethods?.length || 0) ||
          group.autoOffAt ||
          isResourceFilterVisible(group.resourceTypes)),
    ),
  );

  onMount(() => {
    void session.initialize();
    const motionRoot = document.documentElement;
    let lastPointerX = 0;
    let lastPointerY = 0;
    let hasPointerOrigin = false;

    const isEditableTarget = (target: EventTarget | null) =>
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLElement && target.isContentEditable);

    const setPointerMode = () => {
      if (motionRoot.dataset.inputMode !== 'pointer') {
        motionRoot.dataset.inputMode = 'pointer';
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      lastPointerX = event.clientX;
      lastPointerY = event.clientY;
      hasPointerOrigin = true;
      setPointerMode();
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (!hasPointerOrigin) {
        lastPointerX = event.clientX;
        lastPointerY = event.clientY;
        hasPointerOrigin = true;
        return;
      }
      const delta = Math.hypot(event.clientX - lastPointerX, event.clientY - lastPointerY);
      if (delta > 8) {
        lastPointerX = event.clientX;
        lastPointerY = event.clientY;
        setPointerMode();
      }
    };

    const handleKeyboardMotion = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target) && event.key !== 'Tab' && event.key !== 'Escape') return;
      if (
        event.key === 'Tab' ||
        event.key === 'Escape' ||
        event.key === 'Enter' ||
        event.key === ' ' ||
        event.key === 'Home' ||
        event.key === 'End' ||
        event.key.startsWith('Arrow')
      ) {
        motionRoot.dataset.inputMode = 'keyboard';
        hasPointerOrigin = false;
      }
    };

    motionRoot.dataset.inputMode = 'pointer';
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('pointermove', handlePointerMove, { capture: true, passive: true });
    document.addEventListener('keydown', handleKeyboardMotion, true);

    const flush = () => session.flush();
    const visibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    const shortcuts = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      if (key === 'z') {
        // Never hijack native text input/textarea undo & redo.
        if (isEditableTarget(event.target)) return;
        event.preventDefault();
        if (event.shiftKey) session.redo();
        else session.undo();
      } else if (key === 's') {
        event.preventDefault();
        session.flush();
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

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('pointermove', handlePointerMove, true);
      document.removeEventListener('keydown', handleKeyboardMotion, true);
      delete motionRoot.dataset.inputMode;
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('keydown', shortcuts);
      document.removeEventListener('visibilitychange', visibility);
      systemTheme.removeEventListener('change', handleSystemThemeChange);
      unsubscribeTheme();
      profileChangeGeneration++;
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

  async function changeProfile(change: () => void) {
    const generation = ++profileChangeGeneration;
    change();
    await tick();
    if (generation !== profileChangeGeneration || !workspaceScroll) return;
    workspaceScroll.scrollTop = 0;
  }

  function selectProfile(groupId: string) {
    if (groupId === session.state.activeGroupId) return;
    void changeProfile(() => session.selectGroup(groupId));
  }

  async function focusRowById(rowId: string) {
    await tick();
    const container = workspaceScroll;
    if (!container) return;
    const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(rowId) : rowId;
    const row = container.querySelector<HTMLElement>(`[data-row-id="${escaped}"]`);
    if (!row) return;
    row.scrollIntoView({ block: 'nearest' });
    const focusTarget =
      row.querySelector<HTMLElement>('input:not([disabled]):not([type="checkbox"])') ??
      row.querySelector<HTMLElement>('button:not([disabled]), [tabindex="0"]');
    focusTarget?.focus();
  }

  async function jumpToFirstIssue() {
    const first = issueList[0];
    if (!first) return;
    if (first.groupId !== session.state.activeGroupId) {
      session.selectGroup(first.groupId);
    }
    await focusRowById(first.itemId);
  }

  function update(next: HeaderGroup, coalesceKey?: string) {
    session.updateGroup(next.id, () => next, coalesceKey ? { coalesceKey } : undefined);
  }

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

  function closePicker(restoreFocus = true) {
    session.actionPickerMode = null;
    if (restoreFocus) {
      void tick().then(() => pickerTrigger?.isConnected && pickerTrigger.focus());
    }
  }

  function openPicker(mode: 'mods' | 'filters') {
    pickerTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    moreOpen = false;
    session.actionError = '';
    session.actionPickerMode = mode;
  }

  function addRequestHeader() {
    const entry = createHeader();
    session.updateActive((value) => ({
      ...value,
      requestHeaders: [...value.requestHeaders, entry],
    }));
    closePicker(false);
    void focusRowById(entry.id);
  }

  function addResponseHeader() {
    const entry = createHeader();
    session.updateActive((value) => ({
      ...value,
      responseHeaders: [...value.responseHeaders, entry],
    }));
    closePicker(false);
    void focusRowById(entry.id);
  }

  function addCookie(target: 'request' | 'response') {
    const entry = createCookie(target === 'request' ? 'append' : 'set');
    session.updateActive((value) =>
      target === 'request'
        ? { ...value, requestCookies: [...(value.requestCookies || []), entry] }
        : { ...value, responseCookies: [...(value.responseCookies || []), entry] },
    );
    closePicker(false);
    void focusRowById(entry.id);
  }

  function addCsp() {
    const entry = createCspDirective();
    session.updateActive((value) => ({
      ...value,
      cspDirectives: [...(value.cspDirectives || []), entry],
    }));
    closePicker(false);
    void focusRowById(entry.id);
  }

  function addRedirect() {
    const entry = createRedirect();
    session.updateActive((value) => ({ ...value, redirects: [...value.redirects, entry] }));
    closePicker(false);
    void focusRowById(entry.id);
  }

  async function addUrlFilter(options: { requireHost?: boolean } = {}) {
    const groupId = group.id;
    let createdId: string | undefined;
    try {
      const pattern = await getCurrentHostRegex();
      if (!pattern && options.requireHost) {
        session.actionError = 'Current tab does not have an HTTP(S) hostname.';
        closePicker();
        return;
      }
      session.actionError = '';
      const entry = createFilter(pattern);
      createdId = entry.id;
      session.updateGroup(groupId, (value) => ({
        ...value,
        filters: [...value.filters, entry],
      }));
    } catch (error) {
      if (options.requireHost) {
        session.actionError = error instanceof Error ? error.message : String(error);
      } else {
        const entry = createFilter();
        createdId = entry.id;
        session.updateGroup(groupId, (value) => ({
          ...value,
          filters: [...value.filters, entry],
        }));
      }
    }
    closePicker(!createdId);
    if (createdId) void focusRowById(createdId);
  }

  function addDomain(target: DomainFilter['target'], excluded = false) {
    const entry: DomainFilter = {
      id: createId('domain'),
      enabled: true,
      domain: '',
      target,
      excluded,
    };
    session.updateActive((value) => ({
      ...value,
      domainFilters: [...(value.domainFilters || []), entry],
    }));
    closePicker(false);
    void focusRowById(entry.id);
  }

  async function addScope(type: BrowserScopeType) {
    const groupId = group.id;
    let createdId: string | undefined;
    try {
      const captured = await captureCurrentBrowserScope(type);
      const id = createId('scope');
      createdId = id;
      session.updateGroup(groupId, (value) => ({
        ...value,
        browserFilters: [...(value.browserFilters || []), { id, enabled: true, ...captured }],
      }));
    } catch (error) {
      session.actionError = error instanceof Error ? error.message : String(error);
    }
    closePicker(!createdId);
    if (createdId) void focusRowById(createdId);
  }

  function addMethods() {
    session.updateActive((value) => ({
      ...value,
      requestMethods: value.requestMethods?.length ? value.requestMethods : ['get'],
    }));
    closePicker();
  }

  function addResources() {
    session.updateActive((value) => ({ ...value, resourceTypes: ['main_frame'] }));
    closePicker();
  }

  function addAutoOff() {
    session.clockNow = Date.now();
    session.updateActive((value) => ({ ...value, autoOffAt: Date.now() + 30 * 60_000 }));
    closePicker();
  }

  const mods: PickerAction[] = [
    {
      title: 'Request header',
      description: 'Modify headers before a request leaves Chrome',
      category: 'Headers',
      icon: ArrowUpRightIcon,
      run: addRequestHeader,
    },
    {
      title: 'Response header',
      description: 'Rewrite headers returned by a server',
      category: 'Headers',
      icon: ArrowDownLeftIcon,
      run: addResponseHeader,
    },
    {
      title: 'Request cookie',
      description: 'Append or set a structured Cookie value',
      category: 'Cookies',
      icon: CookieIcon,
      run: () => addCookie('request'),
    },
    {
      title: 'Response cookie',
      description: 'Create or replace a Set-Cookie header',
      category: 'Cookies',
      icon: SlidersHorizontalIcon,
      run: () => addCookie('response'),
    },
    {
      title: 'Redirect URL',
      description: 'Route matching requests to another URL',
      category: 'Routing & Security',
      icon: RouteIcon,
      run: addRedirect,
    },
    {
      title: 'Content-Security-Policy',
      description: 'Build and test a CSP response header',
      category: 'Routing & Security',
      icon: ShieldCheckIcon,
      run: addCsp,
    },
  ];

  const filters: PickerAction[] = [
    {
      title: 'URL filter',
      description: 'Match request URLs with current host or custom pattern',
      category: 'URL & Domain',
      icon: FunnelIcon,
      run: () => void addUrlFilter(),
    },
    {
      title: 'Current host',
      description: 'Start with a regex for the active hostname',
      category: 'URL & Domain',
      icon: CrosshairIcon,
      run: () => void addUrlFilter({ requireHost: true }),
    },
    {
      title: 'Request domain',
      description: 'Include one request hostname',
      category: 'URL & Domain',
      icon: GlobeIcon,
      run: () => addDomain('request'),
    },
    {
      title: 'Page domain',
      description: 'Filter by the request initiator hostname',
      category: 'URL & Domain',
      icon: AppWindowIcon,
      run: () => addDomain('tab'),
    },
    {
      title: 'Excluded domain',
      description: 'Deactivate on a request hostname',
      category: 'URL & Domain',
      icon: BanIcon,
      run: () => addDomain('request', true),
    },
    {
      title: 'Current tab',
      description: 'Restrict rules to the active tab',
      category: 'Browser Scope',
      icon: LayersIcon,
      run: () => void addScope('tab'),
    },
    {
      title: 'Tab group',
      description: 'Restrict rules to the active tab group',
      category: 'Browser Scope',
      icon: FolderIcon,
      run: () => void addScope('tab-group'),
    },
    {
      title: 'Browser window',
      description: 'Restrict rules to the current window',
      category: 'Browser Scope',
      icon: MonitorIcon,
      run: () => void addScope('window'),
    },
    {
      title: 'HTTP methods',
      description: 'Start with GET requests and refine',
      category: 'Request Criteria',
      icon: BracesIcon,
      run: addMethods,
    },
    {
      title: 'Resource type',
      description: 'Start with main-frame requests only',
      category: 'Request Criteria',
      icon: FileCodeIcon,
      run: addResources,
    },
    {
      title: 'Auto-off timer',
      description: 'Deactivate this profile after 30 minutes',
      category: 'Automation',
      icon: Clock3Icon,
      run: addAutoOff,
    },
  ];

  function addProfile() {
    const next = createGroup(session.state.groups.length + 1);
    void changeProfile(() =>
      session.commit((state) => ({
        activeGroupId: next.id,
        groups: [...state.groups, next],
        syncEnabled: state.syncEnabled,
      })),
    );
  }

  function duplicateProfile(source = group) {
    const copy = duplicateGroup(source);
    moreOpen = false;
    void changeProfile(() =>
      session.commit((state) => ({
        ...state,
        activeGroupId: copy.id,
        groups: [...state.groups, copy],
      })),
    );
  }

  function enableOnlyProfile(groupId: string) {
    void changeProfile(() => session.commit((state) => enableOnlyGroup(state, groupId)));
  }

  function toggleProfile(groupId: string, enabled: boolean) {
    session.updateGroup(groupId, (value) => ({ ...value, enabled }));
  }

  function toggleAllProfiles() {
    const nextEnabled = !anyProfileEnabled;
    session.commit((state) => setAllGroupsEnabled(state, nextEnabled));
    session.showUndoNotice(nextEnabled ? 'Resumed all profiles' : 'Paused all profiles', true);
  }

  function deleteProfile(groupId = group.id) {
    if (session.state.groups.length === 1) return;
    const removed = session.state.groups.find((item) => item.id === groupId);
    moreOpen = false;
    void changeProfile(() => session.commit((state) => removeGroup(state, groupId)));
    session.showUndoNotice(`Deleted ${removed?.name || 'profile'}`, true);
  }

  function clearSection(label: string, updater: (value: HeaderGroup) => HeaderGroup) {
    session.updateActive(updater);
    session.showUndoNotice(`Cleared ${label}`, true);
  }

  function openOptionsPage() {
    if (typeof chrome !== 'undefined' && chrome.runtime?.openOptionsPage) {
      void chrome.runtime.openOptionsPage();
    }
  }

  function restoreWorkspaceMenuFocus(event: Event) {
    event.preventDefault();
    void tick().then(() => workspaceMenuTrigger?.focus({ preventScroll: true }));
  }

  function saveStatusLabel(): string {
    if (session.saveState === 'saving') return 'Saving...';
    if (session.saveState === 'error') return 'Save failed';
    if (session.saveState === 'pending') return 'Unsaved';
    return '';
  }

  function countIssuesFor(items: Array<{ id: string }>): number {
    return items.filter((item) => issues.has(item.id)).length;
  }
</script>

<div class:options-surface={surface === 'options'} class:popup-surface={surface === 'popup'} class="app-shell">
  <h1 class="sr-only">GHC — Global Header Control</h1>
  <div
    class="app-frame"
    aria-hidden={session.actionPickerMode || session.transferMode !== 'idle' ? 'true' : undefined}
    inert={!session.loaded || session.actionPickerMode || session.transferMode !== 'idle'
      ? true
      : undefined}
  >
    <nav class="profile-rail" aria-label="Profiles">
      <div class="brand-mark">
        <PixelBrandMark interactive={surface === 'options'} />
        <span class="brand-title">GHC</span>
      </div>

      <div class="rail-controls">
        <Button
          kind="ghost"
          icon
          class={anyProfileEnabled ? 'rail-control-btn' : 'rail-control-btn is-paused'}
          ariaLabel={anyProfileEnabled ? 'Pause all profiles' : 'Resume all profiles'}
          dataTestid="toggle-all-profiles"
          onclick={toggleAllProfiles}
        >
          {#if anyProfileEnabled}
            <PauseIcon size={15} />
          {:else}
            <PlayIcon size={15} />
          {/if}
        </Button>
        <Button
          kind="ghost"
          icon
          class="rail-control-btn"
          ariaLabel="Add profile"
          dataTestid="add-profile"
          onclick={addProfile}
        >
          <PlusIcon size={16} />
        </Button>
      </div>

      <div class="profile-list" role="list">
        {#each session.state.groups as item, index (item.id)}
          {@const ruleCount = countEnabledGroupRules(item, session.clockNow)}
          {@const groupIssues = issueList.filter((entry) => entry.groupId === item.id).length}
          <div
            class="profile-card"
            class:active={item.id === session.state.activeGroupId}
            class:has-issues={groupIssues > 0}
            data-enabled={item.enabled}
            role="listitem"
            ondragover={(event) => event.preventDefault()}
            ondrop={(event) =>
              session.moveGroup(event.dataTransfer?.getData('text/plain') || '', item.id)}
          >
            <ContextMenu.Root>
              <ContextMenu.Trigger>
                {#snippet child({ props })}
                  <ProfileButton
                    {...props}
                    variant="ghost"
                    class="profile-select"
                    draggable="true"
                    aria-current={item.id === session.state.activeGroupId ? 'true' : undefined}
                    aria-label={`${item.name}, ${item.enabled ? `${pluralize(ruleCount, 'active rule')}` : 'paused'}, profile ${index + 1} of ${session.state.groups.length}`}
                    title={`${item.name} · ${item.enabled ? pluralize(ruleCount, 'active rule') : 'Paused'}`}
                    aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                    ondragstart={(event) => event.dataTransfer?.setData('text/plain', item.id)}
                    onkeydown={(event) => {
                      if (typeof props.onkeydown === 'function') props.onkeydown(event);
                      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                        event.preventDefault();
                        const rect = event.currentTarget.getBoundingClientRect();
                        event.currentTarget.dispatchEvent(
                          new MouseEvent('contextmenu', {
                            bubbles: true,
                            cancelable: true,
                            clientX: rect.right,
                            clientY: rect.top,
                            button: 2,
                          }),
                        );
                        return;
                      }
                      if (!event.altKey) return;
                      if (event.key === 'ArrowUp' && index > 0) {
                        event.preventDefault();
                        session.moveGroup(item.id, session.state.groups[index - 1].id);
                      }
                      if (event.key === 'ArrowDown' && index < session.state.groups.length - 1) {
                        event.preventDefault();
                        session.moveGroup(item.id, session.state.groups[index + 1].id);
                      }
                    }}
                    onclick={() => selectProfile(item.id)}
                  >
                    <span class="profile-badge-wrap">
                      <span class="profile-number">{index + 1}</span>
                      <span
                        class="profile-status-dot"
                        class:is-enabled={item.enabled}
                        class:is-error={groupIssues > 0}
                        aria-hidden="true"
                      ></span>
                    </span>
                    <span class="profile-copy">
                      <strong>{item.name}</strong>
                      <span class="profile-meta">
                        {#if groupIssues > 0}
                          {pluralize(groupIssues, 'issue')}
                        {:else if !item.enabled}
                          Paused
                        {:else}
                          {pluralize(ruleCount, 'rule')}
                        {/if}
                      </span>
                    </span>
                  </ProfileButton>
                {/snippet}
              </ContextMenu.Trigger>
              <ContextMenu.Content class="profile-menu" aria-label={`${item.name} quick actions`}>
                <ContextMenu.Group>
                  <ContextMenu.Item onSelect={() => enableOnlyProfile(item.id)}>
                    <CrosshairIcon size={14} />
                    Enable only this profile
                  </ContextMenu.Item>
                  <ContextMenu.Item onSelect={() => toggleProfile(item.id, !item.enabled)}>
                    {#if item.enabled}
                      <PowerOffIcon size={14} />
                      Disable profile
                    {:else}
                      <PowerIcon size={14} />
                      Enable profile
                    {/if}
                  </ContextMenu.Item>
                  <ContextMenu.Item onSelect={() => duplicateProfile(item)}>
                    <CopyIcon size={14} />
                    Duplicate profile
                  </ContextMenu.Item>
                  <ContextMenu.Item
                    variant="destructive"
                    disabled={session.state.groups.length === 1}
                    onSelect={() => deleteProfile(item.id)}
                  >
                    <Trash2Icon size={14} />
                    Delete profile
                  </ContextMenu.Item>
                </ContextMenu.Group>
              </ContextMenu.Content>
            </ContextMenu.Root>
          </div>
        {/each}
      </div>
    </nav>

    <main class="workspace">
      <header class="command-bar">
        <div class="profile-title">
          <Input
            aria-label="Profile name"
            value={group?.name || ''}
            oninput={(event) =>
              session.updateActive(
                (value) => ({ ...value, name: event.currentTarget.value }),
                { coalesceKey: `profile-name:${group?.id || ''}` },
              )}
          />
        </div>

        {#if issueList.length > 0}
          <button
            type="button"
            class="issue-pill"
            data-testid="validation-issue-pill"
            title="Jump to first validation issue"
            onclick={() => void jumpToFirstIssue()}
          >
            <CircleAlertIcon size={13} />
            <span>Not applied · {pluralize(issueList.length, 'issue')}</span>
          </button>
        {:else if saveStatusLabel()}
          <span class="save-status" role="status" aria-live="polite">{saveStatusLabel()}</span>
        {/if}

        <Switch
          ariaLabel="Enable profile"
          title={group?.enabled ? 'Pause this profile' : 'Enable this profile'}
          checked={group?.enabled || false}
          onchange={(enabled) => session.updateActive((value) => ({ ...value, enabled }))}
        />

        <div class="history-actions">
          <Button
            kind="ghost"
            icon
            ariaLabel="Undo"
            title="Undo"
            disabled={!session.history.past.length}
            onclick={() => session.undo()}
          >
            <Undo2Icon size={15} />
          </Button>
          <Button
            kind="ghost"
            icon
            ariaLabel="Redo"
            title="Redo"
            disabled={!session.history.future.length}
            onclick={() => session.redo()}
          >
            <Redo2Icon size={15} />
          </Button>
        </div>

        {#if canOpenOptionsPage}
          <Button
            kind="ghost"
            icon
            ariaLabel="Open full editor"
            title="Open full editor in a tab"
            dataTestid="open-options-page"
            onclick={openOptionsPage}
          >
            <Maximize2Icon size={15} />
          </Button>
        {/if}

        <DropdownMenu.Root bind:open={moreOpen}>
          <DropdownMenu.Trigger bind:ref={workspaceMenuTrigger}>
            {#snippet child({ props })}
              <Button
                {...props}
                kind="ghost"
                icon
                ariaLabel="Profile and workspace actions"
                title="Profile and workspace actions"
                dataTestid="workspace-menu"
              >
                <EllipsisIcon size={16} />
              </Button>
            {/snippet}
          </DropdownMenu.Trigger>
          <DropdownMenu.Content
            class="profile-menu workspace-menu"
            align="end"
            onCloseAutoFocus={(event) => {
              if (session.transferMode !== 'idle') event.preventDefault();
            }}
          >
            <DropdownMenu.Group>
              <DropdownMenu.Item onSelect={() => duplicateProfile()}>
                <CopyIcon size={14} />
                Duplicate profile
              </DropdownMenu.Item>
              <DropdownMenu.Item
                variant="destructive"
                disabled={session.state.groups.length === 1}
                onSelect={() => deleteProfile()}
              >
                <Trash2Icon size={14} />
                Delete profile
              </DropdownMenu.Item>
            </DropdownMenu.Group>
            <DropdownMenu.Separator />
            <DropdownMenu.Group>
              <DropdownMenu.Item data-testid="local-import" onSelect={() => session.openImport()}>
                <UploadIcon size={14} />
                Import profiles
              </DropdownMenu.Item>
              <DropdownMenu.Item data-testid="local-export" onSelect={() => session.openExport()}>
                <DownloadIcon size={14} />
                Export profiles
              </DropdownMenu.Item>
              <DropdownMenu.Item
                data-testid="inspect-compiled-rules"
                onSelect={() => session.inspectRules()}
              >
                <CodeIcon size={14} />
                Inspect compiled rules
              </DropdownMenu.Item>
            </DropdownMenu.Group>
            <DropdownMenu.Separator />
            <DropdownMenu.Group>
              <DropdownMenu.GroupHeading>Sync</DropdownMenu.GroupHeading>
              <DropdownMenu.CheckboxItem
                checked={session.state.syncEnabled === true}
                onCheckedChange={(syncEnabled) =>
                  session.commit((state) => ({ ...state, syncEnabled: Boolean(syncEnabled) }))}
              >
                <CloudIcon size={14} />
                Browser sync
              </DropdownMenu.CheckboxItem>
            </DropdownMenu.Group>
            <DropdownMenu.Separator />
            <DropdownMenu.Group>
              <DropdownMenu.GroupHeading>Theme</DropdownMenu.GroupHeading>
              <DropdownMenu.RadioGroup
                value={themePreference}
                onValueChange={(value) => void setThemePreference(value as ThemePreference)}
              >
                <DropdownMenu.RadioItem value="light">
                  <SunIcon size={14} />
                  Light
                </DropdownMenu.RadioItem>
                <DropdownMenu.RadioItem value="dark">
                  <MoonIcon size={14} />
                  Dark
                </DropdownMenu.RadioItem>
                <DropdownMenu.RadioItem value="system">
                  <MonitorIcon size={14} />
                  System
                </DropdownMenu.RadioItem>
              </DropdownMenu.RadioGroup>
            </DropdownMenu.Group>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </header>

      {#if session.actionError || (session.saveState === 'error' && session.saveError)}
        <Alert.Root variant="destructive" class="error-banner">
          <CircleAlertIcon size={16} />
          <div>
            <Alert.Title>{session.actionError ? 'Action failed' : 'Save failed'}</Alert.Title>
            <Alert.Description>{session.actionError || session.saveError}</Alert.Description>
          </div>
          {#if session.actionError}
            <Button kind="ghost" size="sm" onclick={() => (session.actionError = '')}>
              Dismiss
            </Button>
          {:else}
            <Button kind="dangerGhost" size="sm" onclick={() => session.retry()}>
              <RefreshCwIcon size={14} />
              Retry
            </Button>
          {/if}
        </Alert.Root>
      {/if}

      {#if session.undoNotice}
        <div class="undo-banner" role="status" aria-live="polite" data-testid="undo-banner">
          <span>{session.undoNotice.message}</span>
          <div class="undo-banner-actions">
            {#if session.undoNotice.canUndo && session.history.past.length > 0}
              <Button kind="secondary" size="sm" onclick={() => session.undo()}>
                <Undo2Icon size={13} />
                Undo
              </Button>
            {/if}
            <Button
              kind="ghost"
              icon
              ariaLabel="Dismiss notice"
              onclick={() => session.dismissUndoNotice()}
            >
              <XIcon size={14} />
            </Button>
          </div>
        </div>
      {/if}

      {#if !session.loaded}
        <div class="loading-state" aria-busy="true">
          <Skeleton />
          <Skeleton />
          <Skeleton />
        </div>
      {:else if group}
        <div class="workspace-scroll" bind:this={workspaceScroll}>
          {#if !hasRules}
            <Empty.Root class="empty-state">
              <Empty.Header>
                <Empty.Media variant="icon">
                  <BracesIcon size={22} />
                </Empty.Media>
                <Empty.Title>No rules in this profile</Empty.Title>
                <Empty.Description>
                  Add a modification, then narrow it with filters when you need precise control.
                </Empty.Description>
              </Empty.Header>
              <Empty.Content>
                <div class="empty-actions">
                  <Button kind="primary" onclick={() => openPicker('mods')}>
                    <ListPlusIcon size={15} />
                    Add modification
                  </Button>
                  <Button kind="secondary" onclick={() => openPicker('filters')}>
                    <FunnelIcon size={15} />
                    Add filter
                  </Button>
                </div>
                <small>Changes save automatically</small>
              </Empty.Content>
            </Empty.Root>
          {/if}

          <div class="rule-list">
            {#if group.requestHeaders.length}
              <RuleSection
                title="Request headers"
                enabled={group.requestHeaders.some((item) => item.enabled)}
                badge={`${countEnabledHeaderEntries(group.requestHeaders, 'request')} active`}
                issues={countIssuesFor(group.requestHeaders)}
                onToggle={(enabled) =>
                  session.updateActive((value) => ({
                    ...value,
                    requestHeaders: value.requestHeaders.map((item) => ({ ...item, enabled })),
                  }))}
                onAdd={addRequestHeader}
                onSort={() =>
                  session.updateActive((value) => ({
                    ...value,
                    requestHeaders: sortHeaders(value.requestHeaders),
                  }))}
                onClear={() =>
                  clearSection('Request headers', (value) => ({ ...value, requestHeaders: [] }))}
              >
                <RuleTables
                  kind="headers"
                  {group}
                  {issues}
                  now={session.clockNow}
                  headerTarget="request"
                  onchange={update}
                />
              </RuleSection>
            {/if}

            {#if group.responseHeaders.length}
              <RuleSection
                title="Response headers"
                enabled={group.responseHeaders.some((item) => item.enabled)}
                badge={`${countEnabledHeaderEntries(group.responseHeaders, 'response')} active`}
                issues={countIssuesFor(group.responseHeaders)}
                onToggle={(enabled) =>
                  session.updateActive((value) => ({
                    ...value,
                    responseHeaders: value.responseHeaders.map((item) => ({ ...item, enabled })),
                  }))}
                onAdd={addResponseHeader}
                onSort={() =>
                  session.updateActive((value) => ({
                    ...value,
                    responseHeaders: sortHeaders(value.responseHeaders),
                  }))}
                onClear={() =>
                  clearSection('Response headers', (value) => ({ ...value, responseHeaders: [] }))}
              >
                <RuleTables
                  kind="headers"
                  {group}
                  {issues}
                  now={session.clockNow}
                  headerTarget="response"
                  onchange={update}
                />
              </RuleSection>
            {/if}

            {#if (group.requestCookies?.length || 0) + (group.responseCookies?.length || 0)}
              {@const allCookies = [
                ...(group.requestCookies || []),
                ...(group.responseCookies || []),
              ]}
              <RuleSection
                title="Cookies"
                enabled={allCookies.some((item) => item.enabled)}
                badge={`${allCookies.filter((item) => item.enabled && item.name.trim()).length} active`}
                issues={countIssuesFor(allCookies)}
                onToggle={(enabled) =>
                  session.updateActive((value) => ({
                    ...value,
                    requestCookies: (value.requestCookies || []).map((item) => ({
                      ...item,
                      enabled,
                    })),
                    responseCookies: (value.responseCookies || []).map((item) => ({
                      ...item,
                      enabled,
                    })),
                  }))}
                onAdd={() => addCookie('request')}
                onSort={() =>
                  session.updateActive((value) => ({
                    ...value,
                    requestCookies: sortBy(value.requestCookies || [], (item) => item.name),
                    responseCookies: sortBy(value.responseCookies || [], (item) => item.name),
                  }))}
                onClear={() =>
                  clearSection('Cookies', (value) => ({
                    ...value,
                    requestCookies: [],
                    responseCookies: [],
                  }))}
              >
                <RuleTables kind="cookies" {group} {issues} now={session.clockNow} onchange={update} />
              </RuleSection>
            {/if}

            {#if group.cspDirectives?.length}
              <RuleSection
                title="Content Security Policy"
                enabled={group.cspDirectives.some((item) => item.enabled)}
                badge={`${group.cspDirectives.filter((item) => item.enabled && item.name.trim()).length} active`}
                issues={countIssuesFor(group.cspDirectives)}
                onToggle={(enabled) =>
                  session.updateActive((value) => ({
                    ...value,
                    cspDirectives: (value.cspDirectives || []).map((item) => ({
                      ...item,
                      enabled,
                    })),
                  }))}
                onAdd={addCsp}
                onSort={() =>
                  session.updateActive((value) => ({
                    ...value,
                    cspDirectives: sortBy(value.cspDirectives || [], (item) => item.name),
                  }))}
                onClear={() =>
                  clearSection('Content Security Policy', (value) => ({
                    ...value,
                    cspDirectives: [],
                  }))}
              >
                <RuleTables kind="csp" {group} {issues} now={session.clockNow} onchange={update} />
              </RuleSection>
            {/if}

            {#if group.requestHeaders.some((item) => isNamedHeader(item, 'Cookie')) || group.responseHeaders.some((item) => isNamedHeader(item, 'Set-Cookie'))}
              <RuleSection
                title="Cookie headers"
                enabled={[...group.requestHeaders, ...group.responseHeaders].some(
                  (item) =>
                    item.enabled &&
                    (isNamedHeader(item, 'Cookie') || isNamedHeader(item, 'Set-Cookie')),
                )}
                badge="shortcut"
                onToggle={(enabled) =>
                  session.updateActive((value) => ({
                    ...value,
                    requestHeaders: value.requestHeaders.map((item) =>
                      isNamedHeader(item, 'Cookie') ? { ...item, enabled } : item,
                    ),
                    responseHeaders: value.responseHeaders.map((item) =>
                      isNamedHeader(item, 'Set-Cookie') ? { ...item, enabled } : item,
                    ),
                  }))}
                onAdd={() =>
                  session.updateActive((value) => ({
                    ...value,
                    requestHeaders: upsertNamedHeader(value.requestHeaders, 'Cookie', {
                      enabled: true,
                    }),
                  }))}
                onSort={() =>
                  session.updateActive((value) => ({
                    ...value,
                    requestHeaders: sortHeaders(value.requestHeaders),
                    responseHeaders: sortHeaders(value.responseHeaders),
                  }))}
                onClear={() =>
                  clearSection('Cookie headers', (value) => ({
                    ...value,
                    requestHeaders: value.requestHeaders.filter(
                      (item) => !isNamedHeader(item, 'Cookie'),
                    ),
                    responseHeaders: value.responseHeaders.filter(
                      (item) => !isNamedHeader(item, 'Set-Cookie'),
                    ),
                  }))}
              >
                <RuleTables
                  kind="cookie-shortcuts"
                  {group}
                  {issues}
                  now={session.clockNow}
                  onchange={update}
                />
              </RuleSection>
            {/if}

            {#if group.filters.length}
              <RuleSection
                title="URL filters"
                enabled={group.filters.some((item) => item.enabled)}
                badge={group.filters.some((item) => item.enabled) ? 'limited' : 'all requests'}
                issues={countIssuesFor(group.filters)}
                onToggle={(enabled) =>
                  session.updateActive((value) => ({
                    ...value,
                    filters: value.filters.map((item) => ({ ...item, enabled })),
                  }))}
                onAdd={() => void addUrlFilter()}
                onSort={() =>
                  session.updateActive((value) => ({
                    ...value,
                    filters: sortBy(value.filters, (item) => item.pattern),
                  }))}
                onClear={() => clearSection('URL filters', (value) => ({ ...value, filters: [] }))}
              >
                <RuleTables
                  kind="filters"
                  {group}
                  {issues}
                  now={session.clockNow}
                  onchange={update}
                  onCurrentHost={updateCurrentHost}
                  onerror={(message) => (session.actionError = message)}
                />
              </RuleSection>
            {/if}

            {#if group.domainFilters?.length}
              <RuleSection
                title="Domain filters"
                enabled={group.domainFilters.some((item) => item.enabled)}
                badge={`${group.domainFilters.filter((item) => item.enabled && item.domain.trim()).length} active`}
                issues={countIssuesFor(group.domainFilters)}
                onToggle={(enabled) =>
                  session.updateActive((value) => ({
                    ...value,
                    domainFilters: (value.domainFilters || []).map((item) => ({
                      ...item,
                      enabled,
                    })),
                  }))}
                onAdd={() => addDomain('request')}
                onSort={() =>
                  session.updateActive((value) => ({
                    ...value,
                    domainFilters: sortBy(value.domainFilters || [], (item) => item.domain),
                  }))}
                onClear={() =>
                  clearSection('Domain filters', (value) => ({ ...value, domainFilters: [] }))}
              >
                <RuleTables kind="domains" {group} {issues} now={session.clockNow} onchange={update} />
              </RuleSection>
            {/if}

            {#if group.browserFilters?.length}
              <RuleSection
                title="Browser scopes"
                enabled={group.browserFilters.some((item) => item.enabled)}
                badge={`${group.browserFilters.filter((item) => item.enabled).length} active`}
                issues={countIssuesFor(group.browserFilters)}
                onToggle={(enabled) =>
                  session.updateActive((value) => ({
                    ...value,
                    browserFilters: (value.browserFilters || []).map((item) => ({
                      ...item,
                      enabled,
                    })),
                  }))}
                onAdd={() => void addScope('tab')}
                onSort={() =>
                  session.updateActive((value) => ({
                    ...value,
                    browserFilters: sortBy(value.browserFilters || [], (item) => item.label),
                  }))}
                onClear={() =>
                  clearSection('Browser scopes', (value) => ({ ...value, browserFilters: [] }))}
              >
                <RuleTables kind="scopes" {group} {issues} now={session.clockNow} onchange={update} />
              </RuleSection>
            {/if}

            {#if group.requestMethods?.length}
              <RuleSection
                title="Request methods"
                enabled={group.requestMethods.length > 0}
                badge={`${group.requestMethods.length} active`}
                onToggle={(enabled) =>
                  session.updateActive((value) => ({
                    ...value,
                    requestMethods: enabled ? ['get'] : [],
                  }))}
                onAdd={addMethods}
                onSort={() =>
                  session.updateActive((value) => ({
                    ...value,
                    requestMethods: REQUEST_METHODS.filter((item) =>
                      value.requestMethods?.includes(item),
                    ),
                  }))}
                onClear={() =>
                  clearSection('Request methods', (value) => ({ ...value, requestMethods: [] }))}
              >
                <RuleTables kind="methods" {group} {issues} now={session.clockNow} onchange={update} />
              </RuleSection>
            {/if}

            {#if group.autoOffAt}
              <RuleSection
                title="Auto off"
                enabled={group.autoOffAt > session.clockNow}
                badge={group.autoOffAt > session.clockNow ? 'scheduled' : 'expired'}
                canSort={false}
                onToggle={(enabled) =>
                  session.updateActive((value) => ({
                    ...value,
                    autoOffAt: enabled ? Date.now() + 30 * 60_000 : undefined,
                  }))}
                onAdd={addAutoOff}
                onClear={() =>
                  clearSection('Auto off timer', (value) => ({ ...value, autoOffAt: undefined }))}
              >
                <RuleTables kind="auto-off" {group} {issues} now={session.clockNow} onchange={update} />
              </RuleSection>
            {/if}

            {#if group.redirects.length}
              <RuleSection
                title="URL redirects"
                enabled={group.redirects.some((item) => item.enabled)}
                badge={group.filters.some((item) => item.enabled && item.pattern.trim()) ||
                group.redirects.some((item) => item.sourcePattern?.trim())
                  ? `${countEnabledRedirectEntries(group.redirects)} active`
                  : 'needs filter'}
                issues={countIssuesFor(group.redirects)}
                onToggle={(enabled) =>
                  session.updateActive((value) => ({
                    ...value,
                    redirects: value.redirects.map((item) => ({ ...item, enabled })),
                  }))}
                onAdd={addRedirect}
                onSort={() =>
                  session.updateActive((value) => ({
                    ...value,
                    redirects: sortBy(value.redirects, (item) => item.targetUrl),
                  }))}
                onClear={() =>
                  clearSection('URL redirects', (value) => ({ ...value, redirects: [] }))}
              >
                <RuleTables
                  kind="redirects"
                  {group}
                  {issues}
                  now={session.clockNow}
                  onchange={update}
                />
              </RuleSection>
            {/if}

            {#if isResourceFilterVisible(group.resourceTypes)}
              <RuleSection
                title="Resource types"
                enabled={group.resourceTypes.length > 0}
                badge={group.resourceTypes.length === RESOURCE_TYPES.length
                  ? 'all'
                  : `${group.resourceTypes.length} active`}
                issues={issues.has(group.id) ? 1 : 0}
                onToggle={(enabled) =>
                  session.updateActive((value) => ({
                    ...value,
                    resourceTypes: enabled ? [...DEFAULT_RESOURCE_TYPES] : [],
                  }))}
                onAdd={addResources}
                onSort={() =>
                  session.updateActive((value) => ({
                    ...value,
                    resourceTypes: sortResourceTypes(value.resourceTypes),
                  }))}
                onClear={() =>
                  clearSection('Resource types', (value) => ({
                    ...value,
                    resourceTypes: [...DEFAULT_RESOURCE_TYPES],
                  }))}
              >
                <RuleTables
                  kind="resources"
                  {group}
                  {issues}
                  now={session.clockNow}
                  onchange={update}
                />
              </RuleSection>
            {/if}
          </div>
        </div>

        <WorkspaceFooter
          tabMatch={surface === 'popup' ? session.tabMatch : undefined}
          onmod={() => openPicker('mods')}
          onfilter={() => openPicker('filters')}
        />
      {/if}
    </main>
  </div>

  {#if session.actionPickerMode}
    <ActionPicker
      mode={session.actionPickerMode}
      onmode={(mode) => (session.actionPickerMode = mode)}
      onclose={() => closePicker()}
      {mods}
      {filters}
    />
  {/if}
  {#if session.transferMode !== 'idle'}
    <WorkspaceTransferDialog {session} onCloseAutoFocus={restoreWorkspaceMenuFocus} />
  {/if}
</div>
