import * as React from "react";
import { withTiming } from "react-native-reanimated";
import {
  act,
  create,
  type ReactTestInstance,
  type ReactTestRenderer,
} from "react-test-renderer";

import {
  SharedTransitionProvider,
  type SharedTransitionTiming,
} from "../native-stack/SharedTransitionProvider";
import { Scene, SharedElement } from "../native-stack/components";
import {
  CoordinatorContext,
  type CoordinatorContextValue,
} from "../native-stack/context";
import { NavigationGate } from "../native-stack/navigationGate";
import type { SharedElementIdentity } from "../native-stack/types";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const mockPanHandlers: Record<
  string,
  ((...args: unknown[]) => unknown) | undefined
> = {};
let mockAnimatedReactionHandler:
  | ((value: number, previous: number | null) => void)
  | undefined;
/**
 * Distance every fixture below moves the finger before the grab is recognised
 * (touch-down at absoluteY 100, first move to 420).
 */
const GRAB_TRAVEL = 320;

/**
 * Drive an ACTIVE pan to a total displacement measured from touch-down.
 *
 * `onUpdate` translations are activation-relative, not touch-down-relative:
 * UIKit zeroes a pan's translation as it enters Began, which for a
 * manual-activation pan is the instant the grab is recognised (RNGH does the
 * same explicitly for its custom-criteria path, RNPanHandler.m). The provider
 * re-adds the travel the grab already consumed — see gestureOriginX/Y — so
 * these tests keep talking in total travel and this helper converts.
 */
function panUpdateTo(totalFromTouchDown: number, grabTravel = GRAB_TRAVEL) {
  mockPanHandlers.onUpdate?.({
    translationY: totalFromTouchDown - grabTravel,
  });
}

let mockDeferUIWork = false;
let mockPendingUIWork: (() => void)[] = [];
let mockDeferJSWork = false;
let mockPendingJSWork: (() => void)[] = [];

function flushMockUIWork() {
  const pending = mockPendingUIWork;
  mockPendingUIWork = [];
  for (const work of pending) work();
}

function flushMockJSWork() {
  const pending = mockPendingJSWork;
  mockPendingJSWork = [];
  for (const work of pending) work();
}

jest.mock("react-native", () => ({
  AccessibilityInfo: {
    addEventListener: () => ({ remove: jest.fn() }),
    isReduceMotionEnabled: () => Promise.resolve(false),
  },
  Platform: { OS: "ios" },
  StyleSheet: { create: (styles: unknown) => styles },
  View: "View",
}));

jest.mock("react-native-reanimated", () => ({
  __esModule: true,
  default: { View: "AnimatedView" },
  cancelAnimation: jest.fn(),
  Easing: { bezier: jest.fn(() => jest.fn()) },
  ReduceMotion: {
    Always: "always",
    Never: "never",
    System: "system",
  },
  runOnJS:
    (callback: (...args: unknown[]) => unknown) =>
    (...args: unknown[]) => {
      const work = () => callback(...args);
      if (mockDeferJSWork) {
        mockPendingJSWork.push(work);
        return;
      }
      return work();
    },
  useDerivedValue: (factory: () => unknown) => ({
    get value() {
      return factory();
    },
  }),
  useAnimatedReaction: (
    _prepare: () => number,
    react: (value: number, previous: number | null) => void
  ) => {
    mockAnimatedReactionHandler = react;
  },
  useReducedMotion: () => false,
  useAnimatedStyle: (factory: () => unknown) => factory(),
  useSharedValue: (value: number) => {
    const React = jest.requireActual<typeof import("react")>("react");
    return React.useRef({ value }).current;
  },
  withSpring: jest.fn(
    (value: number, _config: unknown, complete?: Function) => {
      complete?.(true);
      return value;
    }
  ),
  withTiming: jest.fn(
    (value: number, _config: unknown, complete?: Function) => {
      complete?.(true);
      return value;
    }
  ),
}));

jest.mock("react-native-worklets", () => ({
  scheduleOnUI: (
    callback: (...args: unknown[]) => unknown,
    ...args: unknown[]
  ) => {
    const work = () => callback(...args);
    if (mockDeferUIWork) {
      mockPendingUIWork.push(work);
      return;
    }
    work();
  },
}));

jest.mock("react-native-gesture-handler", () => {
  const pan: Record<string, unknown> = {};
  for (const method of [
    "enabled",
    "manualActivation",
    "onTouchesDown",
    "onTouchesMove",
    "onUpdate",
    "onEnd",
    "onFinalize",
  ]) {
    pan[method] = jest.fn((callback: (...args: unknown[]) => unknown) => {
      mockPanHandlers[method] = callback;
      return pan;
    });
  }
  return {
    Gesture: { Pan: jest.fn(() => pan) },
    GestureDetector: "GestureDetector",
  };
});

jest.mock("@hwhh/react-native-shared-element/reanimated", () => ({
  ReanimatedSharedElementTransition: "SharedElementTransition",
  SharedElementProgressHub: "SharedElementProgressHub",
}));

jest.mock("@hwhh/react-native-shared-element", () => ({
  SharedElement: "PrimitiveSharedElement",
}));

type ExactNode = SharedElementIdentity;

const rootAncestor: ExactNode = {
  nodeHandle: 100,
  surfaceId: 1,
  mountGeneration: 1,
};
const rootSnapshot: ExactNode = {
  nodeHandle: 101,
  surfaceId: 1,
  mountGeneration: 1,
};
const listScene: ExactNode = {
  nodeHandle: 1,
  surfaceId: 1,
  mountGeneration: 1,
};
const listCard: ExactNode = {
  nodeHandle: 2,
  surfaceId: 1,
  mountGeneration: 1,
};
const listTitle: ExactNode = {
  nodeHandle: 5,
  surfaceId: 1,
  mountGeneration: 1,
};
const detailScene: ExactNode = {
  nodeHandle: 3,
  surfaceId: 1,
  mountGeneration: 1,
};
const detailCard: ExactNode = {
  nodeHandle: 4,
  surfaceId: 1,
  mountGeneration: 1,
};
const detailTitle: ExactNode = {
  nodeHandle: 6,
  surfaceId: 1,
  mountGeneration: 1,
};
const expenseScene: ExactNode = {
  nodeHandle: 7,
  surfaceId: 1,
  mountGeneration: 1,
};
const expenseCard: ExactNode = {
  nodeHandle: 8,
  surfaceId: 1,
  mountGeneration: 1,
};
const receiptScene: ExactNode = {
  nodeHandle: 9,
  surfaceId: 1,
  mountGeneration: 1,
};
const receiptCard: ExactNode = {
  nodeHandle: 10,
  surfaceId: 1,
  mountGeneration: 1,
};
const emptyIdentity: ExactNode = {
  nodeHandle: 0,
  surfaceId: 0,
  mountGeneration: 0,
};

let coordinator: CoordinatorContextValue | null = null;

function Probe() {
  coordinator = React.useContext(CoordinatorContext);
  return null;
}

function ActivityProviderFixture({ mode }: { mode: "visible" | "hidden" }) {
  return (
    <SharedTransitionProvider reducedMotion="never">
      <Probe />
      <Scene routeKey="list">
        <SharedElement id="card">
          <></>
        </SharedElement>
      </Scene>
      <React.Activity mode={mode}>
        <Scene routeKey="detail">
          <SharedElement id="card">
            <></>
          </SharedElement>
        </Scene>
      </React.Activity>
    </SharedTransitionProvider>
  );
}

function transitions(root: ReactTestInstance) {
  return root.findAllByType("SharedElementTransition" as never);
}

function hubs(root: ReactTestInstance) {
  return root.findAllByType("SharedElementProgressHub" as never);
}

function identity(node: ExactNode | undefined): ExactNode {
  return node ?? emptyIdentity;
}

