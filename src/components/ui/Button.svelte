<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn, type WithElementRef } from '@/lib/utils';

  const BASE =
    "inline-flex shrink-0 items-center justify-center rounded-md border bg-clip-padding text-sm font-medium whitespace-nowrap outline-none select-none transition-[background-color,border-color,color,box-shadow] duration-150 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/60 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/25 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";
  const VARIANTS = {
    default: 'border-transparent bg-primary text-primary-foreground hover:bg-primary/90',
    outline: 'border-input bg-background text-foreground hover:bg-accent hover:text-accent-foreground',
    ghost: 'border-transparent text-foreground hover:bg-accent hover:text-accent-foreground',
    destructive:
      'border-transparent bg-destructive text-destructive-foreground hover:bg-destructive/90',
    toolbar: 'border-transparent text-primary hover:bg-accent hover:text-accent-foreground',
  } as const;
  const SIZES = {
    default: 'h-8 gap-1.5 px-2.5',
    sm: "h-7 gap-1 px-2.5 text-xs [&_svg:not([class*='size-'])]:size-3.5",
    icon: 'size-8',
    'icon-sm': 'size-7',
  } as const;
  const KIND_MAP = {
    primary: 'default',
    secondary: 'outline',
    ghost: 'ghost',
    toolbar: 'toolbar',
    dangerGhost: 'ghost',
  } as const;

  let {
    children,
    class: className,
    ref = $bindable(null),
    variant = 'default',
    kind,
    size = 'default',
    icon = false,
    ariaLabel,
    title,
    dataTestid,
    type = 'button',
    ...rest
  }: WithElementRef<HTMLButtonAttributes> & {
    children?: Snippet;
    variant?: keyof typeof VARIANTS;
    kind?: keyof typeof KIND_MAP;
    size?: keyof typeof SIZES;
    icon?: boolean;
    ariaLabel?: string;
    dataTestid?: string;
  } = $props();

  const resolved = $derived(kind ? KIND_MAP[kind] : variant);
</script>

<button
  bind:this={ref}
  data-slot="button"
  {type}
  aria-label={ariaLabel}
  title={title ?? (icon ? ariaLabel : undefined)}
  data-testid={dataTestid}
  data-variant={kind === 'dangerGhost' ? 'danger' : resolved}
  class={cn(
    BASE,
    VARIANTS[resolved],
    SIZES[icon ? 'icon' : size],
    icon ? 'icon-button' : kind ? 'ui-button' : undefined,
    kind === 'dangerGhost' && 'is-danger text-destructive',
    className,
  )}
  {...rest}
>
  {@render children?.()}
</button>
