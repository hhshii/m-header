<script lang="ts">
  import CheckIcon from '@lucide/svelte/icons/check';
  import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
  import ClipboardIcon from '@lucide/svelte/icons/clipboard';
  import CodeIcon from '@lucide/svelte/icons/code';
  import DownloadIcon from '@lucide/svelte/icons/download';
  import FunnelIcon from '@lucide/svelte/icons/funnel';
  import ListPlusIcon from '@lucide/svelte/icons/list-plus';
  import UploadIcon from '@lucide/svelte/icons/upload';
  import * as Alert from '@/components/ui/alert/index.js';
  import * as Dialog from '@/components/ui/dialog/index.js';
  import { Input } from '@/components/ui/input/index.js';
  import { Textarea } from '@/components/ui/textarea/index.js';
  import SelectControl from '@/components/ui/Select.svelte';
  import Button from '@/components/ui/Button.svelte';
  import Badge from '@/components/ui/Badge.svelte';
  import type { EditorSession } from './editor-session.svelte';
  import { downloadJson, pluralize } from './editor-utils';

  let {
    session,
    onmod,
    onfilter,
  }: {
    session: EditorSession;
    onmod: () => void;
    onfilter: () => void;
  } = $props();

  let copied = $state(false);
  let copiedTimer: number | undefined;

  async function readFile(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    session.transferText = await file.text();
    session.transferMessage = `Loaded ${file.name}`;
    input.value = '';
  }

  async function copyTransferText() {
    try {
      await navigator.clipboard.writeText(session.transferText);
      session.transferMessage = 'Copied to clipboard';
      copied = true;
      if (copiedTimer) window.clearTimeout(copiedTimer);
      copiedTimer = window.setTimeout(() => {
        copied = false;
        copiedTimer = undefined;
      }, 1800);
    } catch {
      session.transferMessage = 'Copy failed';
    }
  }

  function closeTransferDialog() {
    session.transferMode = 'idle';
    copied = false;
  }

  const dialogTitle = $derived(
    session.transferMode === 'export'
      ? 'Export profiles'
      : session.transferMode === 'rules'
        ? 'Compiled DNR rules'
        : 'Import profiles',
  );
  const dialogDescription = $derived(
    session.transferMode === 'export'
      ? 'Copy or download all profiles as portable JSON.'
      : session.transferMode === 'rules'
        ? 'Read-only preview of Chrome declarativeNetRequest rules compiled from enabled profiles.'
        : 'Paste or upload a GHC JSON export to merge into or replace your profiles.',
  );
</script>

