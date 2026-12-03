<script lang="ts">
  import ArrowDownAZIcon from '@lucide/svelte/icons/arrow-down-a-z';
  import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
  import PlusIcon from '@lucide/svelte/icons/plus';
  import Trash2Icon from '@lucide/svelte/icons/trash-2';
  import type { Snippet } from 'svelte';
  import * as DropdownMenu from '@/components/ui/dropdown-menu/index.js';
  import Button from '@/components/ui/Button.svelte';
  import Checkbox from '@/components/ui/Checkbox.svelte';
  import Badge from '@/components/ui/Badge.svelte';
  import { pluralize } from './editor-utils';

  let {
    title,
    enabled,
    badge,
    issues = 0,
    canSort = true,
    onToggle,
    onAdd,
    onSort,
    onClear,
    children,
  }: {
    title: string;
    enabled: boolean;
    badge: string;
    issues?: number;
    canSort?: boolean;
    onToggle: (value: boolean) => void;
    onAdd: () => void;
    onSort?: () => void;
    onClear: () => void;
    children: Snippet;
  } = $props();

  const slug = $derived(title.toLowerCase().replaceAll(' ', '-'));
</script>

<section class="rule-section">
  <div class="section-toolbar">
    <Checkbox ariaLabel={`Enable ${title}`} checked={enabled} onchange={onToggle} />
    <h2>{title}</h2>
    <Badge tone={issues ? 'danger' : 'neutral'}>
      {issues ? pluralize(issues, 'issue') : badge}
    </Badge>
    <Button
      kind="toolbar"
      icon
      ariaLabel={`Add ${title}`}
      dataTestid={`add-${slug}`}
      onclick={onAdd}
    >
      <PlusIcon size={15} />
    </Button>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <Button
            {...props}
            kind="ghost"
            icon
            ariaLabel={`${title} options`}
            dataTestid={`section-menu-${slug}`}
          >
            <EllipsisIcon size={15} />
          </Button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content class="profile-menu" align="end">
        <DropdownMenu.Group>
          {#if canSort && onSort}
            <DropdownMenu.Item onSelect={onSort}>
              <ArrowDownAZIcon size={14} />
              Sort {title.toLowerCase()}
            </DropdownMenu.Item>
            <DropdownMenu.Separator />
          {/if}
          <DropdownMenu.Item
            variant="destructive"
            data-testid={`clear-${slug}`}
            onSelect={onClear}
          >
            <Trash2Icon size={14} />
            Clear section
          </DropdownMenu.Item>
        </DropdownMenu.Group>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  </div>
  {@render children()}
</section>
