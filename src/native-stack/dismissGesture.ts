import type { SharedValue } from "react-native-reanimated";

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

export function anchorInteractiveDismissProgress(
  translationY: SharedValue<number>,
  baselineTranslationY: SharedValue<number>,
  progress: SharedValue<number>,
  interactiveReady: SharedValue<number>
) {
  "worklet";
  baselineTranslationY.value = Number.isFinite(translationY.value)
    ? Math.max(0, translationY.value)
    : 0;
  progress.value = 0;
  // Publish readiness last so an update can never observe the old baseline.
  interactiveReady.value = 1;
}

/**
 * Publishes an already-parked retained capture to the gesture clock. Unlike a
 * late capture, no translation is discarded: the first overlay commit renders
 * at the finger's current normalized position.
 */
export function activatePrearmedDismissProgress(
  gestureProgress: SharedValue<number>,
  baselineTranslationY: SharedValue<number>,
  progress: SharedValue<number>,
  interactiveReady: SharedValue<number>
) {
  "worklet";
  baselineTranslationY.value = 0;
  progress.value = unitProgress(gestureProgress.value);
  // Publish readiness last so updates cannot observe an old progress value.
  interactiveReady.value = 1;
}

export function shouldCommitDismiss(progress: number, velocityY: number) {
  "worklet";
  return (
    unitProgress(progress) > DISMISS_PROGRESS_THRESHOLD ||
    (Number.isFinite(velocityY) && velocityY > DISMISS_VELOCITY_THRESHOLD)
  );
}
