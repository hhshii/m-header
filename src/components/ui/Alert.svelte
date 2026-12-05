<script lang="ts">
  import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
  import type { Snippet } from 'svelte';
  import { cn } from '@/lib/utils';

  let { title, description, class: className, action }: {
    title: string; description: string; class?: string; action?: Snippet;
  } = $props();
</script>

<div
  data-slot="alert" role="alert"
  class={cn("relative grid w-full gap-0.5 rounded-lg border border-destructive/35 bg-destructive/10 px-2.5 py-2 text-left text-sm text-destructive has-[>svg]:grid-cols-[auto_1fr] has-[>svg]:gap-x-2 *:[svg]:row-span-2 *:[svg]:translate-y-0.5 *:[svg]:text-current *:[svg:not([class*='size-'])]:size-4", className)}
>
  <CircleAlertIcon size={16} />
  <div>
    <div data-slot="alert-title" class="font-medium">{title}</div>
    <div data-slot="alert-description" class="text-sm text-balance text-muted-foreground">{description}</div>
  </div>
  {@render action?.()}
</div>
