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

/**
 * Critically damped, so the flight is monotonic and spends its whole configured
 * duration travelling. An underdamped ratio reaches the target well before the
 * duration elapses and `overshootClamping` then ends the animation at that first
 * arrival — the motion the user actually sees is far shorter than the duration
 * the caller asked for, which on a card-to-screen expansion reads as a snap
 * rather than an expand. Releases still inherit the finger's velocity, and
 * clamping keeps that momentum from carrying the surface past its endpoint.
 */
const SPRING_DAMPING_RATIO = 1;

/**
 * Emphasized-decelerate. The previous `(0.22, 1, 0.36, 1)` (ease-out-quint)
 * places ~40% of the travel in the first 10% of the duration, which is fine for
 * a small nudge and reads as an abrupt snap across a full-screen expansion.
 */
const EXPAND_CURVE: readonly [number, number, number, number] = [
  0.05, 0.7, 0.1, 1,
];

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
        dampingRatio: SPRING_DAMPING_RATIO,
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
      easing: Easing.bezier(...EXPAND_CURVE),
      reduceMotion,
    },
    onComplete
  );
}
