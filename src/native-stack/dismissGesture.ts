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

export function shouldCommitDismiss(progress: number, velocityY: number) {
  "worklet";
  return (
    unitProgress(progress) > DISMISS_PROGRESS_THRESHOLD ||
    (Number.isFinite(velocityY) && velocityY > DISMISS_VELOCITY_THRESHOLD)
  );
}
