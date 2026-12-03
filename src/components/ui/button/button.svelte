<script lang="ts" module>
	import { cn, type WithElementRef } from '@/lib/utils.js';
	import type { HTMLAnchorAttributes, HTMLButtonAttributes } from 'svelte/elements';

	const BUTTON_BASE =
		"group/button inline-flex shrink-0 items-center justify-center rounded-md border bg-clip-padding text-sm font-medium whitespace-nowrap outline-none select-none transition-[background-color,border-color,color,box-shadow] duration-150 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/60 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/25 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

	const BUTTON_VARIANTS = {
		default: 'border-transparent bg-primary text-primary-foreground hover:bg-primary/90',
		outline: 'border-input bg-background text-foreground hover:bg-accent hover:text-accent-foreground',
		secondary: 'border-transparent bg-secondary text-secondary-foreground hover:bg-accent hover:text-accent-foreground',
		ghost: 'border-transparent text-foreground hover:bg-accent hover:text-accent-foreground',
		destructive: 'border-transparent bg-destructive text-destructive-foreground hover:bg-destructive/90',
		link: 'border-transparent text-primary underline-offset-4 hover:underline',
	} as const;

	const BUTTON_SIZES = {
		default: 'h-8 gap-1.5 px-2.5',
		xs: "h-6 gap-1 px-2 text-xs [&_svg:not([class*='size-'])]:size-3",
		sm: "h-7 gap-1 px-2.5 text-xs [&_svg:not([class*='size-'])]:size-3.5",
		lg: 'h-9 gap-1.5 px-3',
		icon: 'size-8',
		'icon-xs': "size-6 [&_svg:not([class*='size-'])]:size-3",
		'icon-sm': 'size-7',
		'icon-lg': 'size-9',
	} as const;

	export type ButtonVariant = keyof typeof BUTTON_VARIANTS;
	export type ButtonSize = keyof typeof BUTTON_SIZES;

	export function buttonVariants(options?: { variant?: ButtonVariant; size?: ButtonSize }): string {
		return cn(
			BUTTON_BASE,
			BUTTON_VARIANTS[options?.variant ?? 'default'],
			BUTTON_SIZES[options?.size ?? 'default'],
		);
	}

	export type ButtonProps = WithElementRef<HTMLButtonAttributes> &
		WithElementRef<HTMLAnchorAttributes> & {
			variant?: ButtonVariant;
			size?: ButtonSize;
		};
</script>

<script lang="ts">
	let {
		class: className,
		variant = 'default',
		size = 'default',
		ref = $bindable(null),
		href = undefined,
		type = 'button',
		disabled,
		children,
		...restProps
	}: ButtonProps = $props();
</script>

{#if href}
	<a
		bind:this={ref}
		data-slot="button"
		class={cn(buttonVariants({ variant, size }), className)}
		href={disabled ? undefined : href}
		aria-disabled={disabled}
		role={disabled ? 'link' : undefined}
		tabindex={disabled ? -1 : undefined}
		{...restProps}
	>
		{@render children?.()}
	</a>
{:else}
	<button
		bind:this={ref}
		data-slot="button"
		class={cn(buttonVariants({ variant, size }), className)}
		{type}
		{disabled}
		{...restProps}
	>
		{@render children?.()}
	</button>
{/if}
