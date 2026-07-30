import {
  canInterruptOpenSession,
  normalizeTransitionElements,
  type SessionElement,
  type SharedTransitionSession,
} from "./stateMachine";
import type {
  ResolvedSharedTransitionElement,
  SharedTransitionElement,
  SharedTransitionInteraction,
  SharedTransitionMotion,
} from "./types";

export type ReturnCapsule = Readonly<{
  fromRoute: string;
  toRoute: string;
  elements: readonly SessionElement[];
  /**
   * The retained native descriptors contain a current, fully-ready END
   * capture. Opening restoration establishes this invariant. Idle prearming
   * re-establishes it after layout or content invalidation.
   */
  captureReady: boolean;
}>;

type ReturnRequest = Readonly<{
  fromRoute: string;
  toRoute: string;
  elements: readonly SharedTransitionElement[];
}>;

const DEFAULT_RETAINED_CAPSULE_DEPTH = 2;
const MAX_RETAINED_CAPSULE_DEPTH = 8;

/** Normalizes the public depth option while preserving a hard bitmap ceiling. */
export function normalizeRetainedDepth(value: number | undefined) {
  if (value == null || !Number.isFinite(value)) {
    return DEFAULT_RETAINED_CAPSULE_DEPTH;
  }
  return Math.min(MAX_RETAINED_CAPSULE_DEPTH, Math.max(1, Math.trunc(value)));
}

function sameConfig(
  opening: ResolvedSharedTransitionElement,
  closing: ResolvedSharedTransitionElement
) {
  return (
    opening.id === closing.id &&
    opening.fromId === closing.toId &&
    opening.toId === closing.fromId &&
    opening.animation === closing.animation &&
    opening.resize === closing.resize &&
    opening.align === closing.align &&
    (opening.layer ?? "foreground") === (closing.layer ?? "foreground")
  );
}

export function createReturnCapsule(
  session: SharedTransitionSession
): ReturnCapsule {
  if (
    session.direction !== "open" ||
    session.phase !== "complete" ||
    session.failure ||
    session.active
  ) {
    throw new Error("Only a successfully restored opening can be retained");
  }
  return {
    fromRoute: session.fromRoute,
    toRoute: session.toRoute,
    elements: session.elements,
    // Opening MOVE transitions are allowed to capture only their selected
    // START pixels. A close needs current END pixels, so the provider must
    // explicitly idle-prearm this capsule before interactive use.
    captureReady: false,
  };
}

/**
 * Builds a return point from an open whose motion has finished but whose
 * session has not been cleared yet. The elements already contain an immutable
 * START capture and a concrete ready END identity — the flight required both —
 * so a close can consume them directly; only END pixels may be stale, which is
 * exactly what `captureReady: false` (the on-demand rearm) expresses.
 */
export function createInterruptedReturnCapsule(
  session: SharedTransitionSession
): ReturnCapsule {
  if (!canInterruptOpenSession(session)) {
    throw new Error(
      "Only a cleanly finished opening can hand its planes to a close"
    );
  }
  return {
    fromRoute: session.fromRoute,
    toRoute: session.toRoute,
    elements: session.elements.map((element) =>
      element.restored ? { ...element, restored: false } : element
    ),
    captureReady: false,
  };
}

/** Replaces a capsule without changing its native transition identities. */
export function withReturnCaptureReady(
  capsule: ReturnCapsule,
  captureReady: boolean
): ReturnCapsule {
  return capsule.captureReady === captureReady
    ? capsule
    : { ...capsule, captureReady };
}

export function returnCapsuleMatches(
  capsule: ReturnCapsule,
  request: ReturnRequest
) {
  if (
    request.fromRoute !== capsule.toRoute ||
    request.toRoute !== capsule.fromRoute
  ) {
    return false;
  }
  let closing: readonly ResolvedSharedTransitionElement[];
  try {
    closing = normalizeTransitionElements(request.elements);
  } catch {
    return false;
  }
  const opening = capsule.elements.filter(
    (element) => element.kind === "element"
  );
  // An opening drops every element whose source was not mounted, and retains
  // only what it actually captured. A close descriptor is written once, for the
  // full element list, so a strict ordinal comparison would permanently refuse
  // the return point of any entity whose virtualized or overflowed endpoints
  // (an avatar past a stack's visible limit, a recycled row) were absent at
  // open time. Skip the closing entries that declared themselves optional and
  // require an exact ordered match for everything that was captured.
  let index = 0;
  for (const element of closing) {
    if (index < opening.length && sameConfig(opening[index].config, element)) {
      index += 1;
      continue;
    }
    if (!element.optionalSource) return false;
  }
  return index === opening.length;
}

export function findReturnCapsule(
  capsules: readonly ReturnCapsule[],
  request: ReturnRequest
) {
  for (let index = capsules.length - 1; index >= 0; index--) {
    const capsule = capsules[index];
    if (returnCapsuleMatches(capsule, request)) return { capsule, index };
  }
  return null;
}

/** Consumes the selected return point and every newer stale descendant. */
export function consumeReturnCapsule(
  capsules: readonly ReturnCapsule[],
  capsule: ReturnCapsule
) {
  const index = capsules.lastIndexOf(capsule);
  return index < 0 ? capsules : capsules.slice(0, index);
}

/**
 * Appends an opening to the newest valid parent chain, replacing stale sibling
 * descendants left by direct navigation before enforcing the bitmap bound.
 */
export function retainReturnCapsule(
  capsules: readonly ReturnCapsule[],
  capsule: ReturnCapsule,
  maxDepth = DEFAULT_RETAINED_CAPSULE_DEPTH
) {
  let parentIndex = -1;
  for (let index = capsules.length - 1; index >= 0; index--) {
    if (capsules[index].toRoute === capsule.fromRoute) {
      parentIndex = index;
      break;
    }
  }
  const parentChain = parentIndex < 0 ? [] : capsules.slice(0, parentIndex + 1);
  return parentChain.concat(capsule).slice(-normalizeRetainedDepth(maxDepth));
}

export function createRetainedCloseSession({
  id,
  capsule,
  duration,
  motion,
  interaction,
  prearmed = capsule.captureReady,
}: {
  id: number;
  capsule: ReturnCapsule;
  duration: number;
  motion: SharedTransitionMotion;
  interaction: SharedTransitionInteraction;
  /** Reuse a capture that was refreshed and parked while the route was idle. */
  prearmed?: boolean;
}): SharedTransitionSession {
  return {
    id,
    direction: "close",
    fromRoute: capsule.toRoute,
    toRoute: capsule.fromRoute,
    duration,
    motion,
    interaction,
    retained: true,
    prearmed,
    outcome: "pending",
    phase: prearmed ? "ready" : "rearming",
    navigation: "deferred",
    active: true,
    degraded: false,
    failure: null,
    elements: capsule.elements.map((element) => ({
      ...element,
      startReady: prearmed,
      endReady: prearmed && element.end != null,
      ready: prearmed,
      restored: false,
    })),
  };
}
