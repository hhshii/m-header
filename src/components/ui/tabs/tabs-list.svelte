<script lang="ts" module>
	import { cn } from '@/lib/utils.js';

	const TABS_LIST_BASE =
		'group/tabs-list inline-flex w-fit items-center justify-center rounded-lg p-[3px] text-muted-foreground group-data-horizontal/tabs:h-8 group-data-[orientation=vertical]/tabs:h-fit group-data-[orientation=vertical]/tabs:flex-col';

	const TABS_LIST_VARIANTS = {
		default: 'bg-muted',
		line: 'gap-1 rounded-none bg-transparent',
	} as const;

	export type TabsListVariant = keyof typeof TABS_LIST_VARIANTS;

	export function tabsListVariants(options?: { variant?: TabsListVariant }): string {
		return cn(TABS_LIST_BASE, TABS_LIST_VARIANTS[options?.variant ?? 'default']);
	}
</script>

<script lang="ts">
	import { Tabs as TabsPrimitive } from 'bits-ui';

	let {
		ref = $bindable(null),
		variant = 'default',
		class: className,
		...restProps
	}: TabsPrimitive.ListProps & {
		variant?: TabsListVariant;
	} = $props();
</script>

<TabsPrimitive.List
	bind:ref
	data-slot="tabs-list"
	data-variant={variant}
	class={cn(tabsListVariants({ variant }), className)}
	{...restProps}
/>
