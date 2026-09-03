<script lang="ts">
  import { ArrowDownAZ, Plus, Trash2 } from 'lucide-svelte';
  import type { Snippet } from 'svelte';
  import Button from '@/components/ui/Button.svelte';
  import Checkbox from '@/components/ui/Checkbox.svelte';
  import Badge from '@/components/ui/Badge.svelte';

  let {
    title,
    enabled,
    badge,
    issues = 0,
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
    onToggle: (value: boolean) => void;
    onAdd: () => void;
    onSort: () => void;
    onClear: () => void;
    children: Snippet;
  } = $props();
</script>

<section class="rule-section">
  <div class="section-toolbar">
    <Checkbox ariaLabel={`Enable ${title}`} checked={enabled} onchange={onToggle} />
    <h2>{title}</h2>
    <Badge tone={issues ? 'danger' : 'neutral'}>{issues ? `${issues} issue${issues > 1 ? 's' : ''}` : badge}</Badge>
    <Button kind="toolbar" icon ariaLabel={`Add ${title}`} dataTestid={`add-${title.toLowerCase().replaceAll(' ', '-')}`} onclick={onAdd}><Plus size={15} /></Button>
    <Button kind="toolbar" icon ariaLabel={`Sort ${title}`} onclick={onSort}><ArrowDownAZ size={15} /></Button>
    <Button kind="dangerGhost" icon ariaLabel={`Clear ${title}`} dataTestid={`clear-${title.toLowerCase().replaceAll(' ', '-')}`} onclick={onClear}><Trash2 size={15} /></Button>
  </div>
  {@render children()}
</section>
