<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import { cn, type WithElementRef } from '@/lib/utils';

  let {
    children, class: className, ref = $bindable(null), tone = 'neutral', live = false, ...rest
  }: WithElementRef<HTMLAttributes<HTMLSpanElement>> & {
    children?: Snippet; tone?: 'neutral' | 'accent' | 'success' | 'danger'; live?: boolean;
  } = $props();
</script>

<span
  bind:this={ref} data-slot="badge" role={live ? 'status' : undefined} aria-live={live ? 'polite' : undefined} data-tone={tone}
  class={cn('inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-md border border-border px-2 py-0.5 text-xs font-medium whitespace-nowrap text-foreground transition-colors badge', className)}
  {...rest}
>{@render children?.()}</span>
