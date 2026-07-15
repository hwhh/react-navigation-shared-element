import {
  consumeReturnCapsule,
  createRetainedCloseSession,
  createReturnCapsule,
  findReturnCapsule,
  normalizeRetainedDepth,
  retainReturnCapsule,
  returnCapsuleMatches,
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
    active: false,
    elements: session.elements.map((element) => ({
      ...element,
      startReady: true,
      endReady: element.kind !== "backdrop",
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
    expect(close.elements[1].start).toBe(capsule.elements[1].start);
    expect(close.elements[1].end).toBe(capsule.elements[1].end);
  });
});
