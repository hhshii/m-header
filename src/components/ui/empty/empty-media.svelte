<script lang="ts" module>
	import { cn } from '@/lib/utils.js';

	const EMPTY_MEDIA_BASE =
		'mb-2 flex shrink-0 items-center justify-center [&_svg]:pointer-events-none [&_svg]:shrink-0';

	const EMPTY_MEDIA_VARIANTS = {
		default: 'bg-transparent',
		icon: "size-9 rounded-lg bg-muted text-foreground [&_svg:not([class*='size-'])]:size-4",
	} as const;

	export type EmptyMediaVariant = keyof typeof EMPTY_MEDIA_VARIANTS;

	export function emptyMediaVariants(options?: { variant?: EmptyMediaVariant }): string {
		return cn(EMPTY_MEDIA_BASE, EMPTY_MEDIA_VARIANTS[options?.variant ?? 'default']);
	}
</script>

<script lang="ts">
	import type { WithElementRef } from '@/lib/utils.js';
	import type { HTMLAttributes } from 'svelte/elements';

	let {
		ref = $bindable(null),
		class: className,
		children,
		variant = 'default',
		...restProps
	}: WithElementRef<HTMLAttributes<HTMLDivElement>> & { variant?: EmptyMediaVariant } = $props();
</script>

<div
	bind:this={ref}
	data-slot="empty-icon"
	data-variant={variant}
	class={cn(emptyMediaVariants({ variant }), className)}
	{...restProps}
>
	{@render children?.()}
</div>
