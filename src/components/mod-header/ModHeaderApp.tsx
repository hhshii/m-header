import {
  CircleAlert,
  ArrowDownAZ,
  Check,
  Cookie,
  Download,
  ExternalLink,
  Filter,
  Folder,
  Globe2,
  GripVertical,
  ListPlus,
  Plus,
  Redo2,
  ScrollText,
  ShieldCheck,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentType, SVGProps } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { getCurrentHostRegex } from '@/lib/current-host';
import {
  createDebouncedSaver,
  type DebouncedSaver,
  type DebouncedSaveStatus,
} from '@/lib/debounced-save';
import {
  compileDynamicRules,
  countEnabledGroupRules,
  countEnabledHeaderEntries,
  countEnabledRedirectEntries,
  isRequestHeaderAppendSupported,
} from '@/lib/dnr';
import { createId } from '@/lib/ids';
import { parsePortableState, stringifyPortableState } from '@/lib/portable-state';
import { DEFAULT_RESOURCE_TYPES, RESOURCE_TYPES, resourceTypeLabel } from '@/lib/resource-types';
import { DEFAULT_STATE } from '@/lib/sample-state';
import { loadHeaderState, saveHeaderState, subscribeHeaderState } from '@/lib/storage';
import type {
  HeaderGroup,
  HeaderOperation,
  HeaderState,
  RequestHeaderEntry,
  ResourceType,
  UrlFilter,
  UrlRedirect,
} from '@/lib/types';
import { cn } from '@/lib/utils';
import { groupViewKey } from './group-view-key';

type Surface = 'popup' | 'options';
type HeaderTarget = 'request' | 'response';

type Props = {
  surface: Surface;
};

type HistoryState = {
  past: HeaderState[];
  future: HeaderState[];
};

