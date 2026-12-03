<script lang="ts">
  import { Switch as Primitive } from './switch/index.js';
  import type { ComponentProps } from 'svelte';
  import { cn } from '@/lib/utils';

  let {
    checked = $bindable(false),
    ref = $bindable(null),
    class: className,
    ariaLabel,
    onchange,
    ...rest
  }: Omit<ComponentProps<typeof Primitive>, 'onCheckedChange' | 'onchange'> & {
    ariaLabel?: string;
    onchange?: (checked: boolean) => void;
  } = $props();
</script>

<Primitive
  bind:ref
  bind:checked
  class={cn('switch', className)}
  aria-label={ariaLabel}
  onCheckedChange={onchange}
  {...rest}
/>
