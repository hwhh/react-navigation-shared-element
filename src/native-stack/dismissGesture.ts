import {
  cancelAnimation,
  runOnJS,
  withSpring,
  type ReduceMotion,
  type SharedValue,
} from "react-native-reanimated";

import { createProgressAnimation } from "./motion";
import { unitProgress } from "./progress";

const DISMISS_PROGRESS_THRESHOLD = 0.35;
const DISMISS_VELOCITY_THRESHOLD = 850;

/** How small the card gets once it has been dragged a full dismiss distance. */
export const DEFAULT_DRAG_SCALE_FLOOR = 0.86;
/**
 * Dragging back up past the open position is allowed but resisted: the card is
 * already at its origin, so unresisted upward travel would let the user pull it
 * off the top of the screen with nothing to return to.
 */
const DRAG_UPWARD_RESISTANCE = 0.35;

/**
 * How much longer a committing release runs than the flight it joins.
 *
 * The session's duration is sized for the automatic flight — card rect to full
 * screen and back. A committing RELEASE has further to go than that: the card
 * starts wherever the finger left it, so the drag's residual (~500pt in
 * testing) rides on top of the flight's own path. Driving the longer journey
 * on the shorter clock just makes it proportionally faster, which is what the
 * kick at the hand-off was.
 *
 * Measured over three dismisses, stretching the clock by this factor took the
 * hand-off from 1433pt/s to 672pt/s and the peak from -2211pt/s to -1666pt/s,
 * with the visible motion landing in ~300ms rather than a violent ~180ms.
 */
const COMMIT_RELEASE_CLOCK_STRETCH = 1.4;

/**
 * Vertical offset of the free-body drag. Downward travel is one-to-one with the
 * finger; upward travel is rubber-banded.
 */
export function dragOffsetY(translationY: number) {
  "worklet";
  if (!Number.isFinite(translationY)) return 0;
  return translationY >= 0
    ? translationY
    : translationY * DRAG_UPWARD_RESISTANCE;
}

/** Lateral travel is unresisted: the card is free to move anywhere sideways. */
export function dragOffsetX(translationX: number) {
  "worklet";
  return Number.isFinite(translationX) ? translationX : 0;
}

/**
 * Scale follows distance travelled in ANY direction, so moving the card
 * sideways shrinks it exactly as much as moving it down by the same amount.
 * Anchoring it to the vertical channel alone would leave a card dragged across
 * the screen at full size, which reads as a stuck view rather than a held one.
 */
export function dragScaleFor(
  offsetX: number,
  offsetY: number,
  distance: number,
  floor: number
) {
  "worklet";
  if (!Number.isFinite(distance) || distance <= 0) return 1;
  const resolvedFloor = Number.isFinite(floor)
    ? Math.min(1, Math.max(0.1, floor))
    : DEFAULT_DRAG_SCALE_FLOOR;
  const x = Number.isFinite(offsetX) ? offsetX : 0;
  const y = Number.isFinite(offsetY) ? offsetY : 0;
  const travelled = unitProgress(Math.hypot(x, y) / distance);
  return 1 - (1 - resolvedFloor) * travelled;
}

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

/**
 * Commit release: one clock, one spring, one shape.
 *
 * A committing release is the one case where the card's two channels FIGHT.
 * The scene composes `dragY + target.y * cardProgress`, and on a commit the
 * drag unwinds upward (~500pt) while the flight pulls downward (~175pt); what
 * you see is the small residual of two much larger opposing motions. Running
 * them as independent springs — worse, on two different clocks, through the
 * `progress * (1 - dragHold)` product — meant every timing mismatch between
 * them landed straight in the visible motion. Measured: the card swung from
 * +161pt/s (following the finger) to -1354pt/s in a single frame, peaking at
 * -2211pt/s, with the drag channel alone hitting -4140pt/s.
 *
 * So the commit drives ONE normalized clock and derives every channel from it
 * (see the settle reaction in the provider). The channels can no longer
 * disagree, because there is only one thing moving.
 *
 * A CANCEL deliberately keeps the old path: `cardProgress` stays ~0 with
 * nothing to fly to, so the motion is the single `dragY` spring and is already
 * smooth by construction.
 */