export function ModHeaderApp({ surface }: Props) {
  const [state, setState] = useState<HeaderState>(DEFAULT_STATE);
  const stateRef = useRef<HeaderState>(DEFAULT_STATE);
  const sourceIdRef = useRef<string | null>(null);
  const [history, setHistory] = useState<HistoryState>({ past: [], future: [] });
  const [loaded, setLoaded] = useState(false);
  const [saveState, setSaveState] = useState<DebouncedSaveStatus>('idle');
  const [saveError, setSaveError] = useState('');
  const [transferMode, setTransferMode] = useState<'idle' | 'export' | 'import'>('idle');
  const [transferText, setTransferText] = useState('');
  const [transferMessage, setTransferMessage] = useState('');
  const [actionPickerMode, setActionPickerMode] = useState<'mods' | 'filters' | null>(null);
  const saverRef = useRef<DebouncedSaver<HeaderState> | null>(null);

  if (!sourceIdRef.current) sourceIdRef.current = createId('editor');

  if (!saverRef.current) {
    saverRef.current = createDebouncedSaver({
      delayMs: 450,
      save: async (nextState) =>
        saveHeaderState(nextState, { sourceId: sourceIdRef.current || undefined }),
      onStatus: (status, error) => {
        setSaveState(status);
        setSaveError(error || '');
      },
    });
  }

  useEffect(() => {
    let active = true;
    loadHeaderState().then((nextState) => {
      if (!active) return;
      stateRef.current = nextState;
      setState(nextState);
      setLoaded(true);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!loaded) return;

    return subscribeHeaderState((nextState, metadata) => {
      if (metadata.sourceId === sourceIdRef.current) return;
      if (JSON.stringify(nextState) === JSON.stringify(stateRef.current)) return;

      saverRef.current?.cancelPending();
      stateRef.current = nextState;
      setHistory({ past: [], future: [] });
      setState(nextState);
      setSaveState('saved');
      setSaveError('');
    });
  }, [loaded]);

  useEffect(() => {
    const saver = saverRef.current;

    function flushPendingSave() {
      void saver?.flush();
    }

    function flushWhenHidden() {
      if (document.visibilityState === 'hidden') flushPendingSave();
    }

    window.addEventListener('pagehide', flushPendingSave);
    document.addEventListener('visibilitychange', flushWhenHidden);

    return () => {
      window.removeEventListener('pagehide', flushPendingSave);
      document.removeEventListener('visibilitychange', flushWhenHidden);
      void saver?.dispose();
    };
  }, []);

  const activeGroup = useMemo(() => {
    return state.groups.find((group) => group.id === state.activeGroupId) || state.groups[0];
  }, [state]);
  const activeGroupNumber = Math.max(
    1,
    state.groups.findIndex((group) => group.id === activeGroup?.id) + 1,
  );

  const localRuleCount = useMemo(() => compileDynamicRules(state).length, [state]);
  const activeRuleCount = useMemo(() => countEnabledGroupRules(activeGroup), [activeGroup]);

  function updateActiveGroup(updater: (group: HeaderGroup) => HeaderGroup) {
    updateGroup(activeGroup.id, updater);
  }

  function selectGroup(groupId: string) {
    const next = { ...stateRef.current, activeGroupId: groupId };
    stateRef.current = next;
    setState(next);
    scheduleSave(next);
  }

  function updateGroup(groupId: string, updater: (group: HeaderGroup) => HeaderGroup) {
    commitState((current) => ({
      ...current,
      groups: current.groups.map((group) => (group.id === groupId ? updater(group) : group)),
    }));
  }

  function commitState(updater: (current: HeaderState) => HeaderState) {
    const current = stateRef.current;
    const next = updater(current);

    stateRef.current = next;
    setHistory((currentHistory) => ({
      past: [...currentHistory.past.slice(-49), current],
      future: [],
    }));
    setState(next);
    scheduleSave(next);
  }

  function undoLastChange() {
    const previous = history.past[history.past.length - 1];
    if (!previous) return;

    setHistory({
      past: history.past.slice(0, -1),
      future: [stateRef.current, ...history.future.slice(0, 49)],
    });
    stateRef.current = previous;
    setState(previous);
    scheduleSave(previous);
  }

  function scheduleSave(nextState: HeaderState) {
    if (!loaded) return;
    saverRef.current?.schedule(nextState);
  }

  function addGroup() {
    const nextGroup: HeaderGroup = {
      id: createId('profile'),
      name: `Profile ${state.groups.length + 1}`,
      enabled: true,
      requestHeaders: [],
      responseHeaders: [],
      filters: [],
      redirects: [],
      resourceTypes: DEFAULT_RESOURCE_TYPES,
    };
    commitState((current) => ({
      activeGroupId: nextGroup.id,
      groups: [...current.groups, nextGroup],
    }));
  }

  function removeActiveGroup() {
    if (state.groups.length === 1) return;
    commitState((current) => {
      const groups = current.groups.filter((group) => group.id !== activeGroup.id);
      return {
        activeGroupId: groups[0].id,
        groups,
      };
    });
  }

  function duplicateActiveGroup() {
    const copy: HeaderGroup = {
      ...activeGroup,
      id: createId('profile'),
      name: `${activeGroup.name} Copy`,
      requestHeaders: activeGroup.requestHeaders.map((header) => ({
        ...header,
        id: createId('header'),
      })),
      responseHeaders: activeGroup.responseHeaders.map((header) => ({
        ...header,
        id: createId('header'),
      })),
      filters: activeGroup.filters.map((filter) => ({ ...filter, id: createId('filter') })),
      redirects: activeGroup.redirects.map((redirect) => ({
        ...redirect,
        id: createId('redirect'),
      })),
      resourceTypes: [...activeGroup.resourceTypes],
    };
    commitState((current) => ({
      activeGroupId: copy.id,
      groups: [...current.groups, copy],
    }));
  }

  function openActionPicker(mode: 'mods' | 'filters' = 'mods') {
    setActionPickerMode(mode);
  }

  function closeActionPicker() {
    setActionPickerMode(null);
  }

  function addRequestHeader() {
    updateActiveGroup((group) => ({
      ...group,
      requestHeaders: [...group.requestHeaders, createHeader()],
    }));
    closeActionPicker();
  }

  function addResponseHeader() {
    updateActiveGroup((group) => ({
      ...group,
      responseHeaders: [...group.responseHeaders, createHeader()],
    }));
    closeActionPicker();
  }

  function addRedirect() {
    updateActiveGroup((group) => ({
      ...group,
      redirects: [...group.redirects, createRedirect()],
    }));
    closeActionPicker();
  }

  function addCookieHeader() {
    updateActiveGroup((group) => ({
      ...group,
      requestHeaders: upsertNamedHeader(group.requestHeaders, 'Cookie', {
        enabled: true,
        operation: 'append',
      }),
    }));
    closeActionPicker();
  }

  function addSetCookieHeader() {
    updateActiveGroup((group) => ({
      ...group,
      responseHeaders: upsertNamedHeader(group.responseHeaders, 'Set-Cookie', {
        enabled: true,
      }),
    }));
    closeActionPicker();
  }

  function addUrlFilter() {
    void addCurrentHostFilter((filter) => {
      updateActiveGroup((group) => ({
        ...group,
        filters: [...group.filters, filter],
      }));
      closeActionPicker();
    });
  }

  function addResourceFilter() {
    updateActiveGroup((group) => ({
      ...group,
      resourceTypes: ['main_frame'],
    }));
    closeActionPicker();
  }

  function openExportPanel() {
    setTransferText(stringifyPortableState(state));
    setTransferMessage('Export ready');
    setTransferMode('export');
  }

  function openImportPanel() {
    setTransferText('');
    setTransferMessage('');
    setTransferMode('import');
  }

  function applyImport() {
    const result = parsePortableState(transferText);

    if (!result.ok) {
      setTransferMessage(result.error);
      return;
    }

    commitState(() => result.state);
    setTransferMessage(`Imported ${result.state.groups.length} profiles`);
    setTransferMode('idle');
    setTransferText('');
  }

  if (!activeGroup) {
    return null;
  }

  return (
    <main
      className={cn(
        'relative flex overflow-hidden bg-background text-foreground',
        surface === 'options'
          ? 'options-surface h-screen justify-center p-4'
          : 'h-[640px] w-[540px]',
      )}
    >
      <motion.div
        layout
        className={cn(
          'motion-surface flex overflow-hidden border border-border bg-background',
          surface === 'options'
            ? 'h-[calc(100vh-2rem)] w-full max-w-5xl'
            : 'h-full w-full border-0',
        )}
      >
        <ProfileRail
          groups={state.groups}
          activeGroupId={state.activeGroupId}
          onSelect={selectGroup}
          onAdd={addGroup}
        />
        <section className="app-workspace flex min-w-0 flex-1 flex-col">
          <HeaderBar
            group={activeGroup}
            groupNumber={activeGroupNumber}
            status={saveState}
            ruleCount={activeRuleCount}
            onChangeName={(name) => updateActiveGroup((group) => ({ ...group, name }))}
            onToggle={(enabled) => updateActiveGroup((group) => ({ ...group, enabled }))}
            onOpenActionPicker={() => openActionPicker('mods')}
            onDuplicate={duplicateActiveGroup}
            onRemove={removeActiveGroup}
            onUndo={undoLastChange}
            undoDisabled={history.past.length === 0}
            removeDisabled={state.groups.length === 1}
          />
          <AnimatePresence initial={false}>
            {saveState === 'error' && saveError ? (
              <motion.div
                role="alert"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                className="flex shrink-0 items-start gap-2 overflow-hidden border-b border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                <span className="min-w-0 break-words">
                  <strong className="font-semibold">Save failed:</strong> {saveError}
                </span>
              </motion.div>
            ) : null}
          </AnimatePresence>

          <div
            key={groupViewKey(activeGroup.id)}
            className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
          >
            <LayoutGroup id="rule-sections">
              <AnimatePresence initial={false} mode="popLayout">
                {activeGroup.requestHeaders.length > 0 ? (
                  <RuleSection
                    key="request-headers"
                    title="Request headers"
                    checked={activeGroup.requestHeaders.some((header) => header.enabled)}
                    badge={`${countEnabledHeaderEntries(activeGroup.requestHeaders, 'request')} active`}
                    onToggle={(enabled) => {
                      updateActiveGroup((group) => ({
                        ...group,
                        requestHeaders: group.requestHeaders.map((header) => ({
                          ...header,
                          enabled,
                        })),
                      }));
                    }}
                    onAdd={() => {
                      updateActiveGroup((group) => ({
                        ...group,
                        requestHeaders: [...group.requestHeaders, createHeader()],
                      }));
                    }}
                    onClear={() => updateActiveGroup((group) => ({ ...group, requestHeaders: [] }))}
                    onSort={() =>
                      updateActiveGroup((group) => ({
                        ...group,
                        requestHeaders: sortHeaders(group.requestHeaders),
                      }))
                    }
                  >
                    <HeaderTable
                      addLabel="Add request header"
                      headers={activeGroup.requestHeaders}
                      scope="request"
                      onChange={(requestHeaders) =>
                        updateActiveGroup((group) => ({ ...group, requestHeaders }))
                      }
                    />
                  </RuleSection>
                ) : null}

                {activeGroup.responseHeaders.length > 0 ? (
                  <RuleSection
                    key="response-headers"
                    title="Response headers"
                    checked={activeGroup.responseHeaders.some((header) => header.enabled)}
                    badge={`${countEnabledHeaderEntries(activeGroup.responseHeaders, 'response')} active`}
                    onToggle={(enabled) => {
                      updateActiveGroup((group) => ({
                        ...group,
                        responseHeaders: group.responseHeaders.map((header) => ({
                          ...header,
                          enabled,
                        })),
                      }));
                    }}
                    onAdd={() => {
                      updateActiveGroup((group) => ({
                        ...group,
                        responseHeaders: [...group.responseHeaders, createHeader()],
                      }));
                    }}
                    onClear={() =>
                      updateActiveGroup((group) => ({ ...group, responseHeaders: [] }))
                    }
                    onSort={() =>
                      updateActiveGroup((group) => ({
                        ...group,
                        responseHeaders: sortHeaders(group.responseHeaders),
                      }))
                    }
                  >
                    <HeaderTable
                      addLabel="Add response header"
                      headers={activeGroup.responseHeaders}
                      scope="response"
                      onChange={(responseHeaders) =>
                        updateActiveGroup((group) => ({ ...group, responseHeaders }))
                      }
                    />
                  </RuleSection>
                ) : null}

                {hasCookieHeaders(activeGroup) ? (
                  <RuleSection
                    key="cookie-headers"
                    title="Cookie headers"
                    checked={hasEnabledCookieHeaders(activeGroup)}
                    badge={`${countCookieHeaders(activeGroup)} active`}
                    onToggle={(enabled) => {
                      updateActiveGroup((group) => ({
                        ...group,
                        requestHeaders: group.requestHeaders.map((header) =>
                          isRequestCookieHeader(header) ? { ...header, enabled } : header,
                        ),
                        responseHeaders: group.responseHeaders.map((header) =>
                          isResponseSetCookieHeader(header) ? { ...header, enabled } : header,
                        ),
                      }));
                    }}
                    onAdd={() => {
                      updateActiveGroup((group) => ({
                        ...group,
                        requestHeaders: upsertNamedHeader(group.requestHeaders, 'Cookie', {
                          enabled: true,
                        }),
                      }));
                    }}
                    onClear={() => {
                      updateActiveGroup((group) => ({
                        ...group,
                        requestHeaders: group.requestHeaders.filter(
                          (header) => !isRequestCookieHeader(header),
                        ),
                        responseHeaders: group.responseHeaders.filter(
                          (header) => !isResponseSetCookieHeader(header),
                        ),
                      }));
                    }}
                    onSort={() => {
                      updateActiveGroup((group) => ({
                        ...group,
                        requestHeaders: sortHeaders(group.requestHeaders),
                        responseHeaders: sortHeaders(group.responseHeaders),
                      }));
                    }}
                  >
                    <CookieShortcutTable
                      requestHeaders={activeGroup.requestHeaders}
                      responseHeaders={activeGroup.responseHeaders}
                      onChangeRequestHeaders={(requestHeaders) =>
                        updateActiveGroup((group) => ({ ...group, requestHeaders }))
                      }
                      onChangeResponseHeaders={(responseHeaders) =>
                        updateActiveGroup((group) => ({ ...group, responseHeaders }))
                      }
                    />
                  </RuleSection>
                ) : null}

                {activeGroup.filters.length > 0 ? (
                  <RuleSection
                    key="url-filters"
                    title="URL filters"
                    checked={activeGroup.filters.some((filter) => filter.enabled)}
                    badge={
                      activeGroup.filters.some((filter) => filter.enabled)
                        ? 'limited'
                        : 'all requests'
                    }
                    onToggle={(enabled) => {
                      updateActiveGroup((group) => ({
                        ...group,
                        filters: group.filters.map((filter) => ({ ...filter, enabled })),
                      }));
                    }}
                    onAdd={() => {
                      void addCurrentHostFilter((filter) => {
                        updateActiveGroup((group) => ({
                          ...group,
                          filters: [...group.filters, filter],
                        }));
                      });
                    }}
                    onClear={() => updateActiveGroup((group) => ({ ...group, filters: [] }))}
                    onSort={() =>
                      updateActiveGroup((group) => ({
                        ...group,
                        filters: sortFilters(group.filters),
                      }))
                    }
                  >
                    <FilterTable
                      filters={activeGroup.filters}
                      onChange={(filters) => updateActiveGroup((group) => ({ ...group, filters }))}
                    />
                  </RuleSection>
                ) : null}

                {activeGroup.redirects.length > 0 ? (
                  <RuleSection
                    key="url-redirects"
                    title="URL redirects"
                    checked={activeGroup.redirects.some((redirect) => redirect.enabled)}
                    badge={
                      activeGroup.filters.some((filter) => filter.enabled && filter.pattern.trim())
                        ? `${countEnabledRedirectEntries(activeGroup.redirects)} active`
                        : 'needs filter'
                    }
                    onToggle={(enabled) => {
                      updateActiveGroup((group) => ({
                        ...group,
                        redirects: group.redirects.map((redirect) => ({ ...redirect, enabled })),
                      }));
                    }}
                    onAdd={() => {
                      updateActiveGroup((group) => ({
                        ...group,
                        redirects: [...group.redirects, createRedirect()],
                      }));
                    }}
                    onClear={() => updateActiveGroup((group) => ({ ...group, redirects: [] }))}
                    onSort={() =>
                      updateActiveGroup((group) => ({
                        ...group,
                        redirects: sortRedirects(group.redirects),
                      }))
                    }
                  >
                    <RedirectTable
                      redirects={activeGroup.redirects}
                      hasEnabledFilter={activeGroup.filters.some(
                        (filter) => filter.enabled && filter.pattern.trim(),
                      )}
                      onChange={(redirects) =>
                        updateActiveGroup((group) => ({ ...group, redirects }))
                      }
                    />
                  </RuleSection>
                ) : null}

                {isResourceFilterVisible(activeGroup.resourceTypes) ? (
                  <RuleSection
                    key="resource-types"
                    title="Resource types"
                    checked={activeGroup.resourceTypes.length > 0}
                    badge={
                      activeGroup.resourceTypes.length === RESOURCE_TYPES.length
                        ? 'all'
                        : `${activeGroup.resourceTypes.length} active`
                    }
                    onToggle={(enabled) => {
                      updateActiveGroup((group) => ({
                        ...group,
                        resourceTypes: enabled ? DEFAULT_RESOURCE_TYPES : [],
                      }));
                    }}
                    onAdd={() => {
                      updateActiveGroup((group) => ({
                        ...group,
                        resourceTypes: ['main_frame'],
                      }));
                    }}
                    onClear={() =>
                      updateActiveGroup((group) => ({
                        ...group,
                        resourceTypes: DEFAULT_RESOURCE_TYPES,
                      }))
                    }
                    onSort={() =>
                      updateActiveGroup((group) => ({
                        ...group,
                        resourceTypes: sortResourceTypes(group.resourceTypes),
                      }))
                    }
                  >
                    <ResourceTypeGrid
                      resourceTypes={activeGroup.resourceTypes}
                      onChange={(resourceTypes) =>
                        updateActiveGroup((group) => ({ ...group, resourceTypes }))
                      }
                    />
                  </RuleSection>
                ) : null}
              </AnimatePresence>
            </LayoutGroup>

            <ApplyNotice
              ruleCount={localRuleCount}
              transferMode={transferMode}
              transferText={transferText}
              transferMessage={transferMessage}
              onOpenExport={openExportPanel}
              onOpenImport={openImportPanel}
              onChangeTransferText={setTransferText}
              onApplyImport={applyImport}
              onCloseTransfer={() => setTransferMode('idle')}
              onAddRequestHeader={addRequestHeader}
              onAddFilter={addUrlFilter}
            />
          </div>
        </section>
      </motion.div>
      {actionPickerMode ? (
        <ActionPicker
          mode={actionPickerMode}
          onModeChange={setActionPickerMode}
          onClose={closeActionPicker}
          onAddRequestHeader={addRequestHeader}
          onAddResponseHeader={addResponseHeader}
          onAddRedirect={addRedirect}
          onAddCookie={addCookieHeader}
          onAddSetCookie={addSetCookieHeader}
          onAddUrlFilter={addUrlFilter}
          onAddResourceFilter={addResourceFilter}
        />
      ) : null}
    </main>
  );
}

type ProfileRailProps = {
  groups: HeaderGroup[];
  activeGroupId: string;
  onSelect: (groupId: string) => void;
  onAdd: () => void;
};

function ProfileRail({ groups, activeGroupId, onSelect, onAdd }: ProfileRailProps) {
  return (
    <aside className="profile-rail flex w-14 shrink-0 flex-col border-r border-border bg-secondary max-[480px]:w-12">
      <Button
        aria-label="Add profile"
        className="motion-icon-button h-11 w-full rounded-none border-b border-border text-header-blue"
        size="icon"
        type="button"
        variant="ghost"
        onClick={onAdd}
      >
        <Plus aria-hidden="true" className="size-5" />
      </Button>
      <div className="flex flex-col gap-1 p-1.5">
        {groups.map((group, index) => (
          <Button
            key={group.id}
            className={cn(
              'profile-card motion-icon-button relative h-10 flex-col gap-0.5 rounded-md border p-0 text-xs',
              group.id === activeGroupId
                ? 'profile-card-active border-primary bg-primary text-primary-foreground'
                : 'border-border bg-background text-muted-foreground hover:bg-accent hover:text-accent-foreground',
            )}
            variant="ghost"
            type="button"
            onClick={() => onSelect(group.id)}
          >
            <span className="text-lg font-semibold leading-none">{index + 1}</span>
            <span className="max-w-[50px] truncate text-[10px] leading-none">
              {group.enabled ? 'on' : 'off'}
            </span>
          </Button>
        ))}
      </div>
    </aside>
  );
}

type HeaderBarProps = {
  group: HeaderGroup;
  groupNumber: number;
  status: DebouncedSaveStatus;
  ruleCount: number;
  removeDisabled: boolean;
  undoDisabled: boolean;
  onChangeName: (name: string) => void;
  onToggle: (enabled: boolean) => void;
  onOpenActionPicker: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onUndo: () => void;
};

function HeaderBar({
  group,
  groupNumber,
  status,
  ruleCount,
  removeDisabled,
  undoDisabled,
  onChangeName,
  onToggle,
  onOpenActionPicker,
  onDuplicate,
  onRemove,
  onUndo,
}: HeaderBarProps) {
  return (
    <header className="command-bar flex h-11 shrink-0 items-center gap-2 bg-header-green px-3 text-white">
      <span className="profile-index flex size-8 shrink-0 items-center justify-center border border-white/70 text-base font-semibold">
        {groupNumber}
      </span>
      <Input
        aria-label="Profile name"
        className="profile-name-input h-9 min-w-0 flex-1 border-white/35 px-0 text-lg font-medium text-white placeholder:text-white/70 focus:border-white"
        value={group.name}
        onChange={(event) => onChangeName(event.target.value)}
      />
      <div className="flex items-center gap-1.5">
        <Badge
          aria-live="polite"
          role="status"
          data-save-status={status}
          className="rule-count-badge h-6 min-w-[72px] justify-center gap-1.5 bg-white/15 px-2 text-white"
        >
          <span aria-hidden="true" className={cn('save-status-dot', `save-status-${status}`)} />
          {statusLabel(status, ruleCount)}
        </Badge>
        <Switch
          aria-label="Enable group"
          checked={group.enabled}
          onChange={(event) => onToggle(event.target.checked)}
        />
        <Button
          aria-label="Undo"
          size="icon"
          variant="ghost"
          className="motion-icon-button text-white hover:bg-white/15 hover:text-white max-[480px]:hidden"
          disabled={undoDisabled}
          onClick={onUndo}
        >
          <Undo2 aria-hidden="true" data-icon="inline-start" />
        </Button>
        <Button
          data-testid="open-action-picker"
          aria-label="Add configuration"
          size="icon"
          variant="ghost"
          className="motion-icon-button text-white hover:bg-white/15 hover:text-white"
          onClick={onOpenActionPicker}
        >
          <Plus aria-hidden="true" data-icon="inline-start" />
        </Button>
        <Button
          aria-label="Duplicate group"
          size="icon"
          variant="ghost"
          className="motion-icon-button text-white hover:bg-white/15 hover:text-white max-[480px]:hidden"
          onClick={onDuplicate}
        >
          <Redo2 aria-hidden="true" data-icon="inline-start" />
        </Button>
        <Button
          aria-label="Delete group"
          size="icon"
          variant="ghost"
          className="motion-icon-button text-white hover:bg-white/15 hover:text-white max-[480px]:hidden"
          disabled={removeDisabled}
          onClick={onRemove}
        >
          <Trash2 aria-hidden="true" data-icon="inline-start" />
        </Button>
      </div>
    </header>
  );
}

type RuleSectionProps = {
  title: string;
  checked: boolean;
  badge: string;
  children: React.ReactNode;
  onToggle: (checked: boolean) => void;
  onAdd: () => void;
  onSort: () => void;
  onClear: () => void;
};

function RuleSection({
  title,
  checked,
  badge,
  children,
  onToggle,
  onAdd,
  onSort,
  onClear,
}: RuleSectionProps) {
  const compactBadge = badge.endsWith(' active')
    ? badge.split(' ')[0]
    : badge === 'all requests'
      ? 'all'
      : badge;

  return (
    <motion.section
      layout
      exit={{ opacity: 0, y: -6, transition: { duration: 0.12 } }}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      className="motion-section border-b border-border"
    >
      <div className="section-toolbar flex h-9 items-center gap-2 bg-secondary px-3 max-[480px]:h-auto max-[480px]:min-h-9 max-[480px]:flex-wrap max-[480px]:py-1.5">
        <Checkbox
          aria-label={`Enable ${title}`}
          checked={checked}
          onChange={(event) => onToggle(event.target.checked)}
        />
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold max-[480px]:basis-[calc(100%-5rem)]">
          {title}
        </h2>
        <Badge className="h-5 shrink-0 px-1.5 text-[11px]">{compactBadge}</Badge>
        <Button
          data-testid={`add-${title.toLowerCase().replaceAll(' ', '-')}`}
          aria-label={`Add ${title}`}
          type="button"
          variant="toolbar"
          size="icon"
          className="motion-icon-button size-7"
          onClick={onAdd}
        >
          <Plus aria-hidden="true" data-icon="inline-start" />
        </Button>
        <Button
          aria-label={`Sort ${title}`}
          type="button"
          variant="toolbar"
          size="icon"
          className="motion-icon-button size-7"
          onClick={onSort}
        >
          <ArrowDownAZ aria-hidden="true" data-icon="inline-start" />
        </Button>
        <Button
          data-testid={`clear-${title.toLowerCase().replaceAll(' ', '-')}`}
          aria-label={`Clear ${title}`}
          type="button"
          variant="toolbar"
          size="icon"
          className="motion-icon-button size-7 text-destructive"
          onClick={onClear}
        >
          <Trash2 aria-hidden="true" data-icon="inline-start" />
        </Button>
      </div>
      {children}
    </motion.section>
  );
}

type ActionPickerProps = {
  mode: 'mods' | 'filters';
  onModeChange: (mode: 'mods' | 'filters') => void;
  onClose: () => void;
  onAddRequestHeader: () => void;
  onAddResponseHeader: () => void;
  onAddRedirect: () => void;
  onAddCookie: () => void;
  onAddSetCookie: () => void;
  onAddUrlFilter: () => void;
  onAddResourceFilter: () => void;
};

function ActionPicker({
  mode,
  onModeChange,
  onClose,
  onAddRequestHeader,
  onAddResponseHeader,
  onAddRedirect,
  onAddCookie,
  onAddSetCookie,
  onAddUrlFilter,
  onAddResourceFilter,
}: ActionPickerProps) {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.985, y: 6 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.985, y: 4 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      className="motion-picker absolute inset-0 z-10 flex bg-background/95 backdrop-blur-sm"
      data-testid="action-picker"
    >
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="grid h-12 shrink-0 grid-cols-2 border-b border-border">
          <Button
            type="button"
            variant="ghost"
            className={cn(
              'relative h-full rounded-none border-b-2 text-xs uppercase tracking-[0.24em] text-muted-foreground',
              mode === 'mods'
                ? 'border-primary bg-secondary text-primary'
                : 'border-transparent hover:bg-secondary',
            )}
            onClick={() => onModeChange('mods')}
          >
            Mods
            {mode === 'mods' ? (
              <motion.span
                layoutId="picker-tab-indicator"
                className="absolute inset-x-3 bottom-0 h-px bg-primary"
              />
            ) : null}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className={cn(
              'relative h-full rounded-none border-b-2 text-xs uppercase tracking-[0.24em] text-muted-foreground',
              mode === 'filters'
                ? 'border-primary bg-secondary text-primary'
                : 'border-transparent hover:bg-secondary',
            )}
            onClick={() => onModeChange('filters')}
          >
            Filters
            {mode === 'filters' ? (
              <motion.span
                layoutId="picker-tab-indicator"
                className="absolute inset-x-3 bottom-0 h-px bg-primary"
              />
            ) : null}
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {mode === 'mods' ? (
            <ActionList>
              <ActionItem
                icon={ScrollText}
                title="Request header"
                description="Add, modify, or delete request header"
                popular
                onSelect={onAddRequestHeader}
              />
              <ActionItem
                icon={ScrollText}
                title="Response header"
                description="Add, modify, or delete response header"
                popular
                onSelect={onAddResponseHeader}
              />
              <ActionItem
                icon={ExternalLink}
                title="Redirect URL"
                description="Redirect matching URLs to other URLs"
                onSelect={onAddRedirect}
              />
              <ActionItem
                icon={ShieldCheck}
                title="Content-Security-Policy"
                description="Edit and test Content-Security-Policy response header"
                disabled
              />
              <ActionItem
                icon={Cookie}
                title="Cookie request header append"
                description="Append individual cookies in Cookie request header"
                onSelect={onAddCookie}
              />
              <ActionItem
                icon={Cookie}
                title="Set-Cookie response"
                description="Modify individual cookies in Set-Cookie response header"
                onSelect={onAddSetCookie}
              />
            </ActionList>
          ) : (
            <ActionList>
              <ActionItem
                icon={Folder}
                title="Tab filter"
                description="Restrict to the selected tabs"
                popular
                disabled
              />
              <ActionItem
                icon={Globe2}
                title="Request URL filter"
                description="Restrict to request URLs that match a URL regex"
                popular
                onSelect={onAddUrlFilter}
              />
              <ActionItem
                icon={Filter}
                title="Request domain filter"
                description="Restrict requests to the specified domains"
                disabled
              />
              <ActionItem
                icon={Folder}
                title="Tab group filter"
                description="Restrict to the selected tab group"
                disabled
              />
              <ActionItem
                icon={Filter}
                title="Resource filter"
                description="Restrict to the matching resource type"
                onSelect={onAddResourceFilter}
              />
              <ActionItem
                icon={Globe2}
                title="Exclude request domain filter"
                description="Deactivate when request domain matches a domain"
                disabled
              />
            </ActionList>
          )}
        </div>
      </div>
      <Button
        aria-label="Close configuration picker"
        className="motion-icon-button h-12 w-14 shrink-0 text-muted-foreground hover:text-foreground"
        size="icon"
        type="button"
        variant="ghost"
        onClick={onClose}
      >
        <X aria-hidden="true" data-icon="inline-start" />
      </Button>
    </motion.div>
  );
}

