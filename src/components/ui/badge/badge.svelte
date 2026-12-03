<script lang="ts" module>
	import { cn } from '@/lib/utils.js';

	const BADGE_BASE =
		'group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/60 [&>svg]:pointer-events-none [&>svg]:size-3';

	const BADGE_VARIANTS = {
		default: 'border-transparent bg-primary text-primary-foreground',
		secondary: 'border-transparent bg-secondary text-secondary-foreground',
		destructive: 'border-destructive/30 bg-destructive/12 text-destructive',
		outline: 'border-border text-foreground',
		ghost: 'border-transparent hover:bg-muted hover:text-muted-foreground',
		link: 'border-transparent text-primary underline-offset-4 hover:underline',
	} as const;

	export type BadgeVariant = keyof typeof BADGE_VARIANTS;

	export function badgeVariants(options?: { variant?: BadgeVariant }): string {
		return cn(BADGE_BASE, BADGE_VARIANTS[options?.variant ?? 'default']);
	}
</script>

<script lang="ts">
	import type { WithElementRef } from '@/lib/utils.js';
	import type { HTMLAnchorAttributes } from 'svelte/elements';

	let {
		ref = $bindable(null),
		href,
		class: className,
		variant = 'default',
		children,
		...restProps
	}: WithElementRef<HTMLAnchorAttributes> & {
		variant?: BadgeVariant;
	} = $props();
</script>

<svelte:element
	this={href ? 'a' : 'span'}
	bind:this={ref}
	data-slot="badge"
	{href}
	class={cn(badgeVariants({ variant }), className)}
	{...restProps}
>
	{@render children?.()}
</svelte:element>
