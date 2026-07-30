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
} from "../native-stack/capsule";
import {
  createSharedTransitionSession,
  normalizeTransitionElements,
} from "../native-stack/stateMachine";
import type {
  ExactSharedElementNode,
  SharedElementEndpoint,
} from "../native-stack/types";

function node(handle: number): ExactSharedElementNode {
  return {
    ref: {},
    nodeHandle: handle,
    surfaceId: 4,
    mountGeneration: 1,
    isParent: true,
  };
}

function endpoint(handle: number): SharedElementEndpoint {
  return { node: node(handle), ancestor: node(handle + 1_000) };
}

const openElements = normalizeTransitionElements([
  { id: "surface", layer: "surface" },
  "title",
]);

function completedOpenSession() {
  const session = createSharedTransitionSession({
    id: 7,
    firstTransitionId: 200,
    direction: "open",
    fromRoute: "expenses",
    toRoute: "expense:1",
    duration: 600,
    motion: "timing",
    elements: openElements,
    sources: new Map([
      ["surface", endpoint(1)],
      ["title", endpoint(2)],
    ]),
    destinations: new Map([
      ["surface", endpoint(11)],
      ["title", endpoint(12)],
    ]),
    backdrop: endpoint(50),
  });
  return {
    ...session,
    phase: "complete" as const,
    navigation: "action" as const,
    active: false,
    elements: session.elements.map((element) => ({
      ...element,
      config:
        element.kind === "backdrop"
          ? { ...element.config, animation: "fade" as const }
          : element.config,
      end: element.kind === "backdrop" ? element.start : element.end,
      startReady: true,
      endReady: true,
      ready: true,
      restored: true,
    })),
  };
}

function capsule(fromRoute: string, toRoute: string): ReturnCapsule {
  return {
    ...createReturnCapsule(completedOpenSession()),
    fromRoute,
    toRoute,
  };
}

