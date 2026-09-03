# Modern motion shell

## Intent

Evolve the extension from a flat Carbon-inspired editor into a compact dark developer tool with clearer visual depth and restrained motion. Existing header, filter, group, persistence, and DNR behavior remains unchanged.

## Visual system

- Use a graphite base with three surface elevations: workspace, shell, and raised controls.
- Keep electric blue as the only strong accent. Use cyan only for subtle focus and glow feedback.
- Add a low-contrast blueprint grid and noise texture to the outer options workspace only. The popup remains clean and lightweight.
- Retain compact rows, square-to-small-radius controls, and stable 32px icon buttons.

## Motion

- Entering surfaces use short opacity and vertical-offset transitions.
- Rule sections and list rows use staggered surface entry; hover states use color, border, and a 1px positional response.
- The action picker fades and scales in; switching tabs uses an animated active indicator.
- Motion respects `prefers-reduced-motion` and does not block input, scrolling, or saving.

## Scope

- Update global visual tokens and existing component class composition only.
- Do not add runtime dependencies, change the storage schema, modify DNR compilation, or introduce decorative canvases/particles.

## Verification

- Run type checking, unit tests, and production build.
- Verify options and popup rendering, action-picker interaction, and console health in a browser.
- Capture screenshots at desktop and popup dimensions, then use a visual verdict to guide any final styling correction.
