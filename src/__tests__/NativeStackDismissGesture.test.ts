import {
  dismissProgress,
  dismissProgressFromBaseline,
  shouldCommitDismiss,
} from "../native-stack/dismissGesture";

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
});
