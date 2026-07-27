import {
  activatePrearmedDismissProgress,
  anchorInteractiveDismissProgress,
  DEFAULT_DRAG_SCALE_FLOOR,
  dismissProgress,
  dismissProgressFromBaseline,
  dragOffsetX,
  dragOffsetY,
  dragScaleFor,
  resetDragTransform,
  settleDragTransform,
  shouldCommitDismiss,
} from "../native-stack/dismissGesture";

jest.mock("react-native-reanimated", () => ({
  cancelAnimation: jest.fn(),
  Easing: { bezier: jest.fn(() => "curve") },
  runOnJS: (callback: (...args: unknown[]) => unknown) => callback,
  withSpring: jest.fn((value: number) => value),
  withTiming: jest.fn((value: number) => value),
}));

describe("interactive card dismissal policy", () => {
  it.each([
    [-20, 800, 0],
    [0, 800, 0],
    [200, 800, 0.25],
    [800, 800, 1],
    [1_200, 800, 1],
  ])(
    "maps translation %p over %p points to %p",
    (translation, distance, expected) => {
      expect(dismissProgress(translation, distance)).toBe(expected);
    }
  );

  it("requires a meaningful pull or a deliberate downward flick", () => {
    expect(shouldCommitDismiss(0.34, 849)).toBe(false);
    expect(shouldCommitDismiss(0.36, 0)).toBe(true);
    expect(shouldCommitDismiss(0.1, 851)).toBe(true);
    expect(shouldCommitDismiss(0.9, -1_200)).toBe(true);
  });

  it("rejects invalid geometry without leaking non-finite progress", () => {
    expect(dismissProgress(Number.NaN, 800)).toBe(0);
    expect(dismissProgress(100, 0)).toBe(0);
    expect(dismissProgress(100, Number.POSITIVE_INFINITY)).toBe(0);
  });

  it("starts visible progress from the interactive-ready translation", () => {
    expect(dismissProgressFromBaseline(320, 320, 800)).toBe(0);
    expect(dismissProgressFromBaseline(360, 320, 800)).toBe(0.05);
    expect(dismissProgressFromBaseline(280, 320, 800)).toBe(0);
  });

  it("publishes the full accumulated drag for an idle-prearmed capture", () => {
    const gestureProgress = { value: 0.4 };
    const baseline = { value: 320 };
    const progress = { value: 0 };
    const ready = { value: 0 };
    const settled = { value: 0 };

    activatePrearmedDismissProgress(
      gestureProgress,
      baseline,
      progress,
      ready,
      settled
    );

    expect(baseline.value).toBe(0);
    expect(progress.value).toBe(0.4);
    expect(ready.value).toBe(1);
  });

  it.each([0, 1])(
    "does not overwrite terminal progress %p when activation reaches UI late",
    (terminalProgress) => {
      const gestureProgress = { value: 0.4 };
      const baseline = { value: 320 };
      const progress = { value: terminalProgress };
      const ready = { value: 0 };
      const settled = { value: 1 };

      activatePrearmedDismissProgress(
        gestureProgress,
        baseline,
        progress,
        ready,
        settled
      );

      expect(baseline.value).toBe(0);
      expect(progress.value).toBe(terminalProgress);
      expect(ready.value).toBe(0);
    }
  );

  it("anchors an on-demand rearm to the finger's current translation", () => {
    const translation = { value: 240 };
    const baseline = { value: 0 };
    const progress = { value: 0 };
    const ready = { value: 0 };
    const settled = { value: 0 };

    anchorInteractiveDismissProgress(
      translation,
      baseline,
      progress,
      ready,
      settled
    );

    // Continuity, not fidelity: the first visible frame sits under the finger
    // instead of jumping to the distance dragged during the capture.
    expect(baseline.value).toBe(240);
    expect(progress.value).toBe(0);
    expect(ready.value).toBe(1);
  });

  it("leaves a released drag's settle alone when a rearm lands late", () => {
    const translation = { value: 240 };
    const baseline = { value: 0 };
    const progress = { value: 0.7 };
    const ready = { value: 1 };
    const settled = { value: 1 };

    anchorInteractiveDismissProgress(
      translation,
      baseline,
      progress,
      ready,
      settled
    );

    expect(baseline.value).toBe(0);
    expect(progress.value).toBe(0.7);
    expect(ready.value).toBe(0);
  });
});

describe("free-body card drag", () => {
  it("follows the finger one-to-one downward and resists an upward pull", () => {
    expect(dragOffsetY(0)).toBe(0);
    expect(dragOffsetY(240)).toBe(240);
    // The card is already at its origin, so there is nothing above to travel
    // toward: upward travel is damped rather than tracked.
    expect(dragOffsetY(-100)).toBeCloseTo(-35, 5);
    expect(Math.abs(dragOffsetY(-100))).toBeLessThan(100);
  });

  it("leaves lateral travel unresisted so the card can be moved anywhere", () => {
    expect(dragOffsetX(-180)).toBe(-180);
    expect(dragOffsetX(180)).toBe(180);
  });

  it("shrinks by distance travelled in any direction, not by the vertical alone", () => {
    const distance = 800;
    const floor = DEFAULT_DRAG_SCALE_FLOOR;

    expect(dragScaleFor(0, 0, distance, floor)).toBe(1);
    expect(dragScaleFor(0, distance, distance, floor)).toBeCloseTo(floor, 5);
    // A card carried the same distance sideways is held just as far from home.
    expect(dragScaleFor(distance, 0, distance, floor)).toBeCloseTo(floor, 5);
    // ...and a diagonal drag of the same magnitude matches both.
    const diagonal = distance / Math.SQRT2;
    expect(dragScaleFor(diagonal, diagonal, distance, floor)).toBeCloseTo(
      floor,
      5
    );
  });

  it("clamps the shrink at the floor and survives degenerate geometry", () => {
    expect(dragScaleFor(0, 4_000, 800, 0.86)).toBeCloseTo(0.86, 5);
    expect(dragScaleFor(0, 100, 0, 0.86)).toBe(1);
    expect(dragScaleFor(Number.NaN, Number.NaN, 800, 0.86)).toBe(1);
    expect(dragScaleFor(0, 800, 800, Number.NaN)).toBeCloseTo(
      DEFAULT_DRAG_SCALE_FLOOR,
      5
    );
    // A floor of 1 opts out of the shrink entirely.
    expect(dragScaleFor(0, 800, 800, 1)).toBe(1);
  });

  it("returns every drag channel to rest on one clock", () => {
    const dragX = { value: -120 };
    const dragY = { value: 300 };
    const dragScale = { value: 0.9 };
    const dragHold = { value: 1 };

    settleDragTransform(
      dragX,
      dragY,
      dragScale,
      dragHold,
      -400,
      900,
      360,
      "system" as never
    );

    // The mocked withSpring returns its target, so this asserts the rest state
    // each channel is aimed at rather than the curve it takes to get there.
    expect(dragX.value).toBe(0);
    expect(dragY.value).toBe(0);
    expect(dragScale.value).toBe(1);
    // Unwinding the hold is what hands the card back to the flight; leaving it
    // latched would strand the card outside the shared-element interpolation.
    expect(dragHold.value).toBe(0);
  });

  it("drops a drag with no animation when the gesture is re-seeded", () => {
    const dragX = { value: 40 };
    const dragY = { value: 90 };
    const dragScale = { value: 0.88 };
    const dragHold = { value: 1 };

    resetDragTransform(dragX, dragY, dragScale, dragHold);

    expect([dragX.value, dragY.value, dragScale.value, dragHold.value]).toEqual(
      [0, 0, 1, 0]
    );
  });
});
