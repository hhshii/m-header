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

  const base =
    'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-out active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 disabled:active:scale-100 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0';

  const variants: Record<ButtonVariant, string> = {
    default:
      'bg-primary text-primary-foreground shadow-[0_0_0_1px_hsl(var(--primary)/0.2),0_8px_16px_hsl(var(--primary)/0.14)] hover:bg-primary/90 hover:shadow-[0_0_0_1px_hsl(var(--primary)/0.32),0_10px_20px_hsl(var(--primary)/0.2)]',
    destructive: 'bg-destructive text-destructive-foreground hover:bg-destructive/90',
    outline: 'border border-input bg-background hover:bg-accent hover:text-accent-foreground',
    ghost: 'hover:bg-accent hover:text-accent-foreground',
    toolbar: 'text-header-blue hover:bg-accent',
  };

  const sizes: Record<ButtonSize, string> = {
    default: 'h-9 px-3',
    sm: 'h-8 px-2.5 text-xs',
    icon: 'size-8',
  };

  let {
    children,
    class: className,
    variant = 'default',
    kind,
    size = 'default',
    icon = false,
    ariaLabel,
    dataTestid,
    type = 'button',
    ...rest
  }: Props = $props();

  const resolvedVariant = $derived(
    kind === 'primary' ? 'default' : kind === 'secondary' ? 'outline' : kind === 'dangerGhost' ? 'ghost' : kind || variant,
  );
  const resolvedSize = $derived(icon ? 'icon' : size);
  const semanticClass = $derived(
    icon
      ? 'icon-button'
      : `primary-button${resolvedVariant === 'outline' ? ' secondary' : ''}`,
  );
</script>

<Primitive
  variant={resolvedVariant === 'toolbar' ? 'ghost' : resolvedVariant}
  size={resolvedSize}
  type={type ?? 'button'}
  aria-label={ariaLabel}
  data-testid={dataTestid}
  data-variant={kind === 'dangerGhost' ? 'danger' : resolvedVariant}
  class={cn(base, semanticClass, variants[resolvedVariant], sizes[resolvedSize], kind === 'dangerGhost' && 'is-danger text-destructive', className)}
  {...rest}
>
  {@render children?.()}
</Primitive>
