<script lang="ts">
  import { Tabs } from 'bits-ui';
  import type { Component } from 'svelte';
  import SearchIcon from '@lucide/svelte/icons/search';
  import Button from '@/components/ui/Button.svelte';
  import DialogModal from '@/components/ui/DialogModal.svelte';
  import Input from '@/components/ui/Input.svelte';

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
  const filter = (actions: PickerAction[]) => {
    const q = query.trim().toLowerCase();
    return q ? actions.filter((a) => `${a.title}\0${a.description}\0${a.category}`.toLowerCase().includes(q)) : actions;
  };
  const groupBy = (actions: PickerAction[]) => {
    const map = new Map<string, PickerAction[]>();
    for (const a of actions) map.set(a.category, [...(map.get(a.category) ?? []), a]);
    return [...map.entries()];
  };

  const filtered = $derived({ mods: filter(mods), filters: filter(filters) });
  const otherMode = $derived<'mods' | 'filters'>(mode === 'mods' ? 'filters' : 'mods');
  const otherMatches = $derived(query.trim() ? filtered[otherMode] : []);
  const grouped = $derived({ mods: groupBy(filtered.mods), filters: groupBy(filtered.filters) });
</script>

<DialogModal
  {onclose}
  class="configuration-dialog"
  dataTestid="action-picker"
  headerClass="sr-only"
  title="Add configuration"
  description="Choose a modification or a filter to add to this profile."
  onCloseAutoFocus={(e) => e.preventDefault()}
>
  <Tabs.Root
    data-slot="tabs"
    class="group/tabs flex min-h-0 flex-1 flex-col gap-2 overflow-hidden"
    value={mode}
    onValueChange={(v) => onmode(v as 'mods' | 'filters')}
  >
    <Tabs.List
      data-slot="tabs-list"
      class="mr-[30px] mb-[10px] inline-flex h-8 w-fit flex-none items-center justify-center rounded-lg bg-muted p-[3px] text-muted-foreground configuration-tabs"
      aria-label="Configuration category"
    >
      {#each [['mods', 'Modifications'], ['filters', 'Filters & scope']] as const as [val, label]}
        <Tabs.Trigger
          value={val}
          data-slot="tabs-trigger"
          class="relative inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-md border border-transparent px-2 py-0.5 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-50"
        >
          {label}
        </Tabs.Trigger>
      {/each}
    </Tabs.List>

    <div class="relative mb-[10px] flex-none">
      <SearchIcon size={14} class="pointer-events-none absolute top-1/2 left-[9px] -translate-y-1/2 text-muted-foreground" />
      <Input
        class="field-control h-8 pl-7"
        type="search"
        aria-label="Filter configuration options"
        placeholder={mode === 'mods' ? 'Search modifications...' : 'Search filters & scopes...'}
        bind:value={query}
        onkeydown={(e) => e.key === 'Enter' && filtered[mode].length === 1 && (e.preventDefault(), filtered[mode][0].run())}
      />
    </div>

    {#each ['mods', 'filters'] as const as category (category)}
      <Tabs.Content value={category} data-slot="tabs-content" class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-[2px] text-sm outline-none">
        {#if grouped[category].length}
          {#each grouped[category] as [groupName, items] (groupName)}
            <div class="mb-3 last:mb-0">
              <p class="mt-0 mr-0 mb-[6px] ml-1 text-[11px] font-semibold tracking-[0.04em] uppercase text-muted-foreground">{groupName}</p>
              <div class="flex flex-col gap-1">
                {#each items as action (action.title)}
                  {@const Icon = action.icon}
                  <Button variant="ghost" class="flex h-auto w-full items-start justify-start gap-[10px] rounded-(--radius-control) border border-transparent px-[10px] py-2 text-left whitespace-normal hover:border-border hover:bg-accent" onclick={action.run}>
                    <span class="inline-flex size-7 flex-none items-center justify-center rounded-sm border border-border bg-card text-primary" aria-hidden="true"><Icon size={16} /></span>
                    <span class="flex min-w-0 flex-col gap-[2px]">
                      <strong class="text-[13px] leading-[1.25] font-semibold text-foreground">{action.title}</strong>
                      <small class="text-[12px] leading-[1.35] font-normal text-secondary-foreground">{action.description}</small>
                    </span>
                  </Button>
                {/each}
              </div>
            </div>
          {/each}
        {:else}
          <div class="flex flex-col items-center gap-[10px] px-4 py-7 text-center text-[13px] text-secondary-foreground" role="status">
            <p>No matching {category === 'mods' ? 'modifications' : 'filters'}.</p>
            {#if otherMatches.length}
              <Button variant="outline" size="sm" onclick={() => onmode(otherMode)}>
                Show {otherMatches.length} in {otherMode === 'mods' ? 'Modifications' : 'Filters & scope'}
              </Button>
            {/if}
          </div>
        {/if}
      </Tabs.Content>
    {/each}
  </Tabs.Root>
</DialogModal>
