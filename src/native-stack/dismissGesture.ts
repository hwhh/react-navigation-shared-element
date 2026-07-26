import {
  cancelAnimation,
  runOnJS,
  type ReduceMotion,
  type SharedValue,
} from "react-native-reanimated";

import { createProgressAnimation } from "./motion";
import { unitProgress } from "./progress";

const DISMISS_PROGRESS_THRESHOLD = 0.35;
const DISMISS_VELOCITY_THRESHOLD = 850;

export function dismissProgress(translationY: number, distance: number) {
  "worklet";
  if (
    !Number.isFinite(translationY) ||
    !Number.isFinite(distance) ||
    distance <= 0
  ) {
    return 0;
  }
  return unitProgress(translationY / distance);
}

export function dismissProgressFromBaseline(
  translationY: number,
  baselineTranslationY: number,
  distance: number
) {
  "worklet";
  if (!Number.isFinite(baselineTranslationY)) return 0;
  return dismissProgress(
    translationY - Math.max(0, baselineTranslationY),
    distance
  );
}

/**
 * Rebaselines the gesture clock to the finger's current position, so the first
 * visible frame sits exactly under the finger with no jump. The distance the
 * finger travelled while the capture was in flight is intentionally NOT
 * reflected: a caller that only guarantees delta continuity leaves the surface
 * offset behind the finger for the rest of the drag. That is the right default
 * for a public interactive caller, whose own driver owns absolute position and
 * for whom the package pan's accumulated `gestureProgress` is meaningless. The
 * package pan uses `activatePrearmedDismissProgress` on both its paths instead.
 */
export function anchorInteractiveDismissProgress(
  translationY: SharedValue<number>,
  baselineTranslationY: SharedValue<number>,
  progress: SharedValue<number>,
  interactiveReady: SharedValue<number>,
  gestureSettled: SharedValue<number>
) {
  "worklet";
  if (gestureSettled.value !== 0) {
    // The finger is already up and its release is settling. Re-baselining now
    // would restart that settle from zero.
    interactiveReady.value = 0;
    return;
  }
  baselineTranslationY.value = Number.isFinite(translationY.value)
    ? Math.max(0, translationY.value)
    : 0;
  progress.value = 0;
  // Publish readiness last so an update can never observe the old baseline.
  interactiveReady.value = 1;
}

/**
 * Publishes a retained capture to the gesture clock at the finger's current
 * normalized position, discarding no translation. Used both for an already
 * parked capture and for the package pan's on-demand rearm: in either case the
 * publication happens once the capture is current, so the surface catches up to
 * the finger on its first visible frame and stays under it.
 */
export function activatePrearmedDismissProgress(
  gestureProgress: SharedValue<number>,
  baselineTranslationY: SharedValue<number>,
  progress: SharedValue<number>,
  interactiveReady: SharedValue<number>,
  gestureSettled: SharedValue<number>
) {
  "worklet";
  baselineTranslationY.value = 0;
  if (gestureSettled.value !== 0) {
    // A delayed begin must not replace an already-running finger-up settle
    // with the last drag sample.
    interactiveReady.value = 0;
    return;
  }
  progress.value = unitProgress(gestureProgress.value);
  // Publish readiness last so updates cannot observe an old progress value.
  interactiveReady.value = 1;
}

/**
 * Transfers the gesture clock into its terminal animation without crossing the
 * JS runtime. The JS callback advances coordinator ownership only after native
 * progress has already started settling.
 */
export function settleInteractiveDismissProgress(
  gestureProgress: SharedValue<number>,
  progress: SharedValue<number>,
  interactiveReady: SharedValue<number>,
  commit: boolean,
  velocity: number,
  duration: number,
  reduceMotion: ReduceMotion,
  onComplete: (commit: boolean) => void
) {
  "worklet";
  const current = unitProgress(
    interactiveReady.value === 1 ? progress.value : gestureProgress.value
  );
  interactiveReady.value = 0;
  cancelAnimation(progress);
  progress.value = current;
  const remaining = commit ? 1 - current : current;
  const settleDuration = Math.max(
    120,
    Math.round(
      (Number.isFinite(duration) ? Math.max(0, duration) : 0) * remaining
    )
  );
  // A release must inherit the finger's velocity or the motion visibly kinks
  // at hand-off. withTiming cannot take an initial velocity, so settles always
  // use the bounded spring; the session's configured motion still shapes
  // automatic (non-interactive) flights.
  progress.value = createProgressAnimation({
    motion: "spring",
    duration: settleDuration,
    target: commit ? 1 : 0,
    velocity,
    reduceMotion,
    onComplete: (finished) => {
      "worklet";
      if (finished) runOnJS(onComplete)(commit);
    },
  });
}

export function shouldCommitDismiss(progress: number, velocityY: number) {
  "worklet";
  return (
    unitProgress(progress) > DISMISS_PROGRESS_THRESHOLD ||
    (Number.isFinite(velocityY) && velocityY > DISMISS_VELOCITY_THRESHOLD)
  );
}
