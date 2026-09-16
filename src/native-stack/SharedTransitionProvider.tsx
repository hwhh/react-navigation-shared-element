import {
  SharedElement as PrimitiveSharedElement,
  type SharedElementNode,
} from "@hwhh/react-native-shared-element";
import {
  ReanimatedSharedElementTransition,
  SharedElementProgressHub,
} from "@hwhh/react-native-shared-element/reanimated";
import * as React from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  ReduceMotion,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnUI } from "react-native-worklets";

import {
  consumeReturnCapsule,
  createInterruptedReturnCapsule,
  createRetainedCloseSession,
  createReturnCapsule,
  findReturnCapsule,
  normalizeRetainedDepth,
  retainReturnCapsule,
  returnCapsuleMatches,
  withReturnCaptureReady,
  type ReturnCapsule,
} from "./capsule";
import {
  CoordinatorContext,
  CoordinatorRegistrationContext,
  type CoordinatorContextValue,
  type CoordinatorRegistrationContextValue,
  type SceneTravelTarget,
  type SharedTransitionDismissRegistration,
} from "./context";
import {
  activatePrearmedDismissProgress,
  anchorInteractiveDismissProgress,
  DEFAULT_DRAG_SCALE_FLOOR,
  dismissProgress,
  dismissProgressFromBaseline,
  dragOffsetX,
  dragOffsetY,
  dragScaleFor,
  resetDragTransform,
  settleCoupledDismissCommit,
  settleDragTransform,
  settleInteractiveDismissProgress,
  shouldCommitDismiss,
} from "./dismissGesture";
import { IdleCallbackQueue } from "./idleQueue";
import { createProgressAnimation, motionDurationUpperBound } from "./motion";
import { immediateNavigationCallback, NavigationGate } from "./navigationGate";
import {
  exactNode,
  sameNode,
  SharedElementRegistry,
  type RegistrationOwner,
  type RouteSnapshot,
} from "./registry";
import {
  isTransitionElementCaptureActive,
  selectTransitionElementsForRender,
} from "./renderSelection";
import {
  canAbortOpenSession,
  canClearCompletedSession,
  canInterruptOpenSession,
  captureInactivityMilestone,
  createSharedTransitionSession,
  initialSharedTransitionState,
  normalizeTransitionElements,
  sharedTransitionReducer,
  shouldDispatchNavigation,
  type SessionElement,
  type SharedTransitionLifecycle,
  type SharedTransitionSession,
} from "./stateMachine";
import type {
  ResolvedSharedTransitionElement,
  SharedElementEndpoint,
  SharedTransitionDirection,
  SharedTransitionFailure,
  SharedTransitionInteraction,
  SharedTransitionMotion,
  SharedTransitionPhase,
  SharedTransitionRequest,
} from "./types";

const MAX_NATIVE_ID = 2_147_483_647;
const DEFAULT_PHASE_TIMEOUT = 2_000;
const DEFAULT_CLOSE_DESTINATION_GRACE = 180;
const DEFAULT_RESTORATION_TIMEOUT = 750;
const ANIMATION_DEADLINE_SLACK = 500;
/**
 * `interacting` is host-driven: a public `settleInteractive` caller (or a
 * custom gesture built on `begin`/`canBeginInteractive`) owns ending it, and
 * the package-owned pan's `onFinalize` always settles on its own (see the
 * dismiss gesture below). Neither guarantees a call ever arrives — a host
 * gesture handler can be torn down, throw, or simply never release. This
 * budget is generous on purpose: it exists only to eventually unwedge a
 * session nothing will ever settle, not to bound normal interaction time.
 */
const DEFAULT_INTERACTIVE_TIMEOUT = 30_000;
const DEFAULT_OPEN_DURATION = 440;
const DEFAULT_CLOSE_DURATION = 360;
/** Travel before a touch is read as a grab rather than a tap. */
/**
 * Single-clock fan-out group per plane-set. The id must be STABLE for a
 * mounted plane's whole lifetime (open -> retained -> close -> conversion):
 * changing hubId remounts the native view, which would destroy its retained
 * capture. The first element transitionId of the set is preserved by
 * createReturnCapsule and the retained close, so it is exactly that stable
 * identity. Backdrops run a different clock and stay on per-plane progress.
 */
function hubKeyForElements(
  elements: readonly SessionElement[]
): string | undefined {
  const first = elements.find((element) => element.kind === "element");
  return first ? `rnav-hub:${first.transitionId}` : undefined;
}

/** Fraction of an opening flight over which the source residual is retired. */
const BACKDROP_LEAD = 0.45;

const GRAB_SLOP = 6;
/**
 * How much more vertical than lateral a grab must be. Only the START of a drag
 * is direction-biased, so scroll views and horizontal pagers keep their touches;
 * once the card is held it moves freely in both axes.
 */
const GRAB_DOWNWARD_BIAS = 1.15;
/** Travel before a touch has a direction worth judging at all. */
const LATERAL_RELEASE_SLOP = 8;
/**
 * Scroll offset still counted as "at the top". A hair of inertial drift is not
 * the user having scrolled away, and half a pixel was strict enough to make a
 * settled screen refuse to be grabbed at all.
 */
const SCROLL_TOP_TOLERANCE = 4;

type ReducedMotionMode = "system" | "always" | "never";

export type SharedTransitionProviderProps = React.PropsWithChildren<{
  phaseTimeoutMs?: number;
  /**
   * Flight length for a request that does not carry its own `duration`. The
   * clock is monotonic, so these are the durations the user actually sees.
   * Default 440 (open) / 360 (close).
   */
  openDurationMs?: number;
  closeDurationMs?: number;
  /**
   * How small a held card gets once it has been dragged a full dismiss
   * distance in any direction. `1` disables the shrink and leaves a pure
   * translation. Default 0.86.
   */
  dismissDragScaleFloor?: number;
  /**
   * Time allowed for a close destination to remount after navigation. Missing
   * virtualized targets then degrade to an in-place fade-out.
   */
  closeDestinationGraceMs?: number;
  restorationTimeoutMs?: number;
  /**
   * Watchdog for the `interacting` phase, which is otherwise host-driven
   * (`settleInteractive`) and has no other deadline. Force-cancels a session
   * whose gesture never settles. Defaults to 30s — generous by design, since
   * it only guards against a host bug or crash, never normal interaction.
   */
  interactiveTimeoutMs?: number;
  /** One clock policy for every route and element. Defaults to `timing`. */
  motion?: SharedTransitionMotion;
  /** Stable color revealed outside the expanding surface. */
  backgroundColor?: string;
  /**
   * Maximum dormant return captures kept for nested closes. Defaults to 2 and
   * is capped at 8 because each retained element owns native bitmap memory.
   */
  maxRetainedDepth?: number;
  reducedMotion?: ReducedMotionMode;
  /** Interactive content rendered above the automatic-session input shield. */
  inputShieldOverlay?: React.ReactNode;
  onFailure?: (failure: SharedTransitionFailure) => void;
  /**
   * Reports where one session's time went, once, when it clears. Costs nothing
   * when unset: no timestamps are taken and no objects are built.
   *
   * A stall before motion and a phase timeout look identical on a device — both
   * present as dead time followed by the screen simply being there — so measure
   * before attributing a slow transition to the clock.
   */
  onTiming?: (timing: SharedTransitionTiming) => void;
}>;

export type SharedTransitionTimingPhase = Readonly<{
  phase: SharedTransitionPhase;
  ms: number;
}>;

export type SharedTransitionTiming = Readonly<{
  sessionId: number;
  direction: SharedTransitionDirection;
  interaction: SharedTransitionInteraction;
  /** A retained close whose END was already parked starts motion immediately. */
  prearmed: boolean;
  /** `begin()` to the session clearing. */
  totalMs: number;
  /**
   * `begin()` to the navigation dispatch: source captures plus the source
   * whole-window residual. Null for a close, which navigates last.
   */
  sourceMs: number | null;
  /**
   * Navigation dispatch to `ready`: the destination screen's first render and
   * its endpoint captures. On an open this is usually the largest term and
   * none of it is visible.
   */
  destinationMs: number | null;
  /** `ready` to the end of motion — the only interval the user sees moving. */
  flightMs: number | null;
  /** End of motion to `clear`, during which the input shield is still up. */
  tailMs: number | null;
  /** Dwell time per phase, in the order the phases were entered. */
  phases: readonly SharedTransitionTimingPhase[];
  /** Set when the session failed; a timeout here explains an apparent snap. */
  failure: SharedTransitionFailure | null;
  degraded: boolean;
}>;

type TimingRecord = {
  sessionId: number;
  direction: SharedTransitionDirection;
  interaction: SharedTransitionInteraction;
  prearmed: boolean;
  startedAt: number;
  phaseEnteredAt: number;
  phase: SharedTransitionPhase | null;
  phases: SharedTransitionTimingPhase[];
  navigatedAt: number | null;
  readyAt: number | null;
  motionEndedAt: number | null;
};

type SessionCallbacks = {
  sessionId: number;
  navigation: NavigationGate;
  failureReported: boolean;
};

type BeginOptions = {
  /**
   * Keep the pan's terminal guard. Public interactive callers are not inside
   * the package-owned pan and must not inherit its last release.
   */
  preserveGestureSettlement?: boolean;
  /**
   * Accept an interactive close whose retained END is not parked yet, rearming
   * it on demand instead of refusing the request.
   */
  allowLateRearm?: boolean;
  /** The provider-owned input shield will replay this removal after abort. */
  bypassRemoval?: boolean;
};

type PendingInteractiveSettlement = {
  commit: boolean;
  velocity: number;
  sessionId: number | null;
  uiStarted: boolean;
  startReceived: boolean;
  completed: boolean;
};

type PendingOpenAbort = {
  sessionId: number;
  navigationDispatched: boolean;
  navigationFailed: boolean;
  bypassRemoval: boolean;
};

/** The active opening that this matching close request can cancel. */
function abortableOpenForRequest(
  session: SharedTransitionSession | null,
  request: Pick<
    SharedTransitionRequest,
    "direction" | "fromRoute" | "toRoute" | "elements" | "interaction"
  >
): SharedTransitionSession | null {
  if (
    !session ||
    request.direction !== "close" ||
    request.interaction === "interactive" ||
    !canAbortOpenSession(session) ||
    !returnCapsuleMatches(
      {
        fromRoute: session.fromRoute,
        toRoute: session.toRoute,
        elements: session.elements,
        captureReady: false,
      },
      request
    )
  ) {
    return null;
  }
  return session;
}

/**
 * The completed open in the settle window that this close request may take
 * over, or null. Motion-complete is what makes the hand-off sound: in
 * `restoring`/`complete` the session is inactive, so every native host has
 * already restored synchronously and retained its capture — reactivating them
 * for the close is the same sequence a post-idle retained close uses.
 */
function interruptibleOpenForRequest(
  session: SharedTransitionSession | null,
  request: Pick<
    SharedTransitionRequest,
    "direction" | "fromRoute" | "toRoute" | "elements"
  >
): SharedTransitionSession | null {
  if (
    !session ||
    request.direction !== "close" ||
    !canInterruptOpenSession(session) ||
    !returnCapsuleMatches(
      {
        fromRoute: session.fromRoute,
        toRoute: session.toRoute,
        elements: session.elements,
        captureReady: false,
      },
      request
    )
  ) {
    return null;
  }
  return session;
}

/**
 * Parks the shared clock at the converted close's baseline. Scheduled before
 * the `interrupt-open` dispatch, so FIFO ordering guarantees it runs before
 * any later activation or motion start for the close. While the open's planes
 * are inactive (they are, in `restoring`/`complete`) the park is invisible.
 */
function parkProgressForConversion(
  progress: SharedValue<number>,
  interactiveReady: SharedValue<number>,
  gestureSettled: SharedValue<number>,
  respectSettle: number
) {
  "worklet";
  if (respectSettle === 1 && gestureSettled.value !== 0) {
    // The finger already released and its terminal settle owns the clock; its
    // commit/cancel targets are already correct under close semantics
    // (commit -> 1, cancel -> 0, seeded from gestureProgress). Cancelling it
    // here would strand the session in `animating` until the watchdog.
    return;
  }
  cancelAnimation(progress);
  interactiveReady.value = 0;
  progress.value = 0;
}

function parkProgressForOpenAbort(
  progress: SharedValue<number>,
  interactiveReady: SharedValue<number>
) {
  "worklet";
  cancelAnimation(progress);
  interactiveReady.value = 0;
  progress.value = 0;
}

function resetProgressForIdle(
  progress: SharedValue<number>,
  interactiveReady: SharedValue<number>,
  sessionId: number,
  acknowledge: (sessionId: number) => void
) {
  "worklet";
  cancelAnimation(progress);
  interactiveReady.value = 0;
  progress.value = 0;
  // The coordinator stays locked until JS receives this acknowledgement, so
  // no later begin can race this reset or have its prearmed activation erased.
  runOnJS(acknowledge)(sessionId);
}

/** Steady when two consecutive UI frames arrive within a vsync and a half. */
const STEADY_FRAME_GAP_MS = 25;
/** Never hold a flight back longer than this while waiting for cadence. */
const MAX_CADENCE_WAIT_MS = 250;

function waitForSteadyFrameCadence(onReady: () => void) {
  "worklet";
  // The UI runtime always provides requestAnimationFrame. Without a frame
  // scheduler (tests, web) there is no cadence to observe — tick immediately
  // on a synthetic clock, which collapses the gate to a synchronous start.
  let syntheticClock = 0;
  const frame =
    globalThis.requestAnimationFrame ??
    ((callback: (timestamp: number) => void) => {
      syntheticClock += 16;
      callback(syntheticClock);
    });
  let firstTimestamp = -1;
  let lastTimestamp = -1;
  const tick = (timestamp: number) => {
    if (firstTimestamp < 0) firstTimestamp = timestamp;
    const steady =
      lastTimestamp >= 0 && timestamp - lastTimestamp <= STEADY_FRAME_GAP_MS;
    const capped = timestamp - firstTimestamp >= MAX_CADENCE_WAIT_MS;
    if (steady || capped) {
      runOnJS(onReady)();
      return;
    }
    lastTimestamp = timestamp;
    frame(tick);
  };
  frame(tick);
}

