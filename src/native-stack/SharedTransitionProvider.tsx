import {
  SharedElement as PrimitiveSharedElement,
  type SharedElementNode,
} from "@hwhh/react-native-shared-element";
import { ReanimatedSharedElementTransition } from "@hwhh/react-native-shared-element/reanimated";
import * as React from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import {
  cancelAnimation,
  ReduceMotion,
  runOnJS,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
} from "react-native-reanimated";
import { scheduleOnUI } from "react-native-worklets";

import {
  consumeReturnCapsule,
  createRetainedCloseSession,
  createReturnCapsule,
  findReturnCapsule,
  normalizeRetainedDepth,
  retainReturnCapsule,
  type ReturnCapsule,
} from "./capsule";
import {
  CoordinatorContext,
  type CoordinatorContextValue,
  type SharedTransitionDismissRegistration,
} from "./context";
import {
  anchorInteractiveDismissProgress,
  dismissProgress,
  dismissProgressFromBaseline,
  shouldCommitDismiss,
} from "./dismissGesture";
import { IdleCallbackQueue } from "./idleQueue";
import { createProgressAnimation, motionDurationUpperBound } from "./motion";
import { immediateNavigationCallback, NavigationGate } from "./navigationGate";
import {
  exactNode,
  SharedElementRegistry,
  type RegistrationOwner,
  type RouteSnapshot,
} from "./registry";
import {
  isTransitionElementCaptureActive,
  selectTransitionElementsForRender,
} from "./renderSelection";
import {
  canClearCompletedSession,
  createSharedTransitionSession,
  initialSharedTransitionState,
  normalizeTransitionElements,
  sharedTransitionReducer,
  shouldDispatchNavigation,
  type SharedTransitionLifecycle,
  type SharedTransitionSession,
} from "./stateMachine";
import type {
  ResolvedSharedTransitionElement,
  SharedElementEndpoint,
  SharedTransitionFailure,
  SharedTransitionMotion,
  SharedTransitionRequest,
} from "./types";

const MAX_NATIVE_ID = 2_147_483_647;
const DEFAULT_PHASE_TIMEOUT = 2_000;
const DEFAULT_CLOSE_DESTINATION_GRACE = 180;
const DEFAULT_RESTORATION_TIMEOUT = 750;
const ANIMATION_DEADLINE_SLACK = 500;

type ReducedMotionMode = "system" | "always" | "never";

export type SharedTransitionProviderProps = React.PropsWithChildren<{
  phaseTimeoutMs?: number;
  /**
   * Time allowed for a close destination to remount after navigation. Missing
   * virtualized targets then degrade to an in-place fade-out.
   */
  closeDestinationGraceMs?: number;
  restorationTimeoutMs?: number;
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
  onFailure?: (failure: SharedTransitionFailure) => void;
}>;

type SessionCallbacks = {
  sessionId: number;
  navigation: NavigationGate;
  failureReported: boolean;
};

function TransitionOverlay({
  blocking,
  backgroundColor,
  children,
}: React.PropsWithChildren<{
  blocking: boolean;
  backgroundColor?: string;
}>) {
  const content = (
    <View
      collapsable={false}
      pointerEvents={blocking ? "auto" : "none"}
      style={[styles.overlay, backgroundColor ? { backgroundColor } : null]}
    >
      {children}
    </View>
  );

  // Keep transition primitives in their mounted Fabric surface. Reparenting
  // the native subtree into a separate window disables its direct-event
  // targets, so capture lifecycle events never reach JS.
  return content;
}

function positiveDeadline(value: number | undefined, fallback: number) {
  return Number.isFinite(value) && value != null && value >= 0
    ? value
    : fallback;
}

