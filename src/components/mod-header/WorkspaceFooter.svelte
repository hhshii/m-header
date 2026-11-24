<script lang="ts">
  import { Input } from '@/components/ui/input/index.js';
  import SelectControl from '@/components/ui/Select.svelte';
  import { Textarea } from '@/components/ui/textarea/index.js';
  import { Check, Clipboard, Download, ExternalLink, Filter, ListPlus, Upload, X } from 'lucide-svelte';
  import Button from '@/components/ui/Button.svelte';
  import Badge from '@/components/ui/Badge.svelte';
  import Switch from '@/components/ui/Switch.svelte';
  import type { EditorSession } from './editor-session.svelte';
  import { downloadJson } from './editor-utils';

  let { session, onmod, onfilter }: { session: EditorSession; onmod: () => void; onfilter: () => void } = $props();
  async function readFile(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    session.transferText = await file.text();
    session.transferMessage = `Loaded ${file.name}`;
    input.value = '';
  }

  async function copyExport() {
    try {
      await navigator.clipboard.writeText(session.transferText);
      session.transferMessage = 'Copied to clipboard';
    } catch {
      session.transferMessage = 'Copy failed';
    }
  }
</script>

<footer class="quick-bar">
  <div class="quick-actions">
    <Button kind="primary" onclick={onmod}><ListPlus size={15} />Mod</Button>
    <Button kind="secondary" onclick={onfilter}><Filter size={15} />Filter</Button>
    <Button kind="ghost" onclick={() => session.inspectRules()}><ExternalLink size={15} />{session.compiledRules.length} rules</Button>
    <span class="quick-spacer"></span>
    <label class="sync-control">Browser sync <Switch insideLabel checked={session.state.syncEnabled === true} onchange={(syncEnabled) => session.commit((state) => ({ ...state, syncEnabled }))} /></label>
    <Button kind="ghost" dataTestid="local-import" ariaLabel="Import profiles" onclick={() => session.openImport()}><Upload size={15} /><span class="button-label">Import</span></Button>
    <Button kind="ghost" dataTestid="local-export" ariaLabel="Export profiles" onclick={() => session.openExport()}><Download size={15} /><span class="button-label">Export</span></Button>
  </div>

  {#if session.transferMode !== 'idle'}
    <section class="transfer-panel">
      <header>
        <div><strong>{session.transferMode === 'export' ? 'Export profiles' : session.transferMode === 'rules' ? 'Compiled DNR rules' : 'Import profiles'}</strong>{#if session.transferMessage}<Badge>{session.transferMessage}</Badge>{/if}</div>
        <div class="transfer-actions">
          {#if session.transferMode === 'import'}
            <SelectControl ariaLabel="Import behavior" value={session.importMode} onchange={(value) => session.importMode = value as 'replace' | 'merge'} options={[{ value: 'replace', label: 'replace' }, { value: 'merge', label: 'merge' }]} />
            <label class="file-button"><Input type="file" accept="application/json,.json" onchange={readFile} /><Upload size={14} />File</label>
            <Button kind="primary" dataTestid="apply-local-import" onclick={() => session.applyImport()}><Check size={14} />Apply</Button>
          {:else if session.transferMode === 'export'}
            <Button kind="ghost" icon ariaLabel="Copy export JSON" onclick={() => void copyExport()}><Clipboard size={15} /></Button>
            <Button kind="ghost" icon ariaLabel="Download export JSON" onclick={() => downloadJson(session.transferText)}><Download size={15} /></Button>
          {/if}
          <Button kind="ghost" icon ariaLabel="Close data panel" onclick={() => session.transferMode = 'idle'}><X size={16} /></Button>
        </div>
      </header>
      <Textarea data-testid="local-json" aria-label="Profile JSON" readonly={session.transferMode !== 'import'} spellcheck="false" bind:value={session.transferText}></Textarea>
    </section>
  {/if}
</footer>
