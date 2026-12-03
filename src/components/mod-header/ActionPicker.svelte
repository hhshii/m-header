<script lang="ts">
  import type { Component } from 'svelte';
  import SearchIcon from '@lucide/svelte/icons/search';
  import * as Dialog from '@/components/ui/dialog/index.js';
  import * as Tabs from '@/components/ui/tabs/index.js';
  import { Button } from '@/components/ui/button/index.js';
  import { Input } from '@/components/ui/input/index.js';

  export type PickerAction = {
    title: string;
    description: string;
    category: string;
    icon: Component<{ size?: number; class?: string }>;
    run: () => void;
  };

  let {
    mode,
    onmode,
    onclose,
    mods,
    filters,
  }: {
    mode: 'mods' | 'filters';
    onmode: (mode: 'mods' | 'filters') => void;
    onclose: () => void;
    mods: PickerAction[];
    filters: PickerAction[];
  } = $props();

  let query = $state('');

  function filterActions(actions: PickerAction[], term: string): PickerAction[] {
    const normalized = term.trim().toLowerCase();
    if (!normalized) return actions;
    return actions.filter(
      (action) =>
        action.title.toLowerCase().includes(normalized) ||
        action.description.toLowerCase().includes(normalized) ||
        action.category.toLowerCase().includes(normalized),
    );
  }

  function groupActions(actions: PickerAction[]): Array<{ category: string; items: PickerAction[] }> {
    const map = new Map<string, PickerAction[]>();
    for (const action of actions) {
      const list = map.get(action.category) ?? [];
      list.push(action);
      map.set(action.category, list);
    }
    return [...map.entries()].map(([category, items]) => ({ category, items }));
  }

  const activeItems = $derived(filterActions(mode === 'mods' ? mods : filters, query));
  const otherMode = $derived<'mods' | 'filters'>(mode === 'mods' ? 'filters' : 'mods');
  const otherMatches = $derived(
    query.trim() ? filterActions(otherMode === 'mods' ? mods : filters, query) : [],
  );
  const groupedMods = $derived(groupActions(filterActions(mods, query)));
  const groupedFilters = $derived(groupActions(filterActions(filters, query)));

  function handleSearchKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter' && activeItems.length === 1) {
      event.preventDefault();
      activeItems[0].run();
    }
  }
</script>

<Dialog.Root
  open={true}
  onOpenChange={(open) => {
    if (!open) onclose();
  }}
>
  <Dialog.Content
    class="configuration-dialog"
    data-testid="action-picker"
    onCloseAutoFocus={(event) => event.preventDefault()}
  >
    <Dialog.Header class="sr-only">
      <Dialog.Title>Add configuration</Dialog.Title>
      <Dialog.Description>
        Choose a modification or a filter to add to this profile.
      </Dialog.Description>
    </Dialog.Header>

    <Tabs.Root value={mode} onValueChange={(value) => onmode(value as 'mods' | 'filters')}>
      <Tabs.List class="configuration-tabs" aria-label="Configuration category">
        <Tabs.Trigger value="mods">Modifications</Tabs.Trigger>
        <Tabs.Trigger value="filters">Filters &amp; scope</Tabs.Trigger>
      </Tabs.List>

      <div class="picker-search">
        <SearchIcon size={14} class="picker-search-icon" />
        <Input
          class="field-control picker-search-input"
          type="search"
          aria-label="Filter configuration options"
          placeholder={mode === 'mods' ? 'Search modifications...' : 'Search filters & scopes...'}
          bind:value={query}
          onkeydown={handleSearchKeydown}
        />
      </div>

      {#each ['mods', 'filters'] as const as category (category)}
        {@const groups = category === 'mods' ? groupedMods : groupedFilters}
        <Tabs.Content value={category} class="action-list">
          {#if groups.length > 0}
            {#each groups as group (group.category)}
              <div class="action-group">
                <p class="action-group-label">{group.category}</p>
                <div class="action-group-items">
                  {#each group.items as action (action.title)}
                    {@const Icon = action.icon}
                    <Button variant="ghost" class="action-item" onclick={action.run}>
                      <span class="action-item-icon" aria-hidden="true">
                        <Icon size={16} />
                      </span>
                      <span class="action-item-copy">
                        <strong>{action.title}</strong>
                        <small>{action.description}</small>
                      </span>
                    </Button>
                  {/each}
                </div>
              </div>
            {/each}
          {:else}
            <div class="picker-empty" role="status">
              <p>No matching {category === 'mods' ? 'modifications' : 'filters'}.</p>
              {#if otherMatches.length > 0}
                <Button variant="outline" size="sm" onclick={() => onmode(otherMode)}>
                  Show {otherMatches.length} in {otherMode === 'mods'
                    ? 'Modifications'
                    : 'Filters & scope'}
                </Button>
              {/if}
            </div>
          {/if}
        </Tabs.Content>
      {/each}
    </Tabs.Root>
  </Dialog.Content>
</Dialog.Root>
