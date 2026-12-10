# Vendored liquid-glass snapshot

- Upstream: https://github.com/bilalgursen/liquid-glass
- Commit: `7c92b68d6951821db3c331ed5fc268f43cf4b2f3`
- License: MIT (see `LICENSE`, copyright 2026 Bilal Abdullah Gürşen)
- Snapshot date: 2026-12-09

## Files

The snapshot is the dependency closure of the five components the site uses:

| File | Why |
| --- | --- |
| `engine.ts` | Shared WebGL2 renderer, spring physics, CSS fallback decision |
| `dom-snapshot.ts` | Captures the page behind a glass surface |
| `glass-layer.tsx` | Core glass surface, injected CSS, fallback material |
| `glass-card.tsx` | Glass card surface |
| `glass-badge.tsx` | Glass badge |
| `glass-action-button.tsx` | Glass action button |
| `glass-lens.tsx` | Glass lens |
| `glass-sweep.ts` | Action-button sweep animation |
| `glass-gather.ts` | Page-lean and gather helpers used by the sweep |
| `glass-wave-model.ts` | Wave geometry used by the sweep |
| `glass-wave-renderer.ts` | Wave renderer used by the sweep |

## Adaptations

None. The files are byte-identical to the upstream snapshot; all imports are
relative (`./…`), so they resolve inside this directory. Do not edit them here:
re-vendor the file set from a new upstream commit and update this document.
The directory is excluded from ESLint and the 1500-line cap (upstream layout),
and is type-checked by `npm run typecheck:docs`.

## SDK note

The upstream project also ships components that require `@ui-sdk/*`. This
snapshot deliberately excludes them; only the SDK-free components above are
vendored.