export function settleCoupledDismissCommit(
  settleU: SharedValue<number>,
  settleActive: SharedValue<number>,
  settleFromX: SharedValue<number>,
  settleFromY: SharedValue<number>,
  settleFromScale: SharedValue<number>,
  settleFromProgress: SharedValue<number>,
  dragX: SharedValue<number>,
  dragY: SharedValue<number>,
  dragScale: SharedValue<number>,
  dragHold: SharedValue<number>,
  gestureProgress: SharedValue<number>,
  progress: SharedValue<number>,
  interactiveReady: SharedValue<number>,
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
  cancelAnimation(dragX);
  cancelAnimation(dragY);
  cancelAnimation(dragScale);
  cancelAnimation(dragHold);
  cancelAnimation(settleU);
  // Freeze the release pose; the reaction interpolates every channel out of it.
  settleFromX.value = dragX.value;
  settleFromY.value = dragY.value;
  settleFromScale.value = dragScale.value;
  settleFromProgress.value = current;
  progress.value = current;
  settleU.value = 0;
  settleActive.value = 1;
  const settleDuration = Math.max(
    120,
    Math.round(
      (Number.isFinite(duration) ? Math.max(0, duration) : 0) *
        COMMIT_RELEASE_CLOCK_STRETCH
    )
  );
  settleU.value = withSpring(
    1,
    {
      duration: settleDuration,
      dampingRatio: 1,
      overshootClamping: true,
      // Normalized progress units per second, the same space `u` lives in, so
      // the release still inherits the finger rather than kinking at hand-off.
      velocity: Number.isFinite(velocity) ? velocity : 0,
      reduceMotion,
    },
    (finished) => {
      "worklet";
      settleActive.value = 0;
      if (!finished) return;
      // Land every channel exactly. A spring settles to a threshold, not to
      // its target, so without this the card can rest a fraction off its row
      // and `progress` a hair under 1.
      dragX.value = 0;
      dragY.value = 0;
      dragScale.value = 1;
      dragHold.value = 0;
      progress.value = 1;
      runOnJS(onComplete)(true);
    }
  );
}

/**
 * Returns the free-body drag to rest, and releases the card back into the
 * shared-element flight by unwinding `dragHold`.
 *
 * Every channel uses one spring shape and one duration, which is what makes the
 * composite land correctly: on a commit the card is simultaneously travelling
 * from where the finger left it to the source rect (`dragHold` unwinding lets
 * `cardProgress` rise) and shedding its own translation and scale. Give the
 * channels different clocks and the card arrives at the source rect while still
 * carrying part of the drag, then slides the remainder off — the exact
 * end-of-flight artefact the rest of this module exists to avoid.
 */
export function settleDragTransform(
  dragX: SharedValue<number>,
  dragY: SharedValue<number>,
  dragScale: SharedValue<number>,
  dragHold: SharedValue<number>,
  velocityX: number,
  velocityY: number,
  duration: number,
  reduceMotion: ReduceMotion
) {
  "worklet";
  const settleDuration = Math.max(
    120,
    Math.round(Number.isFinite(duration) ? Math.max(0, duration) : 0)
  );
  const spring = (velocity: number) =>
    ({
      duration: settleDuration,
      dampingRatio: 1,
      overshootClamping: true,
      velocity: Number.isFinite(velocity) ? velocity : 0,
      reduceMotion,
    } as const);
  cancelAnimation(dragX);
  cancelAnimation(dragY);
  cancelAnimation(dragScale);
  cancelAnimation(dragHold);
  dragX.value = withSpring(0, spring(velocityX));
  dragY.value = withSpring(0, spring(velocityY));
  dragScale.value = withSpring(1, spring(0));
  dragHold.value = withSpring(0, spring(0));
}

/** Puts the card back under the flight with no animation, for teardown. */
export function resetDragTransform(
  dragX: SharedValue<number>,
  dragY: SharedValue<number>,
  dragScale: SharedValue<number>,
  dragHold: SharedValue<number>
) {
  "worklet";
  cancelAnimation(dragX);
  cancelAnimation(dragY);
  cancelAnimation(dragScale);
  cancelAnimation(dragHold);
  dragX.value = 0;
  dragY.value = 0;
  dragScale.value = 1;
  dragHold.value = 0;
}

export function shouldCommitDismiss(progress: number, velocityY: number) {
  "worklet";
  return (
    unitProgress(progress) > DISMISS_PROGRESS_THRESHOLD ||
    (Number.isFinite(velocityY) && velocityY > DISMISS_VELOCITY_THRESHOLD)
  );
}