async function lifecycle(
  transition: ReactTestInstance,
  phase: "ready" | "start-ready" | "end-ready" | "restored"
) {
  await act(async () => {
    transition.props.onLifecycle({
      nativeEvent: {
        transitionId: transition.props.transitionId,
        phase,
        reason: "test",
        startNode: identity(transition.props.start?.node),
        endNode: identity(transition.props.end?.node),
      },
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
  });
}

async function rearmRetainedTransitions(
  tree: ReactTestRenderer,
  transitionIds: readonly number[]
) {
  const pending = new Set(transitionIds);
  while (pending.size > 0) {
    const activeIds = transitions(tree.root)
      .filter(
        (transition) =>
          pending.has(transition.props.transitionId) &&
          transition.props.active === true
      )
      .map((transition) => transition.props.transitionId);
    expect(activeIds.length).toBeGreaterThan(0);
    for (const transitionId of activeIds) {
      pending.delete(transitionId);
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "ready"
      );
    }
  }
}

async function parkRetainedTransitions(
  tree: ReactTestRenderer,
  transitionIds: readonly number[]
) {
  await rearmRetainedTransitions(tree, transitionIds);
  for (const transitionId of transitionIds) {
    const transition = transitions(tree.root).find(
      (candidate) => candidate.props.transitionId === transitionId
    )!;
    expect(transition.props.active).toBe(false);
    await lifecycle(transition, "restored");
  }
}

function publishProviderRoots(root: ReactTestInstance) {
  const primitives = root.findAllByType("PrimitiveSharedElement" as never);
  expect(primitives).toHaveLength(2);
  act(() => {
    primitives[0].props.onNode(rootAncestor);
    primitives[1].props.onNode(rootSnapshot);
  });
}

async function completeCardOpen({
  tree,
  fromRoute,
  toRoute,
  sourceCard,
  destinationScene,
  destinationCard,
  destinationSceneOwner,
  destinationCardOwner,
  action,
  beforeRestore,
  park = true,
  closeAction,
}: {
  tree: ReactTestRenderer;
  fromRoute: string;
  toRoute: string;
  sourceCard: ExactNode;
  destinationScene: ExactNode;
  destinationCard: ExactNode;
  destinationSceneOwner: object;
  destinationCardOwner: object;
  action: jest.Mock;
  beforeRestore?: () => void;
  /** Leave the retained END unparked, as it is right after a real arrival. */
  park?: boolean;
  closeAction?: jest.Mock;
}) {
  act(() => {
    expect(
      coordinator!.begin({
        direction: "open",
        fromRoute,
        toRoute,
        elements: ["card"],
        action,
      })
    ).toBe(true);
  });
  const card = transitions(tree.root).find(
    (transition) =>
      transition.props.active && transition.props.start.node === sourceCard
  )!;
  const cardId = card.props.transitionId;
  await lifecycle(card, "start-ready");
  const backdrop = transitions(tree.root).find(
    (transition) =>
      transition.props.active && transition.props.start.node === rootSnapshot
  )!;
  const backdropId = backdrop.props.transitionId;
  await lifecycle(backdrop, "ready");
  act(() => {
    coordinator!.registerScene(
      toRoute,
      destinationSceneOwner,
      destinationScene
    );
    coordinator!.registerElement(
      toRoute,
      "card",
      destinationCardOwner,
      destinationCard
    );
  });
  expect(action).toHaveBeenCalledTimes(1);
  await lifecycle(
    transitions(tree.root).find(
      (transition) => transition.props.transitionId === cardId
    )!,
    "ready"
  );
  // The backdrop's single source-residual capture is its whole life: it stays
  // one-sided fade-out, so readiness needs no second whole-window raster.
  const oneSidedBackdrop = transitions(tree.root).find(
    (transition) => transition.props.transitionId === backdropId
  )!;
  expect(oneSidedBackdrop.props).toMatchObject({
    animation: "fade-out",
    concealStart: false,
    concealEnd: false,
  });
  expect(oneSidedBackdrop.props.end).toBeUndefined();
  beforeRestore?.();
  for (const transitionId of [backdropId, cardId]) {
    await lifecycle(
      transitions(tree.root).find(
        (transition) => transition.props.transitionId === transitionId
      )!,
      "restored"
    );
  }
  expect(coordinator!.phase).toBe("idle");
  const dismissOwner = {};
  act(() => {
    coordinator!.registerDismissGesture(dismissOwner, {
      request: {
        direction: "close",
        interaction: "interactive",
        fromRoute: toRoute,
        toRoute: fromRoute,
        elements: ["card"],
        action: closeAction ?? jest.fn(),
      },
      distance: 800,
    });
  });
  if (park) await parkRetainedTransitions(tree, [backdropId, cardId]);
  return { backdropId, cardId, dismissOwner };
}

function completeCardOpenWithoutParking({
  tree,
  open,
  close,
}: {
  tree: ReactTestRenderer;
  open: jest.Mock;
  close: jest.Mock;
}) {
  return completeCardOpen({
    tree,
    fromRoute: "list",
    toRoute: "detail",
    sourceCard: listCard,
    destinationScene: detailScene,
    destinationCard: detailCard,
    destinationSceneOwner: {},
    destinationCardOwner: {},
    action: open,
    closeAction: close,
    park: false,
  });
}

async function createPrearmedGestureFixture(
  close = jest.fn(),
  activationAxis?: "down" | "any"
) {
  const listSceneOwner = {};
  const listCardOwner = {};
  const detailSceneOwner = {};
  const detailCardOwner = {};
  let tree: ReactTestRenderer;

  act(() => {
    tree = create(
      <SharedTransitionProvider reducedMotion="never">
        <Probe />
      </SharedTransitionProvider>
    );
  });
  publishProviderRoots(tree.root);
  act(() => {
    coordinator!.registerScene("list", listSceneOwner, listScene);
    coordinator!.registerElement("list", "card", listCardOwner, listCard);
  });
  const { backdropId, cardId, dismissOwner } = await completeCardOpen({
    tree,
    fromRoute: "list",
    toRoute: "detail",
    sourceCard: listCard,
    destinationScene: detailScene,
    destinationCard: detailCard,
    destinationSceneOwner: detailSceneOwner,
    destinationCardOwner: detailCardOwner,
    action: jest.fn(),
  });
  const closeRequest = {
    direction: "close" as const,
    interaction: "interactive" as const,
    fromRoute: "detail",
    toRoute: "list",
    elements: ["card"],
    action: close,
  };
  act(() => {
    coordinator!.registerDismissGesture(dismissOwner, {
      request: closeRequest,
      distance: 800,
      activationAxis,
    });
  });

  return {
    close,
    closeRequest,
    detailCardOwner,
    dismissOwner,
    transitionIds: [backdropId, cardId] as const,
    tree,
  };
}

async function commitRetainedCardClose({
  tree,
  fromRoute,
  toRoute,
  transitionIds,
  fromOwner,
  action,
}: {
  tree: ReactTestRenderer;
  fromRoute: string;
  toRoute: string;
  transitionIds: readonly number[];
  fromOwner: object;
  action: jest.Mock;
}) {
  act(() => {
    expect(
      coordinator!.begin({
        direction: "close",
        interaction: "interactive",
        fromRoute,
        toRoute,
        elements: ["card"],
        action,
      })
    ).toBe(true);
  });
  await rearmRetainedTransitions(tree, transitionIds);
  act(() => {
    expect(coordinator!.settleInteractive(true)).toBe(true);
  });
  expect(action).toHaveBeenCalledTimes(1);
  act(() => coordinator!.registerScene(fromRoute, fromOwner, null));
  for (const transitionId of transitionIds) {
    await lifecycle(
      transitions(tree.root).find(
        (transition) => transition.props.transitionId === transitionId
      )!,
      "restored"
    );
  }
  expect(coordinator!.phase).toBe("idle");
}

describe("retained interactive card lifecycle", () => {
  afterEach(() => {
    mockDeferJSWork = false;
    flushMockJSWork();
    mockDeferUIWork = false;
    flushMockUIWork();
    jest.useRealTimers();
  });

  it("uses one native-hierarchy capture host without an opaque staging cover", () => {
    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <SharedTransitionProvider
          backgroundColor="#ececf2"
          reducedMotion="never"
        >
          <Probe />
        </SharedTransitionProvider>
      );
    });

    const primitives = tree.root.findAllByType(
      "PrimitiveSharedElement" as never
    );
    expect(primitives).toHaveLength(2);
    expect(primitives[0].props.captureMode).toBeUndefined();
    expect(primitives[1].props.captureMode).toBe("hierarchy");

    const navigation = primitives[1].find(
      (node) => node.props.importantForAccessibility !== undefined
    );
    expect(navigation.props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ backgroundColor: "#ececf2" }),
      ])
    );
    act(() => {
      coordinator!.registerScene("list", {}, listScene);
      coordinator!.registerElement("list", "card", {}, listCard);
      coordinator!.begin({
        direction: "open",
        fromRoute: "list",
        toRoute: "detail",
        elements: ["card"],
        action: jest.fn(),
      });
    });
    const overlay = tree.root.find(
      (node) => node.type === "View" && node.props.collapsable === false
    );
    expect(overlay.props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          position: "absolute",
          inset: 0,
        }),
      ])
    );
    expect(overlay.props.style).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          backgroundColor: expect.anything(),
        }),
      ])
    );

    act(() => tree.unmount());
  });

  it("follows the finger immediately from a parked retained capture", async () => {
    const open = jest.fn();
    const close = jest.fn();
    const listSceneOwner = {};
    const listCardOwner = {};
    const detailSceneOwner = {};
    const detailCardOwner = {};
    const dismissOwner = {};

    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <SharedTransitionProvider reducedMotion="never">
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree.root);
    act(() => {
      coordinator!.registerScene("list", listSceneOwner, listScene);
      coordinator!.registerElement("list", "card", listCardOwner, listCard);
    });
    await completeCardOpen({
      tree,
      fromRoute: "list",
      toRoute: "detail",
      sourceCard: listCard,
      destinationScene: detailScene,
      destinationCard: detailCard,
      destinationSceneOwner: detailSceneOwner,
      destinationCardOwner: detailCardOwner,
      action: open,
    });

    const closeRequest = {
      direction: "close" as const,
      interaction: "interactive" as const,
      fromRoute: "detail",
      toRoute: "list",
      elements: ["card"],
      action: close,
    };
    act(() => {
      coordinator!.registerDismissGesture(dismissOwner, {
        request: closeRequest,
        distance: 800,
      });
    });
    mockDeferUIWork = true;
    act(() => {
      mockPanHandlers.onTouchesDown?.({
        allTouches: [{ absoluteX: 100, absoluteY: 100 }],
      });
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 100, absoluteY: 420 }] },
        { activate: jest.fn(), fail: jest.fn() }
      );
    });
    expect(coordinator!.gestureProgress.value).toBe(0.4);
    expect(coordinator!.phase).toBe("interacting");
    expect(coordinator!.interactiveReady.value).toBe(0);
    expect(coordinator!.progress.value).toBe(0);
    expect(mockPendingUIWork).toHaveLength(1);

    act(() => {
      mockDeferUIWork = false;
      flushMockUIWork();
    });
    expect(coordinator!.interactiveReady.value).toBe(1);
    expect(coordinator!.progress.value).toBe(0.4);

    act(() => {
      panUpdateTo(360);
    });
    expect(coordinator!.gestureProgress.value).toBe(0.45);
    expect(coordinator!.progress.value).toBeCloseTo(0.45);

    act(() => {
      mockPanHandlers.onEnd?.({ velocityY: 0 });
    });
    expect(close).toHaveBeenCalledTimes(1);

    act(() => tree.unmount());
  });

  it("does not walk the card backwards on the first update after the grab", async () => {
    const { close, tree } = await createPrearmedGestureFixture();

    act(() => {
      mockPanHandlers.onTouchesDown?.({
        allTouches: [{ absoluteX: 100, absoluteY: 100 }],
      });
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 100, absoluteY: 420 }] },
        { activate: jest.fn(), fail: jest.fn() }
      );
      mockDeferUIWork = false;
      flushMockUIWork();
    });
    // The grab hands the card the travel it took to recognise the drag.
    expect(coordinator!.gestureProgress.value).toBe(0.4);
    expect(coordinator!.dragY.value).toBe(GRAB_TRAVEL);

    // The finger then moves 5pt further. onUpdate reports 5 — measured from
    // the activation point, because UIKit zeroed the pan's translation as it
    // entered Began. Reading that as an absolute position drops the 320pt the
    // grab already consumed and snaps the card back to the top of the screen:
    // a visible backwards jolt at the start of every dismiss.
    act(() => {
      panUpdateTo(GRAB_TRAVEL + 5);
    });
    expect(coordinator!.dragY.value).toBe(GRAB_TRAVEL + 5);
    expect(coordinator!.gestureProgress.value).toBeCloseTo(325 / 800);
    expect(coordinator!.progress.value).toBeCloseTo(325 / 800);

    act(() => {
      mockPanHandlers.onEnd?.({ velocityY: 0 });
    });
    expect(close).toHaveBeenCalledTimes(1);

    act(() => tree.unmount());
  });

  it("keeps the active drag alive after the session commit revokes availability", async () => {
    const { close, tree } = await createPrearmedGestureFixture();
    const fail = jest.fn();
    const activate = jest.fn();

    act(() => {
      mockPanHandlers.onTouchesDown?.({
        allTouches: [{ absoluteX: 100, absoluteY: 100 }],
      });
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 100, absoluteY: 420 }] },
        { activate, fail }
      );
    });
    expect(activate).toHaveBeenCalledTimes(1);
    expect(coordinator!.phase).toBe("interacting");

    // begin() has locked the session and consumed the capsule, so the commit
    // above recomputed canBeginInteractive() to false and zeroed the
    // availability flags. RNGH keeps delivering touch events for the active
    // pan — they must not fail the gesture mid-drag.
    act(() => {
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 100, absoluteY: 460 }] },
        { activate, fail }
      );
    });
    expect(fail).not.toHaveBeenCalled();

    // A second finger joining mid-drag must not re-seed the start point or
    // clear the activation latch.
    act(() => {
      mockPanHandlers.onTouchesDown?.({
        allTouches: [{ absoluteX: 300, absoluteY: 500 }],
      });
      panUpdateTo(360);
    });
    expect(coordinator!.gestureProgress.value).toBe(0.45);

    act(() => {
      mockPanHandlers.onEnd?.({ velocityY: 0 });
    });
    expect(fail).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);

    act(() => tree.unmount());
  });

  it.each([
    ["commits", 320, 1, "committing-navigation"],
    ["cancels", 160, 0, "restoring"],
  ] as const)(
    "%s on the UI runtime while JavaScript settlement callbacks are blocked",
    async (_label, translationY, target, expectedPhase) => {
      const { close, tree } = await createPrearmedGestureFixture();

      act(() => {
        mockPanHandlers.onTouchesDown?.({
          allTouches: [{ absoluteX: 100, absoluteY: 100 }],
        });
        mockPanHandlers.onTouchesMove?.(
          {
            allTouches: [{ absoluteX: 100, absoluteY: 100 + translationY }],
          },
          { activate: jest.fn(), fail: jest.fn() }
        );
      });
      expect(coordinator!.phase).toBe("interacting");
      expect(coordinator!.progress.value).toBe(translationY / 800);

      mockDeferJSWork = true;
      act(() => {
        mockPanHandlers.onEnd?.({ velocityY: 0 });
      });

      expect(coordinator!.progress.value).toBe(target);
      expect(coordinator!.interactiveReady.value).toBe(0);
      expect(coordinator!.phase).toBe("interacting");
      expect(close).not.toHaveBeenCalled();
      expect(mockPendingJSWork.length).toBeGreaterThan(0);

      act(() => {
        panUpdateTo(translationY + 80, translationY);
      });
      expect(coordinator!.progress.value).toBe(target);

      act(() => {
        mockDeferJSWork = false;
        flushMockJSWork();
      });
      expect(coordinator!.phase).toBe(expectedPhase);
      expect(close).toHaveBeenCalledTimes(target);
      expect(coordinator!.progress.value).toBe(target);

      act(() => tree.unmount());
    }
  );

  it("keeps finger-up progress authoritative when begin is still queued", async () => {
    const { close, tree } = await createPrearmedGestureFixture();

    mockDeferJSWork = true;
    act(() => {
      mockPanHandlers.onTouchesDown?.({
        allTouches: [{ absoluteX: 100, absoluteY: 100 }],
      });
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 100, absoluteY: 420 }] },
        { activate: jest.fn(), fail: jest.fn() }
      );
      mockPanHandlers.onEnd?.({ velocityY: 0 });
    });
    expect(coordinator!.phase).toBe("idle");
    expect(coordinator!.progress.value).toBe(1);
    expect(close).not.toHaveBeenCalled();

    act(() => {
      mockDeferJSWork = false;
      flushMockJSWork();
    });
    expect(coordinator!.progress.value).toBe(1);
    expect(coordinator!.interactiveReady.value).toBe(0);
    expect(coordinator!.phase).toBe("committing-navigation");
    expect(close).toHaveBeenCalledTimes(1);

    act(() => tree.unmount());
  });

  it("re-arms the dismiss gesture for a second drag after a cancelled first", async () => {
    const { close, transitionIds, tree } = await createPrearmedGestureFixture();

    // First drag: activate, release below the commit threshold -> cancel.
    // onFinalize always follows onEnd in RNGH; it is what clears the
    // activation latch for the next gesture.
    act(() => {
      mockPanHandlers.onTouchesDown?.({
        allTouches: [{ absoluteX: 100, absoluteY: 100 }],
      });
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 100, absoluteY: 260 }] },
        { activate: jest.fn(), fail: jest.fn() }
      );
      mockPanHandlers.onEnd?.({ velocityY: 0 });
      mockPanHandlers.onFinalize?.();
    });
    expect(coordinator!.phase).toBe("restoring");
    for (const transitionId of transitionIds) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "restored"
      );
    }
    expect(coordinator!.phase).toBe("idle");

    // Second drag must activate again: the first drag's activation latch must
    // not outlive its finalize (a permanent latch makes dismiss single-use).
    const secondActivate = jest.fn();
    const secondFail = jest.fn();
    act(() => {
      mockPanHandlers.onTouchesDown?.({
        allTouches: [{ absoluteX: 120, absoluteY: 140 }],
      });
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 120, absoluteY: 460 }] },
        { activate: secondActivate, fail: secondFail }
      );
    });
    expect(secondFail).not.toHaveBeenCalled();
    expect(secondActivate).toHaveBeenCalledTimes(1);
    expect(coordinator!.phase).toBe("interacting");
    expect(coordinator!.gestureProgress.value).toBe(0.4);

    act(() => {
      mockPanHandlers.onEnd?.({ velocityY: 0 });
      mockPanHandlers.onFinalize?.();
    });
    expect(close).toHaveBeenCalledTimes(1);

    act(() => tree.unmount());
  });

  it("starts a prearmed retained close's clock through the cadence gate", async () => {
    const close = jest.fn();
    const { tree } = await createPrearmedGestureFixture();
    (withTiming as jest.Mock).mockClear();

    // Without a frame scheduler the cadence gate collapses to a synchronous
    // start; the clock must still run exactly once and dispatch navigation.
    act(() => {
      expect(
        coordinator!.begin({
          direction: "close",
          fromRoute: "detail",
          toRoute: "list",
          elements: ["card"],
          action: close,
        })
      ).toBe(true);
    });

    expect(withTiming).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);

    act(() => tree.unmount());
  });

  it("holds a prearmed retained close's clock until frames present steadily", async () => {
    const close = jest.fn();
    const { tree } = await createPrearmedGestureFixture();
    (withTiming as jest.Mock).mockClear();

    // Provide a controllable frame scheduler: the gate must not start the
    // clock while consecutive frames arrive further apart than a vsync and a
    // half (a stalled pipeline), and must start it on the first steady pair.
    const frames: ((timestamp: number) => void)[] = [];
    (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame =
      (callback: (timestamp: number) => void) => {
        frames.push(callback);
        return frames.length;
      };
    try {
      act(() => {
        expect(
          coordinator!.begin({
            direction: "close",
            fromRoute: "detail",
            toRoute: "list",
            elements: ["card"],
            action: close,
          })
        ).toBe(true);
      });

      // The session owns its clock start but has not begun the animation yet.
      expect(coordinator!.phase).toBe("animating");
      expect(withTiming).not.toHaveBeenCalled();

      // First frame after the stalled commit: 200ms late — not steady yet.
      act(() => frames.shift()!(1000));
      expect(withTiming).not.toHaveBeenCalled();

      // Next frame arrives a vsync later: the pipeline is flowing — start.
      await act(async () => {
        frames.shift()!(1016);
        await Promise.resolve();
      });
      expect(withTiming).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      delete (globalThis as { requestAnimationFrame?: unknown })
        .requestAnimationFrame;
    }

    act(() => tree.unmount());
  });

  it("activates a drag that lands before the retained capture is parked", async () => {
    const open = jest.fn();
    const close = jest.fn();
    const fail = jest.fn();
    const activate = jest.fn();
    let tree: ReactTestRenderer;

    act(() => {
      tree = create(
        <SharedTransitionProvider reducedMotion="never">
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree!.root);
    act(() => {
      coordinator!.registerScene("list", {}, listScene);
      coordinator!.registerElement("list", "card", {}, listCard);
    });
    // Deliberately stop before parkRetainedTransitions: this is the state the
    // user is in for the first frames after arriving on a detail screen, and
    // after any scroll invalidates the parked END.
    const { backdropId, cardId } = await completeCardOpenWithoutParking({
      tree: tree!,
      close,
      open,
    });
    expect(coordinator!.phase).toBe("idle");

    act(() => {
      mockPanHandlers.onTouchesDown?.({
        allTouches: [{ absoluteX: 100, absoluteY: 100 }],
      });
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 100, absoluteY: 420 }] },
        { activate, fail }
      );
    });
    // The finger is live. Refusing it here is what made drag-to-dismiss do
    // nothing at all until an invisible capture cycle happened to finish.
    expect(fail).not.toHaveBeenCalled();
    expect(activate).toHaveBeenCalledTimes(1);
    expect(coordinator!.gestureProgress.value).toBe(0.4);

    // The drag's intent survives the capture it was waiting on.
    await parkRetainedTransitions(tree!, [backdropId, cardId]);
    // ...and so does its distance. Anchoring to the finger's delta instead
    // would leave the surface trailing it by 0.4 for the rest of the drag.
    expect(coordinator!.interactiveReady.value).toBe(1);
    expect(coordinator!.progress.value).toBeCloseTo(0.4);

    act(() => {
      panUpdateTo(400);
    });
    expect(coordinator!.progress.value).toBeCloseTo(0.5);

    act(() => {
      mockPanHandlers.onEnd?.({ velocityY: 0 });
    });
    await act(async () => {
      await new Promise<void>((resolve) => setImmediate(resolve));
    });
    expect(close).toHaveBeenCalledTimes(1);

    act(() => tree!.unmount());
  });

  it("keeps a live drag alive through lateral finger drift and reverse motion", async () => {
    const { tree } = await createPrearmedGestureFixture();
    const fail = jest.fn();

    act(() => {
      mockPanHandlers.onTouchesDown?.({
        allTouches: [{ absoluteX: 100, absoluteY: 100 }],
      });
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 100, absoluteY: 300 }] },
        { activate: jest.fn(), fail }
      );
    });
    expect(coordinator!.phase).toBe("interacting");

    // Post-activation, the direction heuristics must not police the live
    // drag: an arcing thumb (lateral drift) or a pull back above the origin
    // previously hit the pre-activation fail branches and snapped the card
    // back mid-touch.
    act(() => {
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 350, absoluteY: 320 }] },
        { activate: jest.fn(), fail }
      );
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 100, absoluteY: 60 }] },
        { activate: jest.fn(), fail }
      );
    });
    expect(fail).not.toHaveBeenCalled();

    act(() => tree.unmount());
  });

  it("does not leak the package gesture terminal guard into public interactive callers", async () => {
    const { closeRequest, transitionIds, tree } =
      await createPrearmedGestureFixture();

    act(() => {
      mockPanHandlers.onTouchesDown?.({
        allTouches: [{ absoluteX: 100, absoluteY: 100 }],
      });
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 100, absoluteY: 260 }] },
        { activate: jest.fn(), fail: jest.fn() }
      );
      mockPanHandlers.onEnd?.({ velocityY: 0 });
    });
    expect(coordinator!.phase).toBe("restoring");
    for (const transitionId of transitionIds) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "restored"
      );
    }
    expect(coordinator!.phase).toBe("idle");

    act(() => {
      expect(coordinator!.begin(closeRequest)).toBe(true);
    });
    expect(coordinator!.phase).toBe("interacting");
    expect(coordinator!.interactiveReady.value).toBe(1);

    act(() => {
      expect(coordinator!.settleInteractive(false)).toBe(true);
    });
    for (const transitionId of transitionIds) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "restored"
      );
    }
    expect(coordinator!.phase).toBe("idle");

    act(() => tree.unmount());
  });

  it("never reports a negative interval for a close", async () => {
    const timings: SharedTransitionTiming[] = [];
    const close = jest.fn();
    let tree: ReactTestRenderer;

    act(() => {
      tree = create(
        <SharedTransitionProvider
          reducedMotion="never"
          onTiming={(timing) => timings.push(timing)}
        >
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree!.root);
    act(() => {
      coordinator!.registerScene("list", {}, listScene);
      coordinator!.registerElement("list", "card", {}, listCard);
    });
    const detailSceneOwner = {};
    const { backdropId, cardId } = await completeCardOpen({
      tree: tree!,
      fromRoute: "list",
      toRoute: "detail",
      sourceCard: listCard,
      destinationScene: detailScene,
      destinationCard: detailCard,
      destinationSceneOwner: detailSceneOwner,
      destinationCardOwner: {},
      action: jest.fn(),
    });
    // Let the open's deferred report land before isolating the close's.
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    timings.length = 0;

    act(() => {
      expect(
        coordinator!.begin({
          direction: "close",
          fromRoute: "detail",
          toRoute: "list",
          elements: ["card"],
          action: close,
        })
      ).toBe(true);
    });
    // The prearmed clock is deferred a frame, then the retained close waits out
    // its double-frame `destination-revealed` guard; both fall back to timers.
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 120));
    });
    expect(close).toHaveBeenCalledTimes(1);
    // Only the owner that registered the scene may retire it. `destination-
    // revealed` waits for the source route to actually unmount, then for its
    // own two frames, before the session may enter `restoring`.
    act(() => coordinator!.registerScene("detail", detailSceneOwner, null));
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 120));
    });
    for (const transitionId of [backdropId, cardId]) {
      await lifecycle(
        transitions(tree!.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "restored"
      );
    }
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });

    expect(timings).toHaveLength(1);
    const [timing] = timings;
    expect(timing.direction).toBe("close");
    // A retained close claims navigation from `committing-navigation`, which
    // `finish-motion` enters AFTER the flight. Stamping the dispatch there made
    // `sourceMs` swallow the whole animation and drove `destinationMs`
    // negative — a number that reads as a fast pre-roll when there was none.
    // Only an open's dispatch actually splits a pre-roll, so a close reports
    // neither rather than reporting a lie.
    expect(timing.sourceMs).toBeNull();
    expect(timing.destinationMs).toBeNull();
    for (const interval of [
      timing.totalMs,
      timing.flightMs,
      timing.tailMs,
      ...timing.phases.map((entry) => entry.ms),
    ]) {
      if (interval != null) expect(interval).toBeGreaterThanOrEqual(0);
    }

    act(() => tree!.unmount());
  });

  it("reports timing after the session clears, not on the clear path", async () => {
    const clearedPhases: string[] = [];
    let tree: ReactTestRenderer;

    act(() => {
      tree = create(
        <SharedTransitionProvider
          reducedMotion="never"
          onTiming={() => clearedPhases.push(coordinator!.phase)}
        >
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree!.root);
    act(() => {
      coordinator!.registerScene("list", {}, listScene);
      coordinator!.registerElement("list", "card", {}, listCard);
    });
    await completeCardOpen({
      tree: tree!,
      fromRoute: "list",
      toRoute: "detail",
      sourceCard: listCard,
      destinationScene: detailScene,
      destinationCard: detailCard,
      destinationSceneOwner: {},
      destinationCardOwner: {},
      action: jest.fn(),
    });
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });

    // The report is handed to a later task. Emitting it inline would run a
    // consumer's handler on the line before the clear that releases the input
    // shield, so a handler that logs or ships the payload would extend the very
    // tail the payload is reporting.
    expect(clearedPhases).toEqual(["idle"]);

    act(() => tree!.unmount());
  });

  it("reports one timing record per session, splitting pre-roll from flight", async () => {
    const timings: SharedTransitionTiming[] = [];
    const open = jest.fn();
    let tree: ReactTestRenderer;

    act(() => {
      tree = create(
        <SharedTransitionProvider
          reducedMotion="never"
          onTiming={(timing) => timings.push(timing)}
        >
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree!.root);
    act(() => {
      coordinator!.registerScene("list", {}, listScene);
      coordinator!.registerElement("list", "card", {}, listCard);
    });
    await completeCardOpen({
      tree: tree!,
      fromRoute: "list",
      toRoute: "detail",
      sourceCard: listCard,
      destinationScene: detailScene,
      destinationCard: detailCard,
      destinationSceneOwner: {},
      destinationCardOwner: {},
      action: open,
    });

    // Exactly one report for the open. The invisible idle prearm that
    // `completeCardOpen` runs afterwards is capture maintenance, not a
    // transition, and must not be reported.
    expect(timings).toHaveLength(1);
    const [timing] = timings;
    expect(timing).toMatchObject({
      direction: "open",
      interaction: "automatic",
      prearmed: false,
      failure: null,
      degraded: false,
    });

    // The intervals that matter are bounded and ordered: the pre-roll is
    // sourceMs + destinationMs and is entirely invisible, flightMs is the only
    // part the user sees moving.
    expect(timing.sourceMs).not.toBeNull();
    expect(timing.destinationMs).not.toBeNull();
    expect(timing.totalMs).toBeGreaterThanOrEqual(0);

    // Every phase the session passed through is accounted for, so a single slow
    // capture barrier is identifiable rather than buried in a total.
    const phases = timing.phases.map((entry) => entry.phase);
    expect(phases).toEqual(
      expect.arrayContaining([
        "capturing-source",
        "capturing-backdrop",
        "source-ready",
        "waiting-destination",
        "ready",
      ])
    );
    // The backdrop rasterizes the window exactly once (the source residual);
    // there is no destination-residual capture on the pre-motion path.
    expect(
      phases.filter((phase) => phase === "capturing-backdrop")
    ).toHaveLength(1);

    act(() => tree!.unmount());
  });

  it("takes no timestamps when no timing callback is supplied", async () => {
    const open = jest.fn();
    let tree: ReactTestRenderer;
    const now = jest.spyOn(Date, "now");

    act(() => {
      tree = create(
        <SharedTransitionProvider reducedMotion="never">
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree!.root);
    act(() => {
      coordinator!.registerScene("list", {}, listScene);
      coordinator!.registerElement("list", "card", {}, listCard);
    });
    now.mockClear();
    await completeCardOpen({
      tree: tree!,
      fromRoute: "list",
      toRoute: "detail",
      sourceCard: listCard,
      destinationScene: detailScene,
      destinationCard: detailCard,
      destinationSceneOwner: {},
      destinationCardOwner: {},
      action: open,
    });

    expect(now).not.toHaveBeenCalled();

    now.mockRestore();
    act(() => tree!.unmount());
  });

  it("flushes deferred app publication before the initial idle prearm", async () => {
    const listSceneOwner = {};
    const listCardOwner = {};
    const detailSceneOwner = {};
    const detailCardOwner = {};
    const dismissOwner = {};
    const calls: string[] = [];
    let publicationSawActiveCapture = true;

    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <SharedTransitionProvider reducedMotion="never">
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree.root);
    act(() => {
      coordinator!.registerScene("list", listSceneOwner, listScene);
      coordinator!.registerElement("list", "card", listCardOwner, listCard);
    });

    await completeCardOpen({
      tree,
      fromRoute: "list",
      toRoute: "detail",
      sourceCard: listCard,
      destinationScene: detailScene,
      destinationCard: detailCard,
      destinationSceneOwner: detailSceneOwner,
      destinationCardOwner: detailCardOwner,
      action: jest.fn(),
      beforeRestore: () => {
        act(() => {
          coordinator!.registerDismissGesture(dismissOwner, {
            request: {
              direction: "close",
              interaction: "interactive",
              fromRoute: "detail",
              toRoute: "list",
              elements: ["card"],
              action: jest.fn(),
            },
            distance: 800,
          });
          coordinator!.deferUntilIdle(() => {
            calls.push("publication");
            publicationSawActiveCapture = transitions(tree.root).some(
              (transition) => transition.props.active === true
            );
          });
        });
      },
    });

    expect(calls).toEqual(["publication"]);
    expect(publicationSawActiveCapture).toBe(false);
    act(() => tree.unmount());
  });

  it("queues one navigation request that arrives during invisible prearm", async () => {
    const listSceneOwner = {};
    const listCardOwner = {};
    const detailSceneOwner = {};
    const detailCardOwner = {};
    const openExpense = jest.fn();

    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <SharedTransitionProvider reducedMotion="never">
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree.root);
    act(() => {
      coordinator!.registerScene("list", listSceneOwner, listScene);
      coordinator!.registerElement("list", "card", listCardOwner, listCard);
    });
    const retained = await completeCardOpen({
      tree,
      fromRoute: "list",
      toRoute: "detail",
      sourceCard: listCard,
      destinationScene: detailScene,
      destinationCard: detailCard,
      destinationSceneOwner: detailSceneOwner,
      destinationCardOwner: detailCardOwner,
      action: jest.fn(),
    });

    const closeRegistration = {
      request: {
        direction: "close" as const,
        interaction: "interactive" as const,
        fromRoute: "detail",
        toRoute: "list",
        elements: ["card"],
        action: jest.fn(),
      },
      distance: 800,
    };
    act(() => {
      coordinator!.registerDismissGesture(retained.dismissOwner, null);
      coordinator!.registerDismissGesture(
        retained.dismissOwner,
        closeRegistration
      );
    });
    expect(
      transitions(tree.root).some(
        (transition) =>
          transition.props.active && transition.props.refreshRetainedEnd
      )
    ).toBe(true);

    act(() => {
      expect(
        coordinator!.begin({
          direction: "open",
          fromRoute: "detail",
          toRoute: "expense",
          elements: ["card"],
          action: openExpense,
        })
      ).toBe(true);
      expect(
        coordinator!.begin({
          direction: "open",
          fromRoute: "detail",
          toRoute: "expense",
          elements: ["card"],
          action: openExpense,
        })
      ).toBe(true);
    });
    expect(openExpense).not.toHaveBeenCalled();

    await parkRetainedTransitions(tree, [retained.backdropId, retained.cardId]);
    const queuedCard = transitions(tree.root).find(
      (transition) =>
        transition.props.active && transition.props.start.node === detailCard
    )!;
    await lifecycle(queuedCard, "start-ready");
    const queuedBackdrop = transitions(tree.root).find(
      (transition) =>
        transition.props.active && transition.props.start.node === rootSnapshot
    )!;
    await lifecycle(queuedBackdrop, "ready");
    expect(openExpense).toHaveBeenCalledTimes(1);

    act(() => tree.unmount());
  });

  it("refreshes at scroll-top before re-enabling interactive dismissal", async () => {
    const listSceneOwner = {};
    const listCardOwner = {};
    const detailSceneOwner = {};
    const detailCardOwner = {};
    const scrollOffset = { value: 0 };
    const dismissOwner = {};
    const closeRequest = {
      direction: "close" as const,
      interaction: "interactive" as const,
      fromRoute: "detail",
      toRoute: "list",
      elements: ["card"],
      action: jest.fn(),
    };

    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <SharedTransitionProvider reducedMotion="never">
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree.root);
    act(() => {
      coordinator!.registerScene("list", listSceneOwner, listScene);
      coordinator!.registerElement("list", "card", listCardOwner, listCard);
    });
    const retained = await completeCardOpen({
      tree,
      fromRoute: "list",
      toRoute: "detail",
      sourceCard: listCard,
      destinationScene: detailScene,
      destinationCard: detailCard,
      destinationSceneOwner: detailSceneOwner,
      destinationCardOwner: detailCardOwner,
      action: jest.fn(),
    });
    act(() => {
      coordinator!.registerDismissGesture(dismissOwner, {
        request: closeRequest,
        distance: 800,
        scrollOffset,
      });
    });
    act(() => {
      mockAnimatedReactionHandler?.(120, 0);
      mockAnimatedReactionHandler?.(0, 120);
    });

    expect(coordinator!.canBeginInteractive(closeRequest)).toBe(false);
    expect(
      transitions(tree.root).some(
        (transition) =>
          transition.props.active && transition.props.refreshRetainedEnd
      )
    ).toBe(true);
    await parkRetainedTransitions(tree, [retained.backdropId, retained.cardId]);
    expect(coordinator!.canBeginInteractive(closeRequest)).toBe(true);

    act(() => tree.unmount());
  });

  it("resumes idle prearm when the same destination endpoint republishes", async () => {
    const { tree, closeRequest, detailCardOwner, transitionIds } =
      await createPrearmedGestureFixture();
    act(() => {
      coordinator!.registerElement("detail", "card", detailCardOwner, null);
    });
    expect(coordinator!.canBeginInteractive(closeRequest)).toBe(false);
    expect(transitions(tree.root).some((plane) => plane.props.active)).toBe(
      false
    );

    act(() => {
      coordinator!.registerElement(
        "detail",
        "card",
        detailCardOwner,
        detailCard
      );
    });
    expect(
      transitions(tree.root).some(
        (plane) => plane.props.active && plane.props.refreshRetainedEnd
      )
    ).toBe(true);
    await parkRetainedTransitions(tree, transitionIds);
    expect(coordinator!.canBeginInteractive(closeRequest)).toBe(true);
    act(() => tree.unmount());
  });

  it("prearms a button-only close without enabling its pan", async () => {
    const { tree, closeRequest, dismissOwner, transitionIds } =
      await createPrearmedGestureFixture();
    const registration = {
      request: closeRequest,
      distance: 800,
      gestureEnabled: false,
      refreshKey: 1,
    };
    act(() => coordinator!.registerDismissGesture(dismissOwner, registration));
    await parkRetainedTransitions(tree, transitionIds);

    const activate = jest.fn();
    const fail = jest.fn();
    act(() => {
      mockPanHandlers.onTouchesDown?.({
        allTouches: [{ absoluteX: 100, absoluteY: 100 }],
      });
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 100, absoluteY: 420 }] },
        { activate, fail }
      );
    });
    expect(activate).not.toHaveBeenCalled();
    expect(fail).toHaveBeenCalledTimes(1);
    expect(coordinator!.draggableRoute).toBeNull();

    act(() => {
      expect(
        coordinator!.begin({ ...closeRequest, interaction: "automatic" })
      ).toBe(true);
    });
    expect(coordinator!.phase).toBe("committing-navigation");
    expect(closeRequest.action).toHaveBeenCalledTimes(1);
    act(() => tree.unmount());
  });

  it("repeats idle prearm when content invalidates an in-flight capture", async () => {
    const listSceneOwner = {};
    const listCardOwner = {};
    const detailSceneOwner = {};
    const detailCardOwner = {};

    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <SharedTransitionProvider reducedMotion="never">
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree.root);
    act(() => {
      coordinator!.registerScene("list", listSceneOwner, listScene);
      coordinator!.registerElement("list", "card", listCardOwner, listCard);
    });
    const retained = await completeCardOpen({
      tree,
      fromRoute: "list",
      toRoute: "detail",
      sourceCard: listCard,
      destinationScene: detailScene,
      destinationCard: detailCard,
      destinationSceneOwner: detailSceneOwner,
      destinationCardOwner: detailCardOwner,
      action: jest.fn(),
    });
    const registration = (refreshKey: number) => ({
      request: {
        direction: "close" as const,
        interaction: "interactive" as const,
        fromRoute: "detail",
        toRoute: "list",
        elements: ["card"],
        action: jest.fn(),
      },
      distance: 800,
      refreshKey,
    });

    act(() => {
      coordinator!.registerDismissGesture(retained.dismissOwner, null);
      coordinator!.registerDismissGesture(
        retained.dismissOwner,
        registration(1)
      );
    });
    expect(
      transitions(tree.root).some(
        (transition) =>
          transition.props.active && transition.props.refreshRetainedEnd
      )
    ).toBe(true);
    act(() => {
      coordinator!.registerDismissGesture(retained.dismissOwner, null);
      coordinator!.registerDismissGesture(
        retained.dismissOwner,
        registration(2)
      );
    });

    await parkRetainedTransitions(tree, [retained.backdropId, retained.cardId]);
    await act(async () => {
      await new Promise<void>((resolve) => setImmediate(resolve));
    });
    expect(coordinator!.canBeginInteractive(registration(2).request)).toBe(
      false
    );
    expect(
      transitions(tree.root).some(
        (transition) =>
          transition.props.active && transition.props.refreshRetainedEnd
      )
    ).toBe(true);
    await parkRetainedTransitions(tree, [retained.backdropId, retained.cardId]);
    expect(coordinator!.canBeginInteractive(registration(2).request)).toBe(
      true
    );

    act(() => tree.unmount());
  });

  it("carries the card planes on the drag layer and leaves the backdrop still", async () => {
    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <SharedTransitionProvider reducedMotion="never">
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree!.root);
    act(() => {
      coordinator!.registerScene("list", {}, listScene);
      coordinator!.registerElement("list", "card", {}, listCard);
    });
    const { backdropId, cardId } = await completeCardOpen({
      tree: tree!,
      fromRoute: "list",
      toRoute: "detail",
      sourceCard: listCard,
      destinationScene: detailScene,
      destinationCard: detailCard,
      destinationSceneOwner: {},
      destinationCardOwner: {},
      action: jest.fn(),
    });

    // The drag layer is the only transformed host in the overlay.
    const dragLayers = tree!.root
      .findAllByType("AnimatedView" as never)
      .filter((node) =>
        (Array.isArray(node.props.style)
          ? node.props.style
          : [node.props.style]
        ).some(
          (entry: unknown) => (entry as { transform?: unknown })?.transform
        )
      );
    expect(dragLayers).toHaveLength(1);

    const onDragLayer = (transitionId: number) => {
      const plane = transitions(tree.root).find(
        (transition) => transition.props.transitionId === transitionId
      )!;
      for (let node = plane.parent; node; node = node.parent) {
        if (node === dragLayers[0]) return true;
      }
      return false;
    };

    expect(onDragLayer(cardId)).toBe(true);
    // The backdrop is the plane that reveals the source scene behind a held
    // card. Moving it with the finger would carry the revealed list along and
    // expose the bare provider background at the trailing edge.
    expect(onDragLayer(backdropId)).toBe(false);

    act(() => tree.unmount());
  });

  it("gives a held card and the backdrop different close clocks", async () => {
    const { tree, closeRequest, transitionIds } =
      await createPrearmedGestureFixture();
    const [backdropId, cardId] = transitionIds;

    act(() => {
      expect(coordinator!.begin(closeRequest)).toBe(true);
    });

    const clockOf = (transitionId: number) =>
      transitions(tree.root).find(
        (transition) => transition.props.transitionId === transitionId
      )!.props.progress;

    // A card held under the finger must not interpolate toward the source rect
    // while the backdrop keeps dissolving the source scene in behind it, so the
    // two cannot be reading one progress value.
    expect(clockOf(backdropId)).not.toBe(clockOf(cardId));

    act(() => tree.unmount());
  });

  it("keeps a dormant capsule across Activity ref and effect disconnects", async () => {
    const open = jest.fn();
    let tree: ReactTestRenderer;
    act(() => {
      tree = create(<ActivityProviderFixture mode="visible" />);
    });
    const primitives = tree.root.findAllByType(
      "PrimitiveSharedElement" as never
    );
    expect(primitives).toHaveLength(6);
    const [, , listSceneHost, listCardHost, detailSceneHost, detailCardHost] =
      primitives;
    act(() => {
      primitives[0].props.onNode(rootAncestor);
      primitives[1].props.onNode(rootSnapshot);
      listSceneHost.props.onNode(listScene);
      listCardHost.props.onNode(listCard);
      detailSceneHost.props.onNode(detailScene);
      detailCardHost.props.onNode(detailCard);
      expect(
        coordinator!.begin({
          direction: "open",
          fromRoute: "list",
          toRoute: "detail",
          elements: ["card"],
          action: open,
        })
      ).toBe(true);
    });

    const openingCard = transitions(tree.root).find(
      (transition) => transition.props.start.node === listCard
    )!;
    const cardId = openingCard.props.transitionId;
    await lifecycle(openingCard, "start-ready");
    const openingBackdrop = transitions(tree.root).find(
      (transition) => transition.props.start.node === rootSnapshot
    )!;
    const backdropId = openingBackdrop.props.transitionId;
    await lifecycle(openingBackdrop, "ready");
    expect(open).toHaveBeenCalledTimes(1);
    await lifecycle(
      transitions(tree.root).find(
        (transition) => transition.props.transitionId === cardId
      )!,
      "ready"
    );
    await lifecycle(
      transitions(tree.root).find(
        (transition) => transition.props.transitionId === backdropId
      )!,
      "ready"
    );
    for (const transitionId of [backdropId, cardId]) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "restored"
      );
    }
    expect(transitions(tree.root)).toHaveLength(2);

    const closeRequest = {
      direction: "close" as const,
      interaction: "interactive" as const,
      fromRoute: "detail",
      toRoute: "list",
      elements: ["card"],
      action: jest.fn(),
    };
    const dismissOwner = {};
    act(() => {
      coordinator!.registerDismissGesture(dismissOwner, {
        request: closeRequest,
        distance: 800,
      });
    });
    await parkRetainedTransitions(tree, [backdropId, cardId]);

    act(() => {
      coordinator!.registerDismissGesture(dismissOwner, null);
      detailSceneHost.props.onNode(null);
      detailCardHost.props.onNode(null);
      tree.update(<ActivityProviderFixture mode="hidden" />);
    });
    expect(transitions(tree.root)).toHaveLength(2);
    act(() => tree.update(<ActivityProviderFixture mode="visible" />));
    act(() => {
      detailSceneHost.props.onNode(detailScene);
      detailCardHost.props.onNode(detailCard);
      coordinator!.registerDismissGesture(dismissOwner, {
        request: closeRequest,
        distance: 800,
      });
    });
    await act(async () => {
      await new Promise<void>((resolve) => setImmediate(resolve));
    });
    await parkRetainedTransitions(tree, [backdropId, cardId]);

    act(() => expect(coordinator!.begin(closeRequest)).toBe(true));
    expect(coordinator!.phase).toBe("interacting");
    act(() => expect(coordinator!.settleInteractive(false)).toBe(true));
    for (const transitionId of [backdropId, cardId]) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "restored"
      );
    }
    expect(transitions(tree.root)).toHaveLength(2);

    act(() => {
      detailCardHost.props.onNode(null);
      detailSceneHost.props.onNode(null);
    });
    expect(transitions(tree.root)).toHaveLength(2);
    expect(coordinator!.phase).toBe("idle");
    act(() => tree.unmount());
  });

  it("rearms foreground before refreshing an identity-stable retained surface", async () => {
    const open = jest.fn();
    const listSceneOwner = {};
    const listSurfaceOwner = {};
    const listTitleOwner = {};
    const detailSceneOwner = {};
    const detailSurfaceOwner = {};
    const detailTitleOwner = {};

    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <SharedTransitionProvider reducedMotion="never">
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree.root);
    act(() => {
      coordinator!.registerScene("list", listSceneOwner, listScene);
      coordinator!.registerElement(
        "list",
        "surface",
        listSurfaceOwner,
        listCard
      );
      coordinator!.registerElement("list", "title", listTitleOwner, listTitle);
      coordinator!.begin({
        direction: "open",
        fromRoute: "list",
        toRoute: "detail",
        elements: [{ id: "surface", layer: "surface" }, "title"],
        action: open,
      });
    });

    // Opening sources capture inner pixels before their owning surface.
    expect(transitions(tree.root)).toHaveLength(1);
    expect(transitions(tree.root)[0].props.start.node).toBe(listTitle);
    await lifecycle(transitions(tree.root)[0], "start-ready");
    const openingSurface = transitions(tree.root).find(
      (transition) => transition.props.start.node === listCard
    )!;
    await lifecycle(openingSurface, "start-ready");
    const openingBackdrop = transitions(tree.root).find(
      (transition) => transition.props.start.node === rootSnapshot
    )!;
    await lifecycle(openingBackdrop, "ready");

    act(() => {
      coordinator!.registerScene("detail", detailSceneOwner, detailScene);
      coordinator!.registerElement(
        "detail",
        "surface",
        detailSurfaceOwner,
        detailCard
      );
      coordinator!.registerElement(
        "detail",
        "title",
        detailTitleOwner,
        detailTitle
      );
    });
    expect(open).toHaveBeenCalledTimes(1);

    const openingTitle = transitions(tree.root).find(
      (transition) => transition.props.end?.node === detailTitle
    )!;
    await lifecycle(openingTitle, "ready");
    const pairedOpeningSurface = transitions(tree.root).find(
      (transition) => transition.props.start.node === listCard
    )!;
    expect(pairedOpeningSurface.props.end.node).toBe(detailCard);
    await lifecycle(pairedOpeningSurface, "ready");
    await lifecycle(
      transitions(tree.root).find(
        (transition) =>
          transition.props.transitionId === openingBackdrop.props.transitionId
      )!,
      "ready"
    );
    for (const transition of transitions(tree.root)) {
      await lifecycle(transition, "restored");
    }

    const closeRequest = {
      direction: "close",
      interaction: "interactive" as const,
      fromRoute: "detail",
      toRoute: "list",
      elements: [{ id: "surface", layer: "surface" }, "title"],
      action: jest.fn(),
    } as const;
    act(() => {
      coordinator!.registerDismissGesture(
        {},
        {
          request: closeRequest,
          distance: 800,
        }
      );
    });

    const retainedSurface = transitions(tree.root).find(
      (transition) => transition.props.start.node === listCard
    )!;
    const retainedTitle = transitions(tree.root).find(
      (transition) => transition.props.start.node === listTitle
    )!;
    expect(retainedSurface.props).toMatchObject({
      active: false,
      start: { node: listCard },
      end: { node: detailCard },
    });
    expect(retainedTitle.props.active).toBe(true);

    await lifecycle(retainedTitle, "start-ready");
    expect(
      transitions(tree.root).find(
        (transition) => transition.props.start.node === listCard
      )!.props.active
    ).toBe(false);
    await lifecycle(retainedTitle, "end-ready");

    const refreshingSurface = transitions(tree.root).find(
      (transition) => transition.props.start.node === listCard
    )!;
    expect(refreshingSurface.props).toMatchObject({
      active: true,
      refreshRetainedEnd: true,
      start: { node: listCard },
      end: { node: detailCard },
    });

    await lifecycle(retainedTitle, "ready");
    await lifecycle(refreshingSurface, "ready");
    const retainedBackdrop = transitions(tree.root).find(
      (transition) => transition.props.start.node === rootSnapshot
    )!;
    await lifecycle(retainedBackdrop, "ready");
    for (const transition of transitions(tree.root)) {
      expect(transition.props.active).toBe(false);
      await lifecycle(transition, "restored");
    }

    act(() => {
      expect(coordinator!.begin(closeRequest)).toBe(true);
    });
    expect(coordinator!.phase).toBe("interacting");
    expect(
      transitions(tree.root).every(
        (transition) =>
          transition.props.active === true &&
          transition.props.refreshRetainedEnd === false
      )
    ).toBe(true);

    act(() => {
      expect(coordinator!.settleInteractive(false)).toBe(true);
    });
    for (const transition of transitions(tree.root)) {
      await lifecycle(transition, "restored");
    }
    expect(coordinator!.phase).toBe("idle");

    act(() => tree.unmount());
  });

  it("refreshes a destination deadline only for accepted staged progress", () => {
    jest.useFakeTimers();
    const onFailure = jest.fn();
    const listSceneOwner = {};
    const listSurfaceOwner = {};
    const listTitleOwner = {};
    const detailSceneOwner = {};
    const detailSurfaceOwner = {};
    const detailTitleOwner = {};

    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <SharedTransitionProvider
          phaseTimeoutMs={100}
          reducedMotion="never"
          onFailure={onFailure}
        >
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree.root);

    const emit = (
      transition: ReactTestInstance,
      phase: "ready" | "start-ready" | "end-ready"
    ) => {
      act(() => {
        transition.props.onLifecycle({
          nativeEvent: {
            transitionId: transition.props.transitionId,
            phase,
            reason: "test",
            startNode: identity(transition.props.start?.node),
            endNode: identity(transition.props.end?.node),
          },
        });
      });
    };

    act(() => {
      coordinator!.registerScene("list", listSceneOwner, listScene);
      coordinator!.registerElement(
        "list",
        "surface",
        listSurfaceOwner,
        listCard
      );
      coordinator!.registerElement("list", "title", listTitleOwner, listTitle);
      expect(
        coordinator!.begin({
          direction: "open",
          fromRoute: "list",
          toRoute: "detail",
          elements: [{ id: "surface", layer: "surface" }, "title"],
          action: jest.fn(),
        })
      ).toBe(true);
    });

    emit(
      transitions(tree.root).find(
        (transition) => transition.props.start.node === listTitle
      )!,
      "start-ready"
    );
    emit(
      transitions(tree.root).find(
        (transition) => transition.props.start.node === listCard
      )!,
      "start-ready"
    );
    emit(
      transitions(tree.root).find(
        (transition) => transition.props.start.node === rootSnapshot
      )!,
      "ready"
    );
    expect(coordinator!.phase).toBe("waiting-destination");

    act(() => {
      coordinator!.registerScene("detail", detailSceneOwner, detailScene);
      coordinator!.registerElement(
        "detail",
        "surface",
        detailSurfaceOwner,
        detailCard
      );
      coordinator!.registerElement(
        "detail",
        "title",
        detailTitleOwner,
        detailTitle
      );
    });
    const title = transitions(tree.root).find(
      (transition) => transition.props.end?.node === detailTitle
    )!;
    expect(title).toBeDefined();
    expect(
      transitions(tree.root).find(
        (transition) => transition.props.start.node === listCard
      )!.props.end
    ).toBeUndefined();

    act(() => jest.advanceTimersByTime(80));
    emit(title, "end-ready");
    expect(
      transitions(tree.root).find(
        (transition) => transition.props.start.node === listCard
      )!.props.end.node
    ).toBe(detailCard);

    act(() => jest.advanceTimersByTime(80));
    expect(coordinator!.phase).toBe("waiting-destination");
    expect(onFailure).not.toHaveBeenCalled();

    // Repeating the accepted pulse is a reducer no-op and must not extend the
    // inactivity deadline a second time.
    emit(title, "end-ready");
    act(() => jest.advanceTimersByTime(21));
    expect(coordinator!.phase).toBe("restoring");
    expect(coordinator!.failure?.code).toBe("destination-timeout");
    expect(onFailure).toHaveBeenCalledWith(
      expect.objectContaining({ code: "destination-timeout" })
    );

    act(() => tree.unmount());
  });

  it("force-cancels an interacting session whose gesture never settles", async () => {
    const onFailure = jest.fn();
    const listSceneOwner = {};
    const listCardOwner = {};
    const detailSceneOwner = {};
    const detailCardOwner = {};

    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <SharedTransitionProvider
          interactiveTimeoutMs={100}
          reducedMotion="never"
          onFailure={onFailure}
        >
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree.root);
    act(() => {
      coordinator!.registerScene("list", listSceneOwner, listScene);
      coordinator!.registerElement("list", "card", listCardOwner, listCard);
    });
    const { backdropId, cardId } = await completeCardOpen({
      tree,
      fromRoute: "list",
      toRoute: "detail",
      sourceCard: listCard,
      destinationScene: detailScene,
      destinationCard: detailCard,
      destinationSceneOwner: detailSceneOwner,
      destinationCardOwner: detailCardOwner,
      action: jest.fn(),
    });
    const transitionIds = [backdropId, cardId] as const;

    // A public interactive caller — not the package-owned pan — begins a
    // close and then, unlike the pan's onFinalize, never calls
    // settleInteractive (a torn-down handler, a bug in host code, ...).
    // Fake timers must be active before the watchdog's setTimeout is
    // scheduled (i.e. before entering "interacting"), or it schedules
    // against the real clock and leaks past this test.
    jest.useFakeTimers();
    act(() => {
      expect(
        coordinator!.begin({
          direction: "close",
          interaction: "interactive",
          fromRoute: "detail",
          toRoute: "list",
          elements: ["card"],
          action: jest.fn(),
        })
      ).toBe(true);
    });
    expect(coordinator!.phase).toBe("interacting");

    act(() => {
      jest.advanceTimersByTime(99);
    });
    expect(coordinator!.phase).toBe("interacting");
    expect(onFailure).not.toHaveBeenCalled();

    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(coordinator!.phase).toBe("restoring");
    expect(coordinator!.failure?.code).toBe("interactive-timeout");
    expect(onFailure).toHaveBeenCalledWith(
      expect.objectContaining({ code: "interactive-timeout" })
    );
    jest.useRealTimers();

    // The watchdog's failure still restores and clears normally, releasing
    // the acceptance lock so the coordinator is not wedged.
    for (const transitionId of transitionIds) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "restored"
      );
    }
    expect(coordinator!.phase).toBe("idle");
    act(() => {
      expect(
        coordinator!.begin({
          direction: "open",
          fromRoute: "detail",
          toRoute: "list",
          elements: ["card"],
          action: jest.fn(),
        })
      ).toBe(true);
    });
    expect(coordinator!.phase).not.toBe("idle");

    act(() => tree.unmount());
  });

  it("stages the backdrop, cancels without navigation, then commits behind the overlay", async () => {
    const open = jest.fn();
    const close = jest.fn();
    const navigationClaim = jest.spyOn(NavigationGate.prototype, "claim");
    const listSceneOwner = {};
    const listCardOwner = {};
    const detailSceneOwner = {};
    const detailCardOwner = {};
    const previousRequestFrame = globalThis.requestAnimationFrame;
    const previousCancelFrame = globalThis.cancelAnimationFrame;
    let nextFrame = 1;
    globalThis.requestAnimationFrame = (callback) => {
      callback(0);
      return nextFrame++;
    };
    globalThis.cancelAnimationFrame = jest.fn();

    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <SharedTransitionProvider reducedMotion="never">
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree.root);
    act(() => {
      coordinator!.registerScene("list", listSceneOwner, listScene);
      coordinator!.registerElement("list", "card", listCardOwner, listCard);
      coordinator!.begin({
        direction: "open",
        fromRoute: "list",
        toRoute: "detail",
        elements: ["card"],
        action: open,
      });
    });

    // Element leases are deliberately acquired before the root capture so the
    // backdrop cannot duplicate shared pixels beneath the semantic clones.
    expect(transitions(tree.root)).toHaveLength(1);
    expect(transitions(tree.root)[0].props.end).toBeUndefined();
    await lifecycle(transitions(tree.root)[0], "start-ready");
    expect(transitions(tree.root)).toHaveLength(2);

    const openingBackdrop = transitions(tree.root).find(
      (transition) => transition.props.start.node === rootSnapshot
    );
    expect(openingBackdrop).toBeDefined();
    expect(openingBackdrop!.props.concealStart).toBe(false);
    expect(openingBackdrop!.props.concealEnd).toBe(false);
    expect(
      transitions(tree.root).find(
        (transition) => transition.props.start.node === listCard
      )!.props.concealStart
    ).toBe(true);
    await lifecycle(openingBackdrop!, "ready");

    act(() => {
      coordinator!.registerScene("detail", detailSceneOwner, detailScene);
      coordinator!.registerElement(
        "detail",
        "card",
        detailCardOwner,
        detailCard
      );
    });
    expect(navigationClaim).toHaveBeenCalled();
    expect(open).toHaveBeenCalledTimes(1);
    const pairedCard = transitions(tree.root).find(
      (transition) => transition.props.end?.node === detailCard
    );
    expect(pairedCard).toBeDefined();
    await lifecycle(pairedCard!, "ready");
    // No second whole-window raster: the backdrop keeps its one-sided
    // source residual and readiness follows the semantic destinations alone.
    const pairedBackdrop = transitions(tree.root).find(
      (transition) =>
        transition.props.transitionId === openingBackdrop!.props.transitionId
    )!;
    expect(pairedBackdrop.props).toMatchObject({
      animation: "fade-out",
    });
    expect(pairedBackdrop.props.end).toBeUndefined();

    for (const transition of transitions(tree.root)) {
      await lifecycle(transition, "restored");
    }

    const dormant = transitions(tree.root);
    expect(dormant).toHaveLength(2);
    expect(
      dormant.every((transition) => transition.props.active === false)
    ).toBe(true);
    const dormantProgress = dormant[0].props.progress;
    expect(
      dormant.every((transition) => transition.props.progress.value === 1)
    ).toBe(true);
    const dormantOverlay = tree.root.find(
      (node) => node.type === "View" && node.props.collapsable === false
    );
    expect(dormantOverlay.props).toMatchObject({
      pointerEvents: "none",
    });

    const closeRequest = {
      direction: "close" as const,
      interaction: "interactive" as const,
      fromRoute: "detail",
      toRoute: "list",
      elements: ["card"],
      action: close,
    };
    act(() => {
      coordinator!.registerDismissGesture(
        {},
        {
          request: closeRequest,
          distance: 800,
        }
      );
    });
    expect(dormantProgress.value).toBe(1);
    expect(
      transitions(tree.root).every(
        (transition) => transition.props.progress.value === 1
      )
    ).toBe(true);
    const rearmingCard = transitions(tree.root).find(
      (transition) =>
        transition.props.transitionId === pairedCard!.props.transitionId
    )!;
    const waitingBackdrop = transitions(tree.root).find(
      (transition) =>
        transition.props.transitionId === pairedBackdrop.props.transitionId
    )!;
    expect(rearmingCard.props.active).toBe(true);
    expect(waitingBackdrop.props).toMatchObject({
      active: false,
      refreshRetainedEnd: true,
    });
    await lifecycle(rearmingCard, "ready");
    const refreshingBackdrop = transitions(tree.root).find(
      (transition) =>
        transition.props.transitionId === pairedBackdrop.props.transitionId
    )!;
    expect(refreshingBackdrop.props).toMatchObject({
      active: true,
      refreshRetainedEnd: true,
    });
    await lifecycle(refreshingBackdrop, "ready");
    for (const transition of transitions(tree.root)) {
      expect(transition.props.active).toBe(false);
      await lifecycle(transition, "restored");
    }

    act(() => {
      expect(coordinator!.begin(closeRequest)).toBe(true);
    });
    expect(coordinator!.phase).toBe("interacting");
    expect(
      transitions(tree.root).every(
        (transition) =>
          transition.props.active === true &&
          transition.props.refreshRetainedEnd === false
      )
    ).toBe(true);
    act(() => {
      expect(coordinator!.settleInteractive(false)).toBe(true);
    });
    for (const transition of transitions(tree.root)) {
      await lifecycle(transition, "restored");
    }
    expect(close).not.toHaveBeenCalled();
    expect(
      transitions(tree.root).every(
        (transition) => transition.props.active === false
      )
    ).toBe(true);

    act(() => {
      expect(coordinator!.begin(closeRequest)).toBe(true);
    });
    expect(coordinator!.phase).toBe("interacting");
    act(() => {
      expect(coordinator!.settleInteractive(true)).toBe(true);
    });
    expect(close).toHaveBeenCalledTimes(1);

    act(() => {
      coordinator!.registerElement("detail", "card", detailCardOwner, null);
      coordinator!.registerScene("detail", detailSceneOwner, null);
    });
    for (const transition of transitions(tree.root)) {
      await lifecycle(transition, "restored");
    }
    expect(transitions(tree.root)).toHaveLength(0);
    expect(coordinator!.phase).toBe("idle");

    act(() => tree.unmount());
    globalThis.requestAnimationFrame = previousRequestFrame;
    globalThis.cancelAnimationFrame = previousCancelFrame;
  });

  it("parks the clock between nested opens and restores each return capsule", async () => {
    const listSceneOwner = {};
    const listCardOwner = {};
    const groupSceneOwner = {};
    const groupCardOwner = {};
    const expenseSceneOwner = {};
    const expenseCardOwner = {};
    const openGroup = jest.fn();
    const openExpense = jest.fn();
    const closeExpense = jest.fn();
    const closeGroup = jest.fn();
    const previousRequestFrame = globalThis.requestAnimationFrame;
    const previousCancelFrame = globalThis.cancelAnimationFrame;
    let nextFrame = 1;
    globalThis.requestAnimationFrame = (callback) => {
      callback(0);
      return nextFrame++;
    };
    globalThis.cancelAnimationFrame = jest.fn();

    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <SharedTransitionProvider reducedMotion="never">
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree.root);
    act(() => {
      coordinator!.registerScene("list", listSceneOwner, listScene);
      coordinator!.registerElement("list", "card", listCardOwner, listCard);
      coordinator!.begin({
        direction: "open",
        fromRoute: "list",
        toRoute: "group",
        elements: ["card"],
        action: openGroup,
      });
    });
    const outerCardId = transitions(tree.root)[0].props.transitionId;
    await lifecycle(transitions(tree.root)[0], "start-ready");
    const outerBackdropId = transitions(tree.root).find(
      (transition) => transition.props.start.node === rootSnapshot
    )!.props.transitionId;
    await lifecycle(
      transitions(tree.root).find(
        (transition) => transition.props.transitionId === outerBackdropId
      )!,
      "ready"
    );
    act(() => {
      coordinator!.registerScene("group", groupSceneOwner, detailScene);
      coordinator!.registerElement("group", "card", groupCardOwner, detailCard);
    });
    expect(openGroup).toHaveBeenCalledTimes(1);
    await lifecycle(
      transitions(tree.root).find(
        (transition) => transition.props.transitionId === outerCardId
      )!,
      "ready"
    );
    await lifecycle(
      transitions(tree.root).find(
        (transition) => transition.props.transitionId === outerBackdropId
      )!,
      "ready"
    );
    const innerOpenRequest = {
      direction: "open" as const,
      fromRoute: "group",
      toRoute: "expense",
      elements: ["card"],
      action: openExpense,
    };
    const idlePublication = jest.fn();
    mockDeferUIWork = true;
    for (const transitionId of [outerBackdropId, outerCardId]) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "restored"
      );
    }
    expect(transitions(tree.root)).toHaveLength(2);
    expect(coordinator!.phase).toBe("complete");
    expect(coordinator!.progress.value).toBe(1);
    act(() => {
      coordinator!.deferUntilIdle(idlePublication);
      expect(coordinator!.begin(innerOpenRequest)).toBe(false);
    });
    expect(idlePublication).not.toHaveBeenCalled();
    expect(mockPendingUIWork).toHaveLength(1);

    act(() => {
      mockDeferUIWork = false;
      flushMockUIWork();
    });
    expect(coordinator!.phase).toBe("idle");
    expect(coordinator!.progress.value).toBe(0);
    expect(idlePublication).toHaveBeenCalledTimes(1);

    act(() => {
      expect(coordinator!.begin(innerOpenRequest)).toBe(true);
    });
    const innerCard = transitions(tree.root).find(
      (transition) =>
        transition.props.start.node === detailCard && transition.props.active
    )!;
    expect(innerCard.props.progress.value).toBe(0);
    const innerCardId = innerCard.props.transitionId;
    await lifecycle(innerCard, "start-ready");
    const innerBackdrop = transitions(tree.root).find(
      (transition) =>
        transition.props.start.node === rootSnapshot && transition.props.active
    )!;
    const innerBackdropId = innerBackdrop.props.transitionId;
    await lifecycle(innerBackdrop, "ready");
    act(() => {
      coordinator!.registerScene("expense", expenseSceneOwner, expenseScene);
      coordinator!.registerElement(
        "expense",
        "card",
        expenseCardOwner,
        expenseCard
      );
    });
    expect(openExpense).toHaveBeenCalledTimes(1);
    await lifecycle(
      transitions(tree.root).find(
        (transition) => transition.props.transitionId === innerCardId
      )!,
      "ready"
    );
    await lifecycle(
      transitions(tree.root).find(
        (transition) => transition.props.transitionId === innerBackdropId
      )!,
      "ready"
    );
    for (const transitionId of [innerBackdropId, innerCardId]) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "restored"
      );
    }
    expect(transitions(tree.root)).toHaveLength(4);

    const innerCloseRequest = {
      direction: "close" as const,
      interaction: "interactive" as const,
      fromRoute: "expense",
      toRoute: "group",
      elements: ["card"],
      action: closeExpense,
    };
    act(() => {
      coordinator!.registerDismissGesture(
        {},
        {
          request: innerCloseRequest,
          distance: 800,
        }
      );
    });
    await parkRetainedTransitions(tree, [innerBackdropId, innerCardId]);
    act(() => {
      expect(coordinator!.begin(innerCloseRequest)).toBe(true);
    });
    act(() => {
      expect(coordinator!.settleInteractive(true)).toBe(true);
    });
    expect(closeExpense).toHaveBeenCalledTimes(1);
    act(() => {
      coordinator!.registerElement("expense", "card", expenseCardOwner, null);
      coordinator!.registerScene("expense", expenseSceneOwner, null);
    });
    for (const transitionId of [innerBackdropId, innerCardId]) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "restored"
      );
    }
    expect(coordinator!.phase).toBe("idle");
    expect(transitions(tree.root)).toHaveLength(2);

    const outerCloseRequest = {
      direction: "close" as const,
      interaction: "interactive" as const,
      fromRoute: "group",
      toRoute: "list",
      elements: ["card"],
      action: closeGroup,
    };
    act(() => {
      coordinator!.registerDismissGesture(
        {},
        {
          request: outerCloseRequest,
          distance: 800,
        }
      );
    });
    await parkRetainedTransitions(tree, [outerBackdropId, outerCardId]);
    act(() => {
      expect(coordinator!.begin(outerCloseRequest)).toBe(true);
    });
    act(() => {
      expect(coordinator!.settleInteractive(false)).toBe(true);
    });
    for (const transitionId of [outerBackdropId, outerCardId]) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "restored"
      );
    }
    expect(closeGroup).not.toHaveBeenCalled();
    expect(transitions(tree.root)).toHaveLength(2);

    act(() => {
      expect(coordinator!.begin(outerCloseRequest)).toBe(true);
    });
    act(() => {
      expect(coordinator!.settleInteractive(true)).toBe(true);
    });
    expect(closeGroup).toHaveBeenCalledTimes(1);
    act(() => {
      coordinator!.registerElement("group", "card", groupCardOwner, null);
      coordinator!.registerScene("group", groupSceneOwner, null);
    });
    for (const transitionId of [outerBackdropId, outerCardId]) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "restored"
      );
    }
    expect(transitions(tree.root)).toHaveLength(0);
    expect(coordinator!.phase).toBe("idle");

    act(() => tree.unmount());
    globalThis.requestAnimationFrame = previousRequestFrame;
    globalThis.cancelAnimationFrame = previousCancelFrame;
  });

  it("bounds dormant bitmap hosts to two capsules while recent nested closes remain available", async () => {
    const listSceneOwner = {};
    const listCardOwner = {};
    const groupSceneOwner = {};
    const groupCardOwner = {};
    const expenseSceneOwner = {};
    const expenseCardOwner = {};
    const receiptSceneOwner = {};
    const receiptCardOwner = {};
    const previousRequestFrame = globalThis.requestAnimationFrame;
    const previousCancelFrame = globalThis.cancelAnimationFrame;
    let nextFrame = 1;
    globalThis.requestAnimationFrame = (callback) => {
      callback(0);
      return nextFrame++;
    };
    globalThis.cancelAnimationFrame = jest.fn();

    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <SharedTransitionProvider reducedMotion="never">
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree.root);
    act(() => {
      coordinator!.registerScene("list", listSceneOwner, listScene);
      coordinator!.registerElement("list", "card", listCardOwner, listCard);
    });

    const outer = await completeCardOpen({
      tree,
      fromRoute: "list",
      toRoute: "group",
      sourceCard: listCard,
      destinationScene: detailScene,
      destinationCard: detailCard,
      destinationSceneOwner: groupSceneOwner,
      destinationCardOwner: groupCardOwner,
      action: jest.fn(),
    });
    const middle = await completeCardOpen({
      tree,
      fromRoute: "group",
      toRoute: "expense",
      sourceCard: detailCard,
      destinationScene: expenseScene,
      destinationCard: expenseCard,
      destinationSceneOwner: expenseSceneOwner,
      destinationCardOwner: expenseCardOwner,
      action: jest.fn(),
    });
    expect(transitions(tree.root)).toHaveLength(4);

    const recent = await completeCardOpen({
      tree,
      fromRoute: "expense",
      toRoute: "receipt",
      sourceCard: expenseCard,
      destinationScene: receiptScene,
      destinationCard: receiptCard,
      destinationSceneOwner: receiptSceneOwner,
      destinationCardOwner: receiptCardOwner,
      action: jest.fn(),
    });
    const dormantIds = transitions(tree.root).map(
      (transition) => transition.props.transitionId
    );
    expect(dormantIds).toHaveLength(4);
    expect(dormantIds).toEqual(
      expect.arrayContaining([
        middle.backdropId,
        middle.cardId,
        recent.backdropId,
        recent.cardId,
      ])
    );
    expect(dormantIds).not.toEqual(
      expect.arrayContaining([outer.backdropId, outer.cardId])
    );

    await commitRetainedCardClose({
      tree,
      fromRoute: "receipt",
      toRoute: "expense",
      transitionIds: [recent.backdropId, recent.cardId],
      fromOwner: receiptSceneOwner,
      action: jest.fn(),
    });
    expect(
      transitions(tree.root).map((item) => item.props.transitionId)
    ).toEqual(expect.arrayContaining([middle.backdropId, middle.cardId]));
    expect(transitions(tree.root)).toHaveLength(2);

    await commitRetainedCardClose({
      tree,
      fromRoute: "expense",
      toRoute: "group",
      transitionIds: [middle.backdropId, middle.cardId],
      fromOwner: expenseSceneOwner,
      action: jest.fn(),
    });
    expect(transitions(tree.root)).toHaveLength(0);

    const action = jest.fn();
    const fallback = jest.fn();
    act(() => {
      expect(
        coordinator!.begin({
          direction: "close",
          interaction: "interactive",
          fromRoute: "group",
          toRoute: "list",
          elements: ["card"],
          action,
          fallback,
        })
      ).toBe(true);
    });
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(action).not.toHaveBeenCalled();
    expect(coordinator!.phase).toBe("idle");

    act(() => tree.unmount());
    globalThis.requestAnimationFrame = previousRequestFrame;
    globalThis.cancelAnimationFrame = previousCancelFrame;
  });

  it("invalidates an exact return capsule and its newer descendants", async () => {
    const listSceneOwner = {};
    const listCardOwner = {};
    const groupSceneOwner = {};
    const groupCardOwner = {};
    const expenseSceneOwner = {};
    const expenseCardOwner = {};

    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <SharedTransitionProvider reducedMotion="never">
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree.root);
    act(() => {
      coordinator!.registerScene("list", listSceneOwner, listScene);
      coordinator!.registerElement("list", "card", listCardOwner, listCard);
    });

    const openChain = async () => {
      const parent = await completeCardOpen({
        tree,
        fromRoute: "list",
        toRoute: "group",
        sourceCard: listCard,
        destinationScene: detailScene,
        destinationCard: detailCard,
        destinationSceneOwner: groupSceneOwner,
        destinationCardOwner: groupCardOwner,
        action: jest.fn(),
      });
      const child = await completeCardOpen({
        tree,
        fromRoute: "group",
        toRoute: "expense",
        sourceCard: detailCard,
        destinationScene: expenseScene,
        destinationCard: expenseCard,
        destinationSceneOwner: expenseSceneOwner,
        destinationCardOwner: expenseCardOwner,
        action: jest.fn(),
      });
      return { child, parent };
    };

    await openChain();
    const firstIds = transitions(tree.root).map(
      (transition) => transition.props.transitionId
    );
    expect(firstIds).toHaveLength(4);
    act(() => {
      coordinator!.invalidateReturnCapsule({
        fromRoute: "expense",
        toRoute: "group",
        elements: ["stale-card"],
      });
    });
    expect(
      transitions(tree.root).map((transition) => transition.props.transitionId)
    ).toEqual(firstIds);

    act(() => {
      coordinator!.invalidateReturnCapsule({
        fromRoute: "group",
        toRoute: "list",
        elements: ["card"],
      });
    });
    expect(transitions(tree.root)).toHaveLength(0);

    const second = await openChain();
    act(() => {
      coordinator!.invalidateReturnCapsule({
        fromRoute: "expense",
        toRoute: "group",
        elements: ["card"],
      });
    });
    expect(
      transitions(tree.root).map((transition) => transition.props.transitionId)
    ).toEqual(
      expect.arrayContaining([second.parent.backdropId, second.parent.cardId])
    );
    expect(transitions(tree.root)).toHaveLength(2);
    expect(
      transitions(tree.root).some(
        (transition) =>
          transition.props.transitionId === second.child.backdropId ||
          transition.props.transitionId === second.child.cardId
      )
    ).toBe(false);

    act(() => tree.unmount());
  });

  it("finds a parent capsule after its direct-removed child becomes stale", async () => {
    const listSceneOwner = {};
    const listCardOwner = {};
    const groupSceneOwner = {};
    const groupCardOwner = {};
    const expenseSceneOwner = {};
    const expenseCardOwner = {};
    const previousRequestFrame = globalThis.requestAnimationFrame;
    const previousCancelFrame = globalThis.cancelAnimationFrame;
    let nextFrame = 1;
    globalThis.requestAnimationFrame = (callback) => {
      callback(0);
      return nextFrame++;
    };
    globalThis.cancelAnimationFrame = jest.fn();

    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <SharedTransitionProvider reducedMotion="never">
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree.root);
    act(() => {
      coordinator!.registerScene("list", listSceneOwner, listScene);
      coordinator!.registerElement("list", "card", listCardOwner, listCard);
    });
    const parent = await completeCardOpen({
      tree,
      fromRoute: "list",
      toRoute: "group",
      sourceCard: listCard,
      destinationScene: detailScene,
      destinationCard: detailCard,
      destinationSceneOwner: groupSceneOwner,
      destinationCardOwner: groupCardOwner,
      action: jest.fn(),
    });
    await completeCardOpen({
      tree,
      fromRoute: "group",
      toRoute: "expense",
      sourceCard: detailCard,
      destinationScene: expenseScene,
      destinationCard: expenseCard,
      destinationSceneOwner: expenseSceneOwner,
      destinationCardOwner: expenseCardOwner,
      action: jest.fn(),
    });
    expect(transitions(tree.root)).toHaveLength(4);

    act(() => {
      coordinator!.registerElement("expense", "card", expenseCardOwner, null);
      coordinator!.registerScene("expense", expenseSceneOwner, null);
    });
    expect(transitions(tree.root)).toHaveLength(4);
    expect(
      coordinator!.canBeginInteractive({
        direction: "close",
        interaction: "interactive",
        fromRoute: "group",
        toRoute: "list",
        elements: ["card"],
        action: jest.fn(),
      })
    ).toBe(true);

    await commitRetainedCardClose({
      tree,
      fromRoute: "group",
      toRoute: "list",
      transitionIds: [parent.backdropId, parent.cardId],
      fromOwner: groupSceneOwner,
      action: jest.fn(),
    });
    expect(transitions(tree.root)).toHaveLength(0);

    act(() => tree.unmount());
    globalThis.requestAnimationFrame = previousRequestFrame;
    globalThis.cancelAnimationFrame = previousCancelFrame;
  });
});