describe("retained native-stack return capsule", () => {
  it("retains one backdrop and the exact opening endpoint identities", () => {
    const open = completedOpenSession();
    const capsule = createReturnCapsule(open);

    expect(capsule).toMatchObject({
      fromRoute: "expenses",
      toRoute: "expense:1",
      captureReady: false,
    });
    expect(capsule.elements.map((element) => element.kind)).toEqual([
      "backdrop",
      "element",
      "element",
    ]);
    expect(capsule.elements.map((element) => element.transitionId)).toEqual([
      200, 201, 202,
    ]);
    expect(capsule.elements[1].start).toBe(open.elements[1].start);
    expect(capsule.elements[1].end).toBe(open.elements[1].end);
    expect(capsule.elements[0]).toMatchObject({
      config: { animation: "fade" },
      startReady: true,
      endReady: true,
      ready: true,
    });
    expect(capsule.elements[0].end).toBe(capsule.elements[0].start);
  });

  it("matches only the exact reversed semantic contract", () => {
    const capsule = createReturnCapsule(completedOpenSession());
    const reversed = [
      {
        id: "surface",
        fromId: "surface",
        toId: "surface",
        layer: "surface" as const,
      },
      "title",
    ];

    expect(
      returnCapsuleMatches(capsule, {
        fromRoute: "expense:1",
        toRoute: "expenses",
        elements: reversed,
      })
    ).toBe(true);
    expect(
      returnCapsuleMatches(capsule, {
        fromRoute: "expense:2",
        toRoute: "expenses",
        elements: reversed,
      })
    ).toBe(false);
    expect(
      returnCapsuleMatches(capsule, {
        fromRoute: "expense:1",
        toRoute: "expenses",
        elements: ["title"],
      })
    ).toBe(false);
  });

  it("still matches when an optional source was trimmed at open time", () => {
    // An opening drops every element whose source was not mounted and retains
    // only what it captured, but the close descriptor is written once for the
    // full list. A group card that overflows its avatar stack, or a recycled
    // row, therefore opens with fewer elements than it closes with.
    // This capsule retained surface + title only; "avatar" never had a source.
    const trimmed = createReturnCapsule(completedOpenSession());
    const reversed = [
      {
        id: "surface",
        fromId: "surface",
        toId: "surface",
        layer: "surface" as const,
      },
      { id: "avatar", fromId: "avatar", toId: "avatar", optionalSource: true },
      "title",
    ];

    expect(
      returnCapsuleMatches(trimmed, {
        fromRoute: "expense:1",
        toRoute: "expenses",
        elements: reversed,
      })
    ).toBe(true);

    // A non-optional element that the capsule never captured is still a
    // mismatch: nothing retained can fly it back.
    expect(
      returnCapsuleMatches(trimmed, {
        fromRoute: "expense:1",
        toRoute: "expenses",
        elements: [
          {
            id: "surface",
            fromId: "surface",
            toId: "surface",
            layer: "surface" as const,
          },
          { id: "avatar", fromId: "avatar", toId: "avatar" },
          "title",
        ],
      })
    ).toBe(false);

    // Order still matters, and every retained element must be accounted for.
    expect(
      returnCapsuleMatches(trimmed, {
        fromRoute: "expense:1",
        toRoute: "expenses",
        elements: [
          "title",
          {
            id: "surface",
            fromId: "surface",
            toId: "surface",
            layer: "surface" as const,
          },
        ],
      })
    ).toBe(false);
  });

  it("normalizes retained depth to a positive hard-bounded integer", () => {
    expect(normalizeRetainedDepth(undefined)).toBe(2);
    expect(normalizeRetainedDepth(Number.NaN)).toBe(2);
    expect(normalizeRetainedDepth(2.9)).toBe(2);
    expect(normalizeRetainedDepth(0)).toBe(1);
    expect(normalizeRetainedDepth(99)).toBe(8);
  });

  it("reconciles stale branches, bounds depth, and consumes descendants", () => {
    const parent = capsule("list", "group");
    const staleChild = capsule("group", "old-expense");
    const replacement = capsule("group", "expense");
    const receipt = capsule("expense", "receipt");

    expect(retainReturnCapsule([parent, staleChild], replacement, 2)).toEqual([
      parent,
      replacement,
    ]);
    expect(retainReturnCapsule([parent, replacement], receipt, 2)).toEqual([
      replacement,
      receipt,
    ]);

    const request = {
      fromRoute: "group",
      toRoute: "list",
      elements: [{ id: "surface", layer: "surface" as const }, "title"],
    };
    const match = findReturnCapsule([parent, staleChild], request);
    expect(match).toEqual({ capsule: parent, index: 0 });
    expect(consumeReturnCapsule([parent, staleChild], match!.capsule)).toEqual(
      []
    );

    const newerParent = capsule("list", "group");
    expect(findReturnCapsule([parent, newerParent], request)).toEqual({
      capsule: newerParent,
      index: 1,
    });
  });

  it("rearms the original transition ids and captures for an interactive close", () => {
    const capsule = createReturnCapsule(completedOpenSession());
    const close = createRetainedCloseSession({
      id: 8,
      capsule,
      duration: 520,
      motion: "spring",
      interaction: "interactive",
    });

    expect(close).toMatchObject({
      id: 8,
      direction: "close",
      fromRoute: "expense:1",
      toRoute: "expenses",
      phase: "rearming",
      navigation: "deferred",
      active: true,
      interaction: "interactive",
      retained: true,
    });
    expect(close.elements.map((element) => element.transitionId)).toEqual([
      200, 201, 202,
    ]);
    expect(close.elements.every((element) => !element.ready)).toBe(true);
    expect(close.elements[0].start).toBe(capsule.elements[0].start);
    expect(close.elements[0].end).toBe(capsule.elements[0].end);
    expect(close.elements[0].end).toBe(close.elements[0].start);
    expect(close.elements[1].start).toBe(capsule.elements[1].start);
    expect(close.elements[1].end).toBe(capsule.elements[1].end);
  });

  it("hands a settling open's planes to an interrupted close without re-capture", () => {
    // Motion is over but the session has not cleared: `restoring` (restore
    // pulses in flight) and `complete` (about to clear) are both valid
    // hand-off points. The elements are consumed as-is — same transition ids,
    // same endpoints — with only the restored flags cleared for the close.
    for (const phase of ["restoring", "complete"] as const) {
      const open = {
        ...completedOpenSession(),
        phase,
        elements: completedOpenSession().elements.map((element, index) => ({
          ...element,
          restored: index === 0,
        })),
      };
      const capsule = createInterruptedReturnCapsule(open);

      expect(capsule).toMatchObject({
        fromRoute: "expenses",
        toRoute: "expense:1",
        // Opening MOVE lanes may capture only START pixels, so the converted
        // close must rearm on demand exactly like an unparked capsule.
        captureReady: false,
      });
      expect(capsule.elements.map((element) => element.transitionId)).toEqual([
        200, 201, 202,
      ]);
      expect(capsule.elements[1].start).toBe(open.elements[1].start);
      expect(capsule.elements[1].end).toBe(open.elements[1].end);
      expect(capsule.elements.every((element) => !element.restored)).toBe(
        true
      );

      const close = createRetainedCloseSession({
        id: 12,
        capsule,
        duration: 360,
        motion: "timing",
        interaction: "interactive",
      });
      expect(close).toMatchObject({
        direction: "close",
        fromRoute: "expense:1",
        toRoute: "expenses",
        retained: true,
        prearmed: false,
        phase: "rearming",
      });
    }
  });

  it("refuses to interrupt an open that is not cleanly finished", () => {
    const open = completedOpenSession();
    const backdropless = {
      ...open,
      elements: open.elements.filter((element) => element.kind !== "backdrop"),
    };

    for (const broken of [
      { ...open, phase: "animating" as const },
      { ...open, phase: "ready" as const },
      {
        ...open,
        failure: {
          code: "animation-timeout" as const,
          message: "timed out",
        },
      },
      { ...open, outcome: "cancelled" as const },
      { ...open, navigation: "pending" as const },
      { ...open, direction: "close" as const },
      { ...open, retained: true },
      // Without a backdrop the entering scene's opacity follows the shared
      // clock directly, so parking it for the conversion would blank the
      // live destination; backdropless providers keep the deferred close.
      backdropless,
    ]) {
      expect(() => createInterruptedReturnCapsule(broken)).toThrow(
        "Only a cleanly finished opening can hand its planes to a close"
      );
    }
  });

  it("starts immediately only after END pixels were explicitly parked", () => {
    const stale = createReturnCapsule(completedOpenSession());
    const parked = withReturnCaptureReady(stale, true);
    const close = createRetainedCloseSession({
      id: 9,
      capsule: parked,
      duration: 520,
      motion: "timing",
      interaction: "interactive",
    });

    expect(stale.captureReady).toBe(false);
    expect(parked.elements).toBe(stale.elements);
    expect(close).toMatchObject({ phase: "ready", prearmed: true });
    expect(close.elements.every((element) => element.ready)).toBe(true);
  });
});
