import {
  createInterruptedReturnCapsule,
  createRetainedCloseSession,
  createReturnCapsule,
} from "../native-stack/capsule";
import {
  immediateNavigationCallback,
  NavigationGate,
} from "../native-stack/navigationGate";
import { nodeIdentity } from "../native-stack/registry";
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
  sourceCaptureStage,
  type SharedTransitionAction,
  type SharedTransitionLifecycle,
  type SharedTransitionSession,
  type SharedTransitionState,
} from "../native-stack/stateMachine";
import type {
  ExactSharedElementNode,
  SharedElementEndpoint,
  SharedTransitionFailure,
} from "../native-stack/types";

function node(
  nodeHandle: number,
  mountGeneration: number,
  captureMode: ExactSharedElementNode["captureMode"] = "default"
): ExactSharedElementNode {
  return {
    ref: {},
    nodeHandle,
    surfaceId: 7,
    mountGeneration,
    isParent: true,
    captureMode,
  };
}

function endpoint(
  handle: number,
  generation = 1,
  captureMode: ExactSharedElementNode["captureMode"] = "default"
): SharedElementEndpoint {
  return {
    node: node(handle, generation, captureMode),
    ancestor: node(handle + 1_000, generation),
  };
}

function session(
  direction: "open" | "close" = "open",
  withDestinations = false
) {
  const elements = normalizeTransitionElements(["photo", "title"]);
  return createSharedTransitionSession({
    id: 11,
    firstTransitionId: 101,
    direction,
    fromRoute: "list",
    toRoute: "detail",
    duration: 600,
    motion: "timing",
    elements,
    sources: new Map([
      ["photo", endpoint(1)],
      ["title", endpoint(2)],
    ]),
    destinations: new Map([
      ["photo", withDestinations ? endpoint(11) : null],
      ["title", withDestinations ? endpoint(12) : null],
    ]),
  });
}

function reduce(state: SharedTransitionState, action: SharedTransitionAction) {
  return sharedTransitionReducer(state, action);
}

function lifecycle(
  current: SharedTransitionSession,
  index: number,
  phase: SharedTransitionLifecycle["phase"],
  overrides: Partial<SharedTransitionLifecycle> = {}
): SharedTransitionLifecycle {
  const element = current.elements[index];
  return {
    transitionId: element.transitionId,
    phase,
    reason: "",
    startNode: nodeIdentity(element.start.node),
    endNode: element.end
      ? nodeIdentity(element.end.node)
      : { nodeHandle: 0, surfaceId: 0, mountGeneration: 0 },
    ...overrides,
  };
}

function event(
  state: SharedTransitionState,
  index: number,
  phase: SharedTransitionLifecycle["phase"],
  overrides?: Partial<SharedTransitionLifecycle>
) {
  const current = state.session!;
  return reduce(state, {
    type: "lifecycle",
    sessionId: current.id,
    event: lifecycle(current, index, phase, overrides),
  });
}

function degradedRestoringState() {
  let state = reduce(initialSharedTransitionState, {
    type: "begin",
    session: session("close"),
  });
  state = event(state, 0, "start-ready");
  state = event(state, 1, "start-ready");
  state = reduce(state, {
    type: "sync-destination",
    sessionId: 11,
    endpoints: new Map([
      ["photo", endpoint(11)],
      ["title", null],
    ]),
  });
  state = event(state, 0, "ready");
  state = reduce(state, {
    type: "degrade-missing-destination",
    sessionId: 11,
  });
  state = reduce(state, { type: "start-motion", sessionId: 11 });
  return reduce(state, { type: "finish-motion", sessionId: 11 });
}

