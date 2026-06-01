import { describe, it, expect } from 'vitest';
import { AUTO_SCROLL_EDGE_PX, AUTO_SCROLL_MAX_STEP_PX } from './constants';
import { getAutoScrollDelta } from './dragUtils';

const rect = (height: number, top = 0): DOMRect =>
  ({
    x: 0,
    y: top,
    top,
    left: 0,
    right: 320,
    bottom: top + height,
    width: 320,
    height,
    toJSON: () => ({}),
  }) as DOMRect;

describe('dragUtils.getAutoScrollDelta direction cooldown', () => {
  const containerRect = rect(360);

  const fullDeltaFor = (pointerY: number): number => getAutoScrollDelta(pointerY, containerRect);

  it('returns the same full step when no direction state is provided (back-compat)', () => {
    // Pointer close to the bottom edge, container height 360, edge = min(56, 120) = 56
    const pointerY = containerRect.bottom - 4;
    const baseDelta = getAutoScrollDelta(pointerY, containerRect);
    expect(baseDelta).toBeGreaterThan(0);
    expect(baseDelta).toBeLessThanOrEqual(AUTO_SCROLL_MAX_STEP_PX);
  });

  it('returns full step on the first ever non-zero delta when lastNonZeroDirection is 0', () => {
    const pointerY = containerRect.bottom - 4;
    const delta = getAutoScrollDelta(pointerY, containerRect, {
      lastNonZeroDirection: 0,
      framesSinceReversal: 0,
    });
    expect(delta).toBe(fullDeltaFor(pointerY));
    expect(delta).toBeGreaterThan(0);
  });

  it('returns full step while direction matches lastNonZeroDirection', () => {
    const pointerY = containerRect.bottom - 4;
    const delta = getAutoScrollDelta(pointerY, containerRect, {
      lastNonZeroDirection: 1,
      framesSinceReversal: 0,
    });
    expect(delta).toBe(fullDeltaFor(pointerY));
  });

  it('clamps the step to cooldownMaxStepPx on the first frame after direction reversal', () => {
    const pointerY = containerRect.bottom - 4;
    const delta = getAutoScrollDelta(
      pointerY,
      containerRect,
      { lastNonZeroDirection: -1, framesSinceReversal: 0 },
      { cooldownFrames: 5, cooldownMaxStepPx: 8 }
    );
    expect(delta).toBeLessThanOrEqual(8);
    expect(delta).toBeGreaterThan(0);
  });

  it('keeps the clamped step across the entire cooldown window', () => {
    const pointerY = containerRect.bottom - 4;
    for (let frame = 0; frame < 5; frame += 1) {
      const delta = getAutoScrollDelta(
        pointerY,
        containerRect,
        { lastNonZeroDirection: -1, framesSinceReversal: frame },
        { cooldownFrames: 5, cooldownMaxStepPx: 8 }
      );
      expect(delta).toBeLessThanOrEqual(8);
    }
  });

  it('returns full step again once framesSinceReversal reaches cooldownFrames', () => {
    const pointerY = containerRect.bottom - 4;
    const delta = getAutoScrollDelta(
      pointerY,
      containerRect,
      { lastNonZeroDirection: -1, framesSinceReversal: 5 },
      { cooldownFrames: 5, cooldownMaxStepPx: 8 }
    );
    expect(delta).toBeGreaterThan(8);
    expect(delta).toBeLessThanOrEqual(AUTO_SCROLL_MAX_STEP_PX);
  });

  it('uses default cooldown settings (5 frames, 8px) when options are not provided', () => {
    const pointerY = containerRect.bottom - 4;
    const delta = getAutoScrollDelta(pointerY, containerRect, {
      lastNonZeroDirection: -1,
      framesSinceReversal: 0,
    });
    expect(delta).toBeLessThanOrEqual(8);
  });

  it('clamps upward reversal symmetrically (negative step is clamped to -cooldownMaxStepPx)', () => {
    // Pointer close to the top edge => baseDelta is negative
    const pointerY = containerRect.top + 4;
    const baseDelta = getAutoScrollDelta(pointerY, containerRect);
    expect(baseDelta).toBeLessThan(0);

    const delta = getAutoScrollDelta(
      pointerY,
      containerRect,
      { lastNonZeroDirection: 1, framesSinceReversal: 0 },
      { cooldownFrames: 5, cooldownMaxStepPx: 8 }
    );
    expect(delta).toBeGreaterThanOrEqual(-8);
    expect(delta).toBeLessThan(0);
  });

  it('returns 0 when pointer is in the safe middle zone regardless of direction state', () => {
    const pointerY = containerRect.top + containerRect.height / 2;
    const delta = getAutoScrollDelta(pointerY, containerRect, {
      lastNonZeroDirection: -1,
      framesSinceReversal: 0,
    });
    expect(delta).toBe(0);
  });
});

describe('dragUtils.getAutoScrollDelta regression vs AUTO_SCROLL_EDGE_PX', () => {
  it('edge zone width equals AUTO_SCROLL_EDGE_PX when container is tall enough', () => {
    const containerRect = rect(720);
    const baseDelta = getAutoScrollDelta(
      containerRect.bottom - (AUTO_SCROLL_EDGE_PX - 1),
      containerRect
    );
    expect(baseDelta).toBeLessThanOrEqual(AUTO_SCROLL_MAX_STEP_PX);
    expect(baseDelta).toBeGreaterThan(0);
  });
});
