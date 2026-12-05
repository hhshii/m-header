<script lang="ts">
  import type { HTMLTextareaAttributes } from 'svelte/elements';
  import { cn, type WithElementRef } from '@/lib/utils';

  let { ref = $bindable(null), value = $bindable(), class: className, ...rest }: WithElementRef<HTMLTextareaAttributes> = $props();
</script>

<textarea
  bind:this={ref} bind:value data-slot="textarea"
  class={cn('flex field-sizing-content min-h-16 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm', className)}
  {...rest}
></textarea>