function ActionList({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col gap-1">{children}</div>;
}

type ActionItemProps = {
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  title: string;
  description: string;
  popular?: boolean;
  disabled?: boolean;
  onSelect?: () => void;
};

function ActionItem({
  icon: Icon,
  title,
  description,
  popular = false,
  disabled = false,
  onSelect,
}: ActionItemProps) {
  return (
    <motion.div layout initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }}>
      <Button
        className="motion-action-item h-auto justify-start gap-3 rounded-md px-3 py-2.5 text-left disabled:opacity-35"
        disabled={disabled}
        type="button"
        variant="ghost"
        onClick={onSelect}
      >
        <Icon aria-hidden={true} className="size-6 shrink-0 text-foreground" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 text-[15px] font-medium leading-5 text-foreground">
            <span className="truncate">{title}</span>
            {popular ? (
              <Badge className="h-5 rounded-full bg-red-600 px-2 text-[10px] uppercase text-white">
                Popular
              </Badge>
            ) : null}
          </span>
          <span className="block truncate text-xs font-normal leading-5 text-muted-foreground">
            {description}
          </span>
        </span>
      </Button>
    </motion.div>
  );
}

type HeaderTableProps = {
  addLabel: string;
  headers: RequestHeaderEntry[];
  scope: HeaderTarget;
  onChange: (headers: RequestHeaderEntry[]) => void;
};

