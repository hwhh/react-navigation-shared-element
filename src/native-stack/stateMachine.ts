import { nodeIdentity, sameIdentity, sameNode } from "./registry";
import type {
  ResolvedSharedTransitionElement,
  SharedElementEndpoint,
  SharedElementIdentity,
  SharedTransitionDirection,
  SharedTransitionElement,
  SharedTransitionFailure,
  SharedTransitionFailureCode,
  SharedTransitionInteraction,
  SharedTransitionMotion,
  SharedTransitionPhase,
} from "./types";

export type SharedTransitionLifecyclePhase =
  | "start-ready"
  | "end-ready"
  | "ready"
  | "restored"
  | "capture-failed";

export type SharedTransitionLifecycle = Readonly<{
  transitionId: number;
  phase: SharedTransitionLifecyclePhase;
  reason: string;
  startNode: SharedElementIdentity;
  endNode: SharedElementIdentity;
}>;

export type SessionElement = Readonly<{
  kind: "backdrop" | "element";
  config: ResolvedSharedTransitionElement;
  transitionId: number;
  start: SharedElementEndpoint;
  end: SharedElementEndpoint | null;
  startReady: boolean;
  endReady: boolean;
  ready: boolean;
  restored: boolean;
}>;

export type NavigationDispatch = "pending" | "deferred" | "action" | "fallback";
export type SharedTransitionOutcome = "pending" | "committed" | "cancelled";

export type SharedTransitionSession = Readonly<{
  id: number;
  direction: SharedTransitionDirection;
  fromRoute: string;
  toRoute: string;
  duration: number;
  motion: SharedTransitionMotion;
  interaction: SharedTransitionInteraction;
  retained: boolean;
  /** A retained close can start from an idle-refreshed native capture. */
  prearmed?: boolean;
  outcome: SharedTransitionOutcome;
  phase: Exclude<SharedTransitionPhase, "idle">;
  navigation: NavigationDispatch;
  active: boolean;
  /** True when one or more close targets degrade to source-only fade-out. */
  degraded: boolean;
  elements: readonly SessionElement[];
  failure: SharedTransitionFailure | null;
}>;

export type SharedTransitionState = Readonly<{
  session: SharedTransitionSession | null;
}>;

export type SharedTransitionAction =
  | { type: "begin"; session: SharedTransitionSession }
  | {
      type: "sync-destination";
      sessionId: number;
      endpoints: ReadonlyMap<string, SharedElementEndpoint | null>;
    }
  | {
      type: "lifecycle";
      sessionId: number;
      event: SharedTransitionLifecycle;
    }
  | {
      type: "navigation-dispatched";
      sessionId: number;
      dispatch: Extract<NavigationDispatch, "action" | "fallback">;
    }
  | { type: "start-motion"; sessionId: number }
  | { type: "park-retained"; sessionId: number }
  | { type: "settle-interaction"; sessionId: number }
  | { type: "degrade-missing-destination"; sessionId: number }
  | { type: "finish-motion"; sessionId: number }
  | { type: "cancel-motion"; sessionId: number }
  | { type: "destination-revealed"; sessionId: number }
  | {
      type: "fail";
      sessionId: number;
      expectedPhase?: SharedTransitionSession["phase"];
      /** Reject a queued capture timeout after accepted same-phase progress. */
      expectedCaptureMilestone?: string;
      failure: SharedTransitionFailure;
    }
  | {
      type: "force-complete";
      sessionId: number;
      failure?: SharedTransitionFailure;
    }
  | {
      /**
       * Atomically replaces a cleanly finished open with a retained close
       * built from the open's own elements, so a dismiss that arrives during
       * the open's settle window reuses the already-captured planes instead
       * of waiting for teardown, idle acknowledgement, and prearm.
       */
      type: "interrupt-open";
      sessionId: number;
      session: SharedTransitionSession;
    }
  | { type: "clear"; sessionId: number };

