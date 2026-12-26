<script lang="ts">
  import { onMount } from 'svelte';
  import { downloadJson } from './editor-utils';
  import type { EditorSession } from './editor-session.svelte';

  export type Action = readonly [title: string, detail: string, category: string, icon: string, run: () => void];
  type Tab = 'mods' | 'filters';
  let { session, actions }: { session: EditorSession; actions: Record<Tab, readonly Action[]> } = $props();
  let dialog: HTMLDialogElement, query = $state(''), reading = $state<File>();
  const mode = $derived(session.transferMode), picker = $derived(session.actionPickerMode), importing = $derived(mode === 'import');
  const titles = { import: 'Import profiles', export: 'Export profiles', rules: 'Compiled DNR rules', idle: 'Add configuration' };
  const tabs = [['mods', 'Modifications'], ['filters', 'Filters & scope']] as const;
  const other = $derived<Tab>(picker === 'mods' ? 'filters' : 'mods');
  const search = (tab: Tab) => { const q = query.trim().toLowerCase(); return q ? actions[tab].filter(([t, d, c]) => (t + ' ' + d + ' ' + c).toLowerCase().includes(q)) : actions[tab]; };
  const results = $derived(picker ? search(picker) : []);
  const close = () => { session.actionPickerMode = null; session.transferMode = 'idle'; };

  onMount(() => {
    const trigger = document.activeElement; dialog.showModal();
    return () => { reading = undefined; dialog.close(); if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true }); };
  });
  const backdrop = (e: PointerEvent) => {
    if (e.target !== dialog || e.button !== 0) return;
    const b = dialog.getBoundingClientRect();
    if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) close();
  };
  const switchTab = (e: KeyboardEvent) => {
    if (!['Home', 'End', 'ArrowRight', 'ArrowLeft'].includes(e.key)) return;
    e.preventDefault(); const tab = e.key === 'Home' ? 'mods' : e.key === 'End' ? 'filters' : other;
    session.actionPickerMode = tab; document.getElementById('tab-' + tab)?.focus();
  };
  async function readFile(input: HTMLInputElement) {
    const file = input.files?.[0]; if (!file) return;
    input.value = ''; reading = file; session.transferMessage = 'Reading file…';
    try { const c = await file.text(); if (reading === file) { session.transferText = c; session.transferMessage = 'Loaded ' + file.name; } }
    catch { if (reading === file) session.transferMessage = 'Could not read ' + file.name; }
    finally { if (reading === file) reading = undefined; }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(session.transferText); if (dialog?.isConnected) session.transferMessage = 'Copied to clipboard'; }
    catch { if (dialog?.isConnected) session.transferMessage = 'Copy failed'; }
  }
</script>

<dialog bind:this={dialog} data-testid={picker ? 'action-picker' : 'transfer-dialog'} aria-label={titles[mode]} class={picker ? 'w-[500px] overflow-hidden' : 'w-[560px]'} oncancel={close} onpointerdown={backdrop}>
  {#if picker}
    <div role="tablist" class="mr-8 flex w-fit rounded-lg bg-muted p-1" aria-label="Configuration category">{#each tabs as [value, label]}<button role="tab" id={'tab-' + value} aria-selected={picker === value} tabindex={picker === value ? 0 : -1} aria-controls="picker-options" class="rounded-md px-2 py-1 text-muted-foreground aria-selected:bg-popover aria-selected:text-foreground" onclick={() => (session.actionPickerMode = value)} onkeydown={switchTab}>{label}</button>{/each}</div>
    <label class="relative"><i class="icon-[lucide--search] pointer-events-none absolute top-2 left-2 text-muted-foreground" aria-hidden="true"></i><input class="w-full pl-7" type="search" aria-label="Filter configuration options" bind:value={query} placeholder={picker === 'mods' ? 'Search modifications...' : 'Search filters & scopes...'} onkeydown={e => e.key === 'Enter' && !e.isComposing && results.length === 1 && results[0][4]()} /></label>
    <div role="tabpanel" id="picker-options" aria-labelledby={'tab-' + picker} class="min-h-0 overflow-y-auto p-0.5">
      {#each results as [title, detail, category, icon, run], i (title)}
        {#if results[i - 1]?.[2] !== category}<p class="mt-3 mb-1 ml-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase first:mt-0">{category}</p>{/if}
        <button class="flex w-full items-start justify-start gap-2.5 p-2.5 text-left" onclick={run}><span class="grid size-7 shrink-0 place-items-center rounded border border-border bg-card text-primary"><i class={icon} aria-hidden="true"></i></span><span><strong class="block text-[13px] font-semibold">{title}</strong><small class="text-[12px] font-normal text-secondary-foreground">{detail}</small></span></button>
      {:else}
        <p role="status" class="p-3 text-center">No matching {picker === 'mods' ? 'modifications' : 'filters'}.</p>
        {#if search(other).length}<button onclick={() => (session.actionPickerMode = other)}>Show {search(other).length} in {other === 'mods' ? 'Modifications' : 'Filters & scope'}</button>{/if}
      {/each}
    </div>
  {:else}
    <h2 class="pr-8 text-base font-semibold">{titles[mode]}</h2>
    {#if session.transferMessage}<span class="badge w-fit" role="status">{session.transferMessage}</span>{/if}
    {#if importing && session.importMode === 'replace'}<p role="alert" class="text-destructive">This replaces all profiles. Use Undo to restore them after importing.</p>{/if}
    <div class="flex flex-wrap items-center gap-2">
      {#if importing}
        <select aria-label="Import behavior" bind:value={session.importMode}><option value="merge">Merge profiles</option><option value="replace">Replace all</option></select>
        <label class="relative inline-flex items-center gap-1 rounded-md border border-input px-2 py-1.5 focus-within:outline"><input type="file" accept=".json,application/json" class="absolute inset-0 w-full cursor-pointer opacity-0" onchange={e => readFile(e.currentTarget)} /><i class="icon-[lucide--upload]" aria-hidden="true"></i> Load file</label>
        <button class="primary ml-auto" data-testid="apply-local-import" disabled={!!reading || !session.transferText.trim()} onclick={() => session.applyImport()}>{session.importMode === 'merge' ? 'Merge' : 'Replace all'}</button>
      {:else}
        <button class="secondary" aria-label={mode === 'rules' ? 'Copy compiled DNR rules' : 'Copy export JSON'} disabled={!session.transferText} onclick={copy}><i class="icon-[lucide--clipboard]" aria-hidden="true"></i> Copy JSON</button>
        {#if mode === 'export'}<button class="primary" aria-label="Download export JSON" onclick={() => downloadJson(session.transferText)}><i class="icon-[lucide--download]" aria-hidden="true"></i> Download .json</button>{/if}
      {/if}
    </div>
    <textarea class="min-h-[min(220px,30dvh)] max-h-80 w-full flex-auto resize-y p-2 font-mono" data-testid="local-json" readonly={!importing} aria-label={mode === 'rules' ? 'Compiled DNR rules JSON' : 'Profile JSON'} placeholder="Paste exported GHC JSON here or load a .json file..." spellcheck="false" bind:value={session.transferText} oninput={() => { reading = undefined; session.transferMessage = ''; }}></textarea>
  {/if}
  <button class="absolute top-2 right-2 size-8" aria-label="Close" onclick={close}><i class="icon-[lucide--x]" aria-hidden="true"></i></button>
</dialog>
