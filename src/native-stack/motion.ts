import {
  Easing,
  withSpring,
  withTiming,
  type AnimationCallback,
  type ReduceMotion,
} from "react-native-reanimated";

import type { SharedTransitionMotion } from "./types";
export { unitProgress } from "./progress";

const SPRING_SETTLING_FACTOR = 1.5;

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
  target = 1,
  velocity = 0,
  onComplete,
}: {
  motion: SharedTransitionMotion;
  duration: number;
  reduceMotion: ReduceMotion;
  target?: 0 | 1;
  /** Initial velocity in normalized progress units per second. */
  velocity?: number;
  onComplete: AnimationCallback;
}): number {
  "worklet";
  if (motion === "spring") {
    return withSpring(
      target,
      {
        duration,
        dampingRatio: 0.87,
        overshootClamping: true,
        velocity: Number.isFinite(velocity) ? velocity : 0,
        reduceMotion,
      },
      onComplete
    );
  }
  return withTiming(
    target,
    {
      duration,
      easing: Easing.bezier(0.22, 1, 0.36, 1),
      reduceMotion,
    },
    onComplete
  );
}