export const initialSharedTransitionState: SharedTransitionState = {
  session: null,
};

export function shouldDispatchNavigation(
  session: SharedTransitionSession
): boolean {
  return (
    (session.phase === "complete" ||
      session.phase === "committing-navigation") &&
    session.outcome !== "cancelled" &&
    (session.navigation === "pending" || session.navigation === "deferred")
  );
}

/**
 * Opening settles onto a route that remains mounted. Closing must retain its
 * zero-opacity source composition until native-stack has actually removed that
 * route, otherwise clearing the session exposes a stale source frame.
 */
export function canClearCompletedSession(
  session: SharedTransitionSession,
  sourceRouteMounted: boolean
): boolean {
  return (
    session.phase === "complete" &&
    (session.direction === "open" ||
      session.outcome === "cancelled" ||
      (session.failure != null &&
        (session.navigation === "action" ||
          session.navigation === "fallback")) ||
      !sourceRouteMounted)
  );
}

/**
 * True while an open can hand its planes to a close without any new capture.
 *
 * The window is "motion complete, session not yet cleared": in `restoring`
 * and `complete` the session is inactive, so every native host has already
 * performed its synchronous restore-and-retain — reactivating those hosts is
 * the same dormant-reactivation sequence a post-idle retained close uses.
 * The backdrop requirement is a rendering invariant, not a capture one: with
 * a backdrop both live routes compose at full opacity, so parking the shared
 * clock between the conversion's commits changes no visible pixel; without
 * one the entering scene's opacity follows the clock directly and the park
 * would blank the live destination for a frame.
 */
export function canInterruptOpenSession(
  session: SharedTransitionSession
): boolean {
  return (
    session.direction === "open" &&
    !session.retained &&
    (session.phase === "restoring" || session.phase === "complete") &&
    session.failure == null &&
    session.outcome !== "cancelled" &&
    (session.navigation === "action" || session.navigation === "fallback") &&
    session.elements.some((element) => element.kind === "backdrop") &&
    session.elements.every(
      (element) => element.kind === "backdrop" || element.end != null
    )
  );
}

const emptyIdentity: SharedElementIdentity = {
  nodeHandle: 0,
  surfaceId: 0,
  mountGeneration: 0,
};

export type SourceCaptureStage = "foreground" | "surface" | "complete";

const CAPTURE_INACTIVITY_PHASES = new Set<SharedTransitionSession["phase"]>([
  "capturing-source",
  "capturing-backdrop",
  "waiting-destination",
  "rearming",
]);

function endpointIdentityKey(endpoint: SharedElementEndpoint | null) {
  if (!endpoint) return "-";
  const identityKey = (identity: SharedElementIdentity) =>
    `${identity.nodeHandle}:${identity.surfaceId}:${identity.mountGeneration}`;
  return `${identityKey(nodeIdentity(endpoint.node))}@${identityKey(
    nodeIdentity(endpoint.ancestor)
  )}`;
}

/**
 * Stable token for meaningful progress inside a serialized capture phase.
 *
 * The provider uses this as an inactivity deadline key and includes the same
 * token in the eventual timeout action. That second check closes the narrow
 * race where an old timer callback is already queued while React cleans up its
 * effect after an accepted lifecycle update.
 */
export function captureInactivityMilestone(
  session: SharedTransitionSession | null
) {
  if (!session || !CAPTURE_INACTIVITY_PHASES.has(session.phase)) return null;
  return `${session.phase}|${session.elements
    .map(
      (element) =>
        `${element.transitionId}:${endpointIdentityKey(element.end)}:${
          element.startReady ? 1 : 0
        }:${element.endReady ? 1 : 0}:${element.ready ? 1 : 0}`
    )
    .join("|")}`;
}

/**
 * Semantic surfaces snapshot their descendants, so nested foreground leases
 * must settle first. Chrome surfaces only capture their own style and geometry;
 * they can be measured alongside nested semantic elements without duplicating
 * descendant pixels.
 */