function HeaderTable({ addLabel, headers, scope, onChange }: HeaderTableProps) {
  if (headers.length === 0) {
    return (
      <Button
        type="button"
        className="h-10 w-full justify-start rounded-none border-t border-border px-11 text-header-blue"
        variant="ghost"
        onClick={() => onChange([createHeader()])}
      >
        <Plus aria-hidden="true" data-icon="inline-start" />
        {addLabel}
      </Button>
    );
  }

  return (
    <div className="border-t border-border">
      <div className="grid h-7 grid-cols-[28px_minmax(0,1fr)_86px_minmax(0,1.2fr)_28px] items-center gap-2 border-b border-border bg-secondary/70 px-3 text-xs font-medium text-muted-foreground max-[420px]:hidden">
        <span />
        <span>Name</span>
        <span>Op</span>
        <span>Value</span>
        <span />
      </div>
      {headers.map((header) => (
        <div
          key={header.id}
          className="motion-row grid min-h-10 grid-cols-[28px_minmax(0,1fr)_86px_minmax(0,1.2fr)_28px] items-center gap-2 border-b border-border px-3 last:border-b-0 max-[420px]:grid-cols-[28px_minmax(0,1fr)_28px] max-[420px]:gap-y-1 max-[420px]:py-2"
        >
          <Checkbox
            aria-label="Enable header"
            checked={header.enabled}
            onChange={(event) =>
              patchHeader(headers, header.id, { enabled: event.target.checked }, onChange)
            }
          />
          <Input
            aria-label="Header name"
            placeholder="Name"
            value={header.name}
            onChange={(event) =>
              patchHeader(headers, header.id, { name: event.target.value }, onChange)
            }
          />
          <Select
            aria-label="Header operation"
            className="max-[420px]:col-start-2 max-[420px]:row-start-2"
            value={header.operation}
            onChange={(event) =>
              patchHeader(
                headers,
                header.id,
                { operation: event.target.value as HeaderOperation },
                onChange,
              )
            }
          >
            <option value="set">set</option>
            <option
              value="append"
              disabled={scope === 'request' && !isRequestHeaderAppendSupported(header.name)}
            >
              append
            </option>
            <option value="remove">remove</option>
          </Select>
          <Input
            aria-label="Header value"
            className="max-[420px]:col-start-2 max-[420px]:row-start-3"
            placeholder={header.operation === 'remove' ? 'No value needed' : 'Value'}
            value={header.value}
            disabled={header.operation === 'remove'}
            onChange={(event) =>
              patchHeader(headers, header.id, { value: event.target.value }, onChange)
            }
          />
          <Button
            aria-label="Delete header"
            type="button"
            size="icon"
            variant="ghost"
            className="motion-icon-button size-7 text-destructive max-[420px]:col-start-3 max-[420px]:row-start-1"
            onClick={() => onChange(headers.filter((item) => item.id !== header.id))}
          >
            <Trash2 aria-hidden="true" data-icon="inline-start" />
          </Button>
        </div>
      ))}
    </div>
  );
}