function TransitionOverlay({
  blocking,
  children,
  inputShieldOverlay,
}: React.PropsWithChildren<{
  blocking: boolean;
  inputShieldOverlay?: React.ReactNode;
}>) {
  const content = (
    <View
      collapsable={false}
      pointerEvents={blocking ? "auto" : "none"}
      style={[styles.overlay]}
    >
      {children}
      {blocking ? inputShieldOverlay : null}
    </View>
  );

  // Keep transition primitives in their mounted Fabric surface. Reparenting
  // the native subtree into a separate window disables its direct-event
  // targets, so capture lifecycle events never reach JS.
  return content;
}

/**
 * Carries the free-body drag for the card planes only.
 *
 * The scene backdrop is deliberately NOT inside this: it is the plane that
 * dissolves the source scene in behind the card, so translating it with the
 * finger would drag the revealed list around too and expose the bare provider
 * background at the trailing edge. Splitting the overlay in two is what makes a
 * held card read as an object lifted off the screen rather than the whole
 * window sliding.
 */
function DraggableTransitionPlanes({
  dragX,
  dragY,
  dragScale,
  children,
}: React.PropsWithChildren<{
  dragX: SharedValue<number>;
  dragY: SharedValue<number>;
  dragScale: SharedValue<number>;
}>) {
  const dragStyle = useAnimatedStyle(() => {
    "worklet";
    return {
      transform: [
        { translateX: dragX.value },
        { translateY: dragY.value },
        { scale: dragScale.value },
      ],
    };
  });
  return (
    <Animated.View
      collapsable={false}
      pointerEvents="none"
      style={[styles.overlay, dragStyle]}
    >
      {children}
    </Animated.View>
  );
}

function positiveDeadline(value: number | undefined, fallback: number) {
  return Number.isFinite(value) && value != null && value >= 0
    ? value
    : fallback;
}

function transitionDuration(
  request: SharedTransitionRequest,
  elements: readonly ResolvedSharedTransitionElement[],
  defaults: { open: number; close: number }
) {
  if (elements.length === 0) return 0;
  const fallback =
    request.direction === "open" ? defaults.open : defaults.close;
  if (request.duration == null) return fallback;
  if (!Number.isFinite(request.duration) || request.duration < 0) {
    throw new Error(
      "Shared transition duration must be a finite non-negative number"
    );
  }
  return Math.min(request.duration, 10_000);
}

function endpointsFor(
  elements: readonly ResolvedSharedTransitionElement[],
  route: RouteSnapshot | null,
  side: "source" | "destination"
) {
  const endpoints = new Map<string, SharedElementEndpoint | null>();
  for (const config of elements) {
    const elementId = side === "source" ? config.fromId : config.toId;
    const node = route?.elements.get(elementId) ?? null;
    endpoints.set(
      config.id,
      node && route ? { node, ancestor: route.ancestor } : null
    );
  }
  return endpoints;
}

function retainedDestinationStatus(
  capsule: ReturnCapsule,
  route: RouteSnapshot | null
): "current" | "missing" | "replaced" {
  if (!route) return "missing";
  let missing = false;
  for (const element of capsule.elements) {
    if (element.kind === "backdrop") continue;
    const currentNode = route.elements.get(element.config.toId);
    if (!currentNode || !element.end) {
      missing = true;
      continue;
    }
    if (
      !sameNode(currentNode, element.end.node) ||
      !sameNode(route.ancestor, element.end.ancestor)
    ) {
      return "replaced";
    }
  }
  return missing ? "missing" : "current";
}

function useSystemReducedMotion(mode: ReducedMotionMode) {
  const initialSystemValue = useReducedMotion();
  const [systemValue, setSystemValue] = React.useState(initialSystemValue);

  React.useEffect(() => {
    if (mode !== "system") return;
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (mounted) setSystemValue(enabled);
      })
      .catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      setSystemValue
    );
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, [mode]);

  return mode === "always" || (mode === "system" && systemValue);
}

function reanimatedReduceMotion(mode: ReducedMotionMode) {
  return mode === "always"
    ? ReduceMotion.Always
    : mode === "never"
    ? ReduceMotion.Never
    : ReduceMotion.System;
}

function timeoutFailure(
  session: Pick<SharedTransitionSession, "id" | "navigation" | "phase">
): SharedTransitionFailure {
  const { id: sessionId, navigation, phase } = session;
  if (
    phase === "capturing-source" ||
    phase === "source-ready" ||
    (phase === "capturing-backdrop" && navigation === "pending")
  ) {
    return {
      code: "source-timeout",
      message: "Timed out while capturing shared transition sources",
      sessionId,
    };
  }
  if (phase === "animating") {
    return {
      code: "animation-timeout",
      message: "Timed out while animating shared elements",
      sessionId,
    };
  }
  if (phase === "committing-navigation") {
    return {
      code: "navigation-error",
      message: "Timed out while committing shared transition navigation",
      sessionId,
    };
  }
  return {
    code: "destination-timeout",
    message: "Timed out while waiting for shared transition destinations",
    sessionId,
  };
}

