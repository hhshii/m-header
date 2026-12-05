<script lang="ts">
  import { Dialog } from 'bits-ui';
  import XIcon from '@lucide/svelte/icons/x';
  import type { Snippet } from 'svelte';
  import Button from './Button.svelte';
  import { cn } from '@/lib/utils';

  let { open = true, onclose, class: className, dataTestid, onCloseAutoFocus, title, description, headerClass, headerBadge, children }: {
    open?: boolean; onclose: () => void; class?: string; dataTestid?: string; onCloseAutoFocus?: (e: Event) => void;
    title: string; description: string; headerClass?: string; headerBadge?: Snippet; children: Snippet;
  } = $props();
</script>

<Dialog.Root {open} onOpenChange={(next) => !next && onclose()}>
  <Dialog.Portal>
    <Dialog.Overlay data-slot="dialog-overlay" class="fixed inset-0 isolate z-50 bg-black/45 supports-backdrop-filter:backdrop-blur-xs" />
    <Dialog.Content
      data-slot="dialog-content" data-testid={dataTestid} {onCloseAutoFocus}
      class={cn('fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl bg-popover p-4 text-sm text-popover-foreground shadow-lg ring-1 ring-border outline-none sm:max-w-sm', className)}
    >
      <div data-slot="dialog-header" class={cn('flex flex-col gap-2', headerClass)}>
        <div class={headerBadge ? 'flex flex-wrap items-center gap-2' : undefined}>
          <Dialog.Title data-slot="dialog-title" class="text-base leading-none font-medium">{title}</Dialog.Title>
          {@render headerBadge?.()}
        </div>
        <Dialog.Description data-slot="dialog-description" class="text-sm text-muted-foreground">{description}</Dialog.Description>
      </div>
      {@render children()}
      <Dialog.Close data-slot="dialog-close">
        {#snippet child({ props })}
          <Button variant="ghost" size="icon-sm" class="absolute top-2 right-2" {...props}><XIcon /><span class="sr-only">Close</span></Button>
        {/snippet}
      </Dialog.Close>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