type CookieShortcutTableProps = {
  requestHeaders: RequestHeaderEntry[];
  responseHeaders: RequestHeaderEntry[];
  onChangeRequestHeaders: (headers: RequestHeaderEntry[]) => void;
  onChangeResponseHeaders: (headers: RequestHeaderEntry[]) => void;
};

function CookieShortcutTable({
  requestHeaders,
  responseHeaders,
  onChangeRequestHeaders,
  onChangeResponseHeaders,
}: CookieShortcutTableProps) {
  const cookieHeader = findNamedHeader(requestHeaders, 'Cookie');
  const setCookieHeader = findNamedHeader(responseHeaders, 'Set-Cookie');

  return (
    <div className="border-t border-border">
      <CookieShortcutRow
        label="Cookie"
        headerName="Cookie"
        header={cookieHeader}
        placeholder="session=local; debug=true"
        onChange={(patch) =>
          onChangeRequestHeaders(upsertNamedHeader(requestHeaders, 'Cookie', patch))
        }
        onDelete={() => onChangeRequestHeaders(removeNamedHeader(requestHeaders, 'Cookie'))}
      />
      <CookieShortcutRow
        label="Set-Cookie"
        headerName="Set-Cookie"
        header={setCookieHeader}
        placeholder="session=local; Path=/; HttpOnly"
        onChange={(patch) =>
          onChangeResponseHeaders(upsertNamedHeader(responseHeaders, 'Set-Cookie', patch))
        }
        onDelete={() => onChangeResponseHeaders(removeNamedHeader(responseHeaders, 'Set-Cookie'))}
      />
    </div>
  );
}

