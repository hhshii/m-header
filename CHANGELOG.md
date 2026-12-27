# Changelog

## [0.5.6](https://github.com/hhshii/m-header/compare/v0.5.5...v0.5.6) (2026-12-27)


### Bug Fixes

* remove redundant tabs permission from manifest ([adad3cb](https://github.com/hhshii/m-header/commit/adad3cbd8a80ece9f63a50655b6566dab52541cd))

## [0.5.5](https://github.com/hhshii/m-header/compare/v0.5.4...v0.5.5) (2026-12-26)


### Bug Fixes

* make regex rules match reliably and stop saving on every keystroke ([9ff61da](https://github.com/hhshii/m-header/commit/9ff61da09804b29f5370a4c817872ceacf702ff5))


### Performance Improvements

* halve source codebase, accelerate sync/editor/DNR paths, and fix edge-case bugs ([a1f3e1e](https://github.com/hhshii/m-header/commit/a1f3e1e662ba0184c1b272e7f33a8bf7d3cdc909))

## [0.5.4](https://github.com/hhshii/m-header/compare/v0.5.3...v0.5.4) (2026-12-12)


### Bug Fixes

* prevent lost profile edits, duplicate cookies and incorrect redirects ([#12](https://github.com/hhshii/m-header/issues/12)) ([e526e10](https://github.com/hhshii/m-header/commit/e526e10c004d4b8eede848b9b4c8179de4178eb7))

## [0.5.3](https://github.com/hhshii/m-header/compare/v0.5.2...v0.5.3) (2026-12-05)


### Performance Improvements

* halve codebase size and shrink extension bundles ([#8](https://github.com/hhshii/m-header/issues/8)) ([d832fda](https://github.com/hhshii/m-header/commit/d832fdaf2a08c46cecc5474dd79502d9c9c31918))

## [0.5.2](https://github.com/hhshii/m-header/compare/v0.5.1...v0.5.2) (2026-12-05)


### Bug Fixes

* **ui:** clarify popup actions and page status ([1b427aa](https://github.com/hhshii/m-header/commit/1b427aa5f2056224db90f9b0cbb3c63a25fa4ef5))

## [0.5.1](https://github.com/hhshii/m-header/compare/v0.5.0...v0.5.1) (2026-12-04)


### Bug Fixes

* scope Tailwind CSS scanning, harden URL filter validation, and enforce repo invariants ([c6359d3](https://github.com/hhshii/m-header/commit/c6359d3c46187cae218577ef5a0c31817f84a7b0))

## [0.5.0](https://github.com/hhshii/m-header/compare/v0.4.1...v0.5.0) (2026-12-03)


### Features

* **ui:** overhaul workspace UX, accessibility, CSS architecture, and bundle perf ([12bd288](https://github.com/hhshii/m-header/commit/12bd288d8dbbc71a30e4579baba05eaaf225b573))


### Bug Fixes

* **engine:** harden DNR compiler, tab scope sync, draft lifecycle, and chunked sync storage ([6902a0a](https://github.com/hhshii/m-header/commit/6902a0ab1694a7e0f68a05cce6ab45c605d503f9))

## [0.4.1](https://github.com/hhshii/m-header/compare/v0.4.0...v0.4.1) (2026-11-25)


### Bug Fixes

* prefill current host regex when adding a URL filter ([#2](https://github.com/hhshii/m-header/issues/2)) ([d71aac7](https://github.com/hhshii/m-header/commit/d71aac7884700ad00ccda84eebdf168827914623))

## [0.4.0](https://github.com/hhshii/m-header/compare/v0.3.2...v0.4.0) (2026-11-25)


### Features

* add light dark and system themes ([3de5141](https://github.com/hhshii/m-header/commit/3de5141eb852e436cca5abd9697277c80854b4e5))
* add light dark and system themes ([d08eb17](https://github.com/hhshii/m-header/commit/d08eb17ad988c3a81951a59c36c36cc686d0097b))
* smooth profile transitions ([ff4198d](https://github.com/hhshii/m-header/commit/ff4198de36f3b0922872b98b97fc4d5043f697cd))
* smooth profile transitions ([86124b7](https://github.com/hhshii/m-header/commit/86124b7e55f5479e56bc3d5518d7345570b3c701))
* unify extension UI with shadcn-svelte and add CI ([c9a3728](https://github.com/hhshii/m-header/commit/c9a3728761fe0b6f27f81bb528ffeaeeb332d4c5))
* update extension icons ([4974079](https://github.com/hhshii/m-header/commit/4974079c88f927f48f8bebfee60fa653ccec0d69))
* update extension icons ([72a7919](https://github.com/hhshii/m-header/commit/72a7919b7e3f38ea4ba1695fbdf3243a33620d52))


### Bug Fixes

* polish UI layouts, overlay motion, and editor interaction bugs ([280ccf2](https://github.com/hhshii/m-header/commit/280ccf2647021927efffd138194d8ca02f374f6f))
* prevent editor entrance animation on input focus ([1a895e1](https://github.com/hhshii/m-header/commit/1a895e1bd9e7c1b09d2ccb7373ed51285507aa6e))
* split regex URL filters across DNR rules to avoid 2KB limit ([5563c48](https://github.com/hhshii/m-header/commit/5563c48888559e6a2b6b30f2f80d39b5f89088c2))
* use GHC icon in Chrome toolbar ([569a3b1](https://github.com/hhshii/m-header/commit/569a3b1be4d84df27447456ad7e39aa8f246ecd3))
* use GHC icon in Chrome toolbar ([d306d4b](https://github.com/hhshii/m-header/commit/d306d4be3f8e924d855e9b2f2c350ea850f497fb))
