<script lang="ts">
  import { Switch as Primitive } from './switch/index.js';
  import type { ComponentProps } from 'svelte';
  let { checked = $bindable(false), ref = $bindable(null), class: className = '', insideLabel = false, ariaLabel, onchange, ...rest }: Omit<ComponentProps<typeof Primitive>, 'onCheckedChange' | 'onchange'> & { insideLabel?: boolean; ariaLabel?: string; onchange?: (checked: boolean) => void } = $props();
</script>

<Primitive bind:ref bind:checked class={`switch ${className}`} aria-label={ariaLabel} onCheckedChange={onchange} {...rest} />