describe("active open aborts", () => {
  afterEach(() => {
    mockDeferJSWork = false;
    flushMockJSWork();
    mockDeferUIWork = false;
    flushMockUIWork();
  });

  async function openToWaitingDestination() {
    const open = jest.fn();
    const close = jest.fn();
    const listSceneOwner = {};
    const listCardOwner = {};
    const detailSceneOwner = {};
    const detailCardOwner = {};
    let tree!: ReactTestRenderer;

    act(() => {
      tree = create(
        <SharedTransitionProvider
          inputShieldOverlay={React.createElement("DismissOverlay", {
            testID: "dismiss-overlay",
          })}
          reducedMotion="never"
        >
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree.root);
    act(() => {
      coordinator!.registerScene("list", listSceneOwner, listScene);
      coordinator!.registerElement("list", "card", listCardOwner, listCard);
      expect(
        coordinator!.begin({
          direction: "open",
          fromRoute: "list",
          toRoute: "detail",
          elements: ["card"],
          action: open,
        })
      ).toBe(true);
    });

    const card = transitions(tree.root).find(
      (transition) =>
        transition.props.active && transition.props.start.node === listCard
    )!;
    const cardId = card.props.transitionId;
    await lifecycle(card, "start-ready");
    const backdrop = transitions(tree.root).find(
      (transition) =>
        transition.props.active && transition.props.start.node === rootSnapshot
    )!;
    const backdropId = backdrop.props.transitionId;
    await lifecycle(backdrop, "ready");
    expect(open).toHaveBeenCalledTimes(1);

    act(() => {
      coordinator!.registerScene("detail", detailSceneOwner, detailScene);
      coordinator!.registerElement(
        "detail",
        "card",
        detailCardOwner,
        detailCard
      );
    });
    expect(coordinator!.phase).toBe("waiting-destination");
    expect(tree.root.findByProps({ testID: "dismiss-overlay" })).toBeDefined();

    return {
      backdropId,
      cardId,
      close,
      closeRequest: {
        direction: "close" as const,
        fromRoute: "detail",
        toRoute: "list",
        elements: ["card"] as const,
        action: close,
      },
      detailSceneOwner,
      tree,
    };
  }

  it("accepts an early close, restores, and dispatches it exactly once", async () => {
    const { backdropId, cardId, close, closeRequest, detailSceneOwner, tree } =
      await openToWaitingDestination();

    act(() => {
      expect(coordinator!.begin(closeRequest)).toBe(true);
      expect(coordinator!.begin(closeRequest)).toBe(true);
    });
    expect(coordinator!.phase).toBe("restoring");
    expect(coordinator!.direction).toBe("open");
    expect(
      tree.root.findAllByProps({ testID: "dismiss-overlay" })
    ).toHaveLength(0);

    for (const transitionId of [backdropId, cardId]) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "restored"
      );
    }
    expect(coordinator!.phase).toBe("complete");
    expect(close).toHaveBeenCalledTimes(1);

    act(() => coordinator!.registerScene("detail", detailSceneOwner, null));
    expect(coordinator!.phase).toBe("idle");
    act(() => tree.unmount());
  });

  it("lets the provider-owned dismiss abort before the route guard publishes", async () => {
    const { backdropId, cardId, close, detailSceneOwner, tree } =
      await openToWaitingDestination();

    act(() => {
      expect(coordinator!.cancelOpen(close, close)).toBe(true);
      expect(coordinator!.cancelOpen(close, close)).toBe(true);
    });
    expect(coordinator!.phase).toBe("restoring");

    for (const transitionId of [backdropId, cardId]) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "restored"
      );
    }
    expect(close).toHaveBeenCalledTimes(1);
    expect(coordinator!.consumeRemovalBypass("detail")).toBe(true);
    expect(coordinator!.consumeRemovalBypass("detail")).toBe(false);

    act(() => coordinator!.registerScene("detail", detailSceneOwner, null));
    expect(coordinator!.phase).toBe("idle");
    act(() => tree.unmount());
  });

  it("refuses mismatched and interactive closes while the open owns capture", async () => {
    const { closeRequest, tree } = await openToWaitingDestination();

    act(() => {
      expect(
        coordinator!.begin({ ...closeRequest, toRoute: "elsewhere" })
      ).toBe(false);
      expect(
        coordinator!.begin({ ...closeRequest, interaction: "interactive" })
      ).toBe(false);
    });
    expect(coordinator!.phase).toBe("waiting-destination");
    expect(closeRequest.action).not.toHaveBeenCalled();
    act(() => tree.unmount());
  });

  it("does not navigate if the provider unmounts before restoration", async () => {
    const { backdropId, cardId, close, closeRequest, tree } =
      await openToWaitingDestination();
    act(() => {
      expect(coordinator!.begin(closeRequest)).toBe(true);
    });
    await lifecycle(
      transitions(tree.root).find(
        (transition) => transition.props.transitionId === backdropId
      )!,
      "restored"
    );
    expect(cardId).toBeDefined();
    expect(coordinator!.phase).toBe("restoring");

    act(() => tree.unmount());
    expect(close).not.toHaveBeenCalled();
  });
});

