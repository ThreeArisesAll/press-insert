# Development Progress Report

> Generated at: 2026-06-01
> Current Version: 0.2.27

## Version Synchronization

| File | Version |
|------|---------|
| package.json | 0.2.27 |
| Cargo.toml | 0.2.27 |
| tauri.conf.json | 0.2.27 |

## Build Status

| Platform | Build Command | Status |
|----------|--------------|--------|
| macOS | `npm run tauri:build:mac` | Manual |
| Windows | `npm run tauri:build:win` | Manual |

## Recent Platform-Sync Work

### ContentList reverse auto-scroll on macOS WebKit (2026-06-01)

Symptom: macOS drop-line placement drifted out of position and the virtual list
stopped rendering rows correctly when a content drag reversed its auto-scroll
direction mid-gesture. Windows behaviour stayed correct.

Root cause: three WebKit vs Chromium differences stacked on each other during
rapid direction reversals.

1. Asynchronous `scrollTop` write — assigning `scrollTop` on a WebKit element
   does not always flush the cached layout before the next `getBoundingClientRect`,
   so the drop line was placed against the pre-write rect.
2. Merged/throttled scroll events — WebKit coalesces back-to-back scroll
   notifications, so `react-window` missed the new `scrollTop` and rendered
   stale rows.
3. Momentum carry-over — WebKit preserved the previous direction's momentum
   for the first few frames after a reversal, producing a step that was too
   large for the new direction and that overshot the target row.

Fix (frontend only, no Rust change required):

- Replace direct `scrollTop =` with `scrollTo({ top, behavior: 'auto' })` so
  WebKit applies the change synchronously and updates the cached layout.
- Force a layout flush by reading `offsetHeight` immediately after the write.
- Re-read `getBoundingClientRect` after the write so drop-line placement uses
  the post-write layout.
- Dispatch a synthetic `scroll` event through `requestAnimationFrame` so
  `react-window` re-evaluates the rendered window even when WebKit merges the
  native notifications. The frame id is tracked and cancelled on drag end.
- Add a reverse-direction cooldown in `getAutoScrollDelta`: when the sign
  flips, the first 5 frames are clamped to a maximum step of 8 px so the
  carry-over momentum from the previous direction cannot overshoot.
- Reset the direction counters and cancel any pending synthetic dispatch
  whenever the active drag ends, so the next drag starts from a clean state.

Tests:

- Unit: `src/components/ContentList/dragUtils.test.ts` — 10/10 pass,
  covers the cooldown window, step clamping, and same-direction continuation.
- Integration: `src/tests/DraggableContentList.reverseAutoScroll.test.tsx` —
  5/5 pass, covers the layout flush, the `scrollTo` call, the synthetic
  scroll dispatch, the post-write rect re-read, and the first-frame
  reversal clamp.
- Full suite: `npm run test:run` — 1779/1780 pass. The remaining failure
  (`NavBar.userGuide.test.tsx`) is pre-existing on `main` and is unrelated
  to this work.
- `npm run i18n:check` ✅
- `npm run verify:constants` ✅

## Next Steps

1. Run `node scripts/platform-compare.js` to update platform diff report
2. Verify all platform-specific features are implemented for both OS
3. Update this progress report before each release
