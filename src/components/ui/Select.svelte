<script lang="ts">
  import * as Select from './select/index.js';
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
  <Select.Trigger class={cn('field-control custom-select', className)} aria-label={ariaLabel}>
    <span>{options.find((option) => option.value === value)?.label ?? value}</span>
  </Select.Trigger>

  <Select.Content class="select-popover" sideOffset={4}>
    <Select.Group>
      {#each options as option (option.value)}
        <Select.Item
          value={option.value}
          label={option.label}
          disabled={option.disabled}
          class="select-option"
        >
          <span>{option.label}</span>
        </Select.Item>
      {/each}
    </Select.Group>
  </Select.Content>
</Select.Root>