describe("interruptible opens (settle-window conversion)", () => {
  const previousRequestFrame = globalThis.requestAnimationFrame;
  const previousCancelFrame = globalThis.cancelAnimationFrame;
  let nextFrame = 1;

  beforeEach(() => {
    // committing-navigation -> destination-revealed hops on two frames.
    globalThis.requestAnimationFrame = ((callback: FrameRequestCallback) => {
      callback(0);
      return nextFrame++;
    }) as typeof globalThis.requestAnimationFrame;
    globalThis.cancelAnimationFrame = jest.fn();
  });

  afterEach(() => {
    globalThis.requestAnimationFrame = previousRequestFrame;
    globalThis.cancelAnimationFrame = previousCancelFrame;
    mockDeferJSWork = false;
    flushMockJSWork();
    mockDeferUIWork = false;
    flushMockUIWork();
  });

  /**
   * Drives an open up to (but not through) its settle window. The detail
   * screen registers its dismiss hook mid-open, exactly as a real screen
   * mounts it after the navigation dispatch. `finishMotion` then completes
   * the flight, leaving the session in `restoring` — motion over, teardown
   * (restored pulses, idle ack, prearm) not yet run.
   */
  async function openToSettleWindow({
    open = jest.fn(),
    close = jest.fn(),
  }: { open?: jest.Mock; close?: jest.Mock } = {}) {
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(
        <SharedTransitionProvider reducedMotion="never">
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree.root);
    act(() => {
      coordinator!.registerScene("list", {}, listScene);
      coordinator!.registerElement("list", "card", {}, listCard);
    });
    act(() => {
      expect(
        coordinator!.begin({
          direction: "open",
          fromRoute: "list",
          toRoute: "detail",
          elements: ["card"],
          action: open,
        })
      ).toBe(true);
    });
    const card = transitions(tree.root).find(
      (transition) =>
        transition.props.active && transition.props.start.node === listCard
    )!;
    const cardId = card.props.transitionId;
    await lifecycle(card, "start-ready");
    const backdrop = transitions(tree.root).find(
      (transition) =>
        transition.props.active && transition.props.start.node === rootSnapshot
    )!;
    const backdropId = backdrop.props.transitionId;
    await lifecycle(backdrop, "ready");
    const closeRequest = {
      direction: "close" as const,
      interaction: "interactive" as const,
      fromRoute: "detail",
      toRoute: "list",
      elements: ["card"],
      action: close,
    };
    const detailSceneOwner = {};
    act(() => {
      coordinator!.registerScene("detail", detailSceneOwner, detailScene);
      coordinator!.registerElement("detail", "card", {}, detailCard);
      coordinator!.registerDismissGesture(
        {},
        { request: closeRequest, distance: 800 }
      );
    });
    expect(open).toHaveBeenCalledTimes(1);

    const finishMotion = async () => {
      // The one-sided backdrop became ready with its single source-residual
      // capture; the card's destination readiness completes the pre-roll.
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === cardId
        )!,
        "ready"
      );
      // The mocked clock completes instantly, so the open is at
      // motion-complete: inactive, restore pulses still outstanding.
      expect(coordinator!.phase).toBe("restoring");
      expect(coordinator!.direction).toBe("open");
    };

    return {
      backdropId,
      cardId,
      close,
      closeRequest,
      detailSceneOwner,
      finishMotion,
      tree,
    };
  }

  it("converts a drag during the settle window into the close", async () => {
    const {
      backdropId,
      cardId,
      close,
      closeRequest,
      detailSceneOwner,
      finishMotion,
      tree,
    } = await openToSettleWindow();
    await finishMotion();
    // The strict public probe still demands a parked capture; only the
    // package pan (which rearms on demand) may start here.
    expect(coordinator!.canBeginInteractive(closeRequest)).toBe(false);

    const activate = jest.fn();
    const fail = jest.fn();
    act(() => {
      mockPanHandlers.onTouchesDown?.({
        allTouches: [{ absoluteX: 100, absoluteY: 100 }],
      });
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 100, absoluteY: 420 }] },
        { activate, fail }
      );
    });
    expect(fail).not.toHaveBeenCalled();
    expect(activate).toHaveBeenCalledTimes(1);
    // The completed open handed its planes to a retained close in place:
    // no teardown, no idle ack, no prearm ran first.
    expect(coordinator!.direction).toBe("close");
    expect(coordinator!.phase).toBe("rearming");
    // Same native hosts: the planes never unmounted.
    expect(
      transitions(tree.root)
        .map((transition) => transition.props.transitionId)
        .sort()
    ).toEqual([backdropId, cardId].sort());

    await rearmRetainedTransitions(tree, [backdropId, cardId]);
    expect(coordinator!.phase).toBe("interacting");
    // The drag's accumulated travel published on activation, so the surface
    // is under the finger, not trailing it.
    expect(coordinator!.interactiveReady.value).toBe(1);
    expect(coordinator!.progress.value).toBeCloseTo(0.4);

    act(() => {
      panUpdateTo(400);
    });
    expect(coordinator!.progress.value).toBeCloseTo(0.5);

    act(() => {
      mockPanHandlers.onEnd?.({ velocityY: 0 });
      mockPanHandlers.onFinalize?.();
    });
    // The interrupted close dispatches the dismiss navigation (goBack):
    // the open's own navigation already committed and its gate is spent.
    expect(close).toHaveBeenCalledTimes(1);
    expect(coordinator!.phase).toBe("committing-navigation");

    act(() => coordinator!.registerScene("detail", detailSceneOwner, null));
    for (const transitionId of [backdropId, cardId]) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "restored"
      );
    }
    expect(coordinator!.phase).toBe("idle");

    act(() => tree.unmount());
  });

  it("keeps a touch during the open pending and activates it at motion-complete", async () => {
    const { finishMotion, tree } = await openToSettleWindow();

    const activate = jest.fn();
    const fail = jest.fn();
    act(() => {
      mockPanHandlers.onTouchesDown?.({
        allTouches: [{ absoluteX: 100, absoluteY: 100 }],
      });
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 100, absoluteY: 420 }] },
        { activate, fail }
      );
    });
    // Motion has not completed: the touch is neither failed nor activated.
    expect(fail).not.toHaveBeenCalled();
    expect(activate).not.toHaveBeenCalled();
    expect(coordinator!.direction).toBe("open");

    await finishMotion();
    // The held finger's next sample activates with its accumulated travel.
    act(() => {
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 100, absoluteY: 460 }] },
        { activate, fail }
      );
    });
    expect(fail).not.toHaveBeenCalled();
    expect(activate).toHaveBeenCalledTimes(1);
    expect(coordinator!.direction).toBe("close");
    expect(coordinator!.phase).toBe("rearming");
    expect(coordinator!.gestureProgress.value).toBeCloseTo(0.45);

    act(() => tree.unmount());
  });

  it("re-retains the capsule when the interrupted close cancels", async () => {
    const { backdropId, cardId, close, closeRequest, finishMotion, tree } =
      await openToSettleWindow();
    await finishMotion();

    act(() => {
      mockPanHandlers.onTouchesDown?.({
        allTouches: [{ absoluteX: 100, absoluteY: 100 }],
      });
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 100, absoluteY: 360 }] },
        { activate: jest.fn(), fail: jest.fn() }
      );
    });
    expect(coordinator!.phase).toBe("rearming");
    await rearmRetainedTransitions(tree, [backdropId, cardId]);
    expect(coordinator!.phase).toBe("interacting");

    // Release below the commit threshold: the close cancels back onto the
    // still-open detail screen.
    act(() => {
      mockPanHandlers.onEnd?.({ velocityY: 0 });
      mockPanHandlers.onFinalize?.();
    });
    expect(close).not.toHaveBeenCalled();
    expect(coordinator!.phase).toBe("restoring");
    for (const transitionId of [backdropId, cardId]) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "restored"
      );
    }
    expect(coordinator!.phase).toBe("idle");
    // The synthesized capsule was retained with its END freshly rearmed, so
    // the next drag is finger-synchronous.
    expect(coordinator!.canBeginInteractive(closeRequest)).toBe(true);

    act(() => tree.unmount());
  });

  it("converts a programmatic close during the settle window", async () => {
    const buttonClose = jest.fn();
    const { backdropId, cardId, detailSceneOwner, finishMotion, tree } =
      await openToSettleWindow();
    await finishMotion();

    act(() => {
      expect(
        coordinator!.begin({
          direction: "close",
          fromRoute: "detail",
          toRoute: "list",
          elements: ["card"],
          action: buttonClose,
        })
      ).toBe(true);
    });
    expect(coordinator!.direction).toBe("close");
    expect(coordinator!.phase).toBe("rearming");
    expect(buttonClose).not.toHaveBeenCalled();

    await rearmRetainedTransitions(tree, [backdropId, cardId]);
    // Automatic motion starts from the parked clock and (instantly, under the
    // mocked clock) commits navigation.
    expect(coordinator!.phase).toBe("committing-navigation");
    expect(buttonClose).toHaveBeenCalledTimes(1);

    act(() => coordinator!.registerScene("detail", detailSceneOwner, null));
    for (const transitionId of [backdropId, cardId]) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "restored"
      );
    }
    expect(coordinator!.phase).toBe("idle");

    act(() => tree.unmount());
  });

  it("converts at complete and neuters the open's pending idle reset", async () => {
    const { backdropId, cardId, close, detailSceneOwner, finishMotion, tree } =
      await openToSettleWindow();
    await finishMotion();

    // Let the open reach `complete` with its idle progress reset scheduled
    // but not yet executed on the UI runtime.
    mockDeferUIWork = true;
    for (const transitionId of [backdropId, cardId]) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "restored"
      );
    }
    expect(coordinator!.phase).toBe("complete");
    expect(mockPendingUIWork.length).toBeGreaterThan(0);

    act(() => {
      mockPanHandlers.onTouchesDown?.({
        allTouches: [{ absoluteX: 100, absoluteY: 100 }],
      });
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 100, absoluteY: 420 }] },
        { activate: jest.fn(), fail: jest.fn() }
      );
    });
    expect(coordinator!.direction).toBe("close");
    expect(coordinator!.phase).toBe("rearming");

    // The open's queued reset runs harmlessly after the conversion: it parks
    // the clock at the close's baseline and its acknowledgement no-ops
    // against the neutered record instead of clearing the live close.
    act(() => {
      mockDeferUIWork = false;
      flushMockUIWork();
    });
    expect(coordinator!.direction).toBe("close");
    expect(coordinator!.phase).toBe("rearming");
    expect(coordinator!.progress.value).toBe(0);

    await rearmRetainedTransitions(tree, [backdropId, cardId]);
    expect(coordinator!.phase).toBe("interacting");
    act(() => {
      mockPanHandlers.onEnd?.({ velocityY: 0 });
      mockPanHandlers.onFinalize?.();
    });
    expect(close).toHaveBeenCalledTimes(1);
    expect(coordinator!.phase).toBe("committing-navigation");

    act(() => coordinator!.registerScene("detail", detailSceneOwner, null));
    for (const transitionId of [backdropId, cardId]) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "restored"
      );
    }
    // The close's own eventual idle reset was not blocked by a stale pending
    // record, so the coordinator returns to idle.
    expect(coordinator!.phase).toBe("idle");

    act(() => tree.unmount());
  });

  it("refuses a close that does not match the settling open", async () => {
    const mismatch = jest.fn();
    const { finishMotion, tree } = await openToSettleWindow();
    await finishMotion();

    act(() => {
      expect(
        coordinator!.begin({
          direction: "close",
          fromRoute: "detail",
          toRoute: "elsewhere",
          elements: ["card"],
          action: mismatch,
        })
      ).toBe(false);
    });
    expect(mismatch).not.toHaveBeenCalled();
    expect(coordinator!.direction).toBe("open");
    expect(coordinator!.phase).toBe("restoring");

    act(() => tree.unmount());
  });
});