type CookieShortcutRowProps = {
  label: string;
  headerName: string;
  header: RequestHeaderEntry | undefined;
  placeholder: string;
  onChange: (patch: Partial<RequestHeaderEntry>) => void;
  onDelete: () => void;
};

function CookieShortcutRow({
  label,
  headerName,
  header,
  placeholder,
  onChange,
  onDelete,
}: CookieShortcutRowProps) {
  const operation = header?.operation || 'set';

  return (
    <div className="motion-row grid min-h-10 grid-cols-[28px_104px_86px_minmax(0,1fr)_28px] items-center gap-2 border-b border-border px-3 last:border-b-0 max-[420px]:grid-cols-[28px_minmax(0,1fr)_28px] max-[420px]:gap-y-1 max-[420px]:py-2">
      <Checkbox
        aria-label={`Enable ${label}`}
        checked={header?.enabled || false}
        onChange={(event) => onChange({ enabled: event.target.checked })}
      />
      <span className="flex min-w-0 items-center gap-1.5 truncate text-sm font-medium">
        <Cookie aria-hidden="true" className="size-4 shrink-0 text-header-blue" />
        {label}
      </span>
      <Select
        aria-label={`${label} operation`}
        className="max-[420px]:col-start-2 max-[420px]:row-start-2"
        value={operation}
        onChange={(event) => onChange({ operation: event.target.value as HeaderOperation })}
      >
        <option value="set">set</option>
        <option value="append">append</option>
        <option value="remove">remove</option>
      </Select>
      <Input
        aria-label={`${label} value`}
        className="max-[420px]:col-start-2 max-[420px]:row-start-3"
        placeholder={operation === 'remove' ? headerName : placeholder}
        value={header?.value || ''}
        disabled={operation === 'remove'}
        onChange={(event) => onChange({ value: event.target.value })}
      />
      <Button
        aria-label={`Delete ${label}`}
        type="button"
        size="icon"
        variant="ghost"
        className="motion-icon-button size-7 text-destructive max-[420px]:col-start-3 max-[420px]:row-start-1"
        disabled={!header}
        onClick={onDelete}
      >
        <Trash2 aria-hidden="true" data-icon="inline-start" />
      </Button>
    </div>
  );
}

type FilterTableProps = {
  filters: UrlFilter[];
  onChange: (filters: UrlFilter[]) => void;
};

