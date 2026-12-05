<script lang="ts">
  import FunnelIcon from '@lucide/svelte/icons/funnel';
  import ListPlusIcon from '@lucide/svelte/icons/list-plus';
  import Button from '@/components/ui/Button.svelte';
  import { pluralize, type TabMatchSummary } from './editor-utils';

  let {
    tabMatch,
    onmod,
    onfilter,
  }: {
    tabMatch?: TabMatchSummary;
    onmod: () => void;
    onfilter: () => void;
  } = $props();

  const tabMatchLabels = {
    unavailable: 'No web page',
    paused: 'Profiles paused',
    'no-rules': 'No enabled rules',
    unmatched: 'No page match',
  } satisfies Record<Exclude<TabMatchSummary['kind'], 'matched'>, string>;

  function describeTabMatch(match: TabMatchSummary): string | undefined {
    if (match.kind === 'matched') {
      return `Page match preview for ${match.hostname} · ${match.profileNames.join(', ')}`;
    }
    if (match.kind === 'unmatched') return `No page match for ${match.hostname}`;
    if (match.kind === 'unavailable') return 'Open an HTTP or HTTPS page to check profile matches.';
  }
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

    {#if tabMatch}
      <span
        class="tab-match-indicator"
        class:is-matched={tabMatch.kind === 'matched'}
        role="status"
        aria-atomic="true"
        title={describeTabMatch(tabMatch)}
      >
        <span class="tab-match-label">
          {tabMatch.kind === 'matched'
            ? pluralize(tabMatch.profileNames.length, 'matching profile')
            : tabMatchLabels[tabMatch.kind]}
        </span>
        {#if 'hostname' in tabMatch}
          <span aria-hidden="true">·</span>
          <span class="tab-match-host">{tabMatch.hostname}</span>
        {/if}
      </span>
    {/if}
  </div>
</footer>