describe("native-stack shared transition state machine", () => {
  it("parks a ready retained capture only after native restoration", () => {
    const ready: SharedTransitionSession = {
      ...session("close", true),
      retained: true,
      prearmed: false,
      phase: "ready",
      navigation: "deferred",
      elements: session("close", true).elements.map((element) => ({
        ...element,
        startReady: true,
        endReady: true,
        ready: true,
        restored: false,
      })),
    };
    let state = reduce(initialSharedTransitionState, {
      type: "begin",
      session: ready,
    });

    state = reduce(state, { type: "park-retained", sessionId: ready.id });
    expect(state.session).toMatchObject({
      phase: "restoring",
      active: false,
    });
    state = event(state, 0, "restored");
    expect(state.session?.phase).toBe("restoring");
    state = event(state, 1, "restored");
    expect(state.session?.phase).toBe("complete");
  });

  it("orders foreground, surface, and backdrop capture barriers", () => {
    const elements = normalizeTransitionElements([
      { id: "surface", layer: "surface" },
      "title",
      "avatar",
    ]);
    let state = reduce(initialSharedTransitionState, {
      type: "begin",
      session: createSharedTransitionSession({
        id: 11,
        firstTransitionId: 100,
        direction: "open",
        fromRoute: "list",
        toRoute: "detail",
        duration: 600,
        motion: "timing",
        elements,
        sources: new Map([
          ["surface", endpoint(1)],
          ["title", endpoint(2)],
          ["avatar", endpoint(3)],
        ]),
        destinations: new Map([
          ["surface", null],
          ["title", null],
          ["avatar", null],
        ]),
        backdrop: endpoint(90),
      }),
    });

    expect(state.session).toMatchObject({ phase: "capturing-source" });
    expect(state.session?.elements.map((element) => element.kind)).toEqual([
      "backdrop",
      "element",
      "element",
      "element",
    ]);
    expect(sourceCaptureStage(state.session!.elements)).toBe("foreground");
    state = event(state, 2, "start-ready");
    expect(state.session?.phase).toBe("capturing-source");
    state = event(state, 3, "start-ready");
    expect(state.session?.phase).toBe("capturing-source");
    expect(sourceCaptureStage(state.session!.elements)).toBe("surface");
    state = event(state, 1, "start-ready");
    expect(state.session?.phase).toBe("capturing-backdrop");
    expect(sourceCaptureStage(state.session!.elements)).toBe("complete");
    expect(event(state, 0, "ready").session?.phase).toBe("source-ready");
    state = event(state, 0, "start-ready");
    expect(state.session?.phase).toBe("capturing-backdrop");
    state = event(state, 0, "ready");
    expect(state.session?.phase).toBe("source-ready");
  });

  it("shares the foreground source barrier with a pixel-free chrome surface", () => {
    const elements = normalizeTransitionElements([
      { id: "surface", layer: "surface" },
      "title",
      "avatar",
    ]);
    let state = reduce(initialSharedTransitionState, {
      type: "begin",
      session: createSharedTransitionSession({
        id: 11,
        firstTransitionId: 100,
        direction: "open",
        fromRoute: "list",
        toRoute: "detail",
        duration: 600,
        motion: "timing",
        elements,
        sources: new Map([
          ["surface", endpoint(1, 1, "chrome")],
          ["title", endpoint(2)],
          ["avatar", endpoint(3)],
        ]),
        destinations: new Map([
          ["surface", null],
          ["title", null],
          ["avatar", null],
        ]),
        backdrop: endpoint(90),
      }),
    });

    expect(sourceCaptureStage(state.session!.elements)).toBe("surface");
    state = event(state, 1, "start-ready");
    expect(state.session?.phase).toBe("capturing-source");
    state = event(state, 2, "start-ready");
    expect(state.session?.phase).toBe("capturing-source");
    state = event(state, 3, "start-ready");
    expect(state.session?.phase).toBe("capturing-backdrop");
    expect(sourceCaptureStage(state.session!.elements)).toBe("complete");
  });

  it("keeps the backdrop one-sided through readiness with no second residual capture", () => {
    let state = reduce(initialSharedTransitionState, {
      type: "begin",
      session: createSharedTransitionSession({
        id: 11,
        firstTransitionId: 100,
        direction: "open",
        fromRoute: "list",
        toRoute: "detail",
        duration: 600,
        motion: "timing",
        elements: normalizeTransitionElements(["card"]),
        sources: new Map([["card", endpoint(1)]]),
        destinations: new Map([["card", null]]),
        backdrop: endpoint(90, 1, "hierarchy"),
      }),
    });

    state = event(state, 1, "start-ready");
    state = event(state, 0, "ready");
    expect(state.session?.phase).toBe("source-ready");
    state = reduce(state, {
      type: "navigation-dispatched",
      sessionId: 11,
      dispatch: "action",
    });
    state = reduce(state, {
      type: "sync-destination",
      sessionId: 11,
      endpoints: new Map([["card", endpoint(11)]]),
    });
    expect(state.session?.phase).toBe("waiting-destination");
    expect(state.session?.elements[1].end).not.toBeNull();

    // The backdrop's single source-residual capture is its whole life. The
    // destination is revealed by fading that raster out over the live
    // entering route beneath — pixel-identical to the retired
    // destination-residual crossfade, without a second whole-window raster
    // on the pre-motion critical path.
    expect(state.session?.elements[0]).toMatchObject({
      kind: "backdrop",
      config: { animation: "fade-out" },
      end: null,
      startReady: true,
      ready: true,
    });

    state = event(state, 1, "ready");
    expect(state.session?.phase).toBe("ready");
    expect(state.session?.elements[0].end).toBeNull();
  });

  it("leaves the one-sided backdrop stable when a destination endpoint is replaced", () => {
    let state = reduce(initialSharedTransitionState, {
      type: "begin",
      session: createSharedTransitionSession({
        id: 11,
        firstTransitionId: 100,
        direction: "open",
        fromRoute: "list",
        toRoute: "detail",
        duration: 600,
        motion: "timing",
        elements: normalizeTransitionElements(["card"]),
        sources: new Map([["card", endpoint(1)]]),
        destinations: new Map([["card", null]]),
        backdrop: endpoint(90, 1, "hierarchy"),
      }),
    });
    state = event(state, 1, "start-ready");
    state = event(state, 0, "ready");
    state = reduce(state, {
      type: "navigation-dispatched",
      sessionId: 11,
      dispatch: "action",
    });
    state = reduce(state, {
      type: "sync-destination",
      sessionId: 11,
      endpoints: new Map([["card", endpoint(11)]]),
    });
    expect(state.session?.phase).toBe("waiting-destination");

    // A replacement destination before readiness resets only the semantic
    // element. The backdrop owns no destination residual any more, so there
    // is nothing to cancel and nothing to restart.
    state = reduce(state, {
      type: "sync-destination",
      sessionId: 11,
      endpoints: new Map([["card", endpoint(11, 2)]]),
    });
    expect(state.session?.phase).toBe("waiting-destination");
    expect(state.session?.elements[1]).toMatchObject({
      endReady: false,
      ready: false,
    });
    expect(state.session?.elements[0]).toMatchObject({
      config: { animation: "fade-out" },
      end: null,
      startReady: true,
      ready: true,
    });

    state = event(state, 1, "ready");
    expect(state.session?.phase).toBe("ready");
  });

  it("captures every source before opening, then starts and restores as a group", () => {
    let state = reduce(initialSharedTransitionState, {
      type: "begin",
      session: session(),
    });

    state = event(state, 0, "start-ready");
    expect(state.session?.phase).toBe("capturing-source");
    expect(state.session?.motion).toBe("timing");
    expect(event(state, 0, "start-ready")).toBe(state);
    state = event(state, 1, "start-ready");
    expect(state.session?.phase).toBe("source-ready");
    expect(state.session?.navigation).toBe("pending");

    state = reduce(state, {
      type: "navigation-dispatched",
      sessionId: 11,
      dispatch: "action",
    });
    expect(state.session?.phase).toBe("waiting-destination");

    state = reduce(state, {
      type: "sync-destination",
      sessionId: 11,
      endpoints: new Map([
        ["photo", endpoint(11)],
        ["title", endpoint(12)],
      ]),
    });
    state = event(state, 0, "ready");
    expect(state.session?.phase).toBe("waiting-destination");
    state = event(state, 1, "ready");
    expect(state.session?.phase).toBe("ready");

    state = reduce(state, { type: "start-motion", sessionId: 11 });
    expect(state.session?.phase).toBe("animating");
    expect(state.session?.active).toBe(true);
    state = reduce(state, { type: "finish-motion", sessionId: 11 });
    expect(state.session?.phase).toBe("restoring");
    expect(state.session?.active).toBe(false);
    state = event(state, 0, "restored");
    expect(state.session?.phase).toBe("restoring");
    state = event(state, 1, "restored");
    expect(state.session?.phase).toBe("complete");
    state = reduce(state, { type: "clear", sessionId: 11 });
    expect(state).toEqual(initialSharedTransitionState);
  });

  it("retains a mounted close source through motion and restoration", () => {
    let state = reduce(initialSharedTransitionState, {
      type: "begin",
      session: session("close", true),
    });
    state = event(state, 0, "ready");
    expect(state.session?.phase).toBe("capturing-source");
    state = event(state, 1, "ready");
    expect(state.session).toMatchObject({
      phase: "ready",
      navigation: "deferred",
    });

    state = reduce(state, { type: "start-motion", sessionId: 11 });
    expect(state.session?.phase).toBe("animating");

    state = reduce(state, { type: "finish-motion", sessionId: 11 });
    expect(state.session).toMatchObject({
      phase: "restoring",
      navigation: "deferred",
    });
    expect(shouldDispatchNavigation(state.session!)).toBe(false);
    state = event(state, 0, "restored");
    expect(state.session?.navigation).toBe("deferred");
    state = event(state, 1, "restored");
    expect(state.session).toMatchObject({
      phase: "complete",
      navigation: "deferred",
    });
    expect(shouldDispatchNavigation(state.session!)).toBe(true);
  });

  it("keeps a retained close opaque while navigation commits, then restores", () => {
    const opened = {
      ...session("open", true),
      phase: "complete" as const,
      active: false,
      elements: session("open", true).elements.map((element) => ({
        ...element,
        startReady: true,
        endReady: true,
        ready: true,
        restored: true,
      })),
    };
    const capsule = createReturnCapsule(opened);
    let state = reduce(initialSharedTransitionState, {
      type: "begin",
      session: createRetainedCloseSession({
        id: 12,
        capsule,
        duration: 520,
        motion: "timing",
        interaction: "automatic",
      }),
    });
    state = event(state, 0, "ready");
    state = event(state, 1, "ready");
    expect(state.session?.phase).toBe("ready");
    state = reduce(state, { type: "start-motion", sessionId: 12 });
    state = reduce(state, { type: "finish-motion", sessionId: 12 });
    expect(state.session).toMatchObject({
      phase: "committing-navigation",
      active: true,
      outcome: "committed",
    });
    expect(shouldDispatchNavigation(state.session!)).toBe(true);

    state = reduce(state, {
      type: "navigation-dispatched",
      sessionId: 12,
      dispatch: "action",
    });
    state = reduce(state, { type: "destination-revealed", sessionId: 12 });
    expect(state.session).toMatchObject({ phase: "restoring", active: false });
    state = event(state, 0, "restored");
    state = event(state, 1, "restored");
    expect(state.session?.phase).toBe("complete");
  });

  it("returns an interactive close to its dormant capsule without navigation", () => {
    const opened = {
      ...session("open", true),
      phase: "complete" as const,
      active: false,
      elements: session("open", true).elements.map((element) => ({
        ...element,
        startReady: true,
        endReady: true,
        ready: true,
        restored: true,
      })),
    };
    const capsule = createReturnCapsule(opened);
    let state = reduce(initialSharedTransitionState, {
      type: "begin",
      session: createRetainedCloseSession({
        id: 12,
        capsule,
        duration: 520,
        motion: "timing",
        interaction: "interactive",
        prearmed: false,
      }),
    });
    state = event(state, 0, "ready");
    state = event(state, 1, "ready");
    state = reduce(state, { type: "start-motion", sessionId: 12 });
    expect(state.session?.phase).toBe("interacting");
    state = reduce(state, { type: "settle-interaction", sessionId: 12 });
    state = reduce(state, { type: "cancel-motion", sessionId: 12 });

    expect(state.session).toMatchObject({
      phase: "restoring",
      active: false,
      outcome: "cancelled",
      navigation: "deferred",
    });
    expect(shouldDispatchNavigation(state.session!)).toBe(false);
  });

  it("force-fails an interacting session (the interacting watchdog's path)", () => {
    // `interacting` is host-driven (a public `settleInteractive` caller, or
    // the package-owned pan) with no other deadline. The provider's watchdog
    // recovers a session whose gesture never settles by dispatching `fail`
    // exactly like every other phase's timeout — this is that path.
    const opened = {
      ...session("open", true),
      phase: "complete" as const,
      active: false,
      elements: session("open", true).elements.map((element) => ({
        ...element,
        startReady: true,
        endReady: true,
        ready: true,
        restored: true,
      })),
    };
    const capsule = createReturnCapsule(opened);
    let state = reduce(initialSharedTransitionState, {
      type: "begin",
      session: createRetainedCloseSession({
        id: 12,
        capsule,
        duration: 520,
        motion: "timing",
        interaction: "interactive",
        prearmed: false,
      }),
    });
    state = event(state, 0, "ready");
    state = event(state, 1, "ready");
    state = reduce(state, { type: "start-motion", sessionId: 12 });
    expect(state.session?.phase).toBe("interacting");

    state = reduce(state, {
      type: "fail",
      sessionId: 12,
      expectedPhase: "interacting",
      failure: {
        code: "interactive-timeout",
        message:
          "Timed out waiting for an interactive shared transition to settle",
        sessionId: 12,
      },
    });

    expect(state.session).toMatchObject({
      phase: "restoring",
      active: false,
      outcome: "cancelled",
      failure: { code: "interactive-timeout" },
    });
  });

  it("cancels an interactive close that fails before the user commits", () => {
    const opened = {
      ...session("open", true),
      phase: "complete" as const,
      active: false,
      elements: session("open", true).elements.map((element) => ({
        ...element,
        startReady: true,
        endReady: true,
        ready: true,
        restored: true,
      })),
    };
    const capsule = createReturnCapsule(opened);
    let state = reduce(initialSharedTransitionState, {
      type: "begin",
      session: createRetainedCloseSession({
        id: 12,
        capsule,
        duration: 520,
        motion: "timing",
        interaction: "interactive",
      }),
    });

    state = event(state, 0, "capture-failed");

    expect(state.session).toMatchObject({
      phase: "restoring",
      outcome: "cancelled",
      active: false,
    });
    expect(shouldDispatchNavigation(state.session!)).toBe(false);
  });

  it("ignores an inactive retained backdrop and restores a pre-barrier failure without a timeout", () => {
    const opening = createSharedTransitionSession({
      id: 11,
      firstTransitionId: 100,
      direction: "open",
      fromRoute: "list",
      toRoute: "detail",
      duration: 600,
      motion: "timing",
      elements: normalizeTransitionElements(["card"]),
      sources: new Map([["card", endpoint(1)]]),
      destinations: new Map([["card", endpoint(11)]]),
      backdrop: endpoint(90, 1, "hierarchy"),
    });
    const completed: SharedTransitionSession = {
      ...opening,
      phase: "complete",
      navigation: "action",
      active: false,
      elements: opening.elements.map((element) => ({
        ...element,
        config:
          element.kind === "backdrop"
            ? { ...element.config, animation: "fade" }
            : element.config,
        end: element.kind === "backdrop" ? element.start : element.end,
        startReady: true,
        endReady: true,
        ready: true,
        restored: true,
      })),
    };
    let state = reduce(initialSharedTransitionState, {
      type: "begin",
      session: createRetainedCloseSession({
        id: 12,
        capsule: createReturnCapsule(completed),
        duration: 520,
        motion: "timing",
        interaction: "interactive",
        prearmed: false,
      }),
    });

    expect(event(state, 0, "ready")).toBe(state);
    state = event(state, 1, "capture-failed");
    expect(state.session).toMatchObject({
      phase: "restoring",
      outcome: "cancelled",
      elements: [{ kind: "backdrop", restored: true }, { restored: false }],
    });

    state = event(state, 1, "restored");
    expect(state.session?.phase).toBe("complete");
  });

  it("keeps close deferred if a retained target detaches before readiness", () => {
    let state = reduce(initialSharedTransitionState, {
      type: "begin",
      session: session("close", true),
    });
    expect(state.session?.navigation).toBe("deferred");

    state = reduce(state, {
      type: "sync-destination",
      sessionId: 11,
      endpoints: new Map([
        ["photo", endpoint(11)],
        ["title", null],
      ]),
    });
    expect(state.session?.navigation).toBe("deferred");

    state = event(state, 0, "ready");
    state = event(state, 1, "start-ready");
    expect(state.session?.phase).toBe("waiting-destination");

    state = reduce(state, {
      type: "degrade-missing-destination",
      sessionId: 11,
    });
    expect(state.session).toMatchObject({
      phase: "ready",
      navigation: "deferred",
      degraded: true,
    });
  });

  it("degrades only missing close targets while retaining the source route", () => {
    let state = reduce(initialSharedTransitionState, {
      type: "begin",
      session: session("close"),
    });
    state = event(state, 0, "start-ready");
    state = event(state, 1, "start-ready");
    state = event(state, 0, "ready");
    state = event(state, 1, "ready");
    expect(state.session?.phase).toBe("waiting-destination");
    expect(state.session?.navigation).toBe("deferred");
    expect(state.session?.elements.some((element) => element.ready)).toBe(
      false
    );

    state = reduce(state, {
      type: "degrade-missing-destination",
      sessionId: 11,
    });
    expect(state.session).toMatchObject({
      phase: "ready",
      degraded: true,
    });
    expect(state.session?.elements.every((element) => element.ready)).toBe(
      true
    );

    const lateDestination = reduce(state, {
      type: "sync-destination",
      sessionId: 11,
      endpoints: new Map([
        ["photo", endpoint(11)],
        ["title", endpoint(12)],
      ]),
    });
    expect(lateDestination).toBe(state);
  });

  it("keeps real destinations generation-tracked after a sibling degrades", () => {
    let state = reduce(initialSharedTransitionState, {
      type: "begin",
      session: session("close"),
    });
    state = event(state, 0, "start-ready");
    state = event(state, 1, "start-ready");
    state = reduce(state, {
      type: "navigation-dispatched",
      sessionId: 11,
      dispatch: "action",
    });
    state = reduce(state, {
      type: "sync-destination",
      sessionId: 11,
      endpoints: new Map([
        ["photo", endpoint(11)],
        ["title", null],
      ]),
    });
    state = event(state, 0, "ready");
    state = reduce(state, {
      type: "degrade-missing-destination",
      sessionId: 11,
    });
    expect(state.session).toMatchObject({ phase: "ready", degraded: true });

    state = reduce(state, {
      type: "sync-destination",
      sessionId: 11,
      endpoints: new Map([
        ["photo", endpoint(11, 2)],
        ["title", endpoint(12)],
      ]),
    });

    expect(state.session).toMatchObject({
      phase: "restoring",
      failure: { code: "invalidated" },
    });
    expect(state.session?.elements[1].end).toBeNull();
  });

  it("ignores stale lifecycle callbacks with a recycled tag generation", () => {
    const started = reduce(initialSharedTransitionState, {
      type: "begin",
      session: session(),
    });
    const stale = event(started, 0, "start-ready", {
      startNode: { nodeHandle: 1, surfaceId: 7, mountGeneration: 99 },
    });
    expect(stale).toBe(started);
    expect(stale.session?.elements[0].startReady).toBe(false);
  });

  it("invalidates an atomically-ready session if a destination generation changes", () => {
    let state = reduce(initialSharedTransitionState, {
      type: "begin",
      session: session("close", true),
    });
    state = event(state, 0, "ready");
    state = event(state, 1, "ready");
    state = reduce(state, {
      type: "navigation-dispatched",
      sessionId: 11,
      dispatch: "action",
    });
    expect(state.session?.phase).toBe("ready");

    state = reduce(state, {
      type: "sync-destination",
      sessionId: 11,
      endpoints: new Map([
        ["photo", endpoint(11, 2)],
        ["title", endpoint(12)],
      ]),
    });
    expect(state.session?.phase).toBe("restoring");
    expect(state.session?.active).toBe(false);
    expect(state.session?.failure?.code).toBe("invalidated");
  });

  it("restores captured endpoint identities after a replacement invalidates the session", () => {
    let state = reduce(initialSharedTransitionState, {
      type: "begin",
      session: session("close", true),
    });
    state = event(state, 0, "ready");
    state = event(state, 1, "ready");

    const capturedPhoto = state.session!.elements[0].end;
    const capturedTitle = state.session!.elements[1].end;
    const replacementPhoto = endpoint(11, 2);
    const photoRestored = lifecycle(state.session!, 0, "restored");
    const titleRestored = lifecycle(state.session!, 1, "restored");

    state = reduce(state, {
      type: "sync-destination",
      sessionId: 11,
      endpoints: new Map([
        ["photo", replacementPhoto],
        ["title", endpoint(12)],
      ]),
    });

    expect(state.session).toMatchObject({
      phase: "restoring",
      active: false,
      navigation: "deferred",
      failure: { code: "invalidated" },
    });
    expect(shouldDispatchNavigation(state.session!)).toBe(false);
    expect(state.session?.elements[0].end).toBe(capturedPhoto);
    expect(state.session?.elements[1].end).toBe(capturedTitle);

    const replacementRestored = reduce(state, {
      type: "lifecycle",
      sessionId: 11,
      event: {
        ...photoRestored,
        endNode: nodeIdentity(replacementPhoto.node),
      },
    });
    expect(replacementRestored).toBe(state);
    expect(shouldDispatchNavigation(state.session!)).toBe(false);

    state = reduce(state, {
      type: "lifecycle",
      sessionId: 11,
      event: photoRestored,
    });
    expect(state.session?.phase).toBe("restoring");
    expect(shouldDispatchNavigation(state.session!)).toBe(false);
    state = reduce(state, {
      type: "lifecycle",
      sessionId: 11,
      event: titleRestored,
    });
    expect(state.session?.phase).toBe("complete");
    expect(shouldDispatchNavigation(state.session!)).toBe(true);
  });

  it("keeps partial restoration immutable when destination generations republish", () => {
    let state = degradedRestoringState();
    state = event(state, 0, "restored");
    const partiallyRestored = state;
    const capturedPhoto = state.session!.elements[0].end;

    state = reduce(state, {
      type: "sync-destination",
      sessionId: 11,
      endpoints: new Map([
        ["photo", endpoint(11, 2)],
        ["title", endpoint(12)],
      ]),
    });

    expect(state).toBe(partiallyRestored);
    expect(state.session?.elements[0]).toMatchObject({
      end: capturedPhoto,
      restored: true,
    });
    expect(state.session?.elements[1]).toMatchObject({
      end: null,
      restored: false,
    });
  });

  it("keeps completed restoration terminal when destination generations republish", () => {
    let state = degradedRestoringState();
    state = event(state, 0, "restored");
    state = event(state, 1, "restored");
    expect(state.session?.phase).toBe("complete");
    const completed = state;

    state = reduce(state, {
      type: "sync-destination",
      sessionId: 11,
      endpoints: new Map([
        ["photo", endpoint(11, 2)],
        ["title", endpoint(12)],
      ]),
    });

    expect(state).toBe(completed);
    expect(state.session?.phase).toBe("complete");
  });

  it("retains a captured destination through a transient detach", () => {
    let state = reduce(initialSharedTransitionState, {
      type: "begin",
      session: session("close", true),
    });
    state = event(state, 0, "ready");
    state = event(state, 1, "ready");
    state = reduce(state, {
      type: "navigation-dispatched",
      sessionId: 11,
      dispatch: "action",
    });
    state = reduce(state, { type: "start-motion", sessionId: 11 });
    expect(state.session?.phase).toBe("animating");

    const capturedState = state;
    const capturedEndpoint = state.session?.elements[0].end;
    state = reduce(state, {
      type: "sync-destination",
      sessionId: 11,
      endpoints: new Map([
        ["photo", null],
        ["title", endpoint(12)],
      ]),
    });

    expect(state).toBe(capturedState);
    expect(state.session).toMatchObject({
      phase: "animating",
      active: true,
      failure: null,
    });
    expect(state.session?.elements[0].end).toBe(capturedEndpoint);

    const republished = reduce(state, {
      type: "sync-destination",
      sessionId: 11,
      endpoints: new Map([
        ["photo", endpoint(11)],
        ["title", endpoint(12)],
      ]),
    });
    expect(republished).toBe(state);

    state = reduce(republished, {
      type: "sync-destination",
      sessionId: 11,
      endpoints: new Map([
        ["photo", endpoint(11, 2)],
        ["title", endpoint(12)],
      ]),
    });
    expect(state.session).toMatchObject({
      phase: "restoring",
      active: false,
      failure: { code: "invalidated" },
    });
  });

  it("fails cleanly on native capture errors and has bounded restoration", () => {
    let state = reduce(initialSharedTransitionState, {
      type: "begin",
      session: session(),
    });
    state = event(state, 0, "capture-failed", { reason: "snapshot failed" });
    expect(state.session?.phase).toBe("restoring");
    expect(state.session?.failure).toMatchObject({
      code: "capture-failed",
      elementId: "photo",
      nativeReason: "snapshot failed",
    });

    const originalFailure = state.session?.failure;
    state = reduce(state, {
      type: "force-complete",
      sessionId: 11,
      failure: {
        code: "restoration-timeout",
        message: "restore timed out",
      },
    });
    expect(state.session?.phase).toBe("complete");
    expect(state.session?.failure).toBe(originalFailure);
  });

  it("retains completed close composition until its source route unmounts", () => {
    const completedOpen = {
      ...session("open", true),
      phase: "complete",
    } as SharedTransitionSession;
    const completedClose = {
      ...session("close", true),
      phase: "complete",
    } as SharedTransitionSession;

    expect(canClearCompletedSession(completedOpen, true)).toBe(true);
    expect(canClearCompletedSession(completedClose, true)).toBe(false);
    expect(canClearCompletedSession(completedClose, false)).toBe(true);
    expect(canClearCompletedSession(session("close", true), false)).toBe(false);

    const failedDispatchedClose = {
      ...completedClose,
      failure: { code: "navigation-error", message: "pop failed" },
      navigation: "action",
    } as SharedTransitionSession;
    expect(canClearCompletedSession(failedDispatchedClose, true)).toBe(true);
  });

  it("only applies a deadline to the phase that scheduled it", () => {
    const started = reduce(initialSharedTransitionState, {
      type: "begin",
      session: session(),
    });
    const timeout: SharedTransitionFailure = {
      code: "source-timeout",
      message: "source timed out",
    };
    const stale = reduce(started, {
      type: "fail",
      sessionId: 11,
      expectedPhase: "waiting-destination",
      failure: timeout,
    });
    expect(stale).toBe(started);
    const failed = reduce(started, {
      type: "fail",
      sessionId: 11,
      expectedPhase: "capturing-source",
      failure: timeout,
    });
    expect(failed.session?.phase).toBe("restoring");
  });

  it("rejects a queued capture deadline after same-phase progress", () => {
    let state = reduce(initialSharedTransitionState, {
      type: "begin",
      session: session(),
    });
    const staleMilestone = captureInactivityMilestone(state.session)!;
    state = event(state, 0, "start-ready");
    expect(state.session?.phase).toBe("capturing-source");
    const currentMilestone = captureInactivityMilestone(state.session)!;
    expect(currentMilestone).not.toBe(staleMilestone);

    const timeout: SharedTransitionFailure = {
      code: "source-timeout",
      message: "source timed out",
    };
    const stale = reduce(state, {
      type: "fail",
      sessionId: 11,
      expectedPhase: "capturing-source",
      expectedCaptureMilestone: staleMilestone,
      failure: timeout,
    });
    expect(stale).toBe(state);

    const current = reduce(state, {
      type: "fail",
      sessionId: 11,
      expectedPhase: "capturing-source",
      expectedCaptureMilestone: currentMilestone,
      failure: timeout,
    });
    expect(current.session?.phase).toBe("restoring");
  });

  it("rejects duplicate transition, source, and destination ids", () => {
    expect(() => normalizeTransitionElements(["photo", "photo"])).toThrow(
      "Duplicate transition id"
    );
    expect(() =>
      normalizeTransitionElements([
        { id: "photo", fromId: "shared" },
        { id: "title", fromId: "shared" },
      ])
    ).toThrow("Duplicate source element id");
    expect(() =>
      normalizeTransitionElements([
        { id: "photo", toId: "shared" },
        { id: "title", toId: "shared" },
      ])
    ).toThrow("Duplicate destination element id");
  });

  it("claims no more than one navigation callback", () => {
    const action = jest.fn();
    const fallback = jest.fn();
    const gate = new NavigationGate(action, fallback);
    const claim = gate.claim(true);
    claim?.callback();
    expect(claim?.dispatch).toBe("fallback");
    expect(gate.claim(false)).toBeNull();
    expect(action).not.toHaveBeenCalled();
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  it("uses the ordinary fallback route when no overlay will be created", () => {
    const action = jest.fn();
    const fallback = jest.fn();

    immediateNavigationCallback({ action, fallback }, true)();
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(action).not.toHaveBeenCalled();

    immediateNavigationCallback({ action }, true)();
    expect(action).toHaveBeenCalledTimes(1);
  });
});

describe("active open aborts", () => {
  function activeOpen(
    phase: "waiting-destination" | "ready" | "animating"
  ): SharedTransitionSession {
    return {
      ...session("open", true),
      active: true,
      navigation: "action",
      phase,
      elements: session("open", true).elements.map((element) => ({
        ...element,
        startReady: true,
        endReady: phase !== "waiting-destination",
        ready: phase !== "waiting-destination",
        restored: false,
      })),
    };
  }

  it.each(["waiting-destination", "ready", "animating"] as const)(
    "restores a navigated automatic open from %s",
    (phase) => {
      const open = activeOpen(phase);
      expect(canAbortOpenSession(open)).toBe(true);

      const result = reduce(
        { session: open },
        {
          type: "abort-open",
          sessionId: open.id,
          requestInteraction: "automatic",
        }
      );

      expect(result.session).toMatchObject({
        active: false,
        direction: "open",
        outcome: "cancelled",
        phase: "restoring",
      });
      expect(
        result.session!.elements.every((element) => !element.restored)
      ).toBe(true);
      expect(
        reduce(result, { type: "finish-motion", sessionId: open.id })
      ).toBe(result);
    }
  );

  it("accepts the native endpoint generation that an early abort actually restored", () => {
    const open = activeOpen("waiting-destination");
    let state = reduce(
      { session: open },
      {
        type: "abort-open",
        sessionId: open.id,
        requestInteraction: "automatic",
      }
    );
    const absentEnd = { nodeHandle: 0, surfaceId: 0, mountGeneration: 0 };

    state = event(state, 0, "restored", { endNode: absentEnd });
    expect(state.session?.elements[0].restored).toBe(true);
    state = event(state, 1, "restored", { endNode: absentEnd });
    expect(state.session?.phase).toBe("complete");
  });

  it("keeps restoration identity strict after the destination was captured", () => {
    const open = activeOpen("ready");
    const state = reduce(
      { session: open },
      {
        type: "abort-open",
        sessionId: open.id,
        requestInteraction: "automatic",
      }
    );

    expect(
      event(state, 0, "restored", {
        endNode: { nodeHandle: 0, surfaceId: 0, mountGeneration: 0 },
      })
    ).toBe(state);
  });

  it("refuses non-automatic requests and sessions outside the active window", () => {
    const open = activeOpen("animating");
    expect(
      reduce(
        { session: open },
        {
          type: "abort-open",
          sessionId: open.id,
          requestInteraction: "interactive",
        }
      ).session
    ).toBe(open);

    for (const current of [
      { ...open, phase: "capturing-backdrop" as const },
      { ...open, phase: "restoring" as const, active: false },
      { ...open, phase: "complete" as const, active: false },
      { ...open, direction: "close" as const },
      { ...open, navigation: "pending" as const },
      { ...open, failure: { code: "capture-failed", message: "failed" } },
    ]) {
      expect(canAbortOpenSession(current)).toBe(false);
      expect(
        reduce(
          { session: current },
          {
            type: "abort-open",
            sessionId: current.id,
            requestInteraction: "automatic",
          }
        ).session
      ).toBe(current);
    }
  });
});

describe("interrupted opens", () => {
  function finishedOpenSession(
    phase: "restoring" | "complete" = "complete",
    overrides: Partial<SharedTransitionSession> = {}
  ): SharedTransitionSession {
    const created = createSharedTransitionSession({
      id: 21,
      firstTransitionId: 301,
      direction: "open",
      fromRoute: "list",
      toRoute: "detail",
      duration: 600,
      motion: "timing",
      elements: normalizeTransitionElements(["photo", "title"]),
      sources: new Map([
        ["photo", endpoint(1)],
        ["title", endpoint(2)],
      ]),
      destinations: new Map([
        ["photo", endpoint(11)],
        ["title", endpoint(12)],
      ]),
      backdrop: endpoint(50),
    });
    return {
      ...created,
      phase,
      active: false,
      navigation: "action",
      elements: created.elements.map((element) => ({
        ...element,
        startReady: true,
        endReady: element.end != null,
        ready: true,
        restored: phase === "complete",
      })),
      ...overrides,
    };
  }

  function interruptedClose(open: SharedTransitionSession, id = 22) {
    return createRetainedCloseSession({
      id,
      capsule: createInterruptedReturnCapsule(open),
      duration: 360,
      motion: "timing",
      interaction: "interactive",
    });
  }

  it.each(["restoring", "complete"] as const)(
    "replaces a cleanly finished open at %s with its converted close",
    (phase) => {
      const open = finishedOpenSession(phase);
      const close = interruptedClose(open);
      const state = reduce(
        { session: open },
        { type: "interrupt-open", sessionId: open.id, session: close }
      );

      expect(state.session).toBe(close);
      expect(state.session).toMatchObject({
        direction: "close",
        retained: true,
        prearmed: false,
        phase: "rearming",
        fromRoute: "detail",
        toRoute: "list",
        navigation: "deferred",
        active: true,
      });
      // Same native hosts: the planes never unmount, so no re-capture of the
      // immutable STARTs and no new endpoint identities.
      expect(
        state.session!.elements.map((element) => element.transitionId)
      ).toEqual(open.elements.map((element) => element.transitionId));
      expect(state.session!.elements[1].start).toBe(open.elements[1].start);
      expect(state.session!.elements[1].end).toBe(open.elements[1].end);
    }
  );

  it("refuses the hand-off outside the settle window", () => {
    const open = finishedOpenSession();
    const close = interruptedClose(open);

    for (const current of [
      { ...open, phase: "animating" as const },
      { ...open, phase: "ready" as const },
      {
        ...open,
        failure: {
          code: "animation-timeout",
          message: "timed out",
        } as SharedTransitionFailure,
      },
      { ...open, outcome: "cancelled" as const },
      { ...open, navigation: "pending" as const },
      { ...open, retained: true },
      {
        ...open,
        elements: open.elements.filter(
          (element) => element.kind !== "backdrop"
        ),
      },
    ]) {
      expect(canInterruptOpenSession(current)).toBe(false);
      expect(
        reduce(
          { session: current },
          { type: "interrupt-open", sessionId: current.id, session: close }
        ).session
      ).toBe(current);
    }
  });

  it("refuses a mismatched id or a non-retained replacement", () => {
    const open = finishedOpenSession();
    expect(canInterruptOpenSession(open)).toBe(true);

    const close = interruptedClose(open);
    expect(
      reduce(
        { session: open },
        { type: "interrupt-open", sessionId: open.id + 1, session: close }
      ).session
    ).toBe(open);
    expect(
      reduce(
        { session: open },
        {
          type: "interrupt-open",
          sessionId: open.id,
          session: { ...close, retained: false },
        }
      ).session
    ).toBe(open);
    expect(
      reduce(
        { session: open },
        {
          type: "interrupt-open",
          sessionId: open.id,
          session: { ...close, direction: "open" as const },
        }
      ).session
    ).toBe(open);
  });

  it("runs the converted close through the ordinary retained lifecycle", () => {
    const open = finishedOpenSession("restoring");
    const close = interruptedClose(open);
    let state = reduce(
      { session: open },
      { type: "interrupt-open", sessionId: open.id, session: close }
    );

    // A straggling restored pulse from the interrupted open's teardown is
    // ignored by the rearming close instead of corrupting it.
    state = event(state, 1, "restored");
    expect(state.session).toBe(close);

    for (const index of [1, 2, 0]) {
      state = event(state, index, "ready");
    }
    expect(state.session?.phase).toBe("ready");

    state = reduce(state, { type: "start-motion", sessionId: close.id });
    expect(state.session?.phase).toBe("interacting");
    state = reduce(state, { type: "settle-interaction", sessionId: close.id });
    state = reduce(state, { type: "finish-motion", sessionId: close.id });
    expect(state.session).toMatchObject({
      phase: "committing-navigation",
      outcome: "committed",
    });
  });
});
