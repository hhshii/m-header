<script lang="ts">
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
    cn('switch relative inline-flex h-5 w-9 shrink-0 items-center', className),
  );
</script>

{#snippet control()}
  <input bind:this={ref} bind:checked type="checkbox" class="peer sr-only" aria-label={ariaLabel} onchange={(event) => onchange?.(event.currentTarget.checked)} {...rest} />
  <span class="switch-track"></span>
  <span class="switch-thumb"></span>
{/snippet}

{#if insideLabel}
  <span class={wrapperClass}>{@render control()}</span>
{:else}
  <label class={wrapperClass}>{@render control()}</label>
{/if}
