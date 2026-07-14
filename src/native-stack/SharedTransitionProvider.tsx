import { type SharedElementNode } from "@hwhh/react-native-shared-element";
import { ReanimatedSharedElementTransition } from "@hwhh/react-native-shared-element/reanimated";
import * as React from "react";
import { AccessibilityInfo, Platform, StyleSheet, View } from "react-native";
import {
  cancelAnimation,
  ReduceMotion,
  runOnJS,
  useReducedMotion,
  useSharedValue,
} from "react-native-reanimated";
import { FullWindowOverlay } from "react-native-screens";

import { CoordinatorContext, type CoordinatorContextValue } from "./context";
import { IdleCallbackQueue } from "./idleQueue";
import { createProgressAnimation, motionDurationUpperBound } from "./motion";
import { immediateNavigationCallback, NavigationGate } from "./navigationGate";
import {
  SharedElementRegistry,
  type RegistrationOwner,
  type RouteSnapshot,
} from "./registry";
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
  reducedMotion?: ReducedMotionMode;
  onFailure?: (failure: SharedTransitionFailure) => void;
}>;

type SessionCallbacks = {
  sessionId: number;
  navigation: NavigationGate;
  failureReported: boolean;
};

function TransitionOverlay({ children }: React.PropsWithChildren) {
  const content = (
    <View collapsable={false} pointerEvents="auto" style={styles.overlay}>
      {children}
    </View>
  );

  // Native-stack modal screens live above the React root on iOS. Render the
  // transition surface directly under the UIWindow so it cannot be occluded
  // by the destination view controller. The explicit native view also absorbs
  // input for the complete session, including controls outside the provider's
  // React subtree. Android uses the same shield as its top absolute sibling.
  return Platform.OS === "ios" ? (
    <FullWindowOverlay>{content}</FullWindowOverlay>
  ) : (
    content
  );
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
  if (phase === "capturing-source" || phase === "source-ready") {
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
  reducedMotion = "system",
  onFailure,
}: SharedTransitionProviderProps) {
  const [state, dispatch] = React.useReducer(
    sharedTransitionReducer,
    initialSharedTransitionState
  );
  const [registryVersion, bumpRegistryVersion] = React.useReducer(
    (version) => version + 1,
    0
  );
  const registry = React.useRef<SharedElementRegistry | null>(null);
  if (!registry.current) {
    registry.current = new SharedElementRegistry(bumpRegistryVersion);
  }
  const session = state.session;
  const callbacks = React.useRef<SessionCallbacks | null>(null);
  const locked = React.useRef(false);
  const nextSessionId = React.useRef(1);
  const nextTransitionId = React.useRef(1);
  const motionStarted = React.useRef<number | null>(null);
  const [idleCallbacks] = React.useState(() => new IdleCallbackQueue());
  const progress = useSharedValue(0);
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

      if (nextTransitionId.current + activeElements.length > MAX_NATIVE_ID) {
        nextTransitionId.current = 1;
      }
      const id = nextSessionId.current++;
      const firstTransitionId = nextTransitionId.current;
      nextTransitionId.current += activeElements.length;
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
      });

      locked.current = true;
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
      dispatch({ type: "begin", session });
      return true;
    },
    [invokeImmediate, motion, progress, shouldReduceMotion]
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
    // Deactivate every native overlay at p=1. Close navigation remains
    // deferred until every endpoint has acknowledged restoration.
    dispatch({ type: "finish-motion", sessionId });
  }, []);

  React.useEffect(() => {
    if (!session) return;
    if (session.phase === "source-ready") {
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
  }, [finishMotion, invokeNavigation, progress, reducedMotion, session]);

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
      progress.value = 1;
    }
  }, [progress, reportFailure, session]);

  React.useEffect(() => {
    if (!session || session.phase === "complete") return;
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
    // Make the acceptance lock and public phase change one atomic boundary.
    // Descendant passive effects observe the next `idle` render before this
    // provider's later passive effects run, so clearing only after session=null
    // creates a one-turn window where begin() still rejects an apparently-idle
    // coordinator (notably a queued hardware-back retry).
    const current = callbacks.current;
    if (current?.sessionId === session.id) callbacks.current = null;
    locked.current = false;
    motionStarted.current = null;
    dispatch({ type: "clear", sessionId: session.id });
  }, [invokeNavigation, registryVersion, session]);

  React.useEffect(() => {
    if (
      session?.phase !== "complete" ||
      session.direction !== "close" ||
      !registry.current?.snapshot(session.fromRoute)
    ) {
      return;
    }
    const { id: sessionId, fromRoute } = session;
    const timeout = setTimeout(() => {
      if (!registry.current?.snapshot(fromRoute)) return;
      reportFailure({
        code: "navigation-error",
        message: `Close navigation did not unmount route: ${fromRoute}`,
        sessionId,
      });
      dispatch({ type: "clear", sessionId });
    }, positiveDeadline(phaseTimeoutMs, DEFAULT_PHASE_TIMEOUT));
    return () => clearTimeout(timeout);
  }, [phaseTimeoutMs, registryVersion, reportFailure, session]);

  React.useEffect(() => {
    if (session || !callbacks.current) return;
    callbacks.current = null;
    locked.current = false;
    motionStarted.current = null;
  }, [session]);

  React.useEffect(() => {
    if (!session) idleCallbacks.flush(() => !locked.current);
  }, [idleCallbacks, session]);

  React.useEffect(
    () => () => {
      cancelAnimation(progress);
      locked.current = false;
      callbacks.current = null;
      idleCallbacks.clear();
    },
    [idleCallbacks, progress]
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
      deferUntilIdle,
      progress,
      registerScene,
      registerElement,
      sceneRole,
      phase: session?.phase ?? "idle",
      direction: session?.direction ?? null,
      failure: session?.failure ?? null,
    }),
    [
      begin,
      deferUntilIdle,
      progress,
      registerElement,
      registerScene,
      sceneRole,
      session?.direction,
      session?.failure,
      session?.phase,
    ]
  );

  return (
    <CoordinatorContext.Provider value={context}>
      <View style={styles.fill}>
        <View
          style={styles.fill}
          pointerEvents={session ? "none" : "auto"}
          accessibilityElementsHidden={session != null}
          importantForAccessibility={session ? "no-hide-descendants" : "auto"}
        >
          {children}
        </View>
        {session ? (
          <TransitionOverlay>
            {session.elements.map((element) => (
              <ReanimatedSharedElementTransition
                key={`${session.id}:${element.config.id}`}
                progress={progress}
                transitionId={element.transitionId}
                active={session.active}
                start={element.start}
                end={element.end ?? undefined}
                animation={
                  session.degraded && !element.end
                    ? "fade-out"
                    : element.config.animation ?? "move"
                }
                resize={element.config.resize ?? "auto"}
                align={element.config.align ?? "auto"}
                debug={element.config.debug}
                onLifecycle={(event) => {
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
    </CoordinatorContext.Provider>
  );
}

/** Concise aliases for the native-stack subpath API. */
export const Provider = SharedTransitionProvider;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  overlay: { position: "absolute", inset: 0 },
});