<footer class="quick-bar">
  <div class="quick-actions">
    <Button kind="primary" dataTestid="open-action-picker" onclick={onmod}>
      <ListPlusIcon size={15} />
      <span>Mod</span>
    </Button>
    <Button kind="secondary" onclick={onfilter}>
      <FunnelIcon size={15} />
      <span>Filter</span>
    </Button>
    <Button
      kind="ghost"
      title="Inspect compiled declarativeNetRequest rules"
      onclick={() => session.inspectRules()}
    >
      <CodeIcon size={15} />
      <span>{pluralize(session.compiledRules.length, 'rule')}</span>
    </Button>

    <span class="quick-spacer"></span>

    {#if session.tabMatch}
      {@const match = session.tabMatch}
      <span
        class="tab-match-indicator"
        class:is-active={match.matchingRuleCount > 0}
        title={match.matchingRuleCount > 0
          ? `${pluralize(match.matchingRuleCount, 'active rule')} matching ${match.hostname} (${match.matchingGroups.map((item) => item.name).join(', ')})`
          : `No enabled rules match ${match.hostname}`}
      >
        <span class="tab-match-dot" aria-hidden="true"></span>
        <span class="tab-match-label">
          {match.matchingRuleCount > 0
            ? `Active on ${match.hostname}`
            : `No rules match ${match.hostname}`}
        </span>
      </span>
    {/if}

    <Button
      kind="ghost"
      dataTestid="local-import"
      ariaLabel="Import profiles"
      title="Import profiles from JSON"
      onclick={() => session.openImport()}
    >
      <UploadIcon size={15} />
      <span class="button-label">Import</span>
    </Button>
    <Button
      kind="ghost"
      dataTestid="local-export"
      ariaLabel="Export profiles"
      title="Export profiles as JSON"
      onclick={() => session.openExport()}
    >
      <DownloadIcon size={15} />
      <span class="button-label">Export</span>
    </Button>
  </div>
</footer>

{#if session.transferMode !== 'idle'}
  <Dialog.Root
    open={true}
    onOpenChange={(open) => {
      if (!open) closeTransferDialog();
    }}
  >
    <Dialog.Content class="transfer-dialog" data-testid="transfer-dialog">
      <Dialog.Header class="transfer-dialog-header">
        <div class="transfer-dialog-title-row">
          <Dialog.Title>{dialogTitle}</Dialog.Title>
          {#if session.transferMessage}
            <Badge live>{session.transferMessage}</Badge>
          {/if}
        </div>
        <Dialog.Description>{dialogDescription}</Dialog.Description>
      </Dialog.Header>

      {#if session.transferMode === 'import' && session.importMode === 'replace'}
        <Alert.Root variant="destructive" class="replace-warning">
          <CircleAlertIcon size={16} />
          <div>
            <Alert.Title>Replace mode overwrites all profiles</Alert.Title>
            <Alert.Description>
              All current profiles will be replaced by the imported file. You can still Undo right
              after applying.
            </Alert.Description>
          </div>
        </Alert.Root>
      {/if}

      <div class="transfer-toolbar">
        {#if session.transferMode === 'import'}
          <SelectControl
            class="import-mode-select"
            ariaLabel="Import behavior"
            value={session.importMode}
            onchange={(value) => (session.importMode = value as 'replace' | 'merge')}
            options={[
              { value: 'merge', label: 'Merge profiles' },
              { value: 'replace', label: 'Replace all' },
            ]}
          />
          <label class="file-button" title="Choose a JSON file">
            <Input type="file" accept="application/json,.json" onchange={readFile} />
            <UploadIcon size={14} />
            <span>Load file</span>
          </label>
          <span class="quick-spacer"></span>
          <Button
            kind={session.importMode === 'replace' ? 'dangerGhost' : 'primary'}
            dataTestid="apply-local-import"
            disabled={!session.transferText.trim()}
            onclick={() => session.applyImport()}
          >
            <CheckIcon size={14} />
            <span>{session.importMode === 'replace' ? 'Replace all' : 'Merge'}</span>
          </Button>
        {:else if session.transferMode === 'export'}
          <Button
            kind="secondary"
            ariaLabel="Copy export JSON"
            title="Copy export JSON"
            onclick={() => void copyTransferText()}
          >
            {#if copied}<CheckIcon size={14} />{:else}<ClipboardIcon size={14} />{/if}
            <span>{copied ? 'Copied' : 'Copy JSON'}</span>
          </Button>
          <Button
            kind="primary"
            ariaLabel="Download export JSON"
            title="Download export JSON"
            onclick={() => downloadJson(session.transferText)}
          >
            <DownloadIcon size={14} />
            <span>Download .json</span>
          </Button>
        {:else if session.transferMode === 'rules'}
          <Button
            kind="secondary"
            ariaLabel="Copy compiled DNR rules"
            title="Copy compiled DNR rules JSON"
            onclick={() => void copyTransferText()}
          >
            {#if copied}<CheckIcon size={14} />{:else}<ClipboardIcon size={14} />{/if}
            <span>{copied ? 'Copied' : 'Copy JSON'}</span>
          </Button>
        {/if}
      </div>

      <Textarea
        data-testid="local-json"
        class="mono-field transfer-textarea"
        aria-label={session.transferMode === 'rules' ? 'Compiled DNR rules JSON' : 'Profile JSON'}
        readonly={session.transferMode !== 'import'}
        spellcheck="false"
        placeholder={session.transferMode === 'import'
          ? 'Paste exported GHC JSON here or load a .json file...'
          : ''}
        bind:value={session.transferText}
      />
    </Dialog.Content>
  </Dialog.Root>
{/if}