export function surfaceCaptureNeedsForegroundBarrier(
  element: SessionElement,
  side: "start" | "end"
): boolean {
  if (element.kind !== "element" || element.config.layer !== "surface") {
    return false;
  }
  return element[side]?.node.captureMode !== "chrome";
}

function foregroundDestinationCaptureSettled(session: SharedTransitionSession) {
  return session.elements
    .filter(
      (element) =>
        element.kind === "element" && element.config.layer !== "surface"
    )
    .every((element) => (element.end ? element.endReady : element.ready));
}

/** True while a retained element is intentionally inactive behind a barrier. */
export function retainedCaptureIsStaged(
  session: SharedTransitionSession,
  element: SessionElement
) {
  if (!session.retained) return false;
  if (element.kind === "backdrop") {
    return session.elements
      .filter((candidate) => candidate.kind === "element")
      .some((candidate) => !candidate.ready);
  }
  return (
    element.config.layer === "surface" &&
    surfaceCaptureNeedsForegroundBarrier(element, "end") &&
    !foregroundDestinationCaptureSettled(session)
  );
}

/**
 * One source phase, with two deterministic native capture barriers. Foreground
 * leases must exist before a semantic parent surface is allowed to snapshot
 * them. Pixel-free chrome surfaces share the foreground barrier.
 */
export function sourceCaptureStage(
  elements: readonly SessionElement[]
): SourceCaptureStage {
  const sources = elements.filter((element) => element.kind === "element");
  const foreground = sources.filter(
    (element) => element.config.layer !== "surface"
  );
  const surfaces = sources.filter(
    (element) => element.config.layer === "surface"
  );
  if (!foreground.every((element) => element.startReady)) {
    if (
      surfaces.length > 0 &&
      surfaces.every(
        (element) => !surfaceCaptureNeedsForegroundBarrier(element, "start")
      )
    ) {
      return "surface";
    }
    return "foreground";
  }
  return surfaces.every((element) => element.startReady)
    ? "complete"
    : "surface";
}

function allReady(session: SharedTransitionSession) {
  return session.elements.every((element) => element.ready);
}

function deriveReadiness(
  session: SharedTransitionSession
): SharedTransitionSession {
  if (
    session.phase === "restoring" ||
    session.phase === "complete" ||
    session.phase === "interacting" ||
    session.phase === "animating" ||
    session.phase === "ready" ||
    session.phase === "committing-navigation"
  ) {
    return session;
  }
  let backdrop = session.elements.find(
    (element) => element.kind === "backdrop"
  );
  if (session.retained) {
    return {
      ...session,
      phase: allReady(session) ? "ready" : "rearming",
    };
  }
  if (
    backdrop &&
    !backdrop.end &&
    (session.navigation === "action" || session.navigation === "fallback") &&
    session.elements
      .filter((element) => element.kind === "element")
      .every((element) => element.end != null && element.ready)
  ) {
    // Pair the same stable provider root only after destination semantic and
    // surface leases are active. This state change is atomic with readiness:
    // there is no effect window where registry churn can race a stale root
    // capture, and the state always matches the exact native endpoint props.
    const elements = session.elements.map((element) =>
      element.kind === "backdrop"
        ? {
            ...element,
            config: { ...element.config, animation: "fade" as const },
            end: element.start,
            endReady: false,
            ready: false,
            restored: false,
          }
        : element
    );
    session = { ...session, elements };
    backdrop = elements.find((element) => element.kind === "backdrop");
  }
  if (sourceCaptureStage(session.elements) !== "complete") {
    return session.phase === "capturing-source"
      ? session
      : { ...session, phase: "capturing-source" };
  }
  // The renderer mounts foreground lanes first, then surface lanes while
  // keeping the foreground leases alive. Only after both barriers may the
  // scene backdrop capture the source with all shared pixels removed.
  if (backdrop && !backdrop.end && !backdrop.ready) {
    return session.phase === "capturing-backdrop"
      ? session
      : { ...session, phase: "capturing-backdrop" };
  }
  if (session.navigation === "pending") {
    return { ...session, phase: "source-ready" };
  }
  // Once navigation has mounted the entering route, the same stable provider
  // root is captured again with destination semantic leases active. Motion
  // cannot begin until that residual END exists and is immutable.
  if (backdrop && !backdrop.end) {
    return session.phase === "waiting-destination"
      ? session
      : { ...session, phase: "waiting-destination" };
  }
  if (
    backdrop?.end &&
    !backdrop.ready &&
    session.elements
      .filter((element) => element.kind === "element")
      .every((element) => element.ready)
  ) {
    // Destination semantics and the destination residual are independent
    // native barriers. Giving the residual its own phase also gives its
    // bounded hierarchy capture a fresh deadline instead of sharing whatever
    // remains of the destination-element timeout.
    return session.phase === "capturing-backdrop"
      ? session
      : { ...session, phase: "capturing-backdrop" };
  }
  return {
    ...session,
    phase: allReady(session) ? "ready" : "waiting-destination",
  };
}