function FilterTable({ filters, onChange }: FilterTableProps) {
  if (filters.length === 0) {
    return (
      <Button
        type="button"
        className="h-10 w-full justify-start rounded-none border-t border-border px-11 text-header-blue"
        variant="ghost"
        onClick={() => {
          void addCurrentHostFilter((filter) => onChange([filter]));
        }}
      >
        <Filter aria-hidden="true" data-icon="inline-start" />
        Add URL pattern filter
      </Button>
    );
  }

  return (
    <div className="border-t border-border">
      {filters.map((filter) => (
        <div
          key={filter.id}
          className="motion-row grid min-h-10 grid-cols-[28px_minmax(0,1fr)_24px_28px] items-center gap-2 border-b border-border px-3 last:border-b-0"
        >
          <Checkbox
            aria-label="Enable filter"
            checked={filter.enabled}
            onChange={(event) =>
              patchFilter(filters, filter.id, { enabled: event.target.checked }, onChange)
            }
          />
          <Input
            aria-label="URL filter"
            autoCapitalize="none"
            placeholder="Contains URL, e.g. example.com/api"
            spellCheck={false}
            title="Plain text matches any part of the URL. Start with ^ to use a regular expression."
            value={filter.pattern}
            onChange={(event) =>
              patchFilter(filters, filter.id, { pattern: event.target.value }, onChange)
            }
          />
          <GripVertical aria-hidden="true" className="size-4 text-muted-foreground" />
          <Button
            aria-label="Delete filter"
            type="button"
            size="icon"
            variant="ghost"
            className="motion-icon-button size-7 text-destructive"
            onClick={() => onChange(filters.filter((item) => item.id !== filter.id))}
          >
            <Trash2 aria-hidden="true" data-icon="inline-start" />
          </Button>
        </div>
      ))}
    </div>
  );
}

type RedirectTableProps = {
  redirects: UrlRedirect[];
  hasEnabledFilter: boolean;
  onChange: (redirects: UrlRedirect[]) => void;
};

function RedirectTable({ redirects, hasEnabledFilter, onChange }: RedirectTableProps) {
  if (redirects.length === 0) {
    return (
      <Button
        type="button"
        className="h-10 w-full justify-start rounded-none border-t border-border px-11 text-header-blue"
        variant="ghost"
        onClick={() => onChange([createRedirect()])}
      >
        <ExternalLink aria-hidden="true" data-icon="inline-start" />
        Add URL redirect
      </Button>
    );
  }

  return (
    <div className="border-t border-border">
      {!hasEnabledFilter ? (
        <p className="border-b border-border bg-secondary/70 px-11 py-2 text-xs text-muted-foreground">
          Redirects require at least one enabled URL filter in this profile.
        </p>
      ) : null}
      {redirects.map((redirect) => (
        <div
          key={redirect.id}
          className="motion-row grid min-h-10 grid-cols-[28px_minmax(0,1fr)_28px] items-center gap-2 border-b border-border px-3 last:border-b-0"
        >
          <Checkbox
            aria-label="Enable redirect"
            checked={redirect.enabled}
            onChange={(event) =>
              patchRedirect(redirects, redirect.id, { enabled: event.target.checked }, onChange)
            }
          />
          <Input
            aria-label="Redirect target URL"
            placeholder="https://example.com/new-path"
            value={redirect.targetUrl}
            onChange={(event) =>
              patchRedirect(redirects, redirect.id, { targetUrl: event.target.value }, onChange)
            }
          />
          <Button
            aria-label="Delete redirect"
            type="button"
            size="icon"
            variant="ghost"
            className="motion-icon-button size-7 text-destructive"
            onClick={() => onChange(redirects.filter((item) => item.id !== redirect.id))}
          >
            <Trash2 aria-hidden="true" data-icon="inline-start" />
          </Button>
        </div>
      ))}
    </div>
  );
}

type ResourceTypeGridProps = {
  resourceTypes: ResourceType[];
  onChange: (resourceTypes: ResourceType[]) => void;
};

function ResourceTypeGrid({ resourceTypes, onChange }: ResourceTypeGridProps) {
  const selected = new Set(resourceTypes);

  return (
    <div className="grid grid-cols-3 gap-2 border-t border-border bg-background px-11 py-3 text-xs max-[620px]:grid-cols-2 max-[420px]:grid-cols-1">
      {RESOURCE_TYPES.map((resourceType) => (
        <label
          key={resourceType}
          className="motion-row flex min-h-8 items-center gap-2 border border-border bg-secondary/70 px-2 py-1.5"
        >
          <Checkbox
            aria-label={`Enable ${resourceTypeLabel(resourceType)} resource type`}
            checked={selected.has(resourceType)}
            onChange={(event) =>
              onChange(toggleResourceType(resourceTypes, resourceType, event.target.checked))
            }
          />
          <span className="truncate">{resourceTypeLabel(resourceType)}</span>
        </label>
      ))}
    </div>
  );
}

type ApplyNoticeProps = {
  ruleCount: number;
  transferMode: 'idle' | 'export' | 'import';
  transferText: string;
  transferMessage: string;
  onAddRequestHeader: () => void;
  onAddFilter: () => void;
  onOpenExport: () => void;
  onOpenImport: () => void;
  onChangeTransferText: (text: string) => void;
  onApplyImport: () => void;
  onCloseTransfer: () => void;
};

function ApplyNotice({
  ruleCount,
  transferMode,
  transferText,
  transferMessage,
  onAddRequestHeader,
  onAddFilter,
  onOpenExport,
  onOpenImport,
  onChangeTransferText,
  onApplyImport,
  onCloseTransfer,
}: ApplyNoticeProps) {
  return (
    <div className="workspace-footer flex flex-col gap-3 bg-secondary px-3 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" onClick={onAddRequestHeader}>
          <ListPlus aria-hidden="true" data-icon="inline-start" />
          Mod
        </Button>
        <Button type="button" size="sm" onClick={onAddFilter}>
          <Filter aria-hidden="true" data-icon="inline-start" />
          Filter
        </Button>
        <Button type="button" variant="outline" size="sm">
          <ExternalLink aria-hidden="true" data-icon="inline-start" />
          {ruleCount} dynamic rules
        </Button>
        <Button
          data-testid="local-export"
          type="button"
          variant="outline"
          size="sm"
          onClick={onOpenExport}
        >
          <Download aria-hidden="true" data-icon="inline-start" />
          Export
        </Button>
        <Button
          data-testid="local-import"
          type="button"
          variant="outline"
          size="sm"
          onClick={onOpenImport}
        >
          <Upload aria-hidden="true" data-icon="inline-start" />
          Import
        </Button>
      </div>
      {transferMessage ? (
        <Badge className="w-fit bg-muted text-muted-foreground">{transferMessage}</Badge>
      ) : null}
      {transferMode !== 'idle' ? (
        <div className="flex flex-col gap-2 border-t border-border pt-3">
          <div className="flex items-center gap-2">
            <h3 className="min-w-0 flex-1 text-xs font-semibold uppercase text-muted-foreground">
              {transferMode === 'export' ? 'Local export JSON' : 'Local import JSON'}
            </h3>
            {transferMode === 'import' ? (
              <Button
                data-testid="apply-local-import"
                type="button"
                size="sm"
                onClick={onApplyImport}
              >
                <Check aria-hidden="true" data-icon="inline-start" />
                Apply
              </Button>
            ) : null}
            <Button
              aria-label="Close local JSON panel"
              type="button"
              variant="toolbar"
              size="icon"
              className="motion-icon-button size-8"
              onClick={onCloseTransfer}
            >
              <X aria-hidden="true" data-icon="inline-start" />
            </Button>
          </div>
          <textarea
            data-testid="local-json"
            aria-label={transferMode === 'export' ? 'Local export JSON' : 'Local import JSON'}
            className="h-36 w-full resize-y border border-input bg-background px-2 py-1.5 font-mono text-xs leading-5 outline-none transition-colors focus:border-ring"
            readOnly={transferMode === 'export'}
            spellCheck={false}
            value={transferText}
            onChange={(event) => onChangeTransferText(event.target.value)}
          />
        </div>
      ) : null}
    </div>
  );
}