describe("scene travel target invalidation", () => {
  it("degrades a captured close target to the dissolve fallback when the root layout size changes", async () => {
    const open = jest.fn();
    const listSceneOwner = {};
    const listSurfaceOwner = {};
    const detailSceneOwner = {};
    const detailSurfaceOwner = {};

    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <SharedTransitionProvider reducedMotion="never">
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree.root);

    const rootLayoutView = tree.root
      .findAllByType("View" as never)
      .find((view) => typeof view.props.onLayout === "function")!;
    act(() => {
      rootLayoutView.props.onLayout({
        nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } },
      });
    });

    act(() => {
      coordinator!.registerScene("list", listSceneOwner, listScene);
      coordinator!.registerElement(
        "list",
        "surface",
        listSurfaceOwner,
        listCard
      );
      coordinator!.begin({
        direction: "open",
        fromRoute: "list",
        toRoute: "detail",
        elements: [{ id: "surface", layer: "surface" }],
        action: open,
      });
    });

    const openingSurface = transitions(tree.root).find(
      (transition) => transition.props.start.node === listCard
    )!;
    const surfaceId = openingSurface.props.transitionId;
    // Native fires this once the START item's style/content are first
    // captured; sceneTravelTarget is later built from this measurement.
    act(() => {
      openingSurface.props.onMeasure({
        nativeEvent: {
          node: "startNode",
          layout: { x: 10, y: 20, width: 100, height: 140 },
          style: { borderRadius: 8 },
        },
      });
    });
    await lifecycle(openingSurface, "start-ready");
    const openingBackdrop = transitions(tree.root).find(
      (transition) => transition.props.start.node === rootSnapshot
    )!;
    const backdropId = openingBackdrop.props.transitionId;
    await lifecycle(openingBackdrop, "ready");

    act(() => {
      coordinator!.registerScene("detail", detailSceneOwner, detailScene);
      coordinator!.registerElement(
        "detail",
        "surface",
        detailSurfaceOwner,
        detailCard
      );
    });
    await lifecycle(
      transitions(tree.root).find(
        (transition) => transition.props.transitionId === surfaceId
      )!,
      "ready"
    );
    await lifecycle(
      transitions(tree.root).find(
        (transition) => transition.props.transitionId === backdropId
      )!,
      "ready"
    );
    for (const transitionId of [surfaceId, backdropId]) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "restored"
      );
    }
    expect(coordinator!.phase).toBe("idle");

    const dismissOwner = {};
    const closeRequest = {
      direction: "close" as const,
      interaction: "interactive" as const,
      fromRoute: "detail",
      toRoute: "list",
      elements: [{ id: "surface", layer: "surface" }],
      action: jest.fn(),
    };
    act(() => {
      coordinator!.registerDismissGesture(dismissOwner, {
        request: closeRequest,
        distance: 800,
      });
    });
    await parkRetainedTransitions(tree, [surfaceId, backdropId]);

    act(() => {
      expect(coordinator!.begin(closeRequest)).toBe(true);
    });
    expect(coordinator!.phase).toBe("interacting");
    expect(coordinator!.sceneTravelTarget.value).toMatchObject({ ready: 1 });

    // A redundant relayout pulse at the same size must not invalidate a
    // target that is still valid.
    act(() => {
      rootLayoutView.props.onLayout({
        nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } },
      });
    });
    expect(coordinator!.sceneTravelTarget.value.ready).toBe(1);

    // A rotation/resize invalidates the stale open-time snapshot: the
    // Fabric primitive never re-measures a retained plane's START item (only
    // END refreshes on reactivation), so nothing else would catch this.
    act(() => {
      rootLayoutView.props.onLayout({
        nativeEvent: { layout: { x: 0, y: 0, width: 800, height: 400 } },
      });
    });
    expect(coordinator!.sceneTravelTarget.value.ready).toBe(0);

    act(() => tree.unmount());
  });
});

