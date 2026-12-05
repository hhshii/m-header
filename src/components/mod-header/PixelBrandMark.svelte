<script lang="ts">
  import { onMount } from 'svelte';

  const GRID = 15;
  const SIZE = 32;
  const CLICK_MS = 720;
  const PIXEL_SIZE = 0.78;
  const IDLE = { hover: 0, pointerX: 0, pointerY: 0, click: 0, clickX: 0, clickY: 0, press: 0 };

  let { interactive = true }: { interactive?: boolean } = $props();
  let canvas = $state<HTMLCanvasElement>();
  let hovering = false;
  let pressing = false;
  let pointerX = 0;
  let pointerY = 0;
  let clickX = 0;
  let clickY = 0;
  let clickStartedAt = -Infinity;
  let wakeDraw: (() => void) | undefined;

  const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
  const pixels = (
    [
      [3, '0000.1.11.2222'],
      [4, '0....1.11.2...'],
      [5, '0.00.1111.2...'],
      [6, '0..0.1.11.2...'],
      [7, '0000.1.11.2222'],
      [10, '2.0000000.1.222'],
      [12, '0.11.111111.2.0'],
    ] as const
  ).flatMap(([y, row]) =>
    [...row].flatMap((ch, x) => (ch === '.' ? [] : [{ x, y, tone: Number(ch) }])),
  );

  onMount(() => {
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const target = canvas;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    target.width = target.height = SIZE * ratio;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let raf = 0;
    let stopped = false;
    let vHover = 0;
    let vPress = 0;
    let vX = 0;
    let vY = 0;

    const renderFrame = (s = IDLE) => {
      const colors =
        document.documentElement.dataset.theme !== 'light'
          ? ['#22b8cf', '#5eead4', '#86efac']
          : ['#0284c7', '#0d9488', '#15803d'];
      const unit = SIZE / GRID;
      const animate = interactive && !reducedMotion.matches && (s.hover > 0.002 || s.click > 0 || s.press > 0.002);
      context.clearRect(0, 0, target.width, target.height);

      for (const p of pixels) {
        let ox = 0;
        let oy = 0;
        let boost = 0;
        let alpha = 0.92;
        if (animate) {
          const cx = ((p.x + 0.5) / GRID) * 2 - 1;
          const cy = 1 - ((p.y + 0.5) / GRID) * 2;
          const dx = cx - s.pointerX;
          const dy = cy - s.pointerY;
          const dist = Math.max(Math.hypot(dx, dy), 0.08);
          const falloff = Math.exp(-dist * dist * 2.2) * s.hover;
          const cdx = cx - s.clickX;
          const cdy = cy - s.clickY;
          const cdist = Math.max(Math.hypot(cdx, cdy), 0.06);
          const t = clamp((s.click - 0.75) / 0.25, 0, 1);
          const wave = s.click > 0 ? Math.exp(-((cdist - s.click * 2.2) ** 2) * 110) * (1 - t * t * (3 - 2 * t)) : 0;
          const radial = (wave * 0.95 - s.press * Math.exp(-(cdist ** 2) * 1.3) * 0.48) / cdist;
          ox = (dx / dist) * falloff * 0.72 + cdx * radial;
          oy = -(dy / dist) * falloff * 0.72 - cdy * radial;
          boost = falloff * 0.16 + wave * 0.24 - s.press * 0.08;
          alpha = clamp(0.88 + falloff * 0.12 + wave * 0.12, 0.75, 1);
        }
        const sz = (PIXEL_SIZE + boost) * unit * ratio;
        context.globalAlpha = alpha;
        context.fillStyle = colors[p.tone];
        context.fillRect((p.x + 0.5 + ox) * unit * ratio - sz / 2, (p.y + 0.5 + oy) * unit * ratio - sz / 2, sz, sz);
      }
      context.globalAlpha = 1;
    };

    const draw = (now: number) => {
      raf = 0;
      if (stopped || document.visibilityState === 'hidden') return;
      if (!interactive || reducedMotion.matches) {
        vHover = vPress = 0;
        clickStartedAt = -Infinity;
        return renderFrame();
      }
      const elapsed = now - clickStartedAt;
      const click = elapsed >= 0 && elapsed < CLICK_MS ? elapsed / CLICK_MS : 0;
      vHover += ((hovering ? 1 : 0) - vHover) * 0.18;
      vPress += ((pressing ? 1 : 0) - vPress) * 0.28;
      vX += (pointerX - vX) * 0.25;
      vY += (pointerY - vY) * 0.25;
      renderFrame({ hover: vHover, pointerX: vX, pointerY: vY, click, clickX, clickY, press: vPress });
      if (hovering || pressing || click > 0 || vHover > 0.004 || vPress > 0.004) {
        raf = requestAnimationFrame(draw);
      } else {
        vHover = vPress = 0;
        renderFrame();
      }
    };

    const scheduleDraw = () => {
      if (!stopped && !raf && document.visibilityState !== 'hidden') raf = requestAnimationFrame(draw);
    };
    wakeDraw = scheduleDraw;
    renderFrame();

    const observer = new MutationObserver(scheduleDraw);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const ac = new AbortController();
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState === 'hidden') {
          cancelAnimationFrame(raf);
          raf = 0;
        } else scheduleDraw();
      },
      { signal: ac.signal },
    );
    reducedMotion.addEventListener('change', scheduleDraw, { signal: ac.signal });

    return () => {
      stopped = true;
      wakeDraw = undefined;
      cancelAnimationFrame(raf);
      observer.disconnect();
      ac.abort();
    };
  });

  function onPointer(kind: 'enter' | 'move' | 'down' | 'up' | 'leave', event?: PointerEvent) {
    if (!interactive || (kind === 'move' && !hovering)) return;
    if (event && canvas) {
      const r = canvas.getBoundingClientRect();
      if (r.width && r.height) {
        pointerX = clamp(((event.clientX - r.left) / r.width) * 2 - 1, -1, 1);
        pointerY = clamp(1 - ((event.clientY - r.top) / r.height) * 2, -1, 1);
      }
    }
    if (kind === 'enter') hovering = true;
    else if (kind === 'down') {
      clickX = pointerX;
      clickY = pointerY;
      pressing = true;
    } else if (kind === 'up') {
      pressing = false;
      clickStartedAt = performance.now();
    } else if (kind === 'leave') hovering = pressing = false;
    wakeDraw?.();
  }
</script>

<span
  class="pixel-brand"
  class:is-interactive={interactive}
  aria-hidden="true"
  tabindex="-1"
  onpointerenter={(e) => onPointer('enter', e)}
  onpointermove={(e) => onPointer('move', e)}
  onpointerdown={(e) => onPointer('down', e)}
  onpointerup={() => onPointer('up')}
  onpointercancel={() => onPointer('leave')}
  onpointerleave={() => onPointer('leave')}
>
  <canvas bind:this={canvas} width={SIZE} height={SIZE} aria-hidden="true"></canvas>
</span>