function failure(
  session: SharedTransitionSession,
  code: SharedTransitionFailureCode,
  message: string,
  elementId?: string,
  nativeReason?: string
): SharedTransitionSession {
  return {
    ...session,
    phase: "restoring",
    active: false,
    outcome:
      session.direction === "close" &&
      session.interaction === "interactive" &&
      session.outcome === "pending"
        ? "cancelled"
        : session.outcome,
    failure: {
      code,
      message,
      sessionId: session.id,
      elementId,
      nativeReason,
    },
    elements: session.elements.map((element) => ({
      ...element,
      // A retained tier that never crossed its activation barrier owns no
      // visibility lease for this attempt and cannot emit a restored pulse.
      restored: retainedCaptureIsStaged(session, element),
    })),
  };
}

function sameEndpoint(
  first: SharedElementEndpoint | null,
  second: SharedElementEndpoint | null
) {
  return (
    first === second ||
    (!!first &&
      !!second &&
      sameNode(first.node, second.node) &&
      sameNode(first.ancestor, second.ancestor))
  );
}

function lifecycleMatches(
  element: SessionElement,
  event: SharedTransitionLifecycle
) {
  if (!sameIdentity(nodeIdentity(element.start.node), event.startNode)) {
    return false;
  }
  const expectedEnd = element.end
    ? nodeIdentity(element.end.node)
    : emptyIdentity;
  return sameIdentity(expectedEnd, event.endNode);
}

export function normalizeTransitionElements(
  elements: readonly SharedTransitionElement[]
): readonly ResolvedSharedTransitionElement[] {
  if (elements.length === 0) {
    throw new Error("A shared transition requires at least one element");
  }
  const ids = new Set<string>();
  const sourceIds = new Set<string>();
  const destinationIds = new Set<string>();

  return elements.map((element) => {
    const config = typeof element === "string" ? { id: element } : element;
    const fromId = config.fromId ?? config.id;
    const toId = config.toId ?? config.id;
    for (const [kind, value] of [
      ["transition", config.id],
      ["source", fromId],
      ["destination", toId],
    ] as const) {
      if (typeof value !== "string" || value.length === 0) {
        throw new Error(
          `Shared transition ${kind} ids must be non-empty strings`
        );
      }
    }
    if (ids.has(config.id)) {
      throw new Error(`Duplicate transition id: ${config.id}`);
    }
    if (sourceIds.has(fromId)) {
      throw new Error(`Duplicate source element id: ${fromId}`);
    }
    if (destinationIds.has(toId)) {
      throw new Error(`Duplicate destination element id: ${toId}`);
    }
    ids.add(config.id);
    sourceIds.add(fromId);
    destinationIds.add(toId);
    return { ...config, fromId, toId };
  });
}

