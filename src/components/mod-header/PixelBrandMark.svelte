<script lang="ts">
  import { onMount } from 'svelte';

  const GRID_SIZE = 15;
  const CANVAS_SIZE = 32;
  const CLICK_DURATION = 720;
  const PIXEL_SIZE = 0.78;

  type Pixel = { x: number; y: number; tone: number; phase: number };
  type MotionState = {
    hover: number;
    pointerX: number;
    pointerY: number;
    click: number;
    clickX: number;
    clickY: number;
    press: number;
  };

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
  const pixels = buildPixels();

  onMount(() => {
    if (!canvas) return;
    const target = canvas;
    const context = target.getContext('2d');
    if (!context) return;

    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    target.width = CANVAS_SIZE * ratio;
    target.height = CANVAS_SIZE * ratio;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let animationFrame = 0;
    let stopped = false;
    let visualHover = 0;
    let visualPress = 0;
    let visualPointerX = 0;
    let visualPointerY = 0;

    const renderFrame = (state: MotionState) => {
      const dark = document.documentElement.dataset.theme !== 'light';
      const colors = dark
        ? ['#22b8cf', '#5eead4', '#86efac']
        : ['#0284c7', '#0d9488', '#15803d'];
      const unit = CANVAS_SIZE / GRID_SIZE;
      const allowMotion = interactive && !reducedMotion.matches;

      context.clearRect(0, 0, target.width, target.height);

      for (const pixel of pixels) {
        let offsetX = 0;
        let offsetY = 0;
        let sizeBoost = 0;
        let alpha = 0.92;

        if (allowMotion && (state.hover > 0.002 || state.click > 0 || state.press > 0.002)) {
          const centerX = ((pixel.x + 0.5) / GRID_SIZE) * 2 - 1;
          const centerY = 1 - ((pixel.y + 0.5) / GRID_SIZE) * 2;
          const dx = centerX - state.pointerX;
          const dy = centerY - state.pointerY;
          const distance = Math.max(Math.hypot(dx, dy), 0.08);
          const pointerFalloff = Math.exp(-distance * distance * 2.2) * state.hover;
          const dirX = dx / distance;
          const dirY = dy / distance;

          const clickDx = centerX - state.clickX;
          const clickDy = centerY - state.clickY;
          const clickDistance = Math.max(Math.hypot(clickDx, clickDy), 0.06);
          const waveRadius = state.click * 2.2;
          const settle = 1 - smoothstep(0.75, 1, state.click);
          const waveFront =
            state.click > 0 ? Math.exp(-((clickDistance - waveRadius) ** 2) * 110) * settle : 0;

          offsetX =
            dirX * pointerFalloff * 0.72 +
            (clickDx / clickDistance) * waveFront * 0.95 -
            (clickDx / clickDistance) * state.press * Math.exp(-(clickDistance ** 2) * 1.3) * 0.48;
          offsetY =
            -dirY * pointerFalloff * 0.72 -
            (clickDy / clickDistance) * waveFront * 0.95 +
            (clickDy / clickDistance) * state.press * Math.exp(-(clickDistance ** 2) * 1.3) * 0.48;
          sizeBoost = pointerFalloff * 0.16 + waveFront * 0.24 - state.press * 0.08;
          alpha = clamp(0.88 + pointerFalloff * 0.12 + waveFront * 0.12, 0.75, 1);
        }

        const x = pixel.x + 0.5 + offsetX;
        const y = pixel.y + 0.5 + offsetY;
        const size = PIXEL_SIZE + sizeBoost;
        context.globalAlpha = alpha;
        context.fillStyle = colors[pixel.tone];
        context.fillRect(
          (x * unit - (unit * size) / 2) * ratio,
          (y * unit - (unit * size) / 2) * ratio,
          unit * size * ratio,
          unit * size * ratio,
        );
      }

      context.globalAlpha = 1;
    };

    const stopLoop = () => {
      if (animationFrame) {
        cancelAnimationFrame(animationFrame);
        animationFrame = 0;
      }
    };

    const draw = (now: number) => {
      animationFrame = 0;
      if (stopped || document.visibilityState === 'hidden') return;

      if (!interactive || reducedMotion.matches) {
        visualHover = 0;
        visualPress = 0;
        clickStartedAt = -Infinity;
        renderFrame({
          hover: 0,
          pointerX: 0,
          pointerY: 0,
          click: 0,
          clickX: 0,
          clickY: 0,
          press: 0,
        });
        return;
      }

      const elapsed = now - clickStartedAt;
      const click = elapsed >= 0 && elapsed < CLICK_DURATION ? elapsed / CLICK_DURATION : 0;
      visualHover += ((hovering ? 1 : 0) - visualHover) * 0.18;
      visualPress += ((pressing ? 1 : 0) - visualPress) * 0.28;
      visualPointerX += (pointerX - visualPointerX) * 0.25;
      visualPointerY += (pointerY - visualPointerY) * 0.25;

      renderFrame({
        hover: visualHover,
        pointerX: visualPointerX,
        pointerY: visualPointerY,
        click,
        clickX,
        clickY,
        press: visualPress,
      });

      const settling = visualHover > 0.004 || visualPress > 0.004;
      if (hovering || pressing || click > 0 || settling) {
        animationFrame = requestAnimationFrame(draw);
      } else {
        visualHover = 0;
        visualPress = 0;
        renderFrame({
          hover: 0,
          pointerX: 0,
          pointerY: 0,
          click: 0,
          clickX: 0,
          clickY: 0,
          press: 0,
        });
      }
    };

    const scheduleDraw = () => {
      if (stopped || animationFrame || document.visibilityState === 'hidden') return;
      animationFrame = requestAnimationFrame(draw);
    };
    wakeDraw = scheduleDraw;

    // Render crisp static monogram immediately with zero idle rAF loop.
    renderFrame({
      hover: 0,
      pointerX: 0,
      pointerY: 0,
      click: 0,
      clickX: 0,
      clickY: 0,
      press: 0,
    });

    const themeObserver = new MutationObserver(() => scheduleDraw());
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        stopLoop();
      } else {
        scheduleDraw();
      }
    };
    const handleReducedMotionChange = () => scheduleDraw();

    document.addEventListener('visibilitychange', handleVisibilityChange);
    reducedMotion.addEventListener('change', handleReducedMotionChange);

    return () => {
      stopped = true;
      wakeDraw = undefined;
      stopLoop();
      themeObserver.disconnect();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      reducedMotion.removeEventListener('change', handleReducedMotionChange);
    };
  });

  function updatePointer(event: PointerEvent) {
    if (!canvas) return;
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    pointerX = clamp(((event.clientX - bounds.left) / bounds.width) * 2 - 1, -1, 1);
    pointerY = clamp(1 - ((event.clientY - bounds.top) / bounds.height) * 2, -1, 1);
  }

  function handlePointerEnter(event: PointerEvent) {
    if (!interactive) return;
    updatePointer(event);
    hovering = true;
    wakeDraw?.();
  }

  function handlePointerMove(event: PointerEvent) {
    if (!interactive || !hovering) return;
    updatePointer(event);
    wakeDraw?.();
  }

  function handlePointerDown(event: PointerEvent) {
    if (!interactive) return;
    updatePointer(event);
    clickX = pointerX;
    clickY = pointerY;
    pressing = true;
    wakeDraw?.();
  }

  function handlePointerUp() {
    if (!interactive) return;
    pressing = false;
    clickStartedAt = performance.now();
    wakeDraw?.();
  }

  function handlePointerLeave() {
    if (!interactive) return;
    hovering = false;
    pressing = false;
    wakeDraw?.();
  }

  function clamp(value: number, min: number, max: number) {
    return Math.min(max, Math.max(min, value));
  }

  function smoothstep(edge0: number, edge1: number, value: number) {
    const progress = clamp((value - edge0) / (edge1 - edge0), 0, 1);
    return progress * progress * (3 - 2 * progress);
  }

  function buildPixels(): Pixel[] {
    const rows = [
      '11110101101111',
      '10000101101000',
      '10110111101000',
      '10010101101000',
      '11110101101111',
    ];
    const result: Pixel[] = [];

    rows.forEach((row, rowIndex) => {
      [...row].forEach((value, x) => {
        if (value !== '1') return;
        const tone = x < 5 ? 0 : x < 10 ? 1 : 2;
        result.push({ x, y: rowIndex + 3, tone, phase: ((x * 17 + (rowIndex + 3) * 31) % 47) / 47 });
      });
    });

    [
      [0, 10, 2], [2, 10, 0], [3, 10, 0], [4, 10, 0], [5, 10, 0],
      [6, 10, 0], [7, 10, 0], [8, 10, 0], [10, 10, 1], [12, 10, 2],
      [13, 10, 2], [14, 10, 2], [0, 12, 0], [2, 12, 1], [3, 12, 1],
      [5, 12, 1], [6, 12, 1], [7, 12, 1], [8, 12, 1], [9, 12, 1],
      [10, 12, 1], [12, 12, 2], [14, 12, 0],
    ].forEach(([x, y, tone]) =>
      result.push({ x, y, tone, phase: ((x * 17 + y * 31) % 47) / 47 }),
    );

    return result;
  }
</script>

<span
  class="pixel-brand"
  class:is-interactive={interactive}
  aria-hidden="true"
  tabindex="-1"
  onpointerenter={handlePointerEnter}
  onpointermove={handlePointerMove}
  onpointerdown={handlePointerDown}
  onpointerup={handlePointerUp}
  onpointercancel={handlePointerLeave}
  onpointerleave={handlePointerLeave}
>
  <canvas bind:this={canvas} width={CANVAS_SIZE} height={CANVAS_SIZE} aria-hidden="true"></canvas>
</span>