export function SharedTransitionProvider({
  children,
  phaseTimeoutMs,
  openDurationMs,
  closeDurationMs,
  dismissDragScaleFloor,
  closeDestinationGraceMs,
  restorationTimeoutMs,
  interactiveTimeoutMs,
  motion = "timing",
  backgroundColor = "transparent",
  maxRetainedDepth,
  reducedMotion = "system",
  inputShieldOverlay,
  onFailure,
  onTiming,
}: SharedTransitionProviderProps) {
  const durationDefaults = React.useMemo(
    () => ({
      open: positiveDeadline(openDurationMs, DEFAULT_OPEN_DURATION),
      close: positiveDeadline(closeDurationMs, DEFAULT_CLOSE_DURATION),
    }),
    [closeDurationMs, openDurationMs]
  );
  const [state, dispatch] = React.useReducer(
    sharedTransitionReducer,
    initialSharedTransitionState
  );
  const [prearmState, prearmDispatch] = React.useReducer(
    sharedTransitionReducer,
    initialSharedTransitionState
  );
  const retainedDepth = normalizeRetainedDepth(maxRetainedDepth);
  const retainedDepthRef = React.useRef(retainedDepth);
  retainedDepthRef.current = retainedDepth;
  const [capsules, setCapsules] = React.useState<readonly ReturnCapsule[]>([]);
  const [idleBoundary, setIdleBoundary] = React.useState<
    "busy" | "published" | "settled"
  >("settled");
  React.useEffect(() => {
    setCapsules((current) =>
      current.length > retainedDepth ? current.slice(-retainedDepth) : current
    );
  }, [retainedDepth]);
  const [dismissRegistration, setDismissRegistration] = React.useState<{
    owner: RegistrationOwner;
    value: SharedTransitionDismissRegistration;
  } | null>(null);
  const dismissRegistrationRef = React.useRef(dismissRegistration);
  dismissRegistrationRef.current = dismissRegistration;
  const [registryVersion, bumpRegistryVersion] = React.useReducer(
    (version) => version + 1,
    0
  );
  const registry = React.useRef<SharedElementRegistry | null>(null);
  if (!registry.current) {
    registry.current = new SharedElementRegistry(bumpRegistryVersion);
  }
  const session = state.session;
  const prearmSession = prearmState.session;
  const sessionCaptureInactivityKey = captureInactivityMilestone(session);
  const prearmCaptureInactivityKey = captureInactivityMilestone(prearmSession);
  const prearmSessionRef = React.useRef(prearmSession);
  prearmSessionRef.current = prearmSession;
  const sessionRef = React.useRef(session);
  sessionRef.current = session;
  const callbacks = React.useRef<SessionCallbacks | null>(null);
  const locked = React.useRef(false);
  const pendingIdleProgressReset = React.useRef<{
    sessionId: number;
    force: boolean;
  } | null>(null);
  const nextSessionId = React.useRef(1);
  const nextTransitionId = React.useRef(1);
  const motionStarted = React.useRef<number | null>(null);
  /** Session id whose on-demand rearm was started by the package-owned pan. */
  const lateRearmOwnedByPan = React.useRef<number | null>(null);
  const deferredMotionFrame = React.useRef<{
    sessionId: number;
    cancel: () => void;
  } | null>(null);
  const returningCapsule = React.useRef<ReturnCapsule | null>(null);
  const prearmingCapsule = React.useRef<ReturnCapsule | null>(null);
  const captureInvalidationGeneration = React.useRef(0);
  const prearmInvalidationGeneration = React.useRef(0);
  const pendingPrearmRequest = React.useRef<{
    request: SharedTransitionRequest;
    options: BeginOptions;
  } | null>(null);
  const pendingInteractiveSettlement =
    React.useRef<PendingInteractiveSettlement | null>(null);
  const pendingOpenAbort = React.useRef<PendingOpenAbort | null>(null);
  const pendingRemovalBypass = React.useRef<string | null>(null);
  const rootAncestor = React.useRef<SharedElementNode | null>(null);
  const rootSnapshot = React.useRef<SharedElementNode | null>(null);
  const [idleCallbacks] = React.useState(() => new IdleCallbackQueue());
  const progress = useSharedValue(0);
  const dormantProgress = useSharedValue(1);
  const gestureProgress = useSharedValue(0);
  const gestureTranslationY = useSharedValue(0);
  const gestureTranslationX = useSharedValue(0);
  const gestureBaselineTranslationY = useSharedValue(0);
  // Free-body drag. These move the card as an object under the finger and are
  // deliberately independent of `progress`, which interpolates the card's
  // geometry along the source/destination path -- a trajectory that does not
  // pass under the finger.
  const dragX = useSharedValue(0);
  const dragY = useSharedValue(0);
  const dragScale = useSharedValue(1);
  /**
   * 1 while the finger owns the card, unwinding to 0 as the release settles.
   * `cardProgress` is scaled by its complement, so holding the card out of the
   * flight and handing it back are the same continuous quantity -- there is no
   * frame where the card jumps from "held" to "at drag progress".
   */
  const dragHold = useSharedValue(0);
  /**
   * The committing release's single clock, 0 at the moment the finger lifts
   * and 1 once the card has landed. Every drag channel is derived from it (see
   * the settle reaction below) so they cannot disagree — the card's visible
   * motion is the small residual of two large opposing channels, and giving
   * them independent springs put every timing mismatch straight into the
   * thumb. `settleActive` is the ownership flag: while it is 1 the reaction
   * owns the drag channels and `progress`, and anything that takes the card
   * back (a re-grab, teardown) must clear it.
   */
  const settleU = useSharedValue(0);
  const settleActive = useSharedValue(0);
  const settleFromX = useSharedValue(0);
  const settleFromY = useSharedValue(0);
  const settleFromScale = useSharedValue(1);
  const settleFromProgress = useSharedValue(0);
  /**
   * Where the closing scene lands, and the canvas it travels across. The
   * target is measured once per open (the retained close capture's START
   * endpoint, in overlay coordinates) and published in begin()'s close
   * branch; `ready: 0` keeps the plain dissolve close.
   *
   * That measurement is an open-time snapshot: native never re-measures the
   * plane's START item during a retained reactivation (confirmed against the
   * Fabric primitive — `prepareRetainedReactivation` refreshes only END;
   * "START is the pinned visual origin and is never refreshed"), so nothing
   * updates it mid-flight. A list scroll or a rotation/resize while sitting
   * on the detail screen can invalidate the retained rect before the close
   * even begins. The root layout tracker below degrades a stale target back
   * to `ready: 0` (the classic dissolve) on any provider-root size change,
   * which is the only invalidation signal available without a re-measure.
   */
  const sceneTravelTarget = useSharedValue<SceneTravelTarget>({
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    radius: 0,
    ready: 0,
  });
  /** Last committed provider-root layout size; null until the first onLayout. */
  const lastSceneLayoutSize = React.useRef<{
    width: number;
    height: number;
  } | null>(null);
  const sceneWidth = useSharedValue(0);
  const sceneHeight = useSharedValue(0);
  /**
   * The clock a retained plane-set's hub holds while no session owns it.
   * Retained planes park at END (nodePosition 1); driving their hub from a
   * constant — instead of unmounting it — means the idle progress reset
   * (which parks the SESSION clock at 0) can never race the hub teardown
   * and snap dormant planes back to their START rasters.
   */
  const parkedProgress = useSharedValue(1);
  /**
   * Terminal clocks for a session whose motion is over. Once the flight has
   * landed, planes must be pinned to the endpoint they came to rest on
   * instead of tracking the live clock — that clock gets parked at 0 for the
   * next session, and 0 means "render START" to every plane still joined,
   * which painted the SOURCE capture over a settled screen for a frame.
   */
  const settledOpenProgress = useSharedValue(1);
  const settledCloseProgress = useSharedValue(0);
  const surfaceStartRects = React.useRef(
    new Map<
      number,
      { x: number; y: number; width: number; height: number; radius: number }
    >()
  );
  const dragScaleFloorValue = useSharedValue(
    Number.isFinite(dismissDragScaleFloor) && dismissDragScaleFloor != null
      ? dismissDragScaleFloor
      : DEFAULT_DRAG_SCALE_FLOOR
  );
  const interactiveReady = useSharedValue(0);
  const gestureStartX = useSharedValue(0);
  const gestureStartY = useSharedValue(0);
  const gestureSettled = useSharedValue(0);
  const gestureActivated = useSharedValue(0);
  /**
   * How far the finger had already travelled when the pan activated.
   *
   * Activation measures from the TOUCH-DOWN point (`touch.absoluteY -
   * gestureStartY`) and hands the card that offset, so the grab is
   * finger-synchronous. UIKit then resets a recognizer's translation as it
   * enters Began — which, for a manual-activation pan, is the moment we
   * activate — so `event.translationY` in onUpdate measures from the
   * ACTIVATION point instead. Feeding that straight back drops the activation
   * slop on the first update and jerks the card backwards by it before the
   * drag resumes: a visible bounce at the start of every dismiss. Re-adding
   * the origin keeps one continuous coordinate space across the hand-off.
   */
  const gestureOriginX = useSharedValue(0);
  const gestureOriginY = useSharedValue(0);
  /**
   * 0 = no dismissible registration: fail the touch immediately so scrolling
   * pays nothing. 1 = ready: a qualifying touch grabs the card. 2 = registered
   * but still settling (the opening flight has not retained its return point
   * yet): keep the touch PENDING instead of failing it, so a drag the user is
   * already holding activates the moment readiness lands rather than dying.
   */
  const gestureAvailable = useSharedValue(0);
  /**
   * Whether anything in the coordinator could still turn `gestureAvailable`
   * from 2 into 1 (a session, a prearm, or the accept lock in flight). If a
   * touch is already down when availability REGRESSES 1 -> 2 (the request
   * that was ready stops being ready before the touch grabbed it), a clearly
   * downward drag would otherwise match neither the grab branch (2 is not 1)
   * nor the release branch (downward is not a release direction) and sit
   * pending for the rest of the touch, swallowing it from the scroll view
   * underneath with nothing ever arriving to resolve it. This distinguishes
   * that dead end from ordinary settling, where staying pending is correct.
   */
  const gestureSettling = useSharedValue(0);
  const gestureCaptureReady = useSharedValue(0);
  /** 0 = downward intent only (default), 1 = lateral intent may grab too. */
  const gestureActivationAxis = useSharedValue(0);
  const gestureDistance = useSharedValue(1);
  const gestureSettleDuration = useSharedValue(520);
  const gestureSettleReduceMotion = useSharedValue(
    reanimatedReduceMotion(reducedMotion)
  );
  const gestureCommitIntent = useSharedValue(-1);
  const gestureReleaseVelocity = useSharedValue(0);
  const reverseProgress = useDerivedValue(() => {
    "worklet";
    return 1 - progress.value;
  });
  /**
   * The backdrop's clock, run ahead of the flight so the source residual is
   * retired early instead of blending across the whole transition. A linear
   * backdrop leaves both screens near 50% for the middle of the flight, and
   * two full layouts superimposed reads as ghosting — most visibly as the
   * source's and destination's card shadows pulsing through each other.
   */
  const backdropLeadProgress = useDerivedValue(() => {
    "worklet";
    const p = progress.value;
    return p <= 0 ? 0 : p >= BACKDROP_LEAD ? 1 : p / BACKDROP_LEAD;
  });
  /**
   * The flight clock for the card planes, as opposed to the scene backdrop.
   *
   * While a free drag is held, the backdrop keeps following `progress` -- so
   * the source scene dissolves in behind the card exactly as far as the drag
   * has travelled -- but the card itself must NOT interpolate toward the source
   * rect, or it pulls away from the finger toward wherever the list row happens
   * to be. `dragHold` is 1 for the whole drag and unwinds on release, so this
   * is 0 while held and rejoins `progress` continuously as the card is let go.
   */
  const cardProgress = useDerivedValue(() => {
    "worklet";
    return progress.value * (1 - dragHold.value);
  });
  useAnimatedReaction(
    () => (settleActive.value === 1 ? settleU.value : -1),
    (u) => {
      "worklet";
      if (u < 0) return;
      // Every channel is a plain function of u, so the composite can only be
      // as rough as the single spring driving it.
      const inv = 1 - u;
      dragX.value = settleFromX.value * inv;
      dragY.value = settleFromY.value * inv;
      dragScale.value = 1 + (settleFromScale.value - 1) * inv;
      // The flight LEADS the drag inside the shared clock. The channels oppose
      // each other, so what you see is their residual; let the drag unwind
      // linearly and it dominates the opening and the card kicks. Squaring the
      // hold brings cardProgress — and the flight with it — up at twice the
      // rate early, cancelling the drag's opening acceleration rather than
      // trailing it. Worth 14% off the peak at the stretched clock (and
      // nothing at all without it, which is why the two go together).
      dragHold.value = inv * inv;
      progress.value =
        settleFromProgress.value + (1 - settleFromProgress.value) * u;
    }
  );
  const reverseCardProgress = useDerivedValue(() => {
    "worklet";
    return 1 - cardProgress.value;
  });
  /**
   * Plane clock for a close whose scene travels as the card. Early in the
   * flight the window still frames the near-fullscreen scene, so the planes
   * HOLD at their detail rects — exactly over their live twins — and only
   * fly in the late phase, carrying the morph into the landed card instead
   * of scattering along their own straight-line paths mid-flight.
   */
  const reverseTravelPlaneProgress = useDerivedValue(() => {
    "worklet";
    const q = Math.max(0, Math.min(1, cardProgress.value));
    const late = q <= 0.4 ? 0 : (q - 0.4) / 0.6;
    return 1 - late;
  });
  const shouldReduceMotion = useSystemReducedMotion(reducedMotion);
  const onFailureRef = React.useRef(onFailure);
  onFailureRef.current = onFailure;

  const reportFailure = React.useCallback(
    (failure: SharedTransitionFailure) => {
      try {
        onFailureRef.current?.(failure);
      } catch {
        // Telemetry must never block fallback navigation or native restoration.
      }
    },
    []
  );

  const onTimingRef = React.useRef(onTiming);
  onTimingRef.current = onTiming;
  const timing = React.useRef<TimingRecord | null>(null);

  const beginTiming = React.useCallback((session: SharedTransitionSession) => {
    if (!onTimingRef.current) {
      timing.current = null;
      return;
    }
    const now = Date.now();
    timing.current = {
      sessionId: session.id,
      direction: session.direction,
      interaction: session.interaction,
      // `prearmed` is optional on a session but reported as a definite boolean:
      // a consumer bucketing by it should not have to treat absent and false as
      // different cases.
      prearmed: session.prearmed === true,
      startedAt: now,
      phaseEnteredAt: now,
      phase: null,
      phases: [],
      navigatedAt: null,
      readyAt: null,
      motionEndedAt: null,
    };
  }, []);

  const markTimingNavigation = React.useCallback((sessionId: number) => {
    const record = timing.current;
    // Opens only. An open dispatches navigation from `source-ready`, so the
    // dispatch genuinely splits its pre-roll in two. A retained close claims
    // navigation from `committing-navigation`, which `finish-motion` enters
    // AFTER the flight — stamping there would make `sourceMs` swallow the whole
    // animation and drive `destinationMs` negative.
    if (
      record?.sessionId === sessionId &&
      record.direction === "open" &&
      record.navigatedAt == null
    ) {
      record.navigatedAt = Date.now();
    }
  }, []);

  /** Closes the dwell interval of the phase being left. */
  const recordTimingPhase = React.useCallback(
    (sessionId: number, phase: SharedTransitionPhase) => {
      const record = timing.current;
      if (record?.sessionId !== sessionId || record.phase === phase) return;
      const now = Date.now();
      if (record.phase != null) {
        record.phases.push({
          phase: record.phase,
          ms: now - record.phaseEnteredAt,
        });
      }
      record.phase = phase;
      record.phaseEnteredAt = now;
      if (phase === "ready" && record.readyAt == null) record.readyAt = now;
      // `restoring` is the universal post-motion edge: a completed flight, a
      // cancelled drag and a failure all pass through it.
      if (
        record.motionEndedAt == null &&
        (phase === "restoring" || phase === "committing-navigation")
      ) {
        record.motionEndedAt = now;
      }
    },
    []
  );

  const emitTiming = React.useCallback((session: SharedTransitionSession) => {
    const record = timing.current;
    timing.current = null;
    const report = onTimingRef.current;
    if (!report || record?.sessionId !== session.id) return;
    const now = Date.now();
    if (record.phase != null) {
      record.phases.push({
        phase: record.phase,
        ms: now - record.phaseEnteredAt,
      });
    }
    const { navigatedAt, readyAt, motionEndedAt, startedAt } = record;
    const payload: SharedTransitionTiming = {
      sessionId: record.sessionId,
      direction: record.direction,
      interaction: record.interaction,
      prearmed: record.prearmed,
      totalMs: now - startedAt,
      sourceMs: navigatedAt == null ? null : navigatedAt - startedAt,
      destinationMs:
        navigatedAt == null || readyAt == null ? null : readyAt - navigatedAt,
      flightMs:
        readyAt == null || motionEndedAt == null
          ? null
          : motionEndedAt - readyAt,
      tailMs: motionEndedAt == null ? null : now - motionEndedAt,
      phases: record.phases,
      failure: session.failure,
      degraded: session.degraded,
    };
    // Hand the report to a later task. This runs on the line before the clear
    // that releases the input shield, so a consumer handler that logs,
    // serializes or ships the payload would extend the very tail it is
    // measuring — and the library cannot enforce that a handler is cheap.
    setTimeout(() => {
      try {
        report(payload);
      } catch {
        // Telemetry must never surface as an app error.
      }
    }, 0);
  }, []);

  const invokeImmediate = React.useCallback(
    (
      request: SharedTransitionRequest,
      failure: SharedTransitionFailure | null,
      preferFallback = false
    ) => {
      locked.current = true;
      try {
        if (failure) reportFailure(failure);
        immediateNavigationCallback(
          request,
          failure != null || preferFallback
        )();
      } catch (error) {
        reportFailure({
          code: "navigation-error",
          message:
            error instanceof Error
              ? error.message
              : "A navigation callback threw an unknown error",
        });
      } finally {
        locked.current = false;
        idleCallbacks.flush(() => !locked.current);
      }
    },
    [idleCallbacks, reportFailure]
  );

  const begin = React.useCallback(
    (request: SharedTransitionRequest, options: BeginOptions = {}) => {
      const {
        preserveGestureSettlement = false,
        allowLateRearm = false,
        bypassRemoval = false,
      } = options;
      if (prearmSessionRef.current) {
        // Idle capture maintenance is invisible and must never eat a valid
        // navigation tap or a live drag. Own and coalesce one request, then
        // replay it — with its original options, so a coalesced pan does not
        // lose its terminal guard — from the next committed idle boundary
        // after native has parked/restored.
        pendingPrearmRequest.current ??= { request, options };
        return true;
      }
      // A close that lands while a cleanly finished open is still settling
      // does not have to wait for teardown + prearm: the open's planes already
      // contain both endpoints, so it can be converted in place. Anything else
      // under the lock is refused exactly as before.
      const interrupted = locked.current
        ? interruptibleOpenForRequest(sessionRef.current, request)
        : null;
      const aborted =
        locked.current && !interrupted
          ? abortableOpenForRequest(sessionRef.current, request)
          : null;
      if (locked.current && !interrupted && !aborted) return false;

      let elements: readonly ResolvedSharedTransitionElement[];
      let duration: number;
      try {
        if (
          !request.fromRoute ||
          !request.toRoute ||
          request.fromRoute === request.toRoute ||
          (request.direction !== "open" && request.direction !== "close")
        ) {
          throw new Error(
            "Shared transitions require distinct source and destination routes"
          );
        }
        elements = normalizeTransitionElements(request.elements);
        duration = transitionDuration(request, elements, durationDefaults);
      } catch (error) {
        // `invokeImmediate` dispatches navigation and releases the lock; that
        // must not happen while the settling open still owns the session, so
        // an interrupted-window request degrades to the ordinary busy refusal
        // and the caller's idle retry.
        if (interrupted || aborted) return false;
        invokeImmediate(request, {
          code: "invalid-request",
          message:
            error instanceof Error
              ? error.message
              : "Invalid transition request",
        });
        return true;
      }

      if (aborted) {
        if (pendingOpenAbort.current?.sessionId === aborted.id) return true;
        callbacks.current = {
          sessionId: aborted.id,
          navigation: new NavigationGate(
            request.action,
            request.fallback ?? null
          ),
          failureReported: false,
        };
        pendingOpenAbort.current = {
          sessionId: aborted.id,
          navigationDispatched: false,
          navigationFailed: false,
          bypassRemoval,
        };
        const pendingFrame = deferredMotionFrame.current;
        deferredMotionFrame.current = null;
        pendingFrame?.cancel();
        motionStarted.current = null;
        pendingInteractiveSettlement.current = null;
        scheduleOnUI(parkProgressForOpenAbort, progress, interactiveReady);
        dispatch({
          type: "abort-open",
          sessionId: aborted.id,
          requestInteraction: request.interaction ?? "automatic",
        });
        return true;
      }

      if (shouldReduceMotion || duration === 0) {
        if (interrupted) return false;
        // No overlay will ever run, so let apps use their ordinary route and
        // navigator options instead of permanently marking the route as a
        // coordinated one. The app-owned fallback remains optional.
        invokeImmediate(request, null, true);
        return true;
      }

      if (request.direction === "close") {
        const match = interrupted ? null : findReturnCapsule(capsules, request);
        if (!interrupted && !match) {
          invokeImmediate(request, null, true);
          return true;
        }
        const capsule = interrupted
          ? createInterruptedReturnCapsule(interrupted)
          : match!.capsule;
        if (
          request.interaction === "interactive" &&
          !capsule.captureReady &&
          !allowLateRearm
        ) {
          // Callers that need a guaranteed finger-synchronous first frame wait
          // for the idle prearm to park a current END. `allowLateRearm` opts
          // into the bounded on-demand rearm instead: the drag starts tracking
          // from wherever the finger has reached, which is what the package pan
          // wants — a live finger must never be answered with nothing at all.
          return false;
        }
        const id = nextSessionId.current++;
        locked.current = true;
        setIdleBoundary("busy");
        callbacks.current = {
          sessionId: id,
          navigation: new NavigationGate(
            request.action,
            request.fallback ?? null
          ),
          failureReported: false,
        };
        returningCapsule.current = capsule;
        // Publish where the closing scene travels. The surface element IS the
        // card chrome the planes land on; without a measured rect the scene
        // keeps the plain dissolve rather than flying to a guessed one.
        {
          const surface = capsule.elements.find(
            (element) =>
              element.kind === "element" && element.config.layer === "surface"
          );
          const rect = surface
            ? surfaceStartRects.current.get(surface.transitionId)
            : undefined;
          sceneTravelTarget.value = rect
            ? { ...rect, ready: 1 }
            : { x: 0, y: 0, width: 0, height: 0, radius: 0, ready: 0 };
        }
        pendingInteractiveSettlement.current = null;
        motionStarted.current = null;
        lateRearmOwnedByPan.current =
          request.interaction === "interactive" &&
          !capsule.captureReady &&
          allowLateRearm
            ? id
            : null;
        if (request.interaction !== "interactive") {
          gestureProgress.value = 0;
          gestureTranslationY.value = 0;
        } else if (!preserveGestureSettlement) {
          // Public/custom interactive callers are not inside the package-owned
          // pan and must not inherit its last terminal guard.
          gestureSettled.value = 0;
        }
        gestureBaselineTranslationY.value = 0;
        if (request.interaction === "interactive" && capsule.captureReady) {
          scheduleOnUI(
            activatePrearmedDismissProgress,
            gestureProgress,
            gestureBaselineTranslationY,
            progress,
            interactiveReady,
            gestureSettled
          );
        } else {
          interactiveReady.value = 0;
        }
        const closeSession = createRetainedCloseSession({
          id,
          capsule,
          duration,
          motion,
          interaction: request.interaction ?? "automatic",
          prearmed: capsule.captureReady,
        });
        if (interrupted) {
          // Finalize the open's bookkeeping that the skipped teardown owned.
          // Neutering the pending idle-reset record makes its eventual UI
          // acknowledgement a no-op (and un-blocks the close's own reset);
          // the reset worklet itself, if already queued, only parks progress
          // at 0 — the close's correct baseline.
          pendingIdleProgressReset.current = null;
          emitTiming(interrupted);
          scheduleOnUI(
            parkProgressForConversion,
            progress,
            interactiveReady,
            gestureSettled,
            request.interaction === "interactive" ? 1 : 0
          );
          beginTiming(closeSession);
          dispatch({
            type: "interrupt-open",
            sessionId: interrupted.id,
            session: closeSession,
          });
          return true;
        }
        beginTiming(closeSession);
        dispatch({ type: "begin", session: closeSession });
        // Preserve the retained native hosts until the active session exists.
        // React normally batches these updates, but ordering them this way also
        // makes an interrupted render keep the capture alive.
        setCapsules((current) => consumeReturnCapsule(current, capsule));
        return true;
      }

      const source = registry.current?.snapshot(request.fromRoute) ?? null;
      const sources = endpointsFor(elements, source, "source");
      const missingSource = elements.find(
        (element) => !element.optionalSource && !sources.get(element.id)
      );
      if (!source || missingSource) {
        invokeImmediate(request, {
          code: "source-unavailable",
          message: missingSource
            ? `Source shared element is not mounted: ${missingSource.fromId}`
            : `Source shared transition scene is not mounted: ${request.fromRoute}`,
          elementId: missingSource?.id,
        });
        return true;
      }

      // Virtualized semantic parts can be best-effort without weakening the
      // exact lifecycle of every endpoint that is actually captured.
      const activeElements = elements.filter((element) =>
        sources.get(element.id)
      );
      if (activeElements.length === 0) {
        invokeImmediate(request, null, true);
        return true;
      }
      const activeSources = new Map(
        activeElements.map((element) => [element.id, sources.get(element.id)!])
      );

      let backdrop: SharedElementEndpoint | undefined;
      try {
        if (rootAncestor.current && rootSnapshot.current) {
          backdrop = {
            ancestor: exactNode(rootAncestor.current),
            node: exactNode(rootSnapshot.current),
          };
        }
      } catch {
        // A root capture is an enhancement; semantic elements still degrade
        // safely through the same exact endpoint checks.
      }
      const transitionCount = activeElements.length + (backdrop ? 1 : 0);
      if (nextTransitionId.current + transitionCount > MAX_NATIVE_ID) {
        nextTransitionId.current = 1;
      }
      const id = nextSessionId.current++;
      const firstTransitionId = nextTransitionId.current;
      nextTransitionId.current += transitionCount;
      const destination = registry.current?.snapshot(request.toRoute) ?? null;
      const destinations = endpointsFor(
        activeElements,
        destination,
        "destination"
      );
      const session = createSharedTransitionSession({
        id,
        firstTransitionId,
        direction: request.direction,
        fromRoute: request.fromRoute,
        toRoute: request.toRoute,
        duration,
        motion,
        elements: activeElements,
        sources: activeSources,
        destinations,
        backdrop,
        interaction: "automatic",
      });

      locked.current = true;
      setIdleBoundary("busy");
      returningCapsule.current = null;
      pendingInteractiveSettlement.current = null;
      callbacks.current = {
        sessionId: id,
        navigation: new NavigationGate(
          request.action,
          request.fallback ?? null
        ),
        failureReported: false,
      };
      motionStarted.current = null;
      gestureProgress.value = 0;
      gestureTranslationY.value = 0;
      gestureBaselineTranslationY.value = 0;
      interactiveReady.value = 0;
      beginTiming(session);
      dispatch({ type: "begin", session });
      return true;
    },
    [
      beginTiming,
      capsules,
      durationDefaults,
      emitTiming,
      gestureProgress,
      gestureBaselineTranslationY,
      gestureSettled,
      gestureTranslationY,
      interactiveReady,
      invokeImmediate,
      motion,
      progress,
      shouldReduceMotion,
    ]
  );

  const cancelOpen = React.useCallback(
    (
      action: SharedTransitionRequest["action"],
      fallback?: SharedTransitionRequest["fallback"]
    ) => {
      const current = sessionRef.current;
      if (!current || !canAbortOpenSession(current)) return false;
      return begin(
        {
          direction: "close",
          fromRoute: current.toRoute,
          toRoute: current.fromRoute,
          elements: current.elements
            .filter((element) => element.kind === "element")
            .map((element) => ({
              ...element.config,
              fromId: element.config.toId,
              toId: element.config.fromId,
            })),
          action,
          fallback,
          duration: current.duration,
          interaction: "automatic",
        },
        { bypassRemoval: true }
      );
    },
    [begin]
  );

  const consumeRemovalBypass = React.useCallback((routeId: string) => {
    if (pendingRemovalBypass.current !== routeId) return false;
    pendingRemovalBypass.current = null;
    return true;
  }, []);

  /**
   * A retained return point exists for this request, so an interactive close
   * has somewhere to fly back to. It may still need an on-demand rearm, or the
   * idle prearm may currently own it — see `canBeginInteractive` for the
   * stricter "can start finger-synchronous right now" question.
   */
  const hasInteractiveReturnPoint = React.useCallback(
    (request: SharedTransitionRequest) => {
      if (
        shouldReduceMotion ||
        request.direction !== "close" ||
        request.interaction !== "interactive"
      ) {
        return false;
      }
      // The idle prearm takes the capsule out of the pool while it refreshes
      // the retained END, and holds the coordinator lock for that whole cycle.
      // `begin` coalesces a request that lands in this window and replays it
      // from the next idle boundary, so the drag must still be allowed to
      // start: refusing it is indistinguishable from a broken gesture, and the
      // window opens on every arrival and after every content invalidation.
      // Checked before the lock so the commit that starts a prearm cannot
      // publish a one-render unavailability the pan would then read.
      const prearming = prearmSession != null ? prearmingCapsule.current : null;
      if (prearming != null && returnCapsuleMatches(prearming, request)) {
        return true;
      }
      // A cleanly finished open whose motion just ended can hand its planes
      // to this close directly (`interrupt-open`), so availability lands at
      // the first commit after the last motion frame — a touch the tri-state
      // pan kept PENDING through the flight activates here — instead of
      // after restoration, the idle acknowledgement, and the prearm cycle.
      if (interruptibleOpenForRequest(session, request)) return true;
      return !locked.current && findReturnCapsule(capsules, request) != null;
    },
    [capsules, prearmSession, session, shouldReduceMotion]
  );

  /** The stricter question: can an interactive close start finger-synchronous? */
  const canBeginInteractive = React.useCallback(
    (request: SharedTransitionRequest) =>
      hasInteractiveReturnPoint(request) &&
      findReturnCapsule(capsules, request)?.capsule.captureReady === true,
    [capsules, hasInteractiveReturnPoint]
  );

  React.useLayoutEffect(() => {
    if (
      idleBoundary !== "settled" ||
      session ||
      prearmSession ||
      locked.current ||
      !pendingPrearmRequest.current
    ) {
      return;
    }
    const pending = pendingPrearmRequest.current;
    pendingPrearmRequest.current = null;
    begin(pending.request, pending.options);
  }, [begin, idleBoundary, prearmSession, session]);

  const invalidateReturnCapsule = React.useCallback(
    (
      descriptor: Pick<
        SharedTransitionRequest,
        "fromRoute" | "toRoute" | "elements"
      >
    ) => {
      setCapsules((current) => {
        const match = findReturnCapsule(current, descriptor);
        return match ? consumeReturnCapsule(current, match.capsule) : current;
      });
    },
    []
  );

  const invalidateReturnCapture = React.useCallback(
    (
      descriptor: Pick<
        SharedTransitionRequest,
        "fromRoute" | "toRoute" | "elements"
      >
    ) => {
      // Do not let a publication racing the current capture become the
      // authoritative parked result. The latest generation wins.
      captureInvalidationGeneration.current += 1;
      setCapsules((current) => {
        const match = findReturnCapsule(current, descriptor);
        if (!match) return current;
        if (!match.capsule.captureReady) return current;
        const next = [...current];
        next[match.index] = withReturnCaptureReady(match.capsule, false);
        return next;
      });
    },
    []
  );

  const dismissRegistrationHistory = React.useRef(
    new WeakMap<
      RegistrationOwner,
      { registered: boolean; refreshKey: string | number | undefined }
    >()
  );

  const registerDismissGesture = React.useCallback(
    (
      owner: RegistrationOwner,
      registration: SharedTransitionDismissRegistration | null
    ) => {
      const previous = dismissRegistrationHistory.current.get(owner);
      if (registration) {
        // A refocused screen, dimension change, or explicit refreshKey update
        // can change endpoint pixels without changing endpoint identity.
        if (
          previous &&
          (!previous.registered ||
            !Object.is(previous.refreshKey, registration.refreshKey))
        ) {
          invalidateReturnCapture(registration.request);
        }
        dismissRegistrationHistory.current.set(owner, {
          registered: true,
          refreshKey: registration.refreshKey,
        });
      } else if (previous) {
        dismissRegistrationHistory.current.set(owner, {
          ...previous,
          registered: false,
        });
      }
      setDismissRegistration((current) => {
        if (registration) return { owner, value: registration };
        return current?.owner === owner ? null : current;
      });
    },
    [invalidateReturnCapture]
  );

  const invalidateMountedReturnCapture = React.useCallback(
    (routeId: string) => {
      const registration = dismissRegistrationRef.current?.value;
      if (
        sessionRef.current ||
        !registration ||
        registration.request.fromRoute !== routeId
      ) {
        return;
      }
      invalidateReturnCapture(registration.request);
    },
    [invalidateReturnCapture]
  );

  const registerScene = React.useCallback(
    (
      routeId: string,
      owner: RegistrationOwner,
      node: SharedElementNode | null
    ) => {
      const before = registry.current?.peekAncestor(routeId) ?? null;
      registry.current?.registerScene(routeId, owner, node);
      const after = registry.current?.peekAncestor(routeId) ?? null;
      if (before !== after && (!before || !after || !sameNode(before, after))) {
        invalidateMountedReturnCapture(routeId);
      }
    },
    [invalidateMountedReturnCapture]
  );
  const registerElement = React.useCallback(
    (
      routeId: string,
      elementId: string,
      owner: RegistrationOwner,
      node: SharedElementNode | null
    ) => {
      // Peek, not snapshot: this runs once per shared element on the pre-motion
      // critical path, and a snapshot allocates a Map of the whole route.
      const before = registry.current?.peekElement(routeId, elementId) ?? null;
      registry.current?.registerElement(routeId, elementId, owner, node);
      const after = registry.current?.peekElement(routeId, elementId) ?? null;
      if (before !== after && (!before || !after || !sameNode(before, after))) {
        invalidateMountedReturnCapture(routeId);
      }
    },
    [invalidateMountedReturnCapture]
  );
  const deferUntilIdle = React.useCallback(
    (callback: () => void) => idleCallbacks.schedule(callback, !locked.current),
    [idleCallbacks]
  );

  React.useLayoutEffect(() => {
    if (
      session ||
      prearmSession ||
      idleBoundary !== "settled" ||
      locked.current ||
      !dismissRegistration
    ) {
      return;
    }
    const match = findReturnCapsule(
      capsules,
      dismissRegistration.value.request
    );
    if (
      !match ||
      match.capsule.captureReady ||
      (dismissRegistration.value.scrollOffset?.value ?? 0) > 0.5
    ) {
      return;
    }

    const destinationStatus = retainedDestinationStatus(
      match.capsule,
      registry.current?.snapshot(dismissRegistration.value.request.fromRoute) ??
        null
    );
    if (destinationStatus === "replaced") {
      setCapsules((current) => consumeReturnCapsule(current, match.capsule));
      return;
    }
    // A temporarily detached React Activity or virtualized endpoint keeps its
    // immutable return point, but cannot be refreshed until the same Fabric
    // identity republishes.
    if (destinationStatus === "missing") return;

    const id = nextSessionId.current++;
    prearmingCapsule.current = match.capsule;
    prearmInvalidationGeneration.current =
      captureInvalidationGeneration.current;
    locked.current = true;
    setIdleBoundary("busy");
    prearmDispatch({
      type: "begin",
      session: createRetainedCloseSession({
        id,
        capsule: match.capsule,
        duration: 0,
        motion,
        interaction: "automatic",
        prearmed: false,
      }),
    });
  }, [
    capsules,
    dismissRegistration,
    idleBoundary,
    motion,
    prearmSession,
    registryVersion,
    session,
  ]);

  React.useLayoutEffect(() => {
    if (prearmSession?.phase !== "ready") return;
    prearmDispatch({
      type: "park-retained",
      sessionId: prearmSession.id,
    });
  }, [prearmSession]);

  React.useEffect(() => {
    if (prearmSession?.phase !== "complete") return;
    const capsule = prearmingCapsule.current;
    if (capsule) {
      setCapsules((current) => {
        const index = current.indexOf(capsule);
        if (index < 0) return current;
        if (prearmSession.failure) {
          // Native capture failure is terminal for this transition identity.
          // Drop the return point so ordinary navigation can take over.
          return consumeReturnCapsule(current, capsule);
        }
        const destinationStatus = retainedDestinationStatus(
          capsule,
          registry.current?.snapshot(capsule.toRoute) ?? null
        );
        if (destinationStatus === "replaced") {
          return consumeReturnCapsule(current, capsule);
        }
        const next = [...current];
        next[index] = withReturnCaptureReady(
          capsule,
          destinationStatus === "current" &&
            prearmInvalidationGeneration.current ===
              captureInvalidationGeneration.current
        );
        return next;
      });
    }
    prearmingCapsule.current = null;
    locked.current = false;
    prearmDispatch({ type: "clear", sessionId: prearmSession.id });
  }, [prearmSession]);

  React.useEffect(() => {
    if (
      !prearmSession ||
      prearmSession.phase === "ready" ||
      prearmSession.phase === "complete"
    ) {
      return;
    }
    const { id: sessionId, phase } = prearmSession;
    if (phase === "restoring") {
      const timeout = setTimeout(() => {
        prearmDispatch({
          type: "force-complete",
          sessionId,
          failure: {
            code: "restoration-timeout",
            message: "Timed out while parking an idle retained shared capture",
            sessionId,
          },
        });
      }, positiveDeadline(restorationTimeoutMs, DEFAULT_RESTORATION_TIMEOUT));
      return () => clearTimeout(timeout);
    }
    const timeout = setTimeout(() => {
      prearmDispatch({
        type: "fail",
        sessionId,
        expectedPhase: phase,
        ...(prearmCaptureInactivityKey == null
          ? {}
          : { expectedCaptureMilestone: prearmCaptureInactivityKey }),
        failure: timeoutFailure(prearmSession),
      });
    }, positiveDeadline(phaseTimeoutMs, DEFAULT_PHASE_TIMEOUT));
    return () => clearTimeout(timeout);
  }, [
    phaseTimeoutMs,
    prearmCaptureInactivityKey,
    prearmSession?.id,
    prearmSession?.phase,
    restorationTimeoutMs,
  ]);

  // Layout, not passive: destination endpoints are published by ref callbacks
  // during the commit that mounts the entering route, and every one of them is
  // a barrier the flight cannot start behind. A passive effect hands native its
  // ENDs a paint later than it needs to, once per registry bump, straight onto
  // the pre-roll the user experiences as the transition hesitating.
  // `sync-destination` returns the same state when nothing changed, so the
  // dispatch converges in one extra pre-paint render.
  React.useLayoutEffect(() => {
    if (
      !session ||
      session.retained ||
      session.phase === "restoring" ||
      session.phase === "complete"
    ) {
      return;
    }
    const destination = registry.current?.snapshot(session.toRoute) ?? null;
    dispatch({
      type: "sync-destination",
      sessionId: session.id,
      endpoints: endpointsFor(
        session.elements
          .filter((element) => element.kind === "element")
          .map((element) => element.config),
        destination,
        "destination"
      ),
    });
  }, [registryVersion, session?.id, session?.phase, session?.toRoute]);

  const invokeNavigation = React.useCallback(
    (sessionId: number, preferFallback: boolean) => {
      const current = callbacks.current;
      if (!current || current.sessionId !== sessionId) {
        return;
      }
      const claim = current.navigation.claim(preferFallback);
      if (!claim) return;
      markTimingNavigation(sessionId);
      dispatch({
        type: "navigation-dispatched",
        sessionId,
        dispatch: claim.dispatch,
      });
      try {
        claim.callback();
      } catch (error) {
        const failure: SharedTransitionFailure = {
          code: "navigation-error",
          message:
            error instanceof Error
              ? error.message
              : "A navigation callback threw an unknown error",
          sessionId,
        };
        current.failureReported = true;
        reportFailure(failure);
        dispatch({
          type: "fail",
          sessionId,
          failure,
        });
      }
    },
    [markTimingNavigation, reportFailure]
  );

  // Phase dwell times, recorded from the commit that enters each phase.
  React.useLayoutEffect(() => {
    if (!session) return;
    recordTimingPhase(session.id, session.phase);
  }, [recordTimingPhase, session]);

  const finishMotion = React.useCallback((sessionId: number) => {
    dispatch({ type: "finish-motion", sessionId });
  }, []);

  const cancelDeferredMotionFrame = React.useCallback(() => {
    const pending = deferredMotionFrame.current;
    deferredMotionFrame.current = null;
    pending?.cancel();
  }, []);

  const startAutomaticMotion = React.useCallback(
    (
      sessionId: number,
      duration: number,
      sessionMotion: SharedTransitionMotion
    ) => {
      progress.value = createProgressAnimation({
        motion: sessionMotion,
        duration,
        reduceMotion: reanimatedReduceMotion(reducedMotion),
        onComplete: (finished) => {
          "worklet";
          if (finished) runOnJS(finishMotion)(sessionId);
        },
      });
    },
    [finishMotion, progress, reducedMotion]
  );

  /**
   * Hands the clock to the first frame on which the UI thread is presenting at
   * a steady cadence again. Reanimated timestamps t0 at the first frame the
   * animation is evaluated on; deferring by a single JS frame is not enough,
   * because the overlay's own mount commit can stall the UI thread BETWEEN the
   * first and second evaluated frames — the spring then reads that stall as
   * elapsed travel and the first presented flight frame lands mid-flight (a
   * visible jump from the static source straight to a half-expanded card).
   * Waiting for two consecutive UI-thread frames within a vsync-and-a-half of
   * each other starts the clock only once that thread is flowing again; a hard
   * cap keeps a pathologically busy thread from delaying the flight. (A
   * render-server stall — e.g. first-time texture upload of large capture
   * bitmaps — is invisible to UI-thread callbacks and is NOT covered here.)
   */
  const startAutomaticMotionNextFrame = React.useCallback(
    (
      sessionId: number,
      duration: number,
      sessionMotion: SharedTransitionMotion
    ) => {
      cancelDeferredMotionFrame();
      const state = { cancelled: false };
      deferredMotionFrame.current = {
        sessionId,
        cancel: () => {
          state.cancelled = true;
        },
      };
      const beginMotion = () => {
        if (state.cancelled) return;
        deferredMotionFrame.current = null;
        // A cleared, failed or superseded session must not resurrect a clock.
        if (
          sessionRef.current?.id !== sessionId ||
          motionStarted.current !== sessionId
        ) {
          return;
        }
        startAutomaticMotion(sessionId, duration, sessionMotion);
      };
      scheduleOnUI(waitForSteadyFrameCadence, beginMotion);
    },
    [cancelDeferredMotionFrame, startAutomaticMotion]
  );

  React.useLayoutEffect(() => {
    if (!session) return;
    if (session.phase === "source-ready") {
      invokeNavigation(session.id, false);
      return;
    }
    if (session.phase === "committing-navigation") {
      invokeNavigation(session.id, false);
      return;
    }
    if (session.phase !== "ready" || motionStarted.current === session.id) {
      return;
    }
    // A worklet closure may only contain shareable values. The session also
    // owns Fabric host elements, so capture the scalar fields before creating
    // the completion worklet instead of closing over the session object.
    const { id: sessionId, duration, motion: sessionMotion } = session;
    motionStarted.current = sessionId;
    dispatch({ type: "start-motion", sessionId });
    if (session.interaction === "interactive") {
      if (session.prearmed) return;
      // The rearm has just made the retained END current, so this is where an
      // on-demand interactive close gets its clock.
      if (lateRearmOwnedByPan.current === sessionId) {
        // The package pan accumulated real translation while the capture was
        // refreshing. Publish it, so the surface catches up to the finger and
        // stays under it. Rebaselining here instead leaves it trailing the
        // finger by the distance dragged during the rearm for the whole drag.
        scheduleOnUI(
          activatePrearmedDismissProgress,
          gestureProgress,
          gestureBaselineTranslationY,
          progress,
          interactiveReady,
          gestureSettled
        );
        return;
      }
      // A public interactive caller drives its own absolute position, and the
      // pan's accumulated progress means nothing to it. Anchor to the current
      // translation so its first visible frame is continuous.
      scheduleOnUI(
        anchorInteractiveDismissProgress,
        gestureTranslationY,
        gestureBaselineTranslationY,
        progress,
        interactiveReady,
        gestureSettled
      );
      return;
    }
    // Opens and prearmed retained closes both reach `ready` on (or right
    // after) the commit that publishes their overlay props; an open's
    // destination commit is also the heaviest of the whole flight. Route both
    // through the cadence gate so the clock starts only once frames present
    // steadily again.
    startAutomaticMotionNextFrame(sessionId, duration, sessionMotion);
  }, [
    gestureBaselineTranslationY,
    gestureSettled,
    gestureTranslationY,
    interactiveReady,
    invokeNavigation,
    progress,
    session,
    startAutomaticMotion,
    startAutomaticMotionNextFrame,
  ]);

  const finishRecordedInteractiveSettlement = React.useCallback(() => {
    const pending = pendingInteractiveSettlement.current;
    const currentSession = sessionRef.current;
    if (!pending?.startReceived || !pending.completed || !currentSession) {
      return;
    }
    if (
      currentSession.interaction !== "interactive" ||
      (pending.sessionId != null && pending.sessionId !== currentSession.id)
    ) {
      pendingInteractiveSettlement.current = null;
      return;
    }
    if (
      currentSession.phase === "rearming" ||
      currentSession.phase === "ready" ||
      currentSession.phase === "interacting"
    ) {
      return;
    }
    if (currentSession.phase !== "animating") {
      pendingInteractiveSettlement.current = null;
      return;
    }
    pendingInteractiveSettlement.current = null;
    dispatch({
      type: pending.commit ? "finish-motion" : "cancel-motion",
      sessionId: currentSession.id,
    });
  }, []);

  const completeInteractiveSettlement = React.useCallback(
    (commit: boolean) => {
      const previous = pendingInteractiveSettlement.current;
      if (previous && previous.commit !== commit) return;
      pendingInteractiveSettlement.current = previous
        ? { ...previous, uiStarted: true, completed: true }
        : {
            commit,
            velocity: 0,
            sessionId: null,
            uiStarted: true,
            startReceived: false,
            completed: true,
          };
      finishRecordedInteractiveSettlement();
    },
    [finishRecordedInteractiveSettlement]
  );

  const startInteractiveSettlementAnimation = React.useCallback(
    (
      currentSession: SharedTransitionSession,
      pending: PendingInteractiveSettlement
    ) => {
      scheduleOnUI(
        settleInteractiveDismissProgress,
        gestureProgress,
        progress,
        interactiveReady,
        pending.commit,
        pending.velocity,
        currentSession.duration,
        reanimatedReduceMotion(reducedMotion),
        completeInteractiveSettlement
      );
    },
    [
      completeInteractiveSettlement,
      gestureProgress,
      interactiveReady,
      progress,
      reducedMotion,
    ]
  );

  const advanceInteractiveSettlement = React.useCallback(() => {
    let pending = pendingInteractiveSettlement.current;
    const currentSession = sessionRef.current;
    if (!pending || !currentSession) return;
    if (
      currentSession.interaction !== "interactive" ||
      (pending.sessionId != null && pending.sessionId !== currentSession.id)
    ) {
      pendingInteractiveSettlement.current = null;
      return;
    }
    if (pending.sessionId == null) {
      pending = { ...pending, sessionId: currentSession.id };
      pendingInteractiveSettlement.current = pending;
    }
    if (!pending.startReceived) return;
    if (
      currentSession.phase === "rearming" ||
      currentSession.phase === "ready"
    ) {
      return;
    }
    if (
      currentSession.phase !== "interacting" &&
      currentSession.phase !== "animating"
    ) {
      pendingInteractiveSettlement.current = null;
      return;
    }
    if (currentSession.phase === "interacting") {
      dispatch({
        type: "settle-interaction",
        sessionId: currentSession.id,
      });
      // Let the reducer publish sole ownership of the terminal clock before
      // scheduling a public settle or consuming an immediate UI completion.
      return;
    }
    if (!pending.uiStarted) {
      pending = { ...pending, uiStarted: true };
      pendingInteractiveSettlement.current = pending;
      startInteractiveSettlementAnimation(currentSession, pending);
    }
    finishRecordedInteractiveSettlement();
  }, [
    finishRecordedInteractiveSettlement,
    startInteractiveSettlementAnimation,
  ]);

  const registerInteractiveSettlement = React.useCallback(
    (commit: boolean, velocity: number, uiStarted: boolean) => {
      const previous = pendingInteractiveSettlement.current;
      const sameSettlement = previous != null && previous.commit === commit;
      pendingInteractiveSettlement.current = {
        commit,
        velocity,
        sessionId: sameSettlement ? previous.sessionId : null,
        uiStarted: uiStarted || (sameSettlement ? previous.uiStarted : false),
        startReceived: true,
        completed: sameSettlement ? previous.completed : false,
      };
      advanceInteractiveSettlement();
    },
    [advanceInteractiveSettlement]
  );

  const settleInteractive = React.useCallback(
    (commit: boolean, velocity = 0) => {
      const currentSession = sessionRef.current;
      if (
        !currentSession ||
        currentSession.interaction !== "interactive" ||
        (currentSession.phase !== "rearming" &&
          currentSession.phase !== "ready" &&
          currentSession.phase !== "interacting")
      ) {
        return false;
      }
      registerInteractiveSettlement(commit, velocity, false);
      return true;
    },
    [registerInteractiveSettlement]
  );

  React.useEffect(() => {
    advanceInteractiveSettlement();
  }, [
    advanceInteractiveSettlement,
    session?.id,
    session?.interaction,
    session?.phase,
  ]);

  // The gesture object must not be replaced after activation. Keep its JS
  // bridge callbacks stable and read the current coordinator values via refs.
  const beginRef = React.useRef(begin);
  const hasInteractiveReturnPointRef = React.useRef(hasInteractiveReturnPoint);
  beginRef.current = begin;
  hasInteractiveReturnPointRef.current = hasInteractiveReturnPoint;

  const beginRegisteredDismiss = React.useCallback(() => {
    const registration = dismissRegistrationRef.current?.value;
    // The pan has already activated on the UI thread, so the return point only
    // has to exist. An unparked END rearms on demand rather than dropping the
    // drag the user is still holding.
    if (
      !registration ||
      registration.gestureEnabled === false ||
      !hasInteractiveReturnPointRef.current(registration.request)
    ) {
      return;
    }
    if (
      !beginRef.current(registration.request, {
        preserveGestureSettlement: true,
        allowLateRearm: true,
      })
    ) {
      return;
    }

    // onEnd may reach the JS queue before React commits the new session. The
    // UI-thread intent is authoritative, so preserve it for the first
    // `interacting` render rather than leaving an orphaned drag session.
    if (gestureCommitIntent.value >= 0) {
      registerInteractiveSettlement(
        gestureCommitIntent.value === 1,
        gestureReleaseVelocity.value,
        true
      );
    }
  }, [
    gestureCommitIntent,
    gestureReleaseVelocity,
    registerInteractiveSettlement,
  ]);

  const settleRegisteredDismiss = React.useCallback(
    (commit: boolean, velocity: number) => {
      registerInteractiveSettlement(commit, velocity, true);
    },
    [registerInteractiveSettlement]
  );

  const invalidateRegisteredDismissCapture = React.useCallback(() => {
    const registration = dismissRegistrationRef.current?.value;
    if (registration) invalidateReturnCapture(registration.request);
  }, [invalidateReturnCapture]);

  const dismissTransitionDuration = React.useMemo(() => {
    if (!dismissRegistration) return null;
    try {
      const elements = normalizeTransitionElements(
        dismissRegistration.value.request.elements
      );
      const duration = transitionDuration(
        dismissRegistration.value.request,
        elements,
        durationDefaults
      );
      return duration > 0 ? duration : null;
    } catch {
      return null;
    }
  }, [dismissRegistration, durationDefaults]);
  const dismissDistance = dismissRegistration?.value.distance ?? 1;
  const validDismissDistance =
    Number.isFinite(dismissDistance) && dismissDistance > 0;
  const activeInteractiveSession =
    session?.interaction === "interactive" &&
    (session.phase === "rearming" ||
      session.phase === "ready" ||
      session.phase === "interacting");
  const dismissGestureRegistered =
    dismissRegistration != null &&
    dismissRegistration.value.gestureEnabled !== false &&
    dismissTransitionDuration != null &&
    validDismissDistance;
  /** The drag may start. Its first frame may still need an on-demand rearm. */
  const dismissGestureEnabled =
    dismissGestureRegistered &&
    hasInteractiveReturnPoint(dismissRegistration.value.request);
  /** The retained END is parked, so the first frame is already finger-synchronous. */
  const dismissGesturePrearmed =
    dismissGestureRegistered &&
    canBeginInteractive(dismissRegistration.value.request);
  const dismissScrollOffset = dismissRegistration?.value.scrollOffset;
  /**
   * The live scene that a held card is. Published whenever a drag could start,
   * not only once one has, so the scene's transform worklet is already mounted
   * on the first moved frame rather than one commit behind the finger.
   */
  const draggableRoute = dismissGestureEnabled
    ? dismissRegistration.value.request.fromRoute
    : null;
  React.useLayoutEffect(() => {
    gestureSettleDuration.value =
      activeInteractiveSession && session
        ? session.duration
        : dismissTransitionDuration ?? 520;
    gestureSettleReduceMotion.value = reanimatedReduceMotion(reducedMotion);
    dragScaleFloorValue.value =
      Number.isFinite(dismissDragScaleFloor) && dismissDragScaleFloor != null
        ? dismissDragScaleFloor
        : DEFAULT_DRAG_SCALE_FLOOR;
    if (validDismissDistance) {
      gestureDistance.value = dismissDistance;
    }
    // Publish availability after every scalar the UI worklet snapshots.
    const nextAvailable = dismissGestureEnabled
      ? 1
      : dismissRegistration != null &&
        dismissRegistration.value.gestureEnabled !== false
      ? 2
      : 0;
    gestureAvailable.value = nextAvailable;
    // A session, a prearm, or the accept lock in flight is the only thing
    // that can still turn a `2` into a `1` — see gestureSettling's doc.
    gestureSettling.value =
      session != null || prearmSession != null || locked.current ? 1 : 0;
    gestureCaptureReady.value = dismissGesturePrearmed ? 1 : 0;
    gestureActivationAxis.value =
      dismissRegistration?.value.activationAxis === "any" ? 1 : 0;
  }, [
    activeInteractiveSession,
    dismissDistance,
    dismissDragScaleFloor,
    dismissGestureEnabled,
    dismissGestureRegistered,
    dismissGesturePrearmed,
    dismissRegistration,
    dismissTransitionDuration,
    dragScaleFloorValue,
    gestureActivationAxis,
    gestureAvailable,
    gestureCaptureReady,
    gestureDistance,
    gestureSettleDuration,
    gestureSettleReduceMotion,
    gestureSettling,
    prearmSession,
    reducedMotion,
    session,
    validDismissDistance,
  ]);
  useAnimatedReaction(
    () => dismissScrollOffset?.value ?? 0,
    (offset, previous) => {
      "worklet";
      if (offset > 0.5) {
        gestureCaptureReady.value = 0;
        return;
      }
      if (previous != null && previous > 0.5) {
        // Scrolling changes both semantic geometry and the hierarchy residual.
        // Refresh once the route returns to its dismissible top position.
        runOnJS(invalidateRegisteredDismissCapture)();
      }
    },
    [dismissScrollOffset]
  );
  const dismissGesture = React.useMemo(
    () =>
      Gesture.Pan()
        .manualActivation(true)
        .onTouchesDown((event) => {
          "worklet";
          // A LIVE drag owns the gesture state: a second finger must not
          // re-seed the start point mid-drag. The latch is cleared in
          // onFinalize (which runs after every gesture lifecycle), so a
          // touch-down that still sees it set belongs to the active drag.
          if (gestureActivated.value === 1) return;
          const touch = event.allTouches[0];
          if (!touch) return;
          gestureStartX.value = touch.absoluteX;
          gestureStartY.value = touch.absoluteY;
          gestureProgress.value = 0;
          gestureTranslationY.value = 0;
          gestureTranslationX.value = 0;
          gestureBaselineTranslationY.value = 0;
          gestureSettled.value = 0;
          gestureActivated.value = 0;
          gestureCommitIntent.value = -1;
          gestureReleaseVelocity.value = 0;
          gestureOriginX.value = 0;
          gestureOriginY.value = 0;
          // Take the channels back before resetting them, or the settle
          // reaction keeps writing over the new drag.
          settleActive.value = 0;
          cancelAnimation(settleU);
          resetDragTransform(dragX, dragY, dragScale, dragHold);
        })
        .onTouchesMove((event, stateManager) => {
          "worklet";
          // Everything below decides whether a drag may START. Once the pan
          // is activated, geometry belongs to onUpdate and termination to
          // onEnd/onFinalize and the session failure path — neither the
          // availability latch (begin() locks the session and zeroes the
          // flags on the next commit) nor the direction/scroll heuristics
          // (designed to disambiguate activation) may fail the live drag the
          // user is still holding.
          if (gestureActivated.value !== 0) return;
          // Only a missing registration fails the touch. An unparked capture
          // (`gestureCaptureReady === 0`) still activates and rearms on
          // demand, and a registration that is merely SETTLING (the opening
          // flight has not retained its return point yet) keeps the touch
          // pending: readiness routinely lands while the finger is still
          // down, and activating then is what makes an eager drag right
          // after arrival catch the card instead of dying.
          if (gestureAvailable.value === 0) {
            stateManager.fail();
            return;
          }
          const touch = event.allTouches[0];
          if (!touch) return;
          const deltaX = touch.absoluteX - gestureStartX.value;
          const deltaY = touch.absoluteY - gestureStartY.value;
          const lateralGrab =
            gestureActivationAxis.value === 1 &&
            Math.abs(deltaX) > GRAB_SLOP &&
            Math.abs(deltaX) > Math.abs(deltaY) &&
            deltaY > -GRAB_SLOP;
          if (
            gestureAvailable.value === 1 &&
            (lateralGrab ||
              (deltaY > GRAB_SLOP &&
                Math.abs(deltaY) > Math.abs(deltaX) * GRAB_DOWNWARD_BIAS))
          ) {
            // The scroll guard applies at the moment of the grab only. Both
            // detail screens scroll, and refusing at sub-pixel offsets made the
            // card ungrabbable after the smallest inertial drift; once grabbed,
            // the drag owns the touch and scroll position is irrelevant to it.
            if ((dismissScrollOffset?.value ?? 0) > SCROLL_TOP_TOLERANCE) {
              stateManager.fail();
            } else {
              const translation = Math.max(0, deltaY);
              gestureTranslationY.value = translation;
              gestureTranslationX.value = deltaX;
              // Dismiss intent is travel toward "away from open": downward on
              // the default axis, any lateral direction too on "any". Upward
              // never counts — there is nothing above the open position.
              gestureProgress.value = dismissProgress(
                gestureActivationAxis.value === 1
                  ? Math.hypot(deltaX, translation)
                  : translation,
                gestureDistance.value
              );
              // Take the card out of the flight for as long as the finger holds
              // it. Activation still demands an intentional direction, so
              // vertical scrolling (and horizontal pagers on the default axis)
              // keep their touches; only once the card IS grabbed does it
              // become free to move anywhere.
              dragHold.value = 1;
              dragX.value = dragOffsetX(deltaX);
              dragY.value = dragOffsetY(deltaY);
              dragScale.value = dragScaleFor(
                dragX.value,
                dragY.value,
                gestureDistance.value,
                dragScaleFloorValue.value
              );
              gestureOriginX.value = deltaX;
              gestureOriginY.value = deltaY;
              gestureActivated.value = 1;
              stateManager.activate();
              runOnJS(beginRegisteredDismiss)();
            }
          } else if (
            Math.hypot(deltaX, deltaY) > LATERAL_RELEASE_SLOP &&
            (deltaY < 0 ||
              (Math.abs(deltaX) > Math.abs(deltaY) &&
                gestureActivationAxis.value !== 1) ||
              // gestureAvailable regressed 1 -> 2 (or never got past 2) with
              // nothing left in the coordinator that could ever finish
              // settling it: a downward drag here would otherwise match
              // neither this release branch (downward isn't a release
              // direction) nor the grab branch (2 isn't 1), and sit pending
              // for the rest of the touch — swallowing it from the scroll
              // view underneath forever. Only release on CLEAR downward
              // intent, the same bar the grab branch itself uses, so a
              // still-ambiguous first sample gets another chance next move.
              (gestureAvailable.value === 2 &&
                gestureSettling.value === 0 &&
                deltaY > GRAB_SLOP &&
                Math.abs(deltaY) > Math.abs(deltaX) * GRAB_DOWNWARD_BIAS))
          ) {
            // Release the touch for scrolling or a horizontal swipe. Judged by
            // direction, not an absolute lateral budget: a thumb arcs, and 12px
            // of drift on a mostly-downward drag used to kill a dismiss the user
            // had clearly started. Crucially this now only fires once the touch
            // has travelled far enough to HAVE a direction — a jittery first
            // sample inside the slop used to fail the finger terminally, with no
            // retry, which is much of why the gesture felt dead. On the "any"
            // axis a lateral touch is a potential grab (possibly still waiting
            // on availability), so only clearly-upward scrolling releases.
            stateManager.fail();
          }
        })
        .onUpdate((event) => {
          "worklet";
          // Both channels are re-based onto the touch-down origin the grab
          // used; see gestureOriginX/Y.
          const totalX = event.translationX + gestureOriginX.value;
          const totalY = event.translationY + gestureOriginY.value;
          const translation = Math.max(0, totalY);
          const next = dismissProgress(
            gestureActivationAxis.value === 1
              ? Math.hypot(totalX, translation)
              : translation,
            gestureDistance.value
          );
          gestureTranslationY.value = translation;
          gestureTranslationX.value = totalX;
          gestureProgress.value = next;
          // The card follows the finger in two dimensions. `progress` keeps
          // tracking the downward channel only: it drives the scene backdrop,
          // and how far the source scene has been revealed is a question about
          // dismiss intent, not about how far sideways the card was carried.
          dragHold.value = 1;
          dragX.value = dragOffsetX(totalX);
          dragY.value = dragOffsetY(totalY);
          dragScale.value = dragScaleFor(
            dragX.value,
            dragY.value,
            gestureDistance.value,
            dragScaleFloorValue.value
          );
          if (interactiveReady.value === 1) {
            progress.value = dismissProgressFromBaseline(
              translation,
              gestureBaselineTranslationY.value,
              gestureDistance.value
            );
          }
        })
        .onEnd((event) => {
          "worklet";
          gestureSettled.value = 1;
          // A lateral fling is a dismissal on the "any" axis; an upward fling
          // never is, on either axis.
          const commitVelocity =
            gestureActivationAxis.value === 1
              ? Math.max(event.velocityY, Math.abs(event.velocityX))
              : event.velocityY;
          const commit = shouldCommitDismiss(
            gestureProgress.value,
            commitVelocity
          );
          const velocity = Number.isFinite(event.velocityY)
            ? event.velocityY / gestureDistance.value
            : 0;
          gestureAvailable.value = 0;
          gestureCaptureReady.value = 0;
          gestureCommitIntent.value = commit ? 1 : 0;
          gestureReleaseVelocity.value = velocity;
          runOnJS(settleRegisteredDismiss)(commit, velocity);
          if (commit) {
            // The card is flying to the source rect: drag and flight oppose
            // each other, so they share one clock.
            settleCoupledDismissCommit(
              settleU,
              settleActive,
              settleFromX,
              settleFromY,
              settleFromScale,
              settleFromProgress,
              dragX,
              dragY,
              dragScale,
              dragHold,
              gestureProgress,
              progress,
              interactiveReady,
              velocity,
              gestureSettleDuration.value,
              gestureSettleReduceMotion.value,
              completeInteractiveSettlement
            );
          } else {
            // A cancel has nothing to fly to — cardProgress stays ~0, so this
            // is the single dragY spring and is smooth as it stands.
            settleDragTransform(
              dragX,
              dragY,
              dragScale,
              dragHold,
              event.velocityX,
              event.velocityY,
              gestureSettleDuration.value,
              gestureSettleReduceMotion.value
            );
            settleInteractiveDismissProgress(
              gestureProgress,
              progress,
              interactiveReady,
              commit,
              velocity,
              gestureSettleDuration.value,
              gestureSettleReduceMotion.value,
              completeInteractiveSettlement
            );
          }
        })
        .onFinalize(() => {
          "worklet";
          // onFinalize runs after EVERY gesture lifecycle (end, fail, cancel).
          // Clearing the activation latch here — and only here — is what lets
          // the next touch-down re-seed the gesture; the touch-down guard
          // relies on it.
          const wasActivated = gestureActivated.value;
          gestureActivated.value = 0;
          if (wasActivated === 0 || gestureSettled.value !== 0) {
            return;
          }
          gestureSettled.value = 1;
          gestureAvailable.value = 0;
          gestureCaptureReady.value = 0;
          gestureCommitIntent.value = 0;
          gestureReleaseVelocity.value = 0;
          runOnJS(settleRegisteredDismiss)(false, 0);
          settleDragTransform(
            dragX,
            dragY,
            dragScale,
            dragHold,
            0,
            0,
            gestureSettleDuration.value,
            gestureSettleReduceMotion.value
          );
          settleInteractiveDismissProgress(
            gestureProgress,
            progress,
            interactiveReady,
            false,
            0,
            gestureSettleDuration.value,
            gestureSettleReduceMotion.value,
            completeInteractiveSettlement
          );
        }),
    [
      beginRegisteredDismiss,
      completeInteractiveSettlement,
      dismissScrollOffset,
      dragHold,
      dragScale,
      dragScaleFloorValue,
      dragX,
      dragY,
      gestureActivated,
      gestureAvailable,
      gestureBaselineTranslationY,
      gestureCaptureReady,
      gestureCommitIntent,
      gestureDistance,
      gestureOriginX,
      gestureOriginY,
      gestureProgress,
      gestureReleaseVelocity,
      settleActive,
      settleFromProgress,
      settleFromScale,
      settleFromX,
      settleFromY,
      settleU,
      gestureSettleDuration,
      gestureSettleReduceMotion,
      gestureSettled,
      gestureSettling,
      gestureStartX,
      gestureStartY,
      gestureTranslationX,
      gestureTranslationY,
      interactiveReady,
      progress,
      settleRegisteredDismiss,
    ]
  );

  React.useEffect(() => {
    if (
      session?.phase !== "committing-navigation" ||
      (session.navigation !== "action" && session.navigation !== "fallback") ||
      registry.current?.snapshot(session.fromRoute) ||
      !registry.current?.snapshot(session.toRoute)
    ) {
      return;
    }
    const frame =
      globalThis.requestAnimationFrame ??
      ((callback) => setTimeout(callback, 16));
    const cancelFrame = globalThis.cancelAnimationFrame ?? clearTimeout;
    let second: ReturnType<typeof frame> | undefined;
    const first = frame(() => {
      second = frame(() => {
        dispatch({ type: "destination-revealed", sessionId: session.id });
      });
    });
    return () => {
      cancelFrame(first as never);
      if (second != null) cancelFrame(second as never);
    };
  }, [registryVersion, session]);

  const hasMissingCloseDestination =
    session?.direction === "close" &&
    session.phase === "waiting-destination" &&
    session.elements.some(
      (element) => element.kind === "element" && !element.end
    );

  React.useEffect(() => {
    if (!session || !hasMissingCloseDestination) return;
    const sessionId = session.id;
    const timeout = setTimeout(() => {
      dispatch({ type: "degrade-missing-destination", sessionId });
    }, positiveDeadline(closeDestinationGraceMs, DEFAULT_CLOSE_DESTINATION_GRACE));
    return () => clearTimeout(timeout);
  }, [closeDestinationGraceMs, hasMissingCloseDestination, session?.id]);

  React.useEffect(() => {
    if (!session?.failure) return;
    const current = callbacks.current;
    if (current?.sessionId === session.id && !current.failureReported) {
      current.failureReported = true;
      reportFailure(session.failure);
    }
    if (session.phase === "restoring") {
      cancelDeferredMotionFrame();
      cancelAnimation(progress);
      // A failed session still settles the route composition onto its requested
      // destination. Navigation (when it has not already happened) is claimed
      // only after native restoration, so no route can unmount a leased host.
      progress.value =
        session.direction === "close" && session.outcome === "cancelled"
          ? 0
          : 1;
    }
  }, [cancelDeferredMotionFrame, progress, reportFailure, session]);

  React.useEffect(() => {
    if (
      !session ||
      session.phase === "complete" ||
      session.phase === "interacting"
    ) {
      return;
    }
    const { id: sessionId, phase, duration, motion: sessionMotion } = session;
    if (phase === "restoring") {
      const timeout = setTimeout(() => {
        dispatch({
          type: "force-complete",
          sessionId,
          failure: {
            code: "restoration-timeout",
            message:
              "Timed out while restoring native shared element visibility",
            sessionId,
          },
        });
      }, positiveDeadline(restorationTimeoutMs, DEFAULT_RESTORATION_TIMEOUT));
      return () => clearTimeout(timeout);
    }
    const delay =
      phase === "animating"
        ? motionDurationUpperBound(
            // Interactive releases always settle with the spring regardless
            // of the session's configured motion; the watchdog must budget
            // for the spring's longer settling envelope.
            session.interaction === "interactive" ? "spring" : sessionMotion,
            duration
          ) + ANIMATION_DEADLINE_SLACK
        : positiveDeadline(phaseTimeoutMs, DEFAULT_PHASE_TIMEOUT);
    const timeout = setTimeout(() => {
      dispatch({
        type: "fail",
        sessionId,
        expectedPhase: phase,
        ...(sessionCaptureInactivityKey == null
          ? {}
          : { expectedCaptureMilestone: sessionCaptureInactivityKey }),
        failure: timeoutFailure(session),
      });
    }, delay);
    return () => clearTimeout(timeout);
  }, [
    phaseTimeoutMs,
    restorationTimeoutMs,
    session?.duration,
    sessionCaptureInactivityKey,
    session?.id,
    session?.motion,
    session?.phase,
  ]);

  // `interacting` has no other deadline: it ends only when something calls
  // `settleInteractive` (the package-owned pan's `onFinalize` always does
  // this — see the dismiss gesture's onFinalize above — but a public caller
  // driving its own gesture might never call it, e.g. a torn-down handler or
  // a bug in host code). Without this watchdog that strands the coordinator
  // `locked` forever. The budget is deliberately generous; it only exists to
  // eventually recover from a session nothing will ever settle.
  React.useEffect(() => {
    if (!session || session.phase !== "interacting") return;
    const { id: sessionId, phase } = session;
    const timeout = setTimeout(() => {
      dispatch({
        type: "fail",
        sessionId,
        expectedPhase: phase,
        failure: {
          code: "interactive-timeout",
          message:
            "Timed out waiting for an interactive shared transition to settle",
          sessionId,
        },
      });
    }, positiveDeadline(interactiveTimeoutMs, DEFAULT_INTERACTIVE_TIMEOUT));
    return () => clearTimeout(timeout);
  }, [interactiveTimeoutMs, session?.id, session?.phase]);

  const acknowledgeIdleProgressReset = React.useCallback(
    (sessionId: number) => {
      const pending = pendingIdleProgressReset.current;
      const completed = sessionRef.current;
      if (
        pending?.sessionId !== sessionId ||
        completed?.id !== sessionId ||
        completed.phase !== "complete"
      ) {
        return;
      }
      const sourceRouteMounted =
        registry.current?.snapshot(completed.fromRoute) != null;
      if (
        !pending.force &&
        !canClearCompletedSession(completed, sourceRouteMounted)
      ) {
        pendingIdleProgressReset.current = null;
        return;
      }

      pendingIdleProgressReset.current = null;
      const abortedOpen = pendingOpenAbort.current?.sessionId === sessionId;
      if (
        completed.direction === "open" &&
        !abortedOpen &&
        !completed.failure &&
        completed.outcome !== "cancelled" &&
        registry.current?.snapshot(completed.toRoute)
      ) {
        try {
          const completedCapsule = createReturnCapsule(completed);
          setCapsules((current) =>
            retainReturnCapsule(
              current,
              completedCapsule,
              retainedDepthRef.current
            )
          );
        } catch {
          // Preserve any parent return sessions if this opening cannot retain.
        }
      } else if (
        completed.direction === "close" &&
        completed.outcome === "cancelled" &&
        !completed.failure &&
        returningCapsule.current
      ) {
        const cancelledCapsule = withReturnCaptureReady(
          returningCapsule.current,
          true
        );
        setCapsules((current) =>
          retainReturnCapsule(
            current,
            cancelledCapsule,
            retainedDepthRef.current
          )
        );
      }
      returningCapsule.current = null;
      if (abortedOpen) {
        pendingRemovalBypass.current = null;
        pendingOpenAbort.current = null;
      }
      const current = callbacks.current;
      if (current?.sessionId === sessionId) callbacks.current = null;
      motionStarted.current = null;
      pendingInteractiveSettlement.current = null;

      // UI has already parked the shared clock and disabled interactive writes.
      // Release the acceptance lock at the same boundary as the public phase.
      locked.current = false;
      emitTiming(completed);
      dispatch({ type: "clear", sessionId });
    },
    [emitTiming]
  );

  const scheduleIdleProgressReset = React.useCallback(
    (sessionId: number, force = false) => {
      const pending = pendingIdleProgressReset.current;
      if (pending?.sessionId === sessionId) {
        pending.force ||= force;
        return;
      }
      if (pending) return;
      pendingIdleProgressReset.current = { sessionId, force };
      scheduleOnUI(
        resetProgressForIdle,
        progress,
        interactiveReady,
        sessionId,
        acknowledgeIdleProgressReset
      );
    },
    [acknowledgeIdleProgressReset, interactiveReady, progress]
  );

  React.useEffect(() => {
    if (session?.phase !== "complete") return;
    const abortedOpen = pendingOpenAbort.current;
    if (abortedOpen?.sessionId === session.id) {
      if (!abortedOpen.navigationDispatched) {
        abortedOpen.navigationDispatched = true;
        if (abortedOpen.bypassRemoval) {
          pendingRemovalBypass.current = session.toRoute;
        }
        invokeNavigation(session.id, false);
        abortedOpen.navigationFailed =
          callbacks.current?.sessionId === session.id &&
          callbacks.current.failureReported;
      }
      // Keep the restored source composition over the destination route until
      // the accepted back action has actually removed it.
      if (
        !abortedOpen.navigationFailed &&
        registry.current?.snapshot(session.toRoute)
      ) {
        return;
      }
    } else if (shouldDispatchNavigation(session)) {
      invokeNavigation(session.id, session.failure != null);
    }
    // A close keeps its source route composed at opacity zero until the
    // navigation action has actually removed that route. Clearing earlier
    // restores scene opacity while native-stack is still committing goBack(),
    // which exposes one stale detail frame at the end of the transition.
    const sourceRouteMounted =
      registry.current?.snapshot(session.fromRoute) != null;
    if (!canClearCompletedSession(session, sourceRouteMounted)) {
      return;
    }
    // Native restoration makes the reset invisible. Keep the completed session
    // and acceptance lock until the UI thread confirms the idle clock baseline.
    scheduleIdleProgressReset(session.id);
  }, [invokeNavigation, registryVersion, scheduleIdleProgressReset, session]);

  React.useEffect(() => {
    if (session?.phase !== "complete") return;
    const abortedOpen = pendingOpenAbort.current?.sessionId === session.id;
    const routeToRemove =
      session.direction === "close" && session.outcome !== "cancelled"
        ? session.fromRoute
        : abortedOpen
        ? session.toRoute
        : null;
    if (!routeToRemove || !registry.current?.snapshot(routeToRemove)) return;
    const { id: sessionId } = session;
    const timeout = setTimeout(() => {
      if (!registry.current?.snapshot(routeToRemove)) return;
      const current = callbacks.current;
      if (!current?.failureReported) {
        reportFailure({
          code: "navigation-error",
          message: `Dismiss navigation did not unmount route: ${routeToRemove}`,
          sessionId,
        });
      }
      scheduleIdleProgressReset(sessionId, true);
    }, positiveDeadline(phaseTimeoutMs, DEFAULT_PHASE_TIMEOUT));
    return () => clearTimeout(timeout);
  }, [
    phaseTimeoutMs,
    registryVersion,
    reportFailure,
    scheduleIdleProgressReset,
    session,
  ]);

  React.useEffect(() => {
    if (session || prearmSession || idleBoundary === "settled") return;
    if (idleBoundary === "busy") {
      // Flush authoritative app publications first. Their state updates batch
      // into the next render, but prearm waits one additional passive-effects
      // boundary so descendant refreshKey registrations can publish too.
      idleCallbacks.flush(() => !locked.current);
      setIdleBoundary("published");
      return;
    }
    setIdleBoundary("settled");
  }, [idleBoundary, idleCallbacks, prearmSession, session]);

  React.useEffect(
    () => () => {
      cancelDeferredMotionFrame();
      cancelAnimation(progress);
      pendingIdleProgressReset.current = null;
      interactiveReady.value = 0;
      locked.current = false;
      callbacks.current = null;
      pendingPrearmRequest.current = null;
      pendingOpenAbort.current = null;
      pendingRemovalBypass.current = null;
      idleCallbacks.clear();
    },
    [cancelDeferredMotionFrame, idleCallbacks, interactiveReady, progress]
  );

  const sceneRole = React.useCallback(
    (routeId: string) => {
      if (!session) return null;
      const hasBackdrop = session.elements.some(
        (element) => element.kind === "backdrop"
      );
      if (
        hasBackdrop &&
        (routeId === session.fromRoute || routeId === session.toRoute)
      ) {
        // The one-sided immutable backdrop fades its source residual over
        // the live routes. Keeping both route trees opaque is what makes that
        // reveal correct, instead of multiplying a second fade through
        // SharedTransitionScene.
        return "background";
      }
      if (routeId === session.fromRoute) {
        return session.direction === "close" ? "exiting" : "background";
      }
      if (routeId === session.toRoute) {
        return session.direction === "open" ? "entering" : "background";
      }
      return null;
    },
    [session]
  );

  // The scene travels only while an actual close session runs. sceneRole
  // cannot gate this: with a backdrop present both active routes read as
  // "background", so the closing route is named explicitly.
  const closingRoute =
    session?.direction === "close" ? session.fromRoute : null;
  const sessionHubId = session ? hubKeyForElements(session.elements) : null;
  /**
   * Teardown: the session is finished and its idle clock park is scheduled
   * from exactly this phase, so planes must already be off the live clock.
   */
  const sessionMotionOver = session?.phase === "complete";
  const context = React.useMemo<CoordinatorContextValue>(
    () => ({
      begin,
      cancelOpen,
      canBeginInteractive,
      cardProgress,
      closingRoute,
      consumeRemovalBypass,
      deferUntilIdle,
      dragHold,
      dragScale,
      dragX,
      dragY,
      draggableRoute,
      gestureProgress,
      gestureTranslationY,
      interactiveReady,
      invalidateReturnCapsule,
      progress,
      registerDismissGesture,
      registerScene,
      registerElement,
      sceneRole,
      sceneTravelTarget,
      sceneWidth,
      sceneHeight,
      settleInteractive,
      phase: session?.phase ?? "idle",
      direction: session?.direction ?? null,
      failure: session?.failure ?? null,
    }),
    [
      begin,
      cancelOpen,
      canBeginInteractive,
      cardProgress,
      closingRoute,
      consumeRemovalBypass,
      deferUntilIdle,
      dragHold,
      dragScale,
      dragX,
      dragY,
      draggableRoute,
      gestureProgress,
      gestureTranslationY,
      interactiveReady,
      invalidateReturnCapsule,
      progress,
      registerDismissGesture,
      registerElement,
      registerScene,
      sceneRole,
      sceneTravelTarget,
      sceneWidth,
      sceneHeight,
      settleInteractive,
      session?.direction,
      session?.failure,
      session?.phase,
    ]
  );

  // Deliberately excludes everything session-derived, so a phase transition
  // never re-renders the destination's shared elements.
  const registrationContext =
    React.useMemo<CoordinatorRegistrationContextValue>(
      () => ({ registerElement }),
      [registerElement]
    );

  const onRootAncestor = React.useCallback((node: SharedElementNode | null) => {
    rootAncestor.current = node;
  }, []);
  const onRootSnapshot = React.useCallback((node: SharedElementNode | null) => {
    rootSnapshot.current = node;
  }, []);
  const renderedElements = React.useMemo(
    () => [
      ...capsules.flatMap((retained) => {
        const ownsPrearm =
          prearmSession != null && retained === prearmingCapsule.current;
        const hubId = hubKeyForElements(retained.elements);
        return selectTransitionElementsForRender(
          ownsPrearm ? prearmSession : null,
          retained.elements
        ).map((element) => ({
          element,
          ownership: ownsPrearm ? ("prearm" as const) : ("dormant" as const),
          hubId,
        }));
      }),
      ...(session
        ? (() => {
            const hubId = hubKeyForElements(session.elements);
            return selectTransitionElementsForRender(session, []).map(
              (element) => ({
                element,
                ownership: "session" as const,
                hubId,
              })
            );
          })()
        : []),
    ],
    [capsules, prearmSession, session]
  );
  // Measurements live exactly as long as their planes: a transitionId that
  // left the render set can never be a close target again.
  React.useEffect(() => {
    const live = new Set(
      renderedElements.map(({ element }) => element.transitionId)
    );
    for (const key of surfaceStartRects.current.keys()) {
      if (!live.has(key)) surfaceStartRects.current.delete(key);
    }
  }, [renderedElements]);
  const backdropPlanes = React.useMemo(
    () => renderedElements.filter(({ element }) => element.kind === "backdrop"),
    [renderedElements]
  );
  const cardPlanes = React.useMemo(
    () => renderedElements.filter(({ element }) => element.kind !== "backdrop"),
    [renderedElements]
  );
  const trackingInteractiveGesture =
    session?.interaction === "interactive" &&
    (session.phase === "rearming" ||
      session.phase === "ready" ||
      session.phase === "interacting");
  // Once an open's motion has finished, the destination is committed and
  // already renders its final layout beneath the parked planes; swallowing
  // taps there reads as an unresponsive screen (the close button most
  // visibly). Only the phases that still own motion or native capture keep
  // the input shield.
  const settledAfterMotion =
    session != null &&
    session.direction === "open" &&
    (session.phase === "restoring" || session.phase === "complete");
  const blocking =
    session != null && !trackingInteractiveGesture && !settledAfterMotion;

  const renderTransitionPlane = ({
    element,
    ownership,
    hubId,
  }: (typeof renderedElements)[number]) => {
    const sessionOwned = ownership === "session";
    // The closing scene itself travels as the card. The source screen below
    // is detached mid-flight, so the backdrop plane is the ONLY source of
    // list pixels behind the traveling card: fade-out draws just its START
    // (source-list) residual at exactly the dismissed fraction, instead of
    // crossfading a stale fullscreen detail ghost over the moving card.
    const travelingBackdrop =
      element.kind === "backdrop" &&
      sessionOwned &&
      session?.direction === "close" &&
      sceneTravelTarget.value.ready === 1;
    const prearmOwned = ownership === "prearm";
    const captureSession = sessionOwned
      ? session
      : prearmOwned
      ? prearmSession
      : null;
    // A card held under the finger must not interpolate toward the source
    // rect; the backdrop must, so the source scene is revealed behind it.
    // Off a drag the two clocks are identical, so every automatic flight is
    // byte-for-byte what it was. When the scene itself travels, element
    // planes ride the late-phase clock instead (see its doc comment).
    const closeProgress =
      element.kind === "backdrop"
        ? reverseProgress
        : sessionOwned &&
          session?.direction === "close" &&
          sceneTravelTarget.value.ready === 1
        ? reverseTravelPlaneProgress
        : reverseCardProgress;
    return (
      <ReanimatedSharedElementTransition
        key={element.transitionId}
        progress={
          !sessionOwned
            ? dormantProgress
            : session?.direction === "close"
            ? closeProgress
            : element.kind === "backdrop"
            ? backdropLeadProgress
            : progress
        }
        transitionId={element.transitionId}
        hubId={element.kind === "element" ? hubId : undefined}
        active={
          captureSession != null &&
          isTransitionElementCaptureActive(captureSession, element)
        }
        retainCapture
        refreshRetainedEnd={
          prearmOwned ||
          (sessionOwned &&
            session?.retained === true &&
            session.prearmed !== true)
        }
        moveContent={
          prearmOwned || (sessionOwned && session?.direction === "close")
            ? "end"
            : "start"
        }
        // The immutable backdrop is already an opaque staging
        // plane at progress zero, and semantic leases were acquired
        // before it was captured. Never conceal its root host:
        // doing so also hides the newly mounted destination subtree
        // and produces a bare provider-background frame before
        // motion. Ordinary shared endpoints still conceal START.
        concealStart={element.kind !== "backdrop"}
        concealEnd={element.kind !== "backdrop"}
        // A plane paints only while a SESSION is animating it.
        //
        // Prearm and dormant planes are both parked on a retained capture
        // whose geometry matches the live view, so they contribute nothing but
        // a second synthesized shadow composited over the real one. And
        // "matches the live view" only holds while the live view stays put: a
        // parked clone is positioned in window coordinates and does not
        // scroll, so the moment its screen moves under it — a scroll, a
        // rubber-band, a late inset — the clone stays behind and reads as a
        // second, frozen copy of the card sitting on the page. Nothing
        // conceals the live view while a plane is parked, so hiding it costs
        // nothing.
        style={sessionOwned ? undefined : styles.hidden}
        start={element.start}
        end={element.end ?? undefined}
        animation={
          travelingBackdrop
            ? "fade-out"
            : session?.degraded && !element.end
            ? "fade-out"
            : element.config.animation ?? "move"
        }
        resize={element.config.resize ?? "auto"}
        align={element.config.align ?? "auto"}
        debug={element.config.debug}
        onMeasure={
          element.kind === "element"
            ? (event) => {
                const {
                  node,
                  layout,
                  style: measuredStyle,
                } = event.nativeEvent;
                if (node !== "startNode") return;
                surfaceStartRects.current.set(element.transitionId, {
                  x: layout.x,
                  y: layout.y,
                  width: layout.width,
                  height: layout.height,
                  radius: measuredStyle.borderRadius,
                });
              }
            : undefined
        }
        onLifecycle={(event) => {
          if (!captureSession) return;
          const lifecycleDispatch = prearmOwned ? prearmDispatch : dispatch;
          lifecycleDispatch({
            type: "lifecycle",
            sessionId: captureSession.id,
            event: event.nativeEvent as SharedTransitionLifecycle,
          });
        }}
      />
    );
  };

  return (
    <CoordinatorContext.Provider value={context}>
      <CoordinatorRegistrationContext.Provider value={registrationContext}>
        <GestureDetector gesture={dismissGesture}>
          <PrimitiveSharedElement onNode={onRootAncestor} style={styles.fill}>
            <View
              style={styles.fill}
              onLayout={(event) => {
                const { width, height } = event.nativeEvent.layout;
                sceneWidth.value = width;
                sceneHeight.value = height;
                const previous = lastSceneLayoutSize.current;
                lastSceneLayoutSize.current = { width, height };
                // A root size change (rotation, window resize/split-screen)
                // after the target was already captured means the retained
                // rect may no longer describe where the card actually is.
                // Native has no re-measure to refresh it against, so degrade
                // to the classic dissolve close rather than fly to a stale
                // rect. Harmless before any capture (`ready` is already 0)
                // and on the very first layout (nothing was captured yet).
                if (
                  previous &&
                  (previous.width !== width || previous.height !== height) &&
                  sceneTravelTarget.value.ready === 1
                ) {
                  sceneTravelTarget.value = {
                    ...sceneTravelTarget.value,
                    ready: 0,
                  };
                }
              }}
            >
              <PrimitiveSharedElement
                captureMode="hierarchy"
                onNode={onRootSnapshot}
                style={styles.fill}
              >
                <View
                  style={[
                    styles.fill,
                    backgroundColor !== "transparent"
                      ? { backgroundColor }
                      : null,
                  ]}
                  pointerEvents={blocking ? "none" : "auto"}
                  accessibilityElementsHidden={session != null}
                  importantForAccessibility={
                    session ? "no-hide-descendants" : "auto"
                  }
                >
                  {children}
                </View>
              </PrimitiveSharedElement>
              {renderedElements.length > 0 ? (
                <TransitionOverlay
                  blocking={blocking}
                  inputShieldOverlay={
                    session?.direction === "open" &&
                    (session.navigation === "action" ||
                      session.navigation === "fallback") &&
                    session.outcome !== "cancelled" &&
                    pendingOpenAbort.current?.sessionId !== session.id
                      ? inputShieldOverlay
                      : undefined
                  }
                >
                  {
                    // One Fabric commit per frame fans progress out natively
                    // to every element plane of a set. A hub lives as long as
                    // its RETAINED plane-set (not just the session): while no
                    // session owns the set it holds the parked clock, so the
                    // idle progress reset can never reach dormant planes.
                    // hubId — the planes' retained identity — never changes;
                    // only the hub's driving clock swaps. Backdrops run their
                    // own clock and stay on per-plane progress.
                    [
                      ...new Set(
                        renderedElements
                          .map(({ hubId }) => hubId)
                          .filter((id): id is string => id != null)
                      ),
                    ].map((hubId) => (
                      <SharedElementProgressHub
                        key={hubId}
                        hubId={hubId}
                        progress={
                          session == null || hubId !== sessionHubId
                            ? parkedProgress
                            : sessionMotionOver
                            ? session.direction === "close"
                              ? settledCloseProgress
                              : settledOpenProgress
                            : session.direction === "close"
                            ? sceneTravelTarget.value.ready === 1
                              ? reverseTravelPlaneProgress
                              : reverseCardProgress
                            : progress
                        }
                      />
                    ))
                  }
                  {backdropPlanes.map(renderTransitionPlane)}
                  {cardPlanes.length > 0 ? (
                    <DraggableTransitionPlanes
                      dragX={dragX}
                      dragY={dragY}
                      dragScale={dragScale}
                    >
                      {cardPlanes.map(renderTransitionPlane)}
                    </DraggableTransitionPlanes>
                  ) : null}
                </TransitionOverlay>
              ) : null}
            </View>
          </PrimitiveSharedElement>
        </GestureDetector>
      </CoordinatorRegistrationContext.Provider>
    </CoordinatorContext.Provider>
  );
}

/** Concise aliases for the native-stack subpath API. */
export const Provider = SharedTransitionProvider;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  overlay: { position: "absolute", inset: 0 },
  /** Keeps a plane's capture lifecycle alive while painting nothing. */
  hidden: { opacity: 0 },
});
