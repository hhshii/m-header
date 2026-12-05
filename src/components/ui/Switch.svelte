<script lang="ts">
  import { Switch as Primitive } from 'bits-ui';
  import { cn, type WithoutChildrenOrChild } from '@/lib/utils';

  let {
    checked = $bindable(false), ref = $bindable(null), class: className, ariaLabel, onchange, ...rest
  }: Omit<WithoutChildrenOrChild<Primitive.RootProps>, 'onCheckedChange' | 'onchange'> & {
    ariaLabel?: string; onchange?: (checked: boolean) => void;
  } = $props();
</script>

<Primitive.Root
  bind:ref bind:checked data-slot="switch" aria-label={ariaLabel} onCheckedChange={onchange}
  class={cn('peer relative inline-flex h-5 w-[34px] shrink-0 items-center rounded-full border border-input bg-muted p-[1px] transition-colors outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/60 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-disabled:cursor-not-allowed data-disabled:opacity-50 switch', className)}
  {...rest}
>
  <Primitive.Thumb
    data-slot="switch-thumb"
    class="pointer-events-none block size-4 rounded-full bg-secondary-foreground ring-0 transition-transform data-[state=checked]:translate-x-[14px] data-[state=checked]:bg-primary-foreground data-[state=unchecked]:translate-x-0"
  />
</Primitive.Root>
