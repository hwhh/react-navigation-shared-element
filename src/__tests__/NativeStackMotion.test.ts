import {
  Easing,
  ReduceMotion,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { settleInteractiveDismissProgress } from "../native-stack/dismissGesture";
import {
  createProgressAnimation,
  motionDurationUpperBound,
  unitProgress,
} from "../native-stack/motion";

jest.mock("react-native-reanimated", () => ({
  cancelAnimation: jest.fn(),
  Easing: { bezier: jest.fn(() => "curve") },
  ReduceMotion: {
    Always: "always",
    Never: "never",
    System: "system",
  },
  runOnJS: (callback: (...args: unknown[]) => unknown) => callback,
  withSpring: jest.fn((value: number) => value),
  withTiming: jest.fn((value: number) => value),
}));

describe("native-stack motion policy", () => {
  beforeEach(() => jest.clearAllMocks());

  it("uses one critically damped duration spring configuration", () => {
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
    // An underdamped ratio arrives early and `overshootClamping` ends the
    // animation there, so the visible flight would be much shorter than the
    // requested duration — the expansion reads as a snap.
    expect(withSpring).toHaveBeenCalledWith(
      1,
      {
        duration: 420,
        velocity: 1.5,
        dampingRatio: 1,
        overshootClamping: true,
        reduceMotion: ReduceMotion.Never,
      },
      onComplete
    );
    expect(withTiming).not.toHaveBeenCalled();
    expect(motionDurationUpperBound("spring", 420)).toBe(630);
  });

  it("uses an emphasized-decelerate timing curve and deadline", () => {
    const onComplete = jest.fn();

    createProgressAnimation({
      motion: "timing",
      duration: 520,
      reduceMotion: ReduceMotion.System,
      onComplete,
    });

    expect(Easing.bezier).toHaveBeenCalledWith(0.05, 0.7, 0.1, 1);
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

  it.each([ReduceMotion.Always, ReduceMotion.System, ReduceMotion.Never])(
    "forwards the reduced-motion policy into UI-thread settlement",
    (policy) => {
      const gestureProgress = { value: 0.4 };
      const progress = { value: 0.4 };
      const ready = { value: 1 };

      settleInteractiveDismissProgress(
        gestureProgress,
        progress,
        ready,
        true,
        0,
        520,
        policy,
        jest.fn()
      );

      expect(ready.value).toBe(0);
      expect(progress.value).toBe(1);
      expect(withSpring).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          duration: 312,
          reduceMotion: policy,
        }),
        expect.any(Function)
      );
    }
  );

  it("settles a release with the finger's velocity even when the session motion is timing", () => {
    const gestureProgress = { value: 0.6 };
    const progress = { value: 0.6 };
    const ready = { value: 1 };

    settleInteractiveDismissProgress(
      gestureProgress,
      progress,
      ready,
      true,
      2.4,
      520,
      ReduceMotion.Never,
      jest.fn()
    );

    expect(withSpring).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ velocity: 2.4, overshootClamping: true }),
      expect.any(Function)
    );
    expect(withTiming).not.toHaveBeenCalled();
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
