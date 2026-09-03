<script lang="ts">
  import { onMount } from 'svelte';
  import { Braces, Clock3, Cookie, ExternalLink, Filter, Folder, Globe2, Monitor, ScrollText, ShieldCheck, X } from 'lucide-svelte';
  import Button from '@/components/ui/Button.svelte';
  import Badge from '@/components/ui/Badge.svelte';

  type Action = { title: string; description: string; icon: typeof ScrollText; popular?: boolean; run: () => void };
  let { mode, onmode, onclose, mods, filters, restoreFocus }: { mode: 'mods' | 'filters'; onmode: (mode: 'mods' | 'filters') => void; onclose: () => void; mods: Action[]; filters: Action[]; restoreFocus?: HTMLElement | null } = $props();
  let dialog = $state<HTMLDivElement>();

  onMount(() => {
    dialog?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    return () => restoreFocus?.focus();
  });

  function keydown(event: KeyboardEvent) {
    if (event.key === 'Escape') { event.preventDefault(); onclose(); return; }
    if (event.key !== 'Tab') return;
    const focusable = [...dialog!.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex]:not([tabindex="-1"])')];
    const first = focusable[0]; const last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }

</script>

<div class="modal-backdrop">
  <div bind:this={dialog} class="action-picker" role="dialog" aria-modal="true" aria-label="Add configuration" data-testid="action-picker" tabindex="-1" onkeydown={keydown}>
    <header class="picker-header">
      <div class="picker-tabs" aria-label="Configuration category">
        <button class:active={mode === 'mods'} aria-pressed={mode === 'mods'} onclick={() => onmode('mods')}>Modifications</button>
        <button class:active={mode === 'filters'} aria-pressed={mode === 'filters'} onclick={() => onmode('filters')}>Filters & scope</button>
      </div>
      <Button kind="ghost" icon ariaLabel="Close configuration picker" onclick={onclose}><X size={18} /></Button>
    </header>
    <div class="action-list">
      {#each (mode === 'mods' ? mods : filters) as action (action.title)}
        {@const Icon = action.icon}
        <button class="action-item" onclick={action.run}>
          <Icon size={20} />
          <span><strong>{action.title}</strong><small>{action.description}</small></span>
          {#if action.popular}<Badge tone="accent">Popular</Badge>{/if}
        </button>
      {/each}
    </div>
  </div>
</div>