export function createSharedTransitionSession(input: {
  id: number;
  firstTransitionId: number;
  direction: SharedTransitionDirection;
  fromRoute: string;
  toRoute: string;
  duration: number;
  motion: SharedTransitionMotion;
  elements: readonly ResolvedSharedTransitionElement[];
  sources: ReadonlyMap<string, SharedElementEndpoint>;
  destinations: ReadonlyMap<string, SharedElementEndpoint | null>;
  backdrop?: SharedElementEndpoint;
  interaction?: SharedTransitionInteraction;
}): SharedTransitionSession {
  const backdrop: SessionElement[] = input.backdrop
    ? [
        {
          kind: "backdrop",
          config: {
            id: "@@native-stack:scene-backdrop",
            fromId: "@@native-stack:scene-backdrop",
            toId: "@@native-stack:scene-backdrop",
            animation: "fade-out",
            resize: "clip",
            align: "center-center",
            layer: "foreground",
          },
          transitionId: input.firstTransitionId,
          start: input.backdrop,
          end: null,
          startReady: false,
          endReady: false,
          ready: false,
          restored: false,
        },
      ]
    : [];
  return {
    id: input.id,
    direction: input.direction,
    fromRoute: input.fromRoute,
    toRoute: input.toRoute,
    duration: input.duration,
    motion: input.motion,
    phase: "capturing-source",
    // Close navigation stays deferred until the retained compositor reaches
    // its source-looking endpoint. Missing virtualized targets resolve behind
    // that compositor during the bounded grace period, then degrade without
    // exposing an uncaptured endpoint.
    navigation: input.direction === "close" ? "deferred" : "pending",
    active: true,
    interaction: input.interaction ?? "automatic",
    retained: false,
    prearmed: false,
    outcome: "pending",
    degraded: false,
    failure: null,
    elements: backdrop.concat(
      input.elements.map((config, index) => {
        const start = input.sources.get(config.id);
        if (!start)
          throw new Error(`Missing source endpoint: ${config.fromId}`);
        return {
          kind: "element" as const,
          config,
          transitionId: input.firstTransitionId + backdrop.length + index,
          start,
          end: input.destinations.get(config.id) ?? null,
          startReady: false,
          endReady: false,
          ready: false,
          restored: false,
        };
      })
    ),
  };
}