function createHeader(): RequestHeaderEntry {
  return {
    id: createId('header'),
    enabled: true,
    name: '',
    value: '',
    operation: 'set',
  };
}

function createNamedHeader(name: string, operation: HeaderOperation = 'set'): RequestHeaderEntry {
  return {
    id: createId('header'),
    enabled: true,
    name,
    value: '',
    operation,
  };
}

function createFilter(pattern = ''): UrlFilter {
  return {
    id: createId('filter'),
    enabled: true,
    pattern,
  };
}

function createRedirect(): UrlRedirect {
  return {
    id: createId('redirect'),
    enabled: true,
    targetUrl: '',
  };
}

function hasEnabledCookieHeaders(group: HeaderGroup): boolean {
  return (
    group.requestHeaders.some((header) => isRequestCookieHeader(header) && header.enabled) ||
    group.responseHeaders.some((header) => isResponseSetCookieHeader(header) && header.enabled)
  );
}

function hasCookieHeaders(group: HeaderGroup): boolean {
  return (
    group.requestHeaders.some(isRequestCookieHeader) ||
    group.responseHeaders.some(isResponseSetCookieHeader)
  );
}

function countCookieHeaders(group: HeaderGroup): number {
  return (
    countEnabledHeaderEntries(group.requestHeaders.filter(isRequestCookieHeader), 'request') +
    countEnabledHeaderEntries(group.responseHeaders.filter(isResponseSetCookieHeader), 'response')
  );
}

function isRequestCookieHeader(header: RequestHeaderEntry): boolean {
  return isNamedHeader(header, 'Cookie');
}

function isResponseSetCookieHeader(header: RequestHeaderEntry): boolean {
  return isNamedHeader(header, 'Set-Cookie');
}

function findNamedHeader(
  headers: RequestHeaderEntry[],
  name: string,
): RequestHeaderEntry | undefined {
  return headers.find((header) => isNamedHeader(header, name));
}

function upsertNamedHeader(
  headers: RequestHeaderEntry[],
  name: string,
  patch: Partial<RequestHeaderEntry>,
): RequestHeaderEntry[] {
  const nextPatch = { ...patch, name };

  if (headers.some((header) => isNamedHeader(header, name))) {
    return headers.map((header) =>
      isNamedHeader(header, name) ? { ...header, ...nextPatch } : header,
    );
  }

  return [...headers, { ...createNamedHeader(name), ...nextPatch }];
}

function removeNamedHeader(headers: RequestHeaderEntry[], name: string): RequestHeaderEntry[] {
  return headers.filter((header) => !isNamedHeader(header, name));
}

function isNamedHeader(header: RequestHeaderEntry, name: string): boolean {
  return header.name.trim().toLowerCase() === name.toLowerCase();
}

function toggleResourceType(
  resourceTypes: ResourceType[],
  resourceType: ResourceType,
  enabled: boolean,
): ResourceType[] {
  const selected = new Set(resourceTypes);

  if (enabled) {
    selected.add(resourceType);
  } else {
    selected.delete(resourceType);
  }

  return RESOURCE_TYPES.filter((item) => selected.has(item));
}

function sortHeaders(headers: RequestHeaderEntry[]): RequestHeaderEntry[] {
  return [...headers].sort((left, right) => {
    const nameCompare = compareText(left.name, right.name);
    if (nameCompare !== 0) return nameCompare;

    const valueCompare = compareText(left.value, right.value);
    if (valueCompare !== 0) return valueCompare;

    return compareText(left.operation, right.operation);
  });
}

function sortFilters(filters: UrlFilter[]): UrlFilter[] {
  return [...filters].sort((left, right) => compareText(left.pattern, right.pattern));
}

function sortRedirects(redirects: UrlRedirect[]): UrlRedirect[] {
  return [...redirects].sort((left, right) => compareText(left.targetUrl, right.targetUrl));
}

function sortResourceTypes(resourceTypes: ResourceType[]): ResourceType[] {
  const selected = new Set(resourceTypes);
  return RESOURCE_TYPES.filter((resourceType) => selected.has(resourceType));
}

function isResourceFilterVisible(resourceTypes: ResourceType[]): boolean {
  if (resourceTypes.length !== DEFAULT_RESOURCE_TYPES.length) return true;

  const selected = new Set(resourceTypes);
  return DEFAULT_RESOURCE_TYPES.some((resourceType) => !selected.has(resourceType));
}

function compareText(left: string, right: string): number {
  return left.trim().localeCompare(right.trim(), undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

async function addCurrentHostFilter(onAdd: (filter: UrlFilter) => void) {
  const pattern = await getCurrentHostRegex();
  onAdd(createFilter(pattern));
}

function patchHeader(
  headers: RequestHeaderEntry[],
  id: string,
  patch: Partial<RequestHeaderEntry>,
  onChange: (headers: RequestHeaderEntry[]) => void,
) {
  onChange(headers.map((header) => (header.id === id ? { ...header, ...patch } : header)));
}

function patchFilter(
  filters: UrlFilter[],
  id: string,
  patch: Partial<UrlFilter>,
  onChange: (filters: UrlFilter[]) => void,
) {
  onChange(filters.map((filter) => (filter.id === id ? { ...filter, ...patch } : filter)));
}

function patchRedirect(
  redirects: UrlRedirect[],
  id: string,
  patch: Partial<UrlRedirect>,
  onChange: (redirects: UrlRedirect[]) => void,
) {
  onChange(
    redirects.map((redirect) => (redirect.id === id ? { ...redirect, ...patch } : redirect)),
  );
}

function statusLabel(status: DebouncedSaveStatus, ruleCount: number): string {
  if (status === 'pending') return 'editing';
  if (status === 'saving') return 'saving';
  if (status === 'error') return 'save failed';
  return `${ruleCount} rules`;
}
