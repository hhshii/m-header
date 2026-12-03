<script lang="ts">
  import { Badge as Primitive } from './badge/index.js';
  import type { Snippet, ComponentProps } from 'svelte';
  import { cn } from '@/lib/utils';

  type Props = Omit<ComponentProps<typeof Primitive>, 'variant'> & {
    children?: Snippet;
    ref?: HTMLElement | null;
    tone?: 'neutral' | 'accent' | 'success' | 'danger';
    live?: boolean;
  };

  let {
    children,
    class: className,
    ref = $bindable(null),
    tone = 'neutral',
    live = false,
    ...rest
  }: Props = $props();
</script>

<Primitive
  bind:ref
  variant="outline"
  role={live ? 'status' : undefined}
  aria-live={live ? 'polite' : undefined}
  data-tone={tone}
  class={cn('badge', className)}
  {...rest}
>
  {@render children?.()}
</Primitive>
