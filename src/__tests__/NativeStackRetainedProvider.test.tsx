import * as React from "react";
import {
  act,
  create,
  type ReactTestInstance,
  type ReactTestRenderer,
} from "react-test-renderer";

import { SharedTransitionProvider } from "../native-stack/SharedTransitionProvider";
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
  runOnJS: (callback: (...args: unknown[]) => unknown) => callback,
  useDerivedValue: (factory: () => unknown) => ({ value: factory() }),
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
  ) => callback(...args),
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
  for (const transitionId of [backdropId, cardId]) {
    await lifecycle(
      transitions(tree.root).find(
        (transition) => transition.props.transitionId === transitionId
      )!,
      "restored"
    );
  }
  expect(coordinator!.phase).toBe("idle");
  return { backdropId, cardId };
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
  for (const transitionId of transitionIds) {
    await lifecycle(
      transitions(tree.root).find(
        (transition) => transition.props.transitionId === transitionId
      )!,
      "ready"
    );
  }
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
  it("anchors visible drag progress when retained endpoints become ready", async () => {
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
    act(() => {
      mockPanHandlers.onTouchesDown?.({
        allTouches: [{ absoluteX: 100, absoluteY: 100 }],
      });
      expect(coordinator!.begin(closeRequest)).toBe(true);
      mockPanHandlers.onUpdate?.({ translationY: 320 });
    });
    expect(coordinator!.gestureProgress.value).toBe(0.4);
    expect(coordinator!.progress.value).toBe(0);
    expect(coordinator!.interactiveReady.value).toBe(0);

    for (const transitionId of [backdropId, cardId]) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "ready"
      );
    }
    expect(coordinator!.phase).toBe("interacting");
    expect(coordinator!.interactiveReady.value).toBe(1);
    expect(coordinator!.progress.value).toBe(0);

    act(() => {
      mockPanHandlers.onUpdate?.({ translationY: 360 });
    });
    expect(coordinator!.gestureProgress.value).toBe(0.45);
    expect(coordinator!.progress.value).toBeCloseTo(0.05);

    act(() => {
      mockPanHandlers.onEnd?.({ velocityY: 0 });
    });
    expect(close).toHaveBeenCalledTimes(1);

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
      detailSceneHost.props.onNode(null);
      detailCardHost.props.onNode(null);
      tree.update(<ActivityProviderFixture mode="hidden" />);
    });
    expect(transitions(tree.root)).toHaveLength(2);
    act(() => tree.update(<ActivityProviderFixture mode="visible" />));
    act(() => {
      detailSceneHost.props.onNode(detailScene);
      detailCardHost.props.onNode(detailCard);
    });

    const closeRequest = {
      direction: "close" as const,
      interaction: "interactive" as const,
      fromRoute: "detail",
      toRoute: "list",
      elements: ["card"],
      action: jest.fn(),
    };
    act(() => expect(coordinator!.begin(closeRequest)).toBe(true));
    for (const transitionId of [backdropId, cardId]) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "ready"
      );
    }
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
    for (const transition of transitions(tree.root)) {
      await lifecycle(transition, "restored");
    }

    act(() => {
      expect(
        coordinator!.begin({
          direction: "close",
          interaction: "interactive",
          fromRoute: "detail",
          toRoute: "list",
          elements: [{ id: "surface", layer: "surface" }, "title"],
          action: jest.fn(),
        })
      ).toBe(true);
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
    expect(coordinator!.phase).toBe("interacting");

    act(() => {
      expect(coordinator!.settleInteractive(false)).toBe(true);
    });
    for (const transition of transitions(tree.root)) {
      await lifecycle(transition, "restored");
    }
    expect(coordinator!.phase).toBe("idle");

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

    for (const transition of transitions(tree.root)) {
      await lifecycle(transition, "restored");
    }

    const dormant = transitions(tree.root);
    expect(dormant).toHaveLength(2);
    expect(
      dormant.every((transition) => transition.props.active === false)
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
      expect(coordinator!.begin(closeRequest)).toBe(true);
    });
    for (const transition of transitions(tree.root)) {
      await lifecycle(transition, "ready");
    }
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
    for (const transition of transitions(tree.root)) {
      await lifecycle(transition, "ready");
    }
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

  it("restores the parent capsule after a nested close, cancellation, and committed close", async () => {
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
    for (const transitionId of [outerBackdropId, outerCardId]) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "restored"
      );
    }
    expect(transitions(tree.root)).toHaveLength(2);

    act(() => {
      coordinator!.begin({
        direction: "open",
        fromRoute: "group",
        toRoute: "expense",
        elements: ["card"],
        action: openExpense,
      });
    });
    const innerCard = transitions(tree.root).find(
      (transition) =>
        transition.props.start.node === detailCard && transition.props.active
    )!;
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
      expect(coordinator!.begin(innerCloseRequest)).toBe(true);
    });
    for (const transitionId of [innerBackdropId, innerCardId]) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "ready"
      );
    }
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
      expect(coordinator!.begin(outerCloseRequest)).toBe(true);
    });
    for (const transitionId of [outerBackdropId, outerCardId]) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "ready"
      );
    }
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
    for (const transitionId of [outerBackdropId, outerCardId]) {
      await lifecycle(
        transitions(tree.root).find(
          (transition) => transition.props.transitionId === transitionId
        )!,
        "ready"
      );
    }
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
