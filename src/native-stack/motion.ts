import {
  Easing,
  withSpring,
  withTiming,
  type AnimationCallback,
  type ReduceMotion,
} from "react-native-reanimated";

import type { SharedTransitionMotion } from "./types";

const SPRING_SETTLING_FACTOR = 1.5;

export function unitProgress(value: number): number {
  "worklet";
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/** Upper bound for the animation itself, before coordinator deadline slack. */
export function motionDurationUpperBound(
  motion: SharedTransitionMotion,
  duration: number
): number {
  return motion === "spring"
    ? Math.ceil(duration * SPRING_SETTLING_FACTOR)
    : duration;
}

export function createProgressAnimation({
  motion,
  duration,
  reduceMotion,
  onComplete,
}: {
  motion: SharedTransitionMotion;
  duration: number;
  reduceMotion: ReduceMotion;
  onComplete: AnimationCallback;
}): number {
  if (motion === "spring") {
    return withSpring(
      1,
      {
        duration,
        dampingRatio: 0.87,
        overshootClamping: true,
        reduceMotion,
      },
      onComplete
    );
  }
  return withTiming(
    1,
    {
      duration,
      easing: Easing.bezier(0.22, 1, 0.36, 1),
      reduceMotion,
    },
    onComplete
  );
}