describe("gestureAvailable 2-with-nothing-settling regression", () => {
  it("releases a clearly-downward drag instead of leaving the touch pending forever", async () => {
    // A registration with no matching return capsule, and nothing (no
    // session, no prearm, no accept lock) that could ever produce one, is
    // the same worklet state a live 1 -> 2 regression settles into once
    // whatever was going to arrive has given up: gestureAvailable stuck at
    // 2, gestureSettling at 0. Before the fix, a clearly-downward drag here
    // matched neither the grab branch (2 !== 1) nor the release branch
    // (downward isn't a release direction) and sat pending for the rest of
    // the touch, swallowing it from the scroll view underneath forever.
    const dismissOwner = {};
    const closeRequest = {
      direction: "close" as const,
      interaction: "interactive" as const,
      fromRoute: "detail",
      toRoute: "list",
      elements: ["card"],
      action: jest.fn(),
    };

    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <SharedTransitionProvider reducedMotion="never">
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree.root);
    act(() => {
      coordinator!.registerDismissGesture(dismissOwner, {
        request: closeRequest,
        distance: 800,
      });
    });
    // No open ever ran, so there is no return capsule for this request:
    // registered but nothing will ever make it ready.
    expect(coordinator!.canBeginInteractive(closeRequest)).toBe(false);

    const activate = jest.fn();
    const fail = jest.fn();
    act(() => {
      mockPanHandlers.onTouchesDown?.({
        allTouches: [{ absoluteX: 100, absoluteY: 100 }],
      });
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 100, absoluteY: 420 }] },
        { activate, fail }
      );
    });
    expect(activate).not.toHaveBeenCalled();
    expect(fail).toHaveBeenCalledTimes(1);

    act(() => tree.unmount());
  });
});

