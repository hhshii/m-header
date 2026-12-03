<script lang="ts" module>
	import { cn } from '@/lib/utils.js';

	const ALERT_BASE =
		"group/alert relative grid w-full gap-0.5 rounded-lg border px-2.5 py-2 text-left text-sm has-[>svg]:grid-cols-[auto_1fr] has-[>svg]:gap-x-2 *:[svg]:row-span-2 *:[svg]:translate-y-0.5 *:[svg]:text-current *:[svg:not([class*='size-'])]:size-4";

	const ALERT_VARIANTS = {
		default: 'bg-card text-card-foreground border-border',
		destructive: 'bg-destructive/10 text-destructive border-destructive/35',
	} as const;

	export type AlertVariant = keyof typeof ALERT_VARIANTS;

	export function alertVariants(options?: { variant?: AlertVariant }): string {
		return cn(ALERT_BASE, ALERT_VARIANTS[options?.variant ?? 'default']);
	}
</script>

<script lang="ts">
	import type { WithElementRef } from '@/lib/utils.js';
	import type { HTMLAttributes } from 'svelte/elements';

	let {
		ref = $bindable(null),
		class: className,
		variant = 'default',
		children,
		...restProps
	}: WithElementRef<HTMLAttributes<HTMLDivElement>> & {
		variant?: AlertVariant;
	} = $props();
</script>

<div
	bind:this={ref}
	data-slot="alert"
	role="alert"
	class={cn(alertVariants({ variant }), className)}
	{...restProps}
>
	{@render children?.()}
</div>
