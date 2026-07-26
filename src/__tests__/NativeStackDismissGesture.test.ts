import {
  activatePrearmedDismissProgress,
  anchorInteractiveDismissProgress,
  dismissProgress,
  dismissProgressFromBaseline,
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
