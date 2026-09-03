<script lang="ts">
  import { Check } from 'lucide-svelte';
  import type { HTMLInputAttributes } from 'svelte/elements';
  import { cn } from '@/lib/utils';

  type Props = Omit<HTMLInputAttributes, 'type' | 'class' | 'onchange'> & {
    class?: string;
    insideLabel?: boolean;
    ref?: HTMLInputElement | null;
    ariaLabel?: string;
    onchange?: (checked: boolean) => void;
  };

  let {
    class: className,
    checked = $bindable(false),
    insideLabel = false,
    ref = $bindable(),
    ariaLabel,
    onchange,
    ...rest
  }: Props = $props();

  const wrapperClass = $derived(
    cn('checkbox relative inline-flex size-5 shrink-0 items-center justify-center', className),
  );
</script>

{#snippet control()}
  <input bind:this={ref} bind:checked type="checkbox" class="peer sr-only" aria-label={ariaLabel} onchange={(event) => onchange?.(event.currentTarget.checked)} {...rest} />
  <span
    class="flex size-5 items-center justify-center rounded-[3px] border border-input bg-card text-background transition-[background-color,border-color,box-shadow] duration-150 peer-checked:border-primary peer-checked:bg-primary peer-checked:shadow-[0_0_10px_hsl(var(--primary)/0.26)] peer-focus-visible:ring-2 peer-focus-visible:ring-ring/60 peer-disabled:opacity-50"
  >
    <Check aria-hidden="true" class="size-4 stroke-[3]" />
  </span>
{/snippet}

{#if insideLabel}
  <span class={wrapperClass}>{@render control()}</span>
{:else}
  <label class={wrapperClass}>{@render control()}</label>
{/if}
