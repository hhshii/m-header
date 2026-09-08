<script lang="ts">
  import { Badge as Primitive } from './badge/index.js';
  import type { Snippet } from 'svelte';
  import type { ComponentProps } from 'svelte';
  import { cn } from '@/lib/utils';

  type Props = ComponentProps<typeof Primitive> & {
    children?: Snippet;
    ref?: HTMLElement | null;
    tone?: 'neutral' | 'accent' | 'success' | 'danger';
    live?: boolean;
  };

  let { children, class: className, ref = $bindable(null), tone = 'neutral', live = false, ...rest }: Props = $props();
</script>

<Primitive
  bind:ref
  role={live ? 'status' : undefined}
  aria-live={live ? 'polite' : undefined}
  data-tone={tone}
  class={cn(
    'badge inline-flex h-6 items-center rounded-md border border-border/80 bg-secondary/75 px-2 text-xs font-medium text-secondary-foreground',
    tone === 'accent' && 'border-primary/30 bg-primary/10 text-primary',
    tone === 'success' && 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300',
    tone === 'danger' && 'border-destructive/30 bg-destructive/10 text-destructive',
    className,
  )}
  {...rest}
>
  {@render children?.()}
</Primitive>