export function sharedTransitionReducer(
  state: SharedTransitionState,
  action: SharedTransitionAction
): SharedTransitionState {
  if (action.type === "begin") {
    if (state.session) return state;
    return { session: action.session };
  }

  const session = state.session;
  if (!session || action.sessionId !== session.id) return state;

  if (action.type === "sync-destination") {
    if (session.phase === "restoring" || session.phase === "complete") {
      return state;
    }
    let changed = false;
    const destinationCaptureSettled =
      session.phase === "ready" ||
      session.phase === "interacting" ||
      session.phase === "animating";
    let elements = session.elements.map((element) => {
      if (element.kind === "backdrop") return element;
      const end = action.endpoints.get(element.config.id) ?? null;
      // A source-only close target is frozen once its remount grace expires,
      // but other real destinations must remain generation-tracked through
      // readiness and motion. A session-wide sync stop would let one missing
      // target disable stale-node protection for every sibling element.
      if (session.degraded && !element.end && element.ready) return element;
      // Native-stack can briefly detach a still-live destination while popping
      // the source route. Once native has captured that exact endpoint, a null
      // registry publication is only an availability pulse: the immutable
      // capture and visibility lease remain authoritative for this session.
      // A concrete replacement still reaches the identity check below and
      // invalidates the session.
      if (!end && element.end && destinationCaptureSettled) return element;
      if (sameEndpoint(element.end, end)) return element;
      changed = true;
      return {
        ...element,
        end,
        endReady: false,
        ready: false,
        restored: false,
      };
    });
    if (!changed) return state;
    if (destinationCaptureSettled) {
      return {
        session: failure(
          // Native owns visibility leases for the endpoints it captured, not
          // for a replacement that appeared later. Keep those exact captured
          // identities until native acknowledges their restoration; otherwise
          // a valid `restored` event from the old generation is rejected and
          // the coordinator can only escape through its restoration timeout.
          session,
          "invalidated",
          "A destination node changed after the transition became ready"
        ),
      };
    }
    const pendingBackdrop = elements.find(
      (element) =>
        element.kind === "backdrop" && element.end != null && !element.ready
    );
    if (pendingBackdrop) {
      // A destination endpoint changed while its residual root capture was in
      // flight. Cancel only that END. The immutable one-sided START remains
      // valid and will be paired again after the replacement lease is ready.
      elements = elements.map((element) =>
        element === pendingBackdrop
          ? {
              ...element,
              config: { ...element.config, animation: "fade-out" as const },
              end: null,
              endReady: false,
              ready: true,
              restored: false,
            }
          : element
      );
    }
    return {
      session: deriveReadiness({ ...session, elements }),
    };
  }

  if (action.type === "lifecycle") {
    const index = session.elements.findIndex(
      (element) => element.transitionId === action.event.transitionId
    );
    if (index < 0) return state;
    const current = session.elements[index];
    if (
      retainedCaptureIsStaged(session, current) &&
      action.event.phase !== "restored"
    ) {
      // Reject impossible/stale pulses from a retained native host that the
      // renderer deliberately kept inactive behind an earlier barrier.
      return state;
    }
    if (!lifecycleMatches(current, action.event)) return state;
    if (action.event.phase === "capture-failed") {
      if (session.phase === "restoring" || session.phase === "complete") {
        return state;
      }
      return {
        session: failure(
          session,
          "capture-failed",
          `Native shared element "${current.config.id}" capture-failed`,
          current.config.id,
          action.event.reason
        ),
      };
    }
    if (action.event.phase === "restored") {
      if (session.phase !== "restoring" || current.restored) return state;
      const elements = session.elements.map((element, elementIndex) =>
        elementIndex === index ? { ...element, restored: true } : element
      );
      return {
        session: elements.every((element) => element.restored)
          ? { ...session, phase: "complete", elements }
          : { ...session, elements },
      };
    }
    if (
      session.phase === "animating" ||
      session.phase === "interacting" ||
      session.phase === "restoring" ||
      session.phase === "complete"
    ) {
      return state;
    }
    if (
      (action.event.phase === "start-ready" && current.startReady) ||
      (action.event.phase === "end-ready" && current.endReady) ||
      (action.event.phase === "ready" &&
        (current.ready ||
          (current.kind !== "backdrop" && !current.end && current.startReady)))
    ) {
      return state;
    }
    const elements = session.elements.map((element, elementIndex) => {
      if (elementIndex !== index) return element;
      if (action.event.phase === "start-ready") {
        return { ...element, startReady: true };
      }
      if (action.event.phase === "end-ready") {
        return { ...element, endReady: true };
      }
      // Native primitives consider an intentionally one-sided transition
      // ready once every present endpoint is captured. The backdrop needs this
      // aggregate pulse after its earlier start-ready barrier; an absent close
      // destination remains provisional until its remount grace expires.
      if (!element.end) {
        return element.kind === "backdrop"
          ? { ...element, startReady: true, ready: true }
          : { ...element, startReady: true };
      }
      return {
        ...element,
        startReady: true,
        endReady: true,
        ready: true,
      };
    });
    return { session: deriveReadiness({ ...session, elements }) };
  }

  if (action.type === "navigation-dispatched") {
    if (session.navigation !== "pending" && session.navigation !== "deferred") {
      return state;
    }
    return {
      session: deriveReadiness({
        ...session,
        navigation: action.dispatch,
      }),
    };
  }

  if (action.type === "start-motion") {
    if (session.phase !== "ready" || session.navigation === "pending") {
      return state;
    }
    return {
      session: {
        ...session,
        phase:
          session.interaction === "interactive" ? "interacting" : "animating",
      },
    };
  }

  if (action.type === "park-retained") {
    if (!session.retained || session.phase !== "ready") return state;
    return {
      session: {
        ...session,
        phase: "restoring",
        active: false,
        elements: session.elements.map((element) => ({
          ...element,
          restored: false,
        })),
      },
    };
  }

  if (action.type === "settle-interaction") {
    if (
      session.phase !== "interacting" ||
      session.interaction !== "interactive"
    ) {
      return state;
    }
    return { session: { ...session, phase: "animating" } };
  }

  if (action.type === "degrade-missing-destination") {
    if (
      session.direction !== "close" ||
      session.phase !== "waiting-destination" ||
      session.navigation === "pending"
    ) {
      return state;
    }
    let changed = false;
    const elements = session.elements.map((element) => {
      if (element.end || element.ready || !element.startReady) return element;
      changed = true;
      return { ...element, ready: true };
    });
    if (!changed) return state;
    return {
      session: deriveReadiness({ ...session, degraded: true, elements }),
    };
  }

  if (action.type === "finish-motion") {
    if (session.phase !== "animating") return state;
    if (session.direction === "close" && session.retained) {
      return {
        session: {
          ...session,
          phase: "committing-navigation",
          outcome: "committed",
        },
      };
    }
    return {
      session: {
        ...session,
        phase: "restoring",
        active: false,
        elements: session.elements.map((element) => ({
          ...element,
          restored: false,
        })),
      },
    };
  }

  if (action.type === "cancel-motion") {
    if (
      session.phase !== "animating" ||
      session.direction !== "close" ||
      !session.retained ||
      session.interaction !== "interactive"
    ) {
      return state;
    }
    return {
      session: {
        ...session,
        phase: "restoring",
        active: false,
        outcome: "cancelled",
        elements: session.elements.map((element) => ({
          ...element,
          restored: false,
        })),
      },
    };
  }

  if (action.type === "destination-revealed") {
    if (
      session.phase !== "committing-navigation" ||
      session.navigation === "pending" ||
      session.navigation === "deferred"
    ) {
      return state;
    }
    return {
      session: {
        ...session,
        phase: "restoring",
        active: false,
        elements: session.elements.map((element) => ({
          ...element,
          restored: false,
        })),
      },
    };
  }

  if (action.type === "fail") {
    if (
      session.phase === "restoring" ||
      session.phase === "complete" ||
      (action.expectedPhase && action.expectedPhase !== session.phase) ||
      (action.expectedCaptureMilestone !== undefined &&
        action.expectedCaptureMilestone !== captureInactivityMilestone(session))
    ) {
      return state;
    }
    return {
      session: {
        ...session,
        phase: "restoring",
        active: false,
        outcome:
          session.direction === "close" &&
          session.interaction === "interactive" &&
          session.outcome === "pending"
            ? "cancelled"
            : session.outcome,
        failure: { ...action.failure, sessionId: session.id },
        elements: session.elements.map((element) => ({
          ...element,
          restored: retainedCaptureIsStaged(session, element),
        })),
      },
    };
  }

  if (action.type === "interrupt-open") {
    // The provider evaluates the same predicate synchronously before
    // dispatching, so a refusal here is defense-in-depth: a refused dispatch
    // would strand the provider's handed-over bookkeeping.
    if (
      !canInterruptOpenSession(session) ||
      action.session.direction !== "close" ||
      !action.session.retained ||
      action.session.id === session.id
    ) {
      return state;
    }
    return { session: action.session };
  }

  if (action.type === "force-complete") {
    return session.phase === "restoring"
      ? {
          session: {
            ...session,
            phase: "complete",
            active: false,
            failure: session.failure ?? action.failure ?? null,
          },
        }
      : state;
  }

  return action.type === "clear" && session.phase === "complete"
    ? initialSharedTransitionState
    : state;
}
