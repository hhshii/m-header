<script lang="ts">
  import CheckIcon from '@lucide/svelte/icons/check';
  import ClipboardIcon from '@lucide/svelte/icons/clipboard';
  import DownloadIcon from '@lucide/svelte/icons/download';
  import UploadIcon from '@lucide/svelte/icons/upload';
  import { onDestroy } from 'svelte';
  import Alert from '@/components/ui/Alert.svelte';
  import Badge from '@/components/ui/Badge.svelte';
  import Button from '@/components/ui/Button.svelte';
  import DialogModal from '@/components/ui/DialogModal.svelte';
  import SelectControl from '@/components/ui/Select.svelte';
  import Textarea from '@/components/ui/Textarea.svelte';
  import type { EditorSession } from './editor-session.svelte';
  import { downloadJson } from './editor-utils';

  const META = {
    export: ['Export profiles', 'Copy or download all profiles as portable JSON.'],
    rules: ['Compiled DNR rules', 'Read-only preview of Chrome declarativeNetRequest rules compiled from enabled profiles.'],
    import: ['Import profiles', 'Paste or upload a GHC JSON export to merge into or replace your profiles.'],
  } as const;

  let { session, onCloseAutoFocus }: { session: EditorSession; onCloseAutoFocus: (e: Event) => void } = $props();
  let copied = $state(false);
  let copiedTimer: number | undefined;
  let readingFile = $state(false);
  let fileReadId = 0;
  onDestroy(() => {
    fileReadId++;
    window.clearTimeout(copiedTimer);
  });

  async function readFile(e: Event & { currentTarget: HTMLInputElement }) {
    const file = e.currentTarget.files?.[0];
    if (!file) return;
    e.currentTarget.value = '';
    const id = ++fileReadId;
    readingFile = true;
    session.transferMessage = 'Reading file…';
    try {
      const text = await file.text();
      if (id !== fileReadId) return;
      session.transferText = text;
      session.transferMessage = `Loaded ${file.name}`;
    } catch {
      if (id === fileReadId) session.transferMessage = `Could not read ${file.name}`;
    } finally {
      if (id === fileReadId) readingFile = false;
    }
  }

  async function copyTransferText() {
    try {
      await navigator.clipboard.writeText(session.transferText);
      session.transferMessage = 'Copied to clipboard';
      copied = true;
      window.clearTimeout(copiedTimer);
      copiedTimer = window.setTimeout(() => (copied = false), 1800);
    } catch {
      session.transferMessage = 'Copy failed';
    }
  }

  const mode = $derived(session.transferMode === 'idle' ? 'import' : session.transferMode);
  const [title, description] = $derived(META[mode]);
</script>

<DialogModal
  onclose={() => (session.transferMode = 'idle')}
  class="transfer-dialog"
  dataTestid="transfer-dialog"
  headerClass="pr-7"
  {title}
  {description}
  {onCloseAutoFocus}
>
  {#snippet headerBadge()}
    {#if session.transferMessage}<Badge live>{session.transferMessage}</Badge>{/if}
  {/snippet}

  {#if mode === 'import' && session.importMode === 'replace'}
    <Alert
      class="replace-warning"
      title="Replace mode overwrites all profiles"
      description="All current profiles will be replaced by the imported file. You can still Undo right after applying."
    />
  {/if}

  <div class="flex flex-wrap items-center gap-2">
    {#if mode === 'import'}
      <SelectControl
        class="w-[148px]"
        ariaLabel="Import behavior"
        value={session.importMode}
        onchange={(v) => (session.importMode = v as 'replace' | 'merge')}
        options={[{ value: 'merge', label: 'Merge profiles' }, { value: 'replace', label: 'Replace all' }]}
      />
      <label class="relative inline-flex h-[30px] cursor-pointer items-center gap-[6px] rounded-(--radius-control) border border-input bg-background px-[10px] text-[12px] font-medium text-foreground hover:bg-accent" title="Choose a JSON file">
        <input class="absolute inset-0 size-full cursor-pointer opacity-0" type="file" accept="application/json,.json" onchange={readFile} />
        <UploadIcon size={14} /><span>Load file</span>
      </label>
      <Button
        class="ms-auto"
        kind={session.importMode === 'replace' ? 'dangerGhost' : 'primary'}
        dataTestid="apply-local-import"
        disabled={readingFile || !session.transferText.trim()}
        onclick={() => session.applyImport()}
      >
        <CheckIcon size={14} /><span>{session.importMode === 'replace' ? 'Replace all' : 'Merge'}</span>
      </Button>
    {:else}
      <Button
        kind="secondary"
        ariaLabel={mode === 'export' ? 'Copy export JSON' : 'Copy compiled DNR rules'}
        title={mode === 'export' ? 'Copy export JSON' : 'Copy compiled DNR rules JSON'}
        disabled={!session.transferText}
        onclick={() => void copyTransferText()}
      >
        {#if copied}<CheckIcon size={14} />{:else}<ClipboardIcon size={14} />{/if}
        <span>{copied ? 'Copied' : 'Copy JSON'}</span>
      </Button>
      {#if mode === 'export'}
        <Button kind="primary" ariaLabel="Download export JSON" title="Download export JSON" onclick={() => downloadJson(session.transferText)}>
          <DownloadIcon size={14} /><span>Download .json</span>
        </Button>
      {/if}
    {/if}
  </div>

  <Textarea
    data-testid="local-json"
    class="min-h-[220px] max-h-80 resize-y overflow-y-auto bg-background font-mono text-[12px] leading-[1.45]"
    aria-label={mode === 'rules' ? 'Compiled DNR rules JSON' : 'Profile JSON'}
    readonly={mode !== 'import'}
    oninput={() => { fileReadId++; readingFile = false; session.transferMessage = ''; }}
    spellcheck="false"
    placeholder={mode === 'import' ? 'Paste exported GHC JSON here or load a .json file...' : ''}
    bind:value={session.transferText}
  />
</DialogModal>
