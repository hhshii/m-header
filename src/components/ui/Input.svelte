<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';
  import { cn, type WithElementRef } from '@/lib/utils';

  let { ref = $bindable(null), value = $bindable(), class: className, ...rest }: WithElementRef<HTMLInputAttributes> = $props();
</script>

<input
  bind:this={ref} bind:value data-slot="input"
  class={cn('h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm', className)}
  {...rest}
/>
