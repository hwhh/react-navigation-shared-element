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
  | { type: "settle-interaction"; sessionId: number }
  | { type: "degrade-missing-destination"; sessionId: number }
  | { type: "finish-motion"; sessionId: number }
  | { type: "cancel-motion"; sessionId: number }
  | { type: "destination-revealed"; sessionId: number }
  | {
      type: "fail";
      sessionId: number;
      expectedPhase?: SharedTransitionSession["phase"];
      failure: SharedTransitionFailure;
    }
  | {
      type: "force-complete";
      sessionId: number;
      failure?: SharedTransitionFailure;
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

const emptyIdentity: SharedElementIdentity = {
  nodeHandle: 0,
  surfaceId: 0,
  mountGeneration: 0,
};

export type SourceCaptureStage = "foreground" | "surface" | "complete";

/**
 * One source phase, with two deterministic native capture barriers. Foreground
 * leases must exist before a parent surface is allowed to snapshot them.
 */
export function sourceCaptureStage(
  elements: readonly SessionElement[]
): SourceCaptureStage {
  const sources = elements.filter((element) => element.kind === "element");
  const foreground = sources.filter(
    (element) => element.config.layer !== "surface"
  );
  if (!foreground.every((element) => element.startReady)) {
    return "foreground";
  }
  const surfaces = sources.filter(
    (element) => element.config.layer === "surface"
  );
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
  const backdrop = session.elements.find(
    (element) => element.kind === "backdrop"
  );
  if (session.retained) {
    return {
      ...session,
      phase: allReady(session) ? "ready" : "rearming",
    };
  }
  if (sourceCaptureStage(session.elements) !== "complete") {
    return session.phase === "capturing-source"
      ? session
      : { ...session, phase: "capturing-source" };
  }
  // The renderer mounts foreground lanes first, then surface lanes while
  // keeping the foreground leases alive. Only after both barriers may the
  // scene backdrop capture the source with all shared pixels removed.
  if (backdrop && !backdrop.ready) {
    return session.phase === "capturing-backdrop"
      ? session
      : { ...session, phase: "capturing-backdrop" };
  }
  if (session.navigation === "pending") {
    return { ...session, phase: "source-ready" };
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
      restored: false,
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
    const elements = session.elements.map((element) => {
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
      (action.expectedPhase && action.expectedPhase !== session.phase)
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
          restored: false,
        })),
      },
    };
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
