<script lang="ts">
  import { Button } from '@/components/ui/button/index.js';
  import { onMount } from 'svelte';

  const GRID_SIZE = 15;
  const CANVAS_SIZE = 36;
  const CLICK_DURATION = 980;
  const PIXEL_SIZE = 0.78;
  const GPU_BUFFER_USAGE = { COPY_DST: 0x0008, VERTEX: 0x0020, UNIFORM: 0x0040 } as const;

  type Pixel = { x: number; y: number; tone: number; phase: number };
  type MotionState = {
    hover: number;
    pointerX: number;
    pointerY: number;
    velocityX: number;
    velocityY: number;
    click: number;
    clickX: number;
    clickY: number;
    press: number;
  };
  type Renderer = { render: (time: number, state: MotionState, dark: boolean) => void; destroy: () => void };

  let fallbackCanvas = $state<HTMLCanvasElement>();
  let canvas = $state<HTMLCanvasElement>();
  let fallbackReady = $state(false);
  let hovering = false;
  let pressing = false;
  let pointerX = 0;
  let pointerY = 0;
  let pointerVelocityX = 0;
  let pointerVelocityY = 0;
  let lastPointerTime = 0;
  let clickX = 0;
  let clickY = 0;
  let clickStartedAt = -Infinity;
  let wakeDraw: (() => void) | undefined;
  const pixels = buildPixels();

  onMount(() => {
    if (!canvas || !fallbackCanvas) return;
    const target = canvas;
    const fallbackTarget = fallbackCanvas;
    let renderer: Renderer | undefined;
    let fallbackRenderer: Renderer | undefined;
    let animationFrame = 0;
    let stopped = false;
    let visualHover = 0;
    let visualPress = 0;
    let visualPointerX = 0;
    let visualPointerY = 0;
    let visualVelocityX = 0;
    let visualVelocityY = 0;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    const draw = (now: number) => {
      animationFrame = 0;
      if (stopped || (!renderer && !fallbackRenderer)) return;
      const elapsed = now - clickStartedAt;
      const click = elapsed >= 0 && elapsed < CLICK_DURATION ? elapsed / CLICK_DURATION : 0;
      const dark = document.documentElement.dataset.theme !== 'light';
      visualHover += ((hovering ? 1 : 0) - visualHover) * 0.14;
      visualPress += ((pressing ? 1 : 0) - visualPress) * 0.24;
      visualPointerX += (pointerX - visualPointerX) * 0.24;
      visualPointerY += (pointerY - visualPointerY) * 0.24;
      visualVelocityX += (pointerVelocityX - visualVelocityX) * 0.3;
      visualVelocityY += (pointerVelocityY - visualVelocityY) * 0.3;
      pointerVelocityX *= 0.72;
      pointerVelocityY *= 0.72;
      const state = {
        hover: visualHover,
        pointerX: visualPointerX,
        pointerY: visualPointerY,
        velocityX: visualVelocityX,
        velocityY: visualVelocityY,
        click,
        clickX,
        clickY,
        press: visualPress,
      };
      if (renderer) {
        renderer.render(now / 1000, state, dark);
        if (!fallbackReady) fallbackReady = true;
      } else {
        fallbackRenderer?.render(now / 1000, state, dark);
      }
      const settling =
        visualHover > 0.005 ||
        visualPress > 0.005 ||
        Math.abs(visualVelocityX) > 0.005 ||
        Math.abs(visualVelocityY) > 0.005;
      if (!reducedMotion.matches || hovering || pressing || click > 0 || settling) {
        animationFrame = requestAnimationFrame(draw);
      }
    };

    const scheduleDraw = () => {
      if (stopped || animationFrame) return;
      animationFrame = requestAnimationFrame(draw);
    };
    wakeDraw = scheduleDraw;

    const themeObserver = new MutationObserver(() => scheduleDraw());
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    const handleReducedMotionChange = () => scheduleDraw();
    reducedMotion.addEventListener('change', handleReducedMotionChange);

    const start = async () => {
      resizeCanvas(target);
      resizeCanvas(fallbackTarget);
      fallbackRenderer = createCanvasRenderer(fallbackTarget, pixels, reducedMotion.matches);
      fallbackRenderer.render(0, createStillState(),
        document.documentElement.dataset.theme !== 'light');
      if (!reducedMotion.matches) {
        try {
          renderer = await createWebGpuRenderer(target, pixels);
        } catch {
          renderer = createCanvasRenderer(target, pixels);
        }
      } else {
        renderer = createCanvasRenderer(target, pixels, true);
      }
      if (stopped) {
        renderer.destroy();
        return;
      }
      draw(performance.now());
    };

    void start();
    return () => {
      stopped = true;
      wakeDraw = undefined;
      cancelAnimationFrame(animationFrame);
      themeObserver.disconnect();
      reducedMotion.removeEventListener('change', handleReducedMotionChange);
      renderer?.destroy();
      fallbackRenderer?.destroy();
    };
  });

  function updatePointer(event: PointerEvent, trackVelocity: boolean) {
    if (!canvas) return;
    const bounds = canvas.getBoundingClientRect();
    const nextX = clamp(((event.clientX - bounds.left) / bounds.width) * 2 - 1, -1, 1);
    const nextY = clamp(1 - ((event.clientY - bounds.top) / bounds.height) * 2, -1, 1);
    const elapsed = Math.max(event.timeStamp - lastPointerTime, 8);
    const frameScale = 16.67 / elapsed;
    pointerVelocityX = trackVelocity ? clamp((nextX - pointerX) * frameScale, -0.45, 0.45) : 0;
    pointerVelocityY = trackVelocity ? clamp((nextY - pointerY) * frameScale, -0.45, 0.45) : 0;
    pointerX = nextX;
    pointerY = nextY;
    lastPointerTime = event.timeStamp;
  }

  function handlePointerMove(event: PointerEvent) {
    updatePointer(event, true);
    wakeDraw?.();
  }

  function handlePointerEnter(event: PointerEvent) {
    updatePointer(event, false);
    hovering = true;
    wakeDraw?.();
  }

  function handlePointerDown(event: PointerEvent) {
    updatePointer(event, false);
    clickX = pointerX;
    clickY = pointerY;
    pressing = true;
    const target = event.currentTarget;
    if (target instanceof HTMLButtonElement) target.setPointerCapture(event.pointerId);
    wakeDraw?.();
  }

  function handlePointerRelease(event: PointerEvent) {
    pressing = false;
    const target = event.currentTarget;
    if (target instanceof HTMLButtonElement && target.hasPointerCapture(event.pointerId)) {
      target.releasePointerCapture(event.pointerId);
    }
    wakeDraw?.();
  }

  function handlePointerLeave() {
    hovering = false;
    pressing = false;
    pointerVelocityX = 0;
    pointerVelocityY = 0;
    lastPointerTime = 0;
    wakeDraw?.();
  }

  function animate(event: MouseEvent) {
    if (event.detail === 0) {
      clickX = 0;
      clickY = 0;
    } else {
      clickX = pointerX;
      clickY = pointerY;
    }
    clickStartedAt = performance.now();
    pressing = false;
    wakeDraw?.();
  }

  function createStillState(): MotionState {
    return {
      hover: 0, pointerX: 0, pointerY: 0, velocityX: 0, velocityY: 0,
      click: 0, clickX: 0, clickY: 0, press: 0,
    };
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
        result.push({ x, y: rowIndex + 3, tone, phase: hash(x, rowIndex + 3) });
      });
    });

    // Two compact header lanes turn the monogram into a tiny live network console.
    [
      [0, 10, 2], [2, 10, 0], [3, 10, 0], [4, 10, 0], [5, 10, 0],
      [6, 10, 0], [7, 10, 0], [8, 10, 0], [10, 10, 1], [12, 10, 2],
      [13, 10, 2], [14, 10, 2], [0, 12, 0], [2, 12, 1], [3, 12, 1],
      [5, 12, 1], [6, 12, 1], [7, 12, 1], [8, 12, 1], [9, 12, 1],
      [10, 12, 1], [12, 12, 2], [14, 12, 0],
    ].forEach(([x, y, tone]) => result.push({ x, y, tone, phase: hash(x, y) }));

    return result;
  }

  function hash(x: number, y: number) {
    return ((x * 17 + y * 31) % 47) / 47;
  }

  function resizeCanvas(target: HTMLCanvasElement) {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    target.width = CANVAS_SIZE * ratio;
    target.height = CANVAS_SIZE * ratio;
  }

  async function createWebGpuRenderer(target: HTMLCanvasElement, source: Pixel[]): Promise<Renderer> {
    if (!navigator.gpu) throw new Error('WebGPU unavailable');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'low-power' });
    if (!adapter) throw new Error('WebGPU adapter unavailable');
    const device = await adapter.requestDevice();
    const context = target.getContext('webgpu') as GPUCanvasContext | null;
    if (!context) throw new Error('WebGPU canvas context unavailable');

    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: 'premultiplied' });

    const vertices = new Float32Array([
      -0.5, -0.5, 0.5, -0.5, -0.5, 0.5,
      -0.5, 0.5, 0.5, -0.5, 0.5, 0.5,
    ]);
    const instances = new Float32Array(source.flatMap((pixel) => [
      ((pixel.x + 0.5) / GRID_SIZE) * 2 - 1,
      1 - ((pixel.y + 0.5) / GRID_SIZE) * 2,
      pixel.tone,
      pixel.phase,
    ]));

    const vertexBuffer = device.createBuffer({
      size: vertices.byteLength,
      usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST,
    });
    const instanceBuffer = device.createBuffer({
      size: instances.byteLength,
      usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST,
    });
    const uniformBuffer = device.createBuffer({
      size: 48,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
    device.queue.writeBuffer(vertexBuffer, 0, vertices);
    device.queue.writeBuffer(instanceBuffer, 0, instances);

    const shader = device.createShaderModule({ code: `
      struct Uniforms {
        time: f32,
        hover: f32,
        click: f32,
        dark: f32,
        pointer: vec2f,
        velocity: vec2f,
        clickOrigin: vec2f,
        press: f32,
        padding: f32,
      }
      @group(0) @binding(0) var<uniform> uniforms: Uniforms;

      struct VertexOut {
        @builtin(position) position: vec4f,
        @location(0) local: vec2f,
        @location(1) tone: f32,
        @location(2) energy: f32,
      }

      @vertex fn vertexMain(
        @location(0) vertex: vec2f,
        @location(1) center: vec2f,
        @location(2) tone: f32,
        @location(3) phase: f32,
      ) -> VertexOut {
        var out: VertexOut;
        let idle = vec2f(
          sin(uniforms.time * 1.35 + phase * 6.283),
          cos(uniforms.time * 1.08 + phase * 5.17)
        ) * 0.004 * (1.0 - uniforms.hover);
        let pointerDelta = center - uniforms.pointer;
        let pointerDistance = max(length(pointerDelta), 0.08);
        let pointerDirection = pointerDelta / pointerDistance;
        let pointerFalloff = exp(-pointerDistance * pointerDistance * 2.15) * uniforms.hover;
        let tangent = vec2f(-pointerDirection.y, pointerDirection.x);
        let cursorRepel = pointerDirection * pointerFalloff * (0.12 + pointerFalloff * 0.055);
        let cursorShear = tangent * pointerFalloff * dot(uniforms.velocity, tangent) * 0.18;
        let velocityWake = uniforms.velocity * uniforms.hover *
          exp(-pointerDistance * 1.65) * (0.08 + phase * 0.055);
        let scanFront = fract(uniforms.time * 0.32 + 0.5);
        let scanDistance = abs(((center.y + 1.0) * 0.5) - scanFront);
        let scanWave = exp(-scanDistance * scanDistance * 420.0) * uniforms.hover;

        let clickVector = center - uniforms.clickOrigin;
        let clickDistance = max(length(clickVector), 0.06);
        let clickDirection = clickVector / clickDistance;
        let clickTangent = vec2f(-clickDirection.y, clickDirection.x);
        let waveRadius = uniforms.click * 2.35;
        let waveFront = exp(-pow(clickDistance - waveRadius, 2.0) * 130.0) *
          (1.0 - smoothstep(0.74, 1.0, uniforms.click));
        let localTime = clamp(uniforms.click * 1.42 - clickDistance * 0.32 -
          phase * 0.035, 0.0, 1.0);
        let arrived = step(0.001, localTime);
        let decay = exp(-4.6 * localTime);
        let oscillation = sin(localTime * 5.4 * 3.14159265 + phase * 1.7) * decay * arrived;
        let settle = 1.0 - smoothstep(0.78, 1.0, uniforms.click);
        let rowGate = step(0.68, fract(phase * 7.0 + uniforms.click * 9.0));
        let digitalShear = vec2f((rowGate - 0.5) * waveFront * 0.036, 0.0);
        let clickMotion = clickDirection * (waveFront * 0.16 + oscillation * 0.11) * settle +
          clickTangent * oscillation * 0.026 * settle + digitalShear;
        let pressMotion = -clickDirection * uniforms.press *
          exp(-clickDistance * clickDistance * 1.25) * 0.082;

        let scale = ${PIXEL_SIZE} + pointerFalloff * 0.22 + scanWave * 0.12 -
          uniforms.press * 0.11 + waveFront * 0.3 + abs(oscillation) * 0.07;
        let pixel = vertex * (2.0 / ${GRID_SIZE}.0) * scale;
        out.position = vec4f(center + idle + cursorRepel + cursorShear + velocityWake +
          clickMotion + pressMotion + pixel, 0.0, 1.0);
        out.local = vertex;
        out.tone = tone;
        let shimmer = 0.5 + 0.5 * sin(uniforms.time * 2.2 - center.x * 4.0 + center.y * 3.0 + phase);
        out.energy = shimmer * 0.2 + pointerFalloff * 0.48 + scanWave * 0.52 +
          waveFront * 1.05 + abs(oscillation) * 0.3;
        return out;
      }

      @fragment fn fragmentMain(input: VertexOut) -> @location(0) vec4f {
        let darkPalette = array<vec3f, 3>(
          vec3f(0.10, 0.68, 0.76),
          vec3f(0.29, 0.91, 0.84),
          vec3f(0.60, 0.94, 0.55)
        );
        let lightPalette = array<vec3f, 3>(
          vec3f(0.02, 0.42, 0.49),
          vec3f(0.00, 0.55, 0.52),
          vec3f(0.25, 0.58, 0.19)
        );
        let index = u32(round(input.tone));
        let base = mix(lightPalette[index], darkPalette[index], uniforms.dark);
        let brightness = 0.78 + input.energy + uniforms.hover * 0.08;
        let edge = 1.0 - smoothstep(0.42, 0.5, max(abs(input.local.x), abs(input.local.y)));
        return vec4f(base * brightness, edge);
      }
    ` });

    const pipeline = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: {
        module: shader,
        entryPoint: 'vertexMain',
        buffers: [
          {
            arrayStride: 8,
            attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }],
          },
          {
            arrayStride: 16,
            stepMode: 'instance',
            attributes: [
              { shaderLocation: 1, offset: 0, format: 'float32x2' },
              { shaderLocation: 2, offset: 8, format: 'float32' },
              { shaderLocation: 3, offset: 12, format: 'float32' },
            ],
          },
        ],
      },
      fragment: {
        module: shader,
        entryPoint: 'fragmentMain',
        targets: [{
          format,
          blend: {
            color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
            alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
          },
        }],
      },
      primitive: { topology: 'triangle-list' },
    });
    const bindGroup = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: uniformBuffer } }],
    });
    const uniformData = new Float32Array(12);

    return {
      render(time, state, dark) {
        uniformData[0] = time;
        uniformData[1] = state.hover;
        uniformData[2] = state.click;
        uniformData[3] = dark ? 1 : 0;
        uniformData[4] = state.pointerX;
        uniformData[5] = state.pointerY;
        uniformData[6] = state.velocityX;
        uniformData[7] = state.velocityY;
        uniformData[8] = state.clickX;
        uniformData[9] = state.clickY;
        uniformData[10] = state.press;
        uniformData[11] = 0;
        device.queue.writeBuffer(uniformBuffer, 0, uniformData);
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginRenderPass({
          colorAttachments: [{
            view: context.getCurrentTexture().createView(),
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
            loadOp: 'clear',
            storeOp: 'store',
          }],
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, bindGroup);
        pass.setVertexBuffer(0, vertexBuffer);
        pass.setVertexBuffer(1, instanceBuffer);
        pass.draw(6, source.length);
        pass.end();
        device.queue.submit([encoder.finish()]);
      },
      destroy() {
        vertexBuffer.destroy();
        instanceBuffer.destroy();
        uniformBuffer.destroy();
        context.unconfigure();
        device.destroy();
      },
    };
  }

  function createCanvasRenderer(target: HTMLCanvasElement, source: Pixel[], still = false): Renderer {
    const context = target.getContext('2d');
    if (!context) throw new Error('Canvas 2D context unavailable');
    const ratio = target.width / CANVAS_SIZE;

    return {
      render(time, state, dark) {
        const colors = dark
          ? ['#1aafc2', '#4ae8d6', '#99f08c']
          : ['#056b7d', '#008c85', '#40942f'];
        context.clearRect(0, 0, target.width, target.height);
        source.forEach((pixel) => {
          const centerX = ((pixel.x + 0.5) / GRID_SIZE) * 2 - 1;
          const centerY = 1 - ((pixel.y + 0.5) / GRID_SIZE) * 2;
          const dx = centerX - state.pointerX;
          const dy = centerY - state.pointerY;
          const distance = Math.max(Math.hypot(dx, dy), 0.08);
          const pointerFalloff = Math.exp(-distance * distance * 2.15) * state.hover;
          const directionX = dx / distance;
          const directionY = dy / distance;
          const tangentX = -directionY;
          const tangentY = directionX;
          const shearStrength =
            (state.velocityX * tangentX + state.velocityY * tangentY) * 1.12;
          const wakeStrength = Math.exp(-distance * 1.65) * state.hover * (0.48 + pixel.phase * 0.33);
          const scanFront = (time * 0.32 + 0.5) % 1;
          const scanDistance = Math.abs((centerY + 1) * 0.5 - scanFront);
          const scanWave = Math.exp(-scanDistance * scanDistance * 420) * state.hover;

          const clickDx = centerX - state.clickX;
          const clickDy = centerY - state.clickY;
          const clickDistance = Math.max(Math.hypot(clickDx, clickDy), 0.06);
          const clickDirectionX = clickDx / clickDistance;
          const clickDirectionY = clickDy / clickDistance;
          const clickTangentX = -clickDirectionY;
          const clickTangentY = clickDirectionX;
          const waveRadius = state.click * 2.35;
          const settle = 1 - smoothstep(0.78, 1, state.click);
          const waveFront = Math.exp(-((clickDistance - waveRadius) ** 2) * 130) * settle;
          const localTime = clamp(
            state.click * 1.42 - clickDistance * 0.32 - pixel.phase * 0.035,
            0,
            1,
          );
          const arrived = localTime >= 0.001 ? 1 : 0;
          const decay = Math.exp(-4.6 * localTime);
          const oscillation = Math.sin(localTime * 5.4 * Math.PI + pixel.phase * 1.7) *
            decay * arrived;
          const rowGate = ((pixel.phase * 7 + state.click * 9) % 1) >= 0.68 ? 1 : 0;
          const idleX = still ? 0 : Math.sin(time * 1.35 + pixel.phase * Math.PI * 2) * 0.03;
          const idleY = still ? 0 : Math.cos(time * 1.08 + pixel.phase * 5.17) * 0.03;
          const hoverX = directionX * pointerFalloff * (0.9 + pointerFalloff * 0.41) +
            tangentX * pointerFalloff * shearStrength + state.velocityX * wakeStrength;
          const hoverY = -directionY * pointerFalloff * (0.9 + pointerFalloff * 0.41) -
            tangentY * pointerFalloff * shearStrength - state.velocityY * wakeStrength;
          const clickX = clickDirectionX * (waveFront * 1.2 + oscillation * 0.83) * settle +
            clickTangentX * oscillation * 0.2 * settle + (rowGate - 0.5) * waveFront * 0.27;
          const clickY = -clickDirectionY * (waveFront * 1.2 + oscillation * 0.83) * settle -
            clickTangentY * oscillation * 0.2 * settle;
          const pressX = -clickDirectionX * state.press * Math.exp(-(clickDistance ** 2) * 1.25) * 0.62;
          const pressY = clickDirectionY * state.press * Math.exp(-(clickDistance ** 2) * 1.25) * 0.62;
          const x = pixel.x + 0.5 + idleX + hoverX + clickX + pressX;
          const y = pixel.y + 0.5 + idleY + hoverY + clickY + pressY;
          const size = PIXEL_SIZE + pointerFalloff * 0.22 + scanWave * 0.12 -
            state.press * 0.11 + waveFront * 0.3 + Math.abs(oscillation) * 0.07;
          const unit = CANVAS_SIZE / GRID_SIZE;
          context.globalAlpha = clamp(
            0.78 + (still ? 0.08 : Math.sin(time * 2.2 + pixel.phase) * 0.04) +
              pointerFalloff * 0.26 + scanWave * 0.34 + waveFront * 0.46 +
              Math.abs(oscillation) * 0.14,
            0.32,
            1,
          );
          context.fillStyle = colors[pixel.tone];
          context.fillRect(
            (x * unit - (unit * size) / 2) * ratio,
            (y * unit - (unit * size) / 2) * ratio,
            unit * size * ratio,
            unit * size * ratio,
          );
        });
        context.globalAlpha = 1;
      },
      destroy() {},
    };
  }
</script>

<Button variant="ghost"
  class="pixel-brand"
  type="button"
  aria-label="Animate GHC signal"
  onpointerenter={handlePointerEnter}
  onpointerleave={handlePointerLeave}
  onpointermove={handlePointerMove}
  onpointerdown={handlePointerDown}
  onpointerup={handlePointerRelease}
  onpointercancel={handlePointerRelease}
  onclick={animate}
>
  <canvas class="pixel-brand-fallback" class:hidden={fallbackReady} bind:this={fallbackCanvas} aria-hidden="true"></canvas>
  <canvas bind:this={canvas} aria-hidden="true"></canvas>
  <span class="pixel-brand-glow" aria-hidden="true"></span>
</Button>