describe("progress hub lifecycle", () => {
  it("keeps hubId stable across ownership changes, parks the clock with no session, and picks the open/reverseCardProgress clocks", async () => {
    const open = jest.fn();
    const listSceneOwner = {};
    const listCardOwner = {};
    const detailSceneOwner = {};
    const detailCardOwner = {};

    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <SharedTransitionProvider reducedMotion="never">
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree.root);
    act(() => {
      coordinator!.registerScene("list", listSceneOwner, listScene);
      coordinator!.registerElement("list", "card", listCardOwner, listCard);
    });

    let openHubId: unknown;
    const { backdropId, cardId } = await completeCardOpen({
      tree,
      fromRoute: "list",
      toRoute: "detail",
      sourceCard: listCard,
      destinationScene: detailScene,
      destinationCard: detailCard,
      destinationSceneOwner: detailSceneOwner,
      destinationCardOwner: detailCardOwner,
      action: open,
      beforeRestore: () => {
        // Mid-open: the session owns the hub, so its clock is the plain
        // open progress -- not one of the close-only reverse clocks.
        const openHubs = hubs(tree.root);
        expect(openHubs).toHaveLength(1);
        openHubId = openHubs[0].props.hubId;
        coordinator!.progress.value = 0.7;
        expect(hubs(tree.root)[0].props.hubId).toBe(openHubId);
        expect(hubs(tree.root)[0].props.progress.value).toBeCloseTo(0.7);
      },
    });
    expect(coordinator!.phase).toBe("idle");

    // Idle and retained: no session owns the hub set, so hubId survives
    // (same planes, same identity) but the clock parks at 1 regardless of
    // what `progress` itself does.
    const idleHubs = hubs(tree.root);
    expect(idleHubs).toHaveLength(1);
    expect(idleHubs[0].props.hubId).toBe(openHubId);
    coordinator!.progress.value = 0.3;
    expect(hubs(tree.root)[0].props.progress.value).toBe(1);

    // A plain "card" id never registers a "surface" layer element, so
    // sceneTravelTarget stays not-ready and the close clock is
    // reverseCardProgress, not reverseTravelPlaneProgress.
    coordinator!.dragHold.value = 0;
    const closeRequest = {
      direction: "close" as const,
      interaction: "interactive" as const,
      fromRoute: "detail",
      toRoute: "list",
      elements: ["card"],
      action: jest.fn(),
    };
    act(() => {
      expect(coordinator!.begin(closeRequest)).toBe(true);
    });
    expect(hubs(tree.root)).toHaveLength(1);
    expect(hubs(tree.root)[0].props.hubId).toBe(openHubId);
    coordinator!.progress.value = 0.7;
    // reverseCardProgress = 1 - progress * (1 - dragHold) = 1 - 0.7 = 0.3
    expect(hubs(tree.root)[0].props.progress.value).toBeCloseTo(0.3);

    act(() => {
      expect(coordinator!.settleInteractive(false)).toBe(true);
    });
    for (const transitionId of [backdropId, cardId]) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "restored"
      );
    }
    expect(coordinator!.phase).toBe("idle");

    act(() => tree.unmount());
  });

  it("selects reverseTravelPlaneProgress for a close whose scene travels (sceneTravelTarget ready)", async () => {
    const open = jest.fn();
    const listSceneOwner = {};
    const listSurfaceOwner = {};
    const detailSceneOwner = {};
    const detailSurfaceOwner = {};

    let tree: ReactTestRenderer;
    act(() => {
      tree = create(
        <SharedTransitionProvider reducedMotion="never">
          <Probe />
        </SharedTransitionProvider>
      );
    });
    publishProviderRoots(tree.root);
    act(() => {
      coordinator!.registerScene("list", listSceneOwner, listScene);
      coordinator!.registerElement(
        "list",
        "surface",
        listSurfaceOwner,
        listCard
      );
      coordinator!.begin({
        direction: "open",
        fromRoute: "list",
        toRoute: "detail",
        elements: [{ id: "surface", layer: "surface" }],
        action: open,
      });
    });

    const openingSurface = transitions(tree.root).find(
      (transition) => transition.props.start.node === listCard
    )!;
    const surfaceId = openingSurface.props.transitionId;
    act(() => {
      openingSurface.props.onMeasure({
        nativeEvent: {
          node: "startNode",
          layout: { x: 10, y: 20, width: 100, height: 140 },
          style: { borderRadius: 8 },
        },
      });
    });
    await lifecycle(openingSurface, "start-ready");
    const openingBackdrop = transitions(tree.root).find(
      (transition) => transition.props.start.node === rootSnapshot
    )!;
    const backdropId = openingBackdrop.props.transitionId;
    await lifecycle(openingBackdrop, "ready");
    act(() => {
      coordinator!.registerScene("detail", detailSceneOwner, detailScene);
      coordinator!.registerElement(
        "detail",
        "surface",
        detailSurfaceOwner,
        detailCard
      );
    });
    await lifecycle(
      transitions(tree.root).find(
        (transition) => transition.props.transitionId === surfaceId
      )!,
      "ready"
    );
    await lifecycle(
      transitions(tree.root).find(
        (transition) => transition.props.transitionId === backdropId
      )!,
      "ready"
    );
    for (const transitionId of [surfaceId, backdropId]) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "restored"
      );
    }
    expect(coordinator!.phase).toBe("idle");

    const dismissOwner = {};
    const closeRequest = {
      direction: "close" as const,
      interaction: "interactive" as const,
      fromRoute: "detail",
      toRoute: "list",
      elements: [{ id: "surface", layer: "surface" }],
      action: jest.fn(),
    };
    act(() => {
      coordinator!.registerDismissGesture(dismissOwner, {
        request: closeRequest,
        distance: 800,
      });
    });
    await parkRetainedTransitions(tree, [surfaceId, backdropId]);

    coordinator!.dragHold.value = 0;
    act(() => {
      expect(coordinator!.begin(closeRequest)).toBe(true);
    });
    expect(coordinator!.sceneTravelTarget.value.ready).toBe(1);
    // The hub set now includes the element hub (travels) and the backdrop's
    // own per-plane clock is separate, so only one hub is expected here.
    const closeHubs = hubs(tree.root);
    expect(closeHubs).toHaveLength(1);
    coordinator!.progress.value = 0.7;
    // reverseTravelPlaneProgress: q=0.7, late=(0.7-0.4)/0.6=0.5, value=0.5.
    expect(closeHubs[0].props.progress.value).toBeCloseTo(0.5);

    act(() => tree.unmount());
  });
});

