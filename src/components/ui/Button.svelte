<script lang="ts">
  import { Button as Primitive, type ButtonProps as PrimitiveProps } from './button/index.js';
  import type { Snippet } from 'svelte';
  import { cn } from '@/lib/utils';

  type ButtonVariant = 'default' | 'destructive' | 'outline' | 'ghost' | 'toolbar';
  type ButtonKind = 'primary' | 'secondary' | 'ghost' | 'toolbar' | 'dangerGhost';
  type ButtonSize = 'default' | 'sm' | 'icon';

  type Props = Omit<PrimitiveProps, 'variant' | 'size'> & {
    children?: Snippet;
    variant?: ButtonVariant;
    kind?: ButtonKind;
    size?: ButtonSize;
    icon?: boolean;
    ariaLabel?: string;
    dataTestid?: string;
  };

  let {
    children,
    class: className,
    variant = 'default',
    kind,
    size = 'default',
    icon = false,
    ariaLabel,
    title,
    dataTestid,
    type = 'button',
    ...rest
  }: Props = $props();

  const resolvedVariant = $derived<ButtonVariant>(
    kind === 'primary'
      ? 'default'
      : kind === 'secondary'
        ? 'outline'
        : kind === 'dangerGhost'
          ? 'ghost'
          : kind || variant,
  );
  const resolvedSize = $derived<ButtonSize>(icon ? 'icon' : size);
  const resolvedTitle = $derived(title ?? (icon ? ariaLabel : undefined));
</script>

<Primitive
  variant={resolvedVariant === 'toolbar' ? 'ghost' : resolvedVariant}
  size={resolvedSize}
  type={type ?? 'button'}
  aria-label={ariaLabel}
  title={resolvedTitle}
  data-testid={dataTestid}
  data-variant={kind === 'dangerGhost' ? 'danger' : resolvedVariant}
  class={cn(
    icon ? 'icon-button' : 'ui-button',
    kind === 'dangerGhost' && 'is-danger text-destructive',
    resolvedVariant === 'toolbar' && 'text-primary',
    className,
  )}
  {...rest}
>
  {@render children?.()}
</Primitive>
