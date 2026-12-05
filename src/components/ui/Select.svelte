<script lang="ts">
  import { Select } from 'bits-ui';
  import CheckIcon from '@lucide/svelte/icons/check';
  import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
  import ChevronUpIcon from '@lucide/svelte/icons/chevron-up';
  import { cn } from '@/lib/utils';

  let {
    value,
    options,
    onchange,
    class: className,
    ariaLabel,
  }: {
    value: string;
    options: { value: string; label: string; disabled?: boolean }[];
    onchange: (value: string) => void;
    class?: string;
    ariaLabel: string;
  } = $props();
</script>

<Select.Root type="single" {value} items={options} onValueChange={onchange}>
  <Select.Trigger
    data-slot="select-trigger"
    class={cn(
      'flex h-8 w-fit items-center justify-between gap-1.5 rounded-lg border border-input bg-transparent py-2 pr-2 pl-2.5 text-sm whitespace-nowrap transition-colors outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 field-control custom-select',
      className,
    )}
    aria-label={ariaLabel}
  >
    <span>{options.find((option) => option.value === value)?.label ?? value}</span>
    <ChevronDownIcon class="pointer-events-none size-4 text-muted-foreground" />
  </Select.Trigger>

  <Select.Portal>
    <Select.Content
      data-slot="select-content"
      class="relative isolate z-50 min-w-36 overflow-x-hidden overflow-y-auto rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-border outline-none select-popover"
      sideOffset={4}
    >
      <Select.ScrollUpButton class="flex w-full items-center justify-center bg-popover py-1">
        <ChevronUpIcon class="size-4" />
      </Select.ScrollUpButton>
      <Select.Viewport class="h-(--bits-select-anchor-height) w-full min-w-(--bits-select-anchor-width) scroll-my-1">
        <Select.Group data-slot="select-group" class="scroll-my-1 p-1">
          {#each options as option (option.value)}
            <Select.Item
              value={option.value}
              label={option.label}
              disabled={option.disabled}
              data-slot="select-item"
              class="relative flex w-full cursor-default items-center gap-1.5 rounded-md py-1 pr-8 pl-1.5 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 select-option"
            >
              {#snippet children({ selected })}
                <span class="absolute end-2 flex size-3.5 items-center justify-center">
                  {#if selected}<CheckIcon class="size-4" />{/if}
                </span>
                <span class="flex flex-1 shrink-0 gap-2 whitespace-nowrap">{option.label}</span>
              {/snippet}
            </Select.Item>
          {/each}
        </Select.Group>
      </Select.Viewport>
      <Select.ScrollDownButton class="flex w-full items-center justify-center bg-popover py-1">
        <ChevronDownIcon class="size-4" />
      </Select.ScrollDownButton>
    </Select.Content>
  </Select.Portal>
</Select.Root>
