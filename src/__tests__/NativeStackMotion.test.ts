import {
  Easing,
  ReduceMotion,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import {
  createProgressAnimation,
  motionDurationUpperBound,
  unitProgress,
} from "../native-stack/motion";

jest.mock("react-native-reanimated", () => ({
  Easing: { bezier: jest.fn(() => "curve") },
  ReduceMotion: {
    Always: "always",
    Never: "never",
    System: "system",
  },
  withSpring: jest.fn((value: number) => value),
  withTiming: jest.fn((value: number) => value),
}));

describe("native-stack motion policy", () => {
  beforeEach(() => jest.clearAllMocks());

  it("uses one bounded duration spring configuration", () => {
    const onComplete = jest.fn();

    expect(
      createProgressAnimation({
        motion: "spring",
        duration: 420,
        velocity: 1.5,
        reduceMotion: ReduceMotion.Never,
        onComplete,
      })
    ).toBe(1);
    expect(withSpring).toHaveBeenCalledWith(
      1,
      {
        duration: 420,
        velocity: 1.5,
        dampingRatio: 0.87,
        overshootClamping: true,
        reduceMotion: ReduceMotion.Never,
      },
      onComplete
    );
    expect(withTiming).not.toHaveBeenCalled();
    expect(motionDurationUpperBound("spring", 420)).toBe(630);
  });

  it("retains the compatibility timing curve and deadline", () => {
    const onComplete = jest.fn();

    createProgressAnimation({
      motion: "timing",
      duration: 520,
      reduceMotion: ReduceMotion.System,
      onComplete,
    });

    expect(Easing.bezier).toHaveBeenCalledWith(0.22, 1, 0.36, 1);
    expect(withTiming).toHaveBeenCalledWith(
      1,
      {
        duration: 520,
        easing: "curve",
        reduceMotion: ReduceMotion.System,
      },
      onComplete
    );
    expect(withSpring).not.toHaveBeenCalled();
    expect(motionDurationUpperBound("timing", 520)).toBe(520);
  });

  it("uses the same clock policy when a cancelled drag settles back to zero", () => {
    const onComplete = jest.fn();

    createProgressAnimation({
      motion: "timing",
      duration: 180,
      reduceMotion: ReduceMotion.Never,
      target: 0,
      onComplete,
    });

    expect(withTiming).toHaveBeenCalledWith(
      0,
      expect.objectContaining({ duration: 180 }),
      onComplete
    );
  });

  it.each([
    [Number.NaN, 0],
    [Number.POSITIVE_INFINITY, 0],
    [-0.2, 0],
    [0.4, 0.4],
    [1.2, 1],
  ])("clamps progress %p to %p", (value, expected) => {
    expect(unitProgress(value)).toBe(expected);
  });
});
