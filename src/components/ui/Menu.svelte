<script lang="ts">
  import { tick, type Snippet } from 'svelte';

  let { label, children }: { label: string; children: Snippet } = $props();
  let panel: HTMLDivElement, trigger: HTMLElement, opened = $state(false);
  const items = () => Array.from(panel.querySelectorAll<HTMLButtonElement>('button:enabled'));

  export async function open(e: MouseEvent | KeyboardEvent) {
    e.preventDefault();
    const btn = e.currentTarget as HTMLElement;
    if (panel.matches(':popover-open')) { panel.hidePopover(); if (trigger === btn && e.type === 'click') return; }
    trigger = btn;
    const anchor = btn.getBoundingClientRect(), ptr = e instanceof MouseEvent && e.type === 'contextmenu' ? e : undefined;
    opened = true;
    await tick();
    if (!panel?.isConnected || !btn.isConnected) return;
    panel.showPopover();
    trigger.setAttribute('aria-expanded', 'true');
    const { offsetWidth: w, offsetHeight: h } = panel;
    const x = ptr?.clientX ?? anchor.right - w, y = ptr?.clientY ?? anchor.bottom + 4, above = (ptr?.clientY ?? anchor.top - 4) - h;
    panel.style.left = Math.max(4, Math.min(x, innerWidth - w - 4)) + 'px';
    panel.style.top = Math.max(4, y + h <= innerHeight - 4 ? y : above >= 4 ? above : innerHeight - h - 4) + 'px';
    items().at(e instanceof KeyboardEvent && e.key === 'ArrowUp' ? -1 : 0)?.focus();
  }
  const close = () => { panel.hidePopover(); trigger.focus({ preventScroll: true }); };
  function navigate(e: KeyboardEvent) {
    if (e.key === 'Tab' || e.key === 'Escape') return close();
    const btns = items(), i = btns.indexOf(document.activeElement as HTMLButtonElement);
    const next = { Home: 0, End: -1, ArrowDown: (i + 1) % btns.length, ArrowUp: i - 1 }[e.key];
    if (next !== undefined) { e.preventDefault(); btns.at(next)?.focus(); }
    else if (e.key.length === 1 && e.key !== ' ') [...btns.slice(i + 1), ...btns.slice(0, i + 1)].find(b => b.innerText.trim().toLowerCase().startsWith(e.key.toLowerCase()))?.focus();
  }
</script>

<div bind:this={panel} id="actions" role="menu" aria-label={label} tabindex="-1" popover="auto" class="fixed inset-auto m-0 max-h-[calc(100dvh-8px)] min-w-48 overflow-y-auto p-1 text-sm" onkeydown={navigate} onbeforetoggle={e => { if (e.newState === 'closed') trigger?.setAttribute('aria-expanded', 'false'); }} onclick={e => { if (e.target instanceof Element && e.target.closest('button:enabled')) close(); }}>{#if opened}{@render children()}{/if}</div>
