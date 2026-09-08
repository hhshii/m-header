<script lang="ts">
  import type { ScrollText } from 'lucide-svelte';
  import * as Dialog from '@/components/ui/dialog/index.js';
  import * as Tabs from '@/components/ui/tabs/index.js';
  import { Button } from '@/components/ui/button/index.js';

  type Action = { title: string; description: string; icon: typeof ScrollText; run: () => void };
  let { mode, onmode, onclose, mods, filters, restoreFocus }: { mode: 'mods' | 'filters'; onmode: (mode: 'mods' | 'filters') => void; onclose: () => void; mods: Action[]; filters: Action[]; restoreFocus?: HTMLElement | null } = $props();
</script>

<Dialog.Root open={true} onOpenChange={(open) => { if (!open) onclose(); }}>
  <Dialog.Content class="configuration-dialog" data-testid="action-picker" onCloseAutoFocus={(event) => event.preventDefault()}>
    <Dialog.Header class="sr-only"><Dialog.Title>Add configuration</Dialog.Title><Dialog.Description>Choose a modification or a filter to add to this profile.</Dialog.Description></Dialog.Header>
    <Tabs.Root value={mode} onValueChange={(value) => onmode(value as 'mods' | 'filters')}>
      <Tabs.List class="configuration-tabs" aria-label="Configuration category">
        <Tabs.Trigger value="mods">Modifications</Tabs.Trigger>
        <Tabs.Trigger value="filters">Filters &amp; scope</Tabs.Trigger>
      </Tabs.List>
      {#each ['mods', 'filters'] as category}
        <Tabs.Content value={category} class="action-list">
          {#each (category === 'mods' ? mods : filters) as action (action.title)}
            {@const Icon = action.icon}
            <Button variant="ghost" class="action-item" onclick={action.run}>
              <Icon data-icon="inline-start" />
              <span><strong>{action.title}</strong><small>{action.description}</small></span>
            </Button>
          {/each}
        </Tabs.Content>
      {/each}
    </Tabs.Root>
  </Dialog.Content>
</Dialog.Root>