function transitionDuration(
  request: SharedTransitionRequest,
  elements: readonly ResolvedSharedTransitionElement[]
) {
  if (elements.length === 0) return 0;
  const fallback = request.direction === "open" ? 650 : 520;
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

function timeoutFailure(
  sessionId: number,
  phase: SharedTransitionSession["phase"]
): SharedTransitionFailure {
  if (
    phase === "capturing-backdrop" ||
    phase === "capturing-source" ||
    phase === "source-ready"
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
  closeDestinationGraceMs,
  restorationTimeoutMs,
  motion = "timing",
  backgroundColor = "transparent",
  maxRetainedDepth,
  reducedMotion = "system",
  onFailure,
}: SharedTransitionProviderProps) {
  const [state, dispatch] = React.useReducer(
    sharedTransitionReducer,
    initialSharedTransitionState
  );
  const retainedDepth = normalizeRetainedDepth(maxRetainedDepth);
  const [capsules, setCapsules] = React.useState<readonly ReturnCapsule[]>([]);
  React.useEffect(() => {
    setCapsules((current) =>
      current.length > retainedDepth ? current.slice(-retainedDepth) : current
    );
  }, [retainedDepth]);
  const [dismissRegistration, setDismissRegistration] = React.useState<{
    owner: RegistrationOwner;
    value: SharedTransitionDismissRegistration;
  } | null>(null);
  const [registryVersion, bumpRegistryVersion] = React.useReducer(
    (version) => version + 1,
    0
  );
  const registry = React.useRef<SharedElementRegistry | null>(null);
  if (!registry.current) {
    registry.current = new SharedElementRegistry(bumpRegistryVersion);
  }
  const session = state.session;
  const sessionRef = React.useRef(session);
  sessionRef.current = session;
  const callbacks = React.useRef<SessionCallbacks | null>(null);
  const locked = React.useRef(false);
  const nextSessionId = React.useRef(1);
  const nextTransitionId = React.useRef(1);
  const motionStarted = React.useRef<number | null>(null);
  const returningCapsule = React.useRef<ReturnCapsule | null>(null);
  const pendingInteractiveCommit = React.useRef<{
    commit: boolean;
    velocity: number;
  } | null>(null);
  const rootAncestor = React.useRef<SharedElementNode | null>(null);
  const rootSnapshot = React.useRef<SharedElementNode | null>(null);
  const [idleCallbacks] = React.useState(() => new IdleCallbackQueue());
  const progress = useSharedValue(0);
  const gestureProgress = useSharedValue(0);
  const gestureTranslationY = useSharedValue(0);
  const gestureBaselineTranslationY = useSharedValue(0);
  const interactiveReady = useSharedValue(0);
  const gestureStartX = useSharedValue(0);
  const gestureStartY = useSharedValue(0);
  const gestureSettled = useSharedValue(0);
  const gestureActivated = useSharedValue(0);
  const gestureAvailable = useSharedValue(0);
  const gestureDistance = useSharedValue(1);
  const gestureCommitIntent = useSharedValue(-1);
  const gestureReleaseVelocity = useSharedValue(0);
  const isClosing = session?.direction === "close";
  const visualProgress = useDerivedValue(() => {
    "worklet";
    return isClosing ? 1 - progress.value : progress.value;
  }, [isClosing]);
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
    (request: SharedTransitionRequest) => {
      if (locked.current) return false;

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
        duration = transitionDuration(request, elements);
      } catch (error) {
        invokeImmediate(request, {
          code: "invalid-request",
          message:
            error instanceof Error
              ? error.message
              : "Invalid transition request",
        });
        return true;
      }

      if (shouldReduceMotion || duration === 0) {
        // No overlay will ever run, so let apps use their ordinary route and
        // navigator options instead of permanently marking the route as a
        // coordinated one. The app-owned fallback remains optional.
        invokeImmediate(request, null, true);
        return true;
      }

      if (request.direction === "close") {
        const match = findReturnCapsule(capsules, request);
        if (!match) {
          invokeImmediate(request, null, true);
          return true;
        }
        const { capsule } = match;
        const id = nextSessionId.current++;
        locked.current = true;
        callbacks.current = {
          sessionId: id,
          navigation: new NavigationGate(
            request.action,
            request.fallback ?? null
          ),
          failureReported: false,
        };
        returningCapsule.current = capsule;
        pendingInteractiveCommit.current = null;
        motionStarted.current = null;
        progress.value = 0;
        if (request.interaction !== "interactive") {
          gestureProgress.value = 0;
          gestureTranslationY.value = 0;
        }
        gestureBaselineTranslationY.value = 0;
        interactiveReady.value = 0;
        dispatch({
          type: "begin",
          session: createRetainedCloseSession({
            id,
            capsule,
            duration,
            motion,
            interaction: request.interaction ?? "automatic",
          }),
        });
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
      returningCapsule.current = null;
      pendingInteractiveCommit.current = null;
      callbacks.current = {
        sessionId: id,
        navigation: new NavigationGate(
          request.action,
          request.fallback ?? null
        ),
        failureReported: false,
      };
      motionStarted.current = null;
      progress.value = 0;
      gestureProgress.value = 0;
      gestureTranslationY.value = 0;
      gestureBaselineTranslationY.value = 0;
      interactiveReady.value = 0;
      dispatch({ type: "begin", session });
      return true;
    },
    [
      capsules,
      gestureProgress,
      gestureBaselineTranslationY,
      gestureTranslationY,
      interactiveReady,
      invokeImmediate,
      motion,
      progress,
      shouldReduceMotion,
    ]
  );

  const canBeginInteractive = React.useCallback(
    (request: SharedTransitionRequest) => {
      return (
        !locked.current &&
        !shouldReduceMotion &&
        request.direction === "close" &&
        request.interaction === "interactive" &&
        findReturnCapsule(capsules, request) != null
      );
    },
    [capsules, shouldReduceMotion]
  );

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

  const registerDismissGesture = React.useCallback(
    (
      owner: RegistrationOwner,
      registration: SharedTransitionDismissRegistration | null
    ) => {
      setDismissRegistration((current) => {
        if (registration) return { owner, value: registration };
        return current?.owner === owner ? null : current;
      });
    },
    []
  );

  const registerScene = React.useCallback(
    (
      routeId: string,
      owner: RegistrationOwner,
      node: SharedElementNode | null
    ) => registry.current?.registerScene(routeId, owner, node),
    []
  );
  const registerElement = React.useCallback(
    (
      routeId: string,
      elementId: string,
      owner: RegistrationOwner,
      node: SharedElementNode | null
    ) => registry.current?.registerElement(routeId, elementId, owner, node),
    []
  );
  const deferUntilIdle = React.useCallback(
    (callback: () => void) => idleCallbacks.schedule(callback, !locked.current),
    [idleCallbacks]
  );

  React.useEffect(() => {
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
        session.elements.map((element) => element.config),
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
    [reportFailure]
  );

  const finishMotion = React.useCallback((sessionId: number) => {
    dispatch({ type: "finish-motion", sessionId });
  }, []);

  const cancelMotion = React.useCallback((sessionId: number) => {
    dispatch({ type: "cancel-motion", sessionId });
  }, []);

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
      // Retained endpoints can rearm after the finger has already moved.
      // Anchor on the UI thread so readiness begins at a continuous zero frame
      // instead of applying the accumulated translation as a single jump.
      scheduleOnUI(
        anchorInteractiveDismissProgress,
        gestureTranslationY,
        gestureBaselineTranslationY,
        progress,
        interactiveReady
      );
      return;
    }
    progress.value = createProgressAnimation({
      motion: sessionMotion,
      duration,
      reduceMotion:
        reducedMotion === "always"
          ? ReduceMotion.Always
          : reducedMotion === "never"
          ? ReduceMotion.Never
          : ReduceMotion.System,
      onComplete: (finished) => {
        "worklet";
        if (finished) runOnJS(finishMotion)(sessionId);
      },
    });
  }, [
    finishMotion,
    gestureBaselineTranslationY,
    gestureTranslationY,
    interactiveReady,
    invokeNavigation,
    progress,
    reducedMotion,
    session,
  ]);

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
      if (currentSession.phase !== "interacting") {
        pendingInteractiveCommit.current = { commit, velocity };
        return true;
      }
      pendingInteractiveCommit.current = null;
      const sessionId = currentSession.id;
      dispatch({ type: "settle-interaction", sessionId });
      interactiveReady.value = 0;
      cancelAnimation(progress);
      const remaining = commit ? 1 - progress.value : progress.value;
      const duration = Math.max(
        120,
        Math.round(currentSession.duration * remaining)
      );
      progress.value = createProgressAnimation({
        motion: currentSession.motion,
        duration,
        target: commit ? 1 : 0,
        velocity,
        reduceMotion:
          reducedMotion === "always"
            ? ReduceMotion.Always
            : reducedMotion === "never"
            ? ReduceMotion.Never
            : ReduceMotion.System,
        onComplete: (finished) => {
          "worklet";
          if (!finished) return;
          if (commit) runOnJS(finishMotion)(sessionId);
          else runOnJS(cancelMotion)(sessionId);
        },
      });
      return true;
    },
    [cancelMotion, finishMotion, interactiveReady, progress, reducedMotion]
  );

  React.useEffect(() => {
    if (
      session?.phase !== "interacting" ||
      session.interaction !== "interactive" ||
      pendingInteractiveCommit.current == null
    ) {
      return;
    }
    const pending = pendingInteractiveCommit.current;
    settleInteractive(pending.commit, pending.velocity);
  }, [session?.interaction, session?.phase, settleInteractive]);

  // The gesture object must not be replaced after activation. Keep its JS
  // bridge callbacks stable and read the current coordinator values via refs.
  const beginRef = React.useRef(begin);
  const canBeginInteractiveRef = React.useRef(canBeginInteractive);
  const settleInteractiveRef = React.useRef(settleInteractive);
  const dismissRegistrationRef = React.useRef(dismissRegistration);
  beginRef.current = begin;
  canBeginInteractiveRef.current = canBeginInteractive;
  settleInteractiveRef.current = settleInteractive;
  dismissRegistrationRef.current = dismissRegistration;

  const beginRegisteredDismiss = React.useCallback(() => {
    const registration = dismissRegistrationRef.current?.value;
    if (
      !registration ||
      !canBeginInteractiveRef.current(registration.request)
    ) {
      return;
    }
    gestureSettled.value = 0;
    if (!beginRef.current(registration.request)) return;

    // onEnd may reach the JS queue before React commits the new session. The
    // UI-thread intent is authoritative, so preserve it for the first
    // `interacting` render rather than leaving an orphaned drag session.
    if (gestureCommitIntent.value >= 0) {
      pendingInteractiveCommit.current = {
        commit: gestureCommitIntent.value === 1,
        velocity: gestureReleaseVelocity.value,
      };
    }
  }, [gestureCommitIntent, gestureReleaseVelocity, gestureSettled]);

  const settleRegisteredDismiss = React.useCallback(
    (commit: boolean, velocity: number) => {
      settleInteractiveRef.current(commit, velocity);
    },
    []
  );

  const dismissGestureEnabled =
    (dismissRegistration != null &&
      canBeginInteractive(dismissRegistration.value.request)) ||
    session?.interaction === "interactive";
  const dismissDistance = dismissRegistration?.value.distance ?? 1;
  const dismissScrollOffset = dismissRegistration?.value.scrollOffset;
  React.useLayoutEffect(() => {
    gestureAvailable.value = dismissGestureEnabled ? 1 : 0;
    gestureDistance.value = dismissDistance;
  }, [
    dismissDistance,
    dismissGestureEnabled,
    gestureAvailable,
    gestureDistance,
  ]);
  const dismissGesture = React.useMemo(
    () =>
      Gesture.Pan()
        .manualActivation(true)
        .onTouchesDown((event) => {
          "worklet";
          const touch = event.allTouches[0];
          if (!touch) return;
          gestureStartX.value = touch.absoluteX;
          gestureStartY.value = touch.absoluteY;
          gestureProgress.value = 0;
          gestureTranslationY.value = 0;
          gestureBaselineTranslationY.value = 0;
          gestureSettled.value = 0;
          gestureActivated.value = 0;
          gestureCommitIntent.value = -1;
          gestureReleaseVelocity.value = 0;
        })
        .onTouchesMove((event, stateManager) => {
          "worklet";
          if (gestureAvailable.value !== 1) {
            stateManager.fail();
            return;
          }
          const touch = event.allTouches[0];
          if (!touch) return;
          const deltaX = touch.absoluteX - gestureStartX.value;
          const deltaY = touch.absoluteY - gestureStartY.value;
          if (deltaY > 6 && Math.abs(deltaY) > Math.abs(deltaX) * 1.15) {
            if ((dismissScrollOffset?.value ?? 0) > 0.5) {
              stateManager.fail();
            } else {
              if (gestureActivated.value !== 0) return;
              gestureActivated.value = 1;
              stateManager.activate();
              runOnJS(beginRegisteredDismiss)();
            }
          } else if (deltaY < -6 || Math.abs(deltaX) > 12) {
            stateManager.fail();
          }
        })
        .onUpdate((event) => {
          "worklet";
          const translation = Math.max(0, event.translationY);
          const next = dismissProgress(translation, gestureDistance.value);
          gestureTranslationY.value = translation;
          gestureProgress.value = next;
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
          const commit = shouldCommitDismiss(
            gestureProgress.value,
            event.velocityY
          );
          const velocity = Number.isFinite(event.velocityY)
            ? event.velocityY / gestureDistance.value
            : 0;
          gestureCommitIntent.value = commit ? 1 : 0;
          gestureReleaseVelocity.value = velocity;
          runOnJS(settleRegisteredDismiss)(commit, velocity);
        })
        .onFinalize(() => {
          "worklet";
          if (gestureActivated.value === 0 || gestureSettled.value !== 0) {
            return;
          }
          gestureSettled.value = 1;
          gestureCommitIntent.value = 0;
          gestureReleaseVelocity.value = 0;
          runOnJS(settleRegisteredDismiss)(false, 0);
        }),
    [
      beginRegisteredDismiss,
      dismissScrollOffset,
      gestureActivated,
      gestureAvailable,
      gestureBaselineTranslationY,
      gestureCommitIntent,
      gestureDistance,
      gestureProgress,
      gestureReleaseVelocity,
      gestureSettled,
      gestureStartX,
      gestureStartY,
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
    session.elements.some((element) => !element.end);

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
      cancelAnimation(progress);
      // A failed session still settles the route composition onto its requested
      // destination. Navigation (when it has not already happened) is claimed
      // only after native restoration, so no route can unmount a leased host.
      progress.value =
        session.direction === "close" && session.outcome === "cancelled"
          ? 0
          : 1;
    }
  }, [progress, reportFailure, session]);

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
        ? motionDurationUpperBound(sessionMotion, duration) +
          ANIMATION_DEADLINE_SLACK
        : positiveDeadline(phaseTimeoutMs, DEFAULT_PHASE_TIMEOUT);
    const timeout = setTimeout(() => {
      dispatch({
        type: "fail",
        sessionId,
        expectedPhase: phase,
        failure: timeoutFailure(sessionId, phase),
      });
    }, delay);
    return () => clearTimeout(timeout);
  }, [
    phaseTimeoutMs,
    restorationTimeoutMs,
    session?.duration,
    session?.id,
    session?.motion,
    session?.phase,
  ]);

  React.useEffect(() => {
    if (session?.phase !== "complete") return;
    if (shouldDispatchNavigation(session)) {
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
    if (
      session.direction === "open" &&
      !session.failure &&
      session.outcome !== "cancelled" &&
      registry.current?.snapshot(session.toRoute)
    ) {
      try {
        const completedCapsule = createReturnCapsule(session);
        setCapsules((current) =>
          retainReturnCapsule(current, completedCapsule, retainedDepth)
        );
      } catch {
        // Preserve any parent return sessions if this opening cannot retain.
      }
    } else if (
      session.direction === "close" &&
      session.outcome === "cancelled" &&
      !session.failure &&
      returningCapsule.current
    ) {
      const cancelledCapsule = returningCapsule.current;
      setCapsules((current) =>
        retainReturnCapsule(current, cancelledCapsule, retainedDepth)
      );
    }
    returningCapsule.current = null;
    // Make the acceptance lock and public phase change one atomic boundary.
    // Descendant passive effects observe the next `idle` render before this
    // provider's later passive effects run, so clearing only after session=null
    // creates a one-turn window where begin() still rejects an apparently-idle
    // coordinator (notably a queued hardware-back retry).
    const current = callbacks.current;
    if (current?.sessionId === session.id) callbacks.current = null;
    locked.current = false;
    motionStarted.current = null;
    pendingInteractiveCommit.current = null;
    interactiveReady.value = 0;
    dispatch({ type: "clear", sessionId: session.id });
  }, [
    interactiveReady,
    invokeNavigation,
    registryVersion,
    retainedDepth,
    session,
  ]);

  React.useEffect(() => {
    if (
      session?.phase !== "complete" ||
      session.direction !== "close" ||
      session.outcome === "cancelled" ||
      !registry.current?.snapshot(session.fromRoute)
    ) {
      return;
    }
    const { id: sessionId, fromRoute } = session;
    const timeout = setTimeout(() => {
      if (!registry.current?.snapshot(fromRoute)) return;
      const current = callbacks.current;
      if (!current?.failureReported) {
        reportFailure({
          code: "navigation-error",
          message: `Close navigation did not unmount route: ${fromRoute}`,
          sessionId,
        });
      }
      if (current?.sessionId === sessionId) callbacks.current = null;
      returningCapsule.current = null;
      pendingInteractiveCommit.current = null;
      interactiveReady.value = 0;
      motionStarted.current = null;
      locked.current = false;
      dispatch({ type: "clear", sessionId });
    }, positiveDeadline(phaseTimeoutMs, DEFAULT_PHASE_TIMEOUT));
    return () => clearTimeout(timeout);
  }, [
    interactiveReady,
    phaseTimeoutMs,
    registryVersion,
    reportFailure,
    session,
  ]);

  React.useEffect(() => {
    if (!session) idleCallbacks.flush(() => !locked.current);
  }, [idleCallbacks, session]);

  React.useEffect(
    () => () => {
      cancelAnimation(progress);
      interactiveReady.value = 0;
      locked.current = false;
      callbacks.current = null;
      idleCallbacks.clear();
    },
    [idleCallbacks, interactiveReady, progress]
  );

  const sceneRole = React.useCallback(
    (routeId: string) => {
      if (!session) return null;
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

  const context = React.useMemo<CoordinatorContextValue>(
    () => ({
      begin,
      canBeginInteractive,
      deferUntilIdle,
      gestureProgress,
      gestureTranslationY,
      interactiveReady,
      invalidateReturnCapsule,
      progress,
      registerDismissGesture,
      registerScene,
      registerElement,
      sceneRole,
      settleInteractive,
      phase: session?.phase ?? "idle",
      direction: session?.direction ?? null,
      failure: session?.failure ?? null,
    }),
    [
      begin,
      canBeginInteractive,
      deferUntilIdle,
      gestureProgress,
      gestureTranslationY,
      interactiveReady,
      invalidateReturnCapsule,
      progress,
      registerDismissGesture,
      registerElement,
      registerScene,
      sceneRole,
      settleInteractive,
      session?.direction,
      session?.failure,
      session?.phase,
    ]
  );

  const onRootAncestor = React.useCallback((node: SharedElementNode | null) => {
    rootAncestor.current = node;
  }, []);
  const onRootSnapshot = React.useCallback((node: SharedElementNode | null) => {
    rootSnapshot.current = node;
  }, []);
  const renderedElements = React.useMemo(
    () => [
      ...capsules.flatMap((retained) =>
        selectTransitionElementsForRender(null, retained.elements).map(
          (element) => ({ element, sessionOwned: false })
        )
      ),
      ...selectTransitionElementsForRender(session, []).map((element) => ({
        element,
        sessionOwned: true,
      })),
    ],
    [capsules, session]
  );
  const trackingInteractiveGesture =
    session?.interaction === "interactive" &&
    (session.phase === "rearming" ||
      session.phase === "ready" ||
      session.phase === "interacting");
  const blocking = session != null && !trackingInteractiveGesture;
  const overlayCaptureBackground =
    session?.direction === "open" &&
    (session.phase === "capturing-source" ||
      session.phase === "capturing-backdrop" ||
      session.phase === "source-ready" ||
      session.phase === "waiting-destination")
      ? backgroundColor
      : undefined;

  return (
    <CoordinatorContext.Provider value={context}>
      <GestureDetector gesture={dismissGesture}>
        <PrimitiveSharedElement onNode={onRootAncestor} style={styles.fill}>
          <View style={styles.fill}>
            <PrimitiveSharedElement onNode={onRootSnapshot} style={styles.fill}>
              <View
                style={styles.fill}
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
                backgroundColor={overlayCaptureBackground}
              >
                {renderedElements.map(({ element, sessionOwned }) => (
                  <ReanimatedSharedElementTransition
                    key={element.transitionId}
                    progress={
                      sessionOwned && session ? visualProgress : progress
                    }
                    transitionId={element.transitionId}
                    active={
                      sessionOwned &&
                      isTransitionElementCaptureActive(session, element)
                    }
                    retainCapture
                    refreshRetainedEnd={
                      sessionOwned &&
                      session?.retained === true &&
                      element.kind === "element"
                    }
                    moveContent={
                      sessionOwned && session?.direction === "close"
                        ? "end"
                        : "start"
                    }
                    concealStart={
                      element.kind !== "backdrop" ||
                      (session?.direction === "open" &&
                        session.phase !== "ready" &&
                        session.phase !== "animating" &&
                        session.phase !== "restoring" &&
                        session.phase !== "complete")
                    }
                    start={element.start}
                    end={element.end ?? undefined}
                    animation={
                      session?.degraded && !element.end
                        ? "fade-out"
                        : element.config.animation ?? "move"
                    }
                    resize={element.config.resize ?? "auto"}
                    align={element.config.align ?? "auto"}
                    debug={element.config.debug}
                    onLifecycle={(event) => {
                      if (!sessionOwned || !session) return;
                      dispatch({
                        type: "lifecycle",
                        sessionId: session.id,
                        event: event.nativeEvent as SharedTransitionLifecycle,
                      });
                    }}
                  />
                ))}
              </TransitionOverlay>
            ) : null}
          </View>
        </PrimitiveSharedElement>
      </GestureDetector>
    </CoordinatorContext.Provider>
  );
}

/** Concise aliases for the native-stack subpath API. */
export const Provider = SharedTransitionProvider;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  overlay: { position: "absolute", inset: 0 },
});
