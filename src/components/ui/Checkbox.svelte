<script lang="ts">
  import { Checkbox as Primitive } from './checkbox/index.js';
  import type { ComponentProps } from 'svelte';
  let { checked = $bindable(false), ref = $bindable(null), class: className = '', insideLabel = false, ariaLabel, onchange, ...rest }: Omit<ComponentProps<typeof Primitive>, 'onCheckedChange' | 'onchange'> & { insideLabel?: boolean; ariaLabel?: string; onchange?: (checked: boolean) => void } = $props();
</script>

<Primitive bind:ref bind:checked class={`checkbox ${className}`} aria-label={ariaLabel} onCheckedChange={onchange} {...rest} />
