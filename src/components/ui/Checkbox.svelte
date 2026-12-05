<script lang="ts">
  import { Checkbox as Primitive } from 'bits-ui';
  import CheckIcon from '@lucide/svelte/icons/check';
  import { cn, type WithoutChildrenOrChild } from '@/lib/utils';

  let {
    checked = $bindable(false), ref = $bindable(null), class: className, ariaLabel, onchange, ...rest
  }: Omit<WithoutChildrenOrChild<Primitive.RootProps>, 'onCheckedChange' | 'onchange'> & {
    ariaLabel?: string; onchange?: (checked: boolean) => void;
  } = $props();
</script>

<Primitive.Root
  bind:ref bind:checked data-slot="checkbox" aria-label={ariaLabel} onCheckedChange={onchange}
  class={cn('peer relative flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-input transition-colors outline-none after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground checkbox', className)}
  {...rest}
>
  {#snippet children({ checked })}
    <div data-slot="checkbox-indicator" class="grid place-content-center text-current [&>svg]:size-3.5">{#if checked}<CheckIcon />{/if}</div>
  {/snippet}
</Primitive.Root>