describe("activationAxis 'any'", () => {
  afterEach(() => {
    mockDeferJSWork = false;
    flushMockJSWork();
    mockDeferUIWork = false;
    flushMockUIWork();
  });

  it("grabs a lateral touch on 'any' but releases the identical touch on the default axis", async () => {
    const { tree: anyTree } = await createPrearmedGestureFixture(
      jest.fn(),
      "any"
    );
    const anyActivate = jest.fn();
    const anyFail = jest.fn();
    act(() => {
      mockPanHandlers.onTouchesDown?.({
        allTouches: [{ absoluteX: 100, absoluteY: 100 }],
      });
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 300, absoluteY: 105 }] },
        { activate: anyActivate, fail: anyFail }
      );
    });
    expect(anyFail).not.toHaveBeenCalled();
    expect(anyActivate).toHaveBeenCalledTimes(1);
    act(() => anyTree.unmount());

    const { tree: downTree } = await createPrearmedGestureFixture();
    const downActivate = jest.fn();
    const downFail = jest.fn();
    act(() => {
      mockPanHandlers.onTouchesDown?.({
        allTouches: [{ absoluteX: 100, absoluteY: 100 }],
      });
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 300, absoluteY: 105 }] },
        { activate: downActivate, fail: downFail }
      );
    });
    // Same delta, default axis: mostly-lateral travel is a horizontal swipe,
    // not a grab, so the touch releases instead.
    expect(downActivate).not.toHaveBeenCalled();
    expect(downFail).toHaveBeenCalledTimes(1);
    act(() => downTree.unmount());
  });

  it("seeds dismiss progress from the hypot of both axes, not vertical travel alone", async () => {
    const { tree } = await createPrearmedGestureFixture(jest.fn(), "any");
    act(() => {
      mockPanHandlers.onTouchesDown?.({
        allTouches: [{ absoluteX: 100, absoluteY: 100 }],
      });
      // deltaX=700, deltaY=200: mostly lateral. Vertical travel alone would
      // read as 200/800 = 0.25; the hypot metric reads the actual distance
      // dragged, hypot(700, 200) ~= 728, i.e. ~0.91 of the 800 distance.
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 800, absoluteY: 300 }] },
        { activate: jest.fn(), fail: jest.fn() }
      );
    });
    expect(coordinator!.gestureProgress.value).toBeCloseTo(
      Math.hypot(700, 200) / 800,
      2
    );
    expect(coordinator!.gestureProgress.value).toBeGreaterThan(0.25 + 0.05);
    act(() => tree.unmount());
  });

  it("commits a dismissal from lateral fling velocity alone", async () => {
    const close = jest.fn();
    const { tree } = await createPrearmedGestureFixture(close, "any");
    act(() => {
      mockPanHandlers.onTouchesDown?.({
        allTouches: [{ absoluteX: 100, absoluteY: 100 }],
      });
      // A short lateral grab: hypot(120, 0)/800 = 0.15, well under the 0.35
      // commit threshold on progress alone.
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 220, absoluteY: 100 }] },
        { activate: jest.fn(), fail: jest.fn() }
      );
    });
    expect(coordinator!.gestureProgress.value).toBeLessThan(0.35);
    act(() => {
      // Pure lateral fling, no vertical velocity: commitVelocity on "any" is
      // max(velocityY, |velocityX|) = 1200, past the 850 threshold.
      mockPanHandlers.onEnd?.({ velocityX: 1200, velocityY: 0 });
      mockPanHandlers.onFinalize?.();
    });
    expect(close).toHaveBeenCalledTimes(1);
    act(() => tree.unmount());
  });

  it("never grabs or commits on upward intent, even on the 'any' axis", async () => {
    const close = jest.fn();
    const { tree } = await createPrearmedGestureFixture(close, "any");
    const activate = jest.fn();
    const fail = jest.fn();
    act(() => {
      mockPanHandlers.onTouchesDown?.({
        allTouches: [{ absoluteX: 100, absoluteY: 300 }],
      });
      // Pure upward travel: not a grab in any direction, on any axis.
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 100, absoluteY: 100 }] },
        { activate, fail }
      );
    });
    expect(activate).not.toHaveBeenCalled();
    expect(fail).toHaveBeenCalledTimes(1);
    act(() => tree.unmount());

    // A live drag that is let go while still moving upward must not commit
    // either: shouldCommitDismiss never reads a negative progress or
    // velocity as a dismissal, on either axis.
    const { tree: liveTree, close: liveClose } =
      await createPrearmedGestureFixture(jest.fn(), "any");
    act(() => {
      mockPanHandlers.onTouchesDown?.({
        allTouches: [{ absoluteX: 100, absoluteY: 300 }],
      });
      mockPanHandlers.onTouchesMove?.(
        { allTouches: [{ absoluteX: 100, absoluteY: 340 }] },
        { activate: jest.fn(), fail: jest.fn() }
      );
    });
    act(() => {
      mockPanHandlers.onEnd?.({ velocityX: 0, velocityY: -1200 });
      mockPanHandlers.onFinalize?.();
    });
    expect(liveClose).not.toHaveBeenCalled();
    act(() => liveTree.unmount());
  });
});
