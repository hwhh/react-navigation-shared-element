import * as React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";

import { Scene, SharedElement } from "../native-stack/components";
import {
  CoordinatorContext,
  CoordinatorRegistrationContext,
  type CoordinatorContextValue,
  type SceneTravelTarget,
} from "../native-stack/context";
import { SharedElementRegistry } from "../native-stack/registry";
import type { ExactSharedElementNode } from "../native-stack/types";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("react-native", () => ({
  StyleSheet: { create: (styles: unknown) => styles },
}));

jest.mock("react-native-reanimated", () => ({
  __esModule: true,
  default: { View: "AnimatedView" },
  useAnimatedStyle: (factory: () => unknown) => factory(),
}));

jest.mock("@hwhh/react-native-shared-element", () => ({
  SharedElement: "PrimitiveSharedElement",
}));

const sceneNode = {
  nodeHandle: 101,
  surfaceId: 1,
  mountGeneration: 1,
} as ExactSharedElementNode;
const elementNode = {
  nodeHandle: 102,
  surfaceId: 1,
  mountGeneration: 2,
} as ExactSharedElementNode;

function Fixture({
  mode,
  enabled = true,
}: {
  mode: "visible" | "hidden";
  enabled?: boolean;
}) {
  const registry = React.useContext(RegistryContext);
  const coordinator = React.useMemo<CoordinatorContextValue>(
    () => ({
      begin: () => false,
      canBeginInteractive: () => false,
      settleInteractive: () => false,
      deferUntilIdle: () => () => undefined,
      invalidateReturnCapsule: () => undefined,
      registerDismissGesture: () => undefined,
      registerScene: (...args) => registry.registerScene(...args),
      registerElement: (...args) => registry.registerElement(...args),
      progress: { value: 0 } as CoordinatorContextValue["progress"],
      gestureProgress: {
        value: 0,
      } as CoordinatorContextValue["gestureProgress"],
      gestureTranslationY: {
        value: 0,
      } as CoordinatorContextValue["gestureTranslationY"],
      interactiveReady: {
        value: 0,
      } as CoordinatorContextValue["interactiveReady"],
      dragX: { value: 0 } as CoordinatorContextValue["dragX"],
      dragY: { value: 0 } as CoordinatorContextValue["dragY"],
      dragScale: { value: 1 } as CoordinatorContextValue["dragScale"],
      draggableRoute: null,
      sceneRole: () => null,
      phase: "idle",
      direction: null,
      failure: null,
    }),
    [registry]
  );

  return (
    <CoordinatorContext.Provider value={coordinator}>
      <CoordinatorRegistrationContext.Provider value={coordinator}>
        <React.Activity mode={mode}>
          <Scene routeKey="expenses">
            <SharedElement id="expense:1" enabled={enabled}>
              <></>
            </SharedElement>
          </Scene>
        </React.Activity>
      </CoordinatorRegistrationContext.Provider>
    </CoordinatorContext.Provider>
  );
}

const RegistryContext = React.createContext<SharedElementRegistry>(
  null as never
);

describe("native-stack Activity registration", () => {
  let registry: SharedElementRegistry;
  let tree: ReactTestRenderer;

  beforeEach(() => {
    registry = new SharedElementRegistry();
    act(() => {
      tree = create(
        <RegistryContext.Provider value={registry}>
          <Fixture mode="visible" />
        </RegistryContext.Provider>
      );
    });
  });

  afterEach(() => {
    act(() => tree.unmount());
  });

  it("republishes preserved exact nodes when React Activity reconnects effects", () => {
    const [sceneHost, elementHost] = tree.root.findAllByType(
      "PrimitiveSharedElement" as never
    );
    act(() => {
      sceneHost.props.onNode(sceneNode);
      elementHost.props.onNode(elementNode);
    });
    expect(registry.snapshot("expenses")).toMatchObject({
      ancestor: sceneNode,
      elements: new Map([["expense:1", elementNode]]),
    });

    act(() => {
      tree.update(
        <RegistryContext.Provider value={registry}>
          <Fixture mode="hidden" />
        </RegistryContext.Provider>
      );
    });
    expect(registry.snapshot("expenses")).toBeNull();

    act(() => {
      tree.update(
        <RegistryContext.Provider value={registry}>
          <Fixture mode="visible" />
        </RegistryContext.Provider>
      );
    });
    expect(registry.snapshot("expenses")).toMatchObject({
      ancestor: sceneNode,
      elements: new Map([["expense:1", elementNode]]),
    });
  });

  it("keeps a disabled cached node private until it is explicitly enabled", () => {
    act(() => {
      tree.update(
        <RegistryContext.Provider value={registry}>
          <Fixture mode="visible" enabled={false} />
        </RegistryContext.Provider>
      );
    });
    const [sceneHost, elementHost] = tree.root.findAllByType(
      "PrimitiveSharedElement" as never
    );
    act(() => {
      sceneHost.props.onNode(sceneNode);
      elementHost.props.onNode(elementNode);
    });
    expect(registry.snapshot("expenses")).toMatchObject({
      ancestor: sceneNode,
      elements: new Map(),
    });

    act(() => {
      tree.update(
        <RegistryContext.Provider value={registry}>
          <Fixture mode="hidden" enabled={false} />
        </RegistryContext.Provider>
      );
    });
    act(() => {
      tree.update(
        <RegistryContext.Provider value={registry}>
          <Fixture mode="visible" enabled={false} />
        </RegistryContext.Provider>
      );
    });
    expect(registry.snapshot("expenses")).toMatchObject({
      ancestor: sceneNode,
      elements: new Map(),
    });

    act(() => {
      tree.update(
        <RegistryContext.Provider value={registry}>
          <Fixture mode="visible" enabled />
        </RegistryContext.Provider>
      );
    });
    expect(registry.snapshot("expenses")).toMatchObject({
      ancestor: sceneNode,
      elements: new Map([["expense:1", elementNode]]),
    });
  });

  it("keeps ref-null as temporary unavailability until native republishes", () => {
    const [sceneHost, elementHost] = tree.root.findAllByType(
      "PrimitiveSharedElement" as never
    );
    act(() => {
      sceneHost.props.onNode(sceneNode);
      elementHost.props.onNode(elementNode);
    });

    act(() => {
      sceneHost.props.onNode(null);
      elementHost.props.onNode(null);
      tree.update(
        <RegistryContext.Provider value={registry}>
          <Fixture mode="hidden" />
        </RegistryContext.Provider>
      );
    });
    expect(registry.snapshot("expenses")).toBeNull();

    act(() => {
      tree.update(
        <RegistryContext.Provider value={registry}>
          <Fixture mode="visible" />
        </RegistryContext.Provider>
      );
    });
    expect(registry.snapshot("expenses")).toBeNull();
    act(() => {
      sceneHost.props.onNode(sceneNode);
      elementHost.props.onNode(elementNode);
    });
    expect(registry.snapshot("expenses")).toMatchObject({
      ancestor: sceneNode,
      elements: new Map([["expense:1", elementNode]]),
    });
  });
  it("does not re-render shared elements when the session phase changes", () => {
    const registry = new SharedElementRegistry();
    let renders = 0;

    function CountingChild() {
      renders += 1;
      return null;
    }

    const registration = { registerElement: () => undefined };
    // A stable element, exactly like the app tree the provider receives as
    // `children`: React bails out of re-rendering it on identity, so the only
    // thing that can re-render it is a context it subscribes to changing.
    const subtree = (
      <Scene routeKey="expenses">
        <SharedElement id="expense:1">
          <CountingChild />
        </SharedElement>
      </Scene>
    );
    function PhaseFixture({
      phase,
    }: {
      phase: CoordinatorContextValue["phase"];
    }) {
      // A fresh object every render, exactly like the real provider's memo,
      // which lists session?.phase among its dependencies.
      const coordinator = {
        registerScene: (
          ...args: Parameters<SharedElementRegistry["registerScene"]>
        ) => registry.registerScene(...args),
        sceneRole: () => null,
        phase,
      } as unknown as CoordinatorContextValue;
      return (
        <CoordinatorContext.Provider value={coordinator}>
          <CoordinatorRegistrationContext.Provider value={registration}>
            {subtree}
          </CoordinatorRegistrationContext.Provider>
        </CoordinatorContext.Provider>
      );
    }

    let tree: ReactTestRenderer;
    act(() => {
      tree = create(<PhaseFixture phase="capturing-source" />);
    });
    expect(renders).toBe(1);

    // An opening walks ~8 phases before it moves. A destination that mounts
    // dozens of shared elements used to re-render all of them at every step,
    // inside the window the user experiences as the transition hesitating.
    for (const phase of [
      "capturing-backdrop",
      "source-ready",
      "waiting-destination",
      "ready",
      "animating",
      "committing-navigation",
      "restoring",
      "complete",
    ] as CoordinatorContextValue["phase"][]) {
      act(() => {
        tree!.update(<PhaseFixture phase={phase} />);
      });
    }
    expect(renders).toBe(1);

    act(() => tree!.unmount());
  });
});

describe("held card drag on the live scene", () => {
  const sceneCoordinator = (
    registry: SharedElementRegistry,
    draggableRoute: string | null,
    drag: { x: number; y: number; scale: number }
  ) =>
    ({
      begin: () => false,
      canBeginInteractive: () => false,
      settleInteractive: () => false,
      deferUntilIdle: () => () => undefined,
      invalidateReturnCapsule: () => undefined,
      registerDismissGesture: () => undefined,
      registerScene: (
        ...args: Parameters<SharedElementRegistry["registerScene"]>
      ) => registry.registerScene(...args),
      registerElement: (
        ...args: Parameters<SharedElementRegistry["registerElement"]>
      ) => registry.registerElement(...args),
      progress: { value: 0 },
      gestureProgress: { value: 0 },
      gestureTranslationY: { value: 0 },
      interactiveReady: { value: 0 },
      dragX: { value: drag.x },
      dragY: { value: drag.y },
      dragScale: { value: drag.scale },
      draggableRoute,
      sceneRole: () => null,
      phase: "idle",
      direction: null,
      failure: null,
    } as unknown as CoordinatorContextValue);

  const sceneTransform = (draggableRoute: string | null) => {
    const registry = new SharedElementRegistry();
    const coordinator = sceneCoordinator(registry, draggableRoute, {
      x: -40,
      y: 180,
      scale: 0.9,
    });
    let tree!: ReturnType<typeof create>;
    act(() => {
      tree = create(
        <CoordinatorContext.Provider value={coordinator}>
          <CoordinatorRegistrationContext.Provider value={coordinator}>
            <Scene routeKey="detail">
              <></>
            </Scene>
          </CoordinatorRegistrationContext.Provider>
        </CoordinatorContext.Provider>
      );
    });
    const view = tree.root.findByType("AnimatedView" as never);
    const styles = (
      Array.isArray(view.props.style) ? view.props.style : [view.props.style]
    ).filter(Boolean) as Record<string, unknown>[];
    act(() => tree.unmount());
    return styles.find((entry) => entry.transform)?.transform;
  };

  it("moves the live scene with the finger when it is the held card", () => {
    // A close conceals only the declared endpoints, so the rest of the screen is
    // live pixels. Without this the shared bits fly off a screen that sits still.
    expect(sceneTransform("detail")).toEqual([
      { translateX: -40 },
      { translateY: 180 },
      { scale: 0.9 },
    ]);
  });

  it("pins every other scene to an explicit identity transform", () => {
    // Reanimated keeps previously-applied style keys when a later worklet run
    // stops returning them. A scene that is not the held card must therefore
    // return a FULL identity style set — not omit the keys — or a scene that
    // was ever dragged/traveled stays shrunk and invisible when its role ends
    // (the blank-screen bug).
    const identity = [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }];
    expect(sceneTransform("some-other-route")).toEqual(identity);
    expect(sceneTransform(null)).toEqual(identity);
  });
});

describe("scene travel worklet math", () => {
  const readyTarget: SceneTravelTarget = {
    x: 20,
    y: 30,
    width: 100,
    height: 140,
    radius: 8,
    ready: 1,
  };
  const notReadyTarget: SceneTravelTarget = {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    radius: 0,
    ready: 0,
  };

  function travelCoordinator({
    target = readyTarget,
    cardProgressValue,
    dragHoldValue = 0,
    sceneWidthValue = 400,
    sceneHeightValue = 800,
    drag = { x: 0, y: 0, scale: 1 },
  }: {
    target?: SceneTravelTarget;
    cardProgressValue: number;
    dragHoldValue?: number;
    sceneWidthValue?: number;
    sceneHeightValue?: number;
    drag?: { x: number; y: number; scale: number };
  }) {
    const registry = new SharedElementRegistry();
    return {
      begin: () => false,
      canBeginInteractive: () => false,
      settleInteractive: () => false,
      deferUntilIdle: () => () => undefined,
      invalidateReturnCapsule: () => undefined,
      registerDismissGesture: () => undefined,
      registerScene: (
        ...args: Parameters<SharedElementRegistry["registerScene"]>
      ) => registry.registerScene(...args),
      registerElement: (
        ...args: Parameters<SharedElementRegistry["registerElement"]>
      ) => registry.registerElement(...args),
      progress: { value: 0 },
      gestureProgress: { value: 0 },
      gestureTranslationY: { value: 0 },
      interactiveReady: { value: 0 },
      dragX: { value: drag.x },
      dragY: { value: drag.y },
      dragScale: { value: drag.scale },
      dragHold: { value: dragHoldValue },
      cardProgress: { value: cardProgressValue },
      sceneTravelTarget: { value: target },
      sceneWidth: { value: sceneWidthValue },
      sceneHeight: { value: sceneHeightValue },
      closingRoute: "detail",
      draggableRoute: null,
      sceneRole: () => null,
      phase: "idle",
      direction: null,
      failure: null,
    } as unknown as CoordinatorContextValue;
  }

  // The style ARRAY also carries static entries (styles.fill's flex,
  // styles.clip's overflow) and, for dragStyle, motionStyle's role-driven
  // opacity -- none of which the worklet under test returns. Every branch of
  // dragStyle/contentTravelStyle always includes a `transform` array (unlike
  // motionStyle, which never does), so that key uniquely picks out the
  // worklet's own returned object regardless of where it sits in the array.
  function pickWorkletStyle(view: { props: { style: unknown } }) {
    const styles = (
      Array.isArray(view.props.style) ? view.props.style : [view.props.style]
    ).filter(Boolean) as Record<string, unknown>[];
    return styles.find((entry) => Array.isArray(entry.transform)) as Record<
      string,
      unknown
    >;
  }

  /** [dragStyle (the window/held-card layer), contentTravelStyle]. */
  function renderTravel(coordinator: CoordinatorContextValue) {
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(
        <CoordinatorContext.Provider value={coordinator}>
          <CoordinatorRegistrationContext.Provider value={coordinator}>
            <Scene routeKey="detail">
              <></>
            </Scene>
          </CoordinatorRegistrationContext.Provider>
        </CoordinatorContext.Provider>
      );
    });
    const views = tree.root.findAllByType("AnimatedView" as never);
    const result = [
      pickWorkletStyle(views[0]),
      pickWorkletStyle(views[1]),
    ] as const;
    act(() => tree.unmount());
    return result;
  }

  it("interpolates the window rect, fade and content scale across q", () => {
    for (const [q, expected] of [
      [
        0,
        {
          width: 400,
          height: 800,
          borderRadius: 0,
          opacity: 1,
          translateX: 0,
          translateY: 0,
          contentScale: 1,
          contentTranslateX: 0,
          contentTranslateY: 0,
        },
      ],
      [
        0.5,
        {
          width: 250,
          height: 470,
          borderRadius: 4,
          opacity: 1,
          translateX: 10,
          translateY: 15,
          contentScale: 0.625,
          contentTranslateX: -75,
          contentTranslateY: -150,
        },
      ],
      [
        1,
        {
          width: 100,
          height: 140,
          borderRadius: 8,
          opacity: 0,
          translateX: 20,
          translateY: 30,
          contentScale: 0.25,
          contentTranslateX: -150,
          contentTranslateY: -300,
        },
      ],
    ] as const) {
      const [dragStyle, contentStyle] = renderTravel(
        travelCoordinator({ cardProgressValue: q })
      );
      expect(dragStyle.width).toBeCloseTo(expected.width);
      expect(dragStyle.height).toBeCloseTo(expected.height);
      expect(dragStyle.borderRadius).toBeCloseTo(expected.borderRadius);
      expect(dragStyle.opacity).toBeCloseTo(expected.opacity);
      expect(dragStyle.transform).toEqual([
        { translateX: expected.translateX },
        { translateY: expected.translateY },
        { scale: 1 },
      ]);
      // The content's own `width` style is always the raw scene width --
      // only its translateX/scale track the shrinking window.
      expect(contentStyle.width).toBe(400);
      expect(contentStyle.transform).toEqual([
        expect.objectContaining({
          translateX: expect.closeTo(expected.contentTranslateX, 5),
        }),
        expect.objectContaining({
          translateY: expect.closeTo(expected.contentTranslateY, 5),
        }),
        expect.objectContaining({
          scale: expect.closeTo(expected.contentScale, 5),
        }),
      ]);
    }
  });

  it("fades past FADE_START (0.75) only, and takes the sharper of q/dragHold for radius", () => {
    const [belowFade] = renderTravel(
      travelCoordinator({ cardProgressValue: 0.75 })
    );
    expect(belowFade.opacity).toBe(1);
    const [pastFade] = renderTravel(
      travelCoordinator({ cardProgressValue: 0.9 })
    );
    expect(pastFade.opacity).toBeCloseTo(0.4);
    // A finger still holding the card (dragHold 1) keeps the corner rounded
    // even at q=0: the shrink is driven by whichever clock is further along.
    const [held] = renderTravel(
      travelCoordinator({ cardProgressValue: 0, dragHoldValue: 1 })
    );
    expect(held.borderRadius).toBeCloseTo(readyTarget.radius);
  });

  it("falls back to the plain drag transform, with every windowed key explicitly reset, when the target is not ready", () => {
    const [ready] = renderTravel(
      travelCoordinator({ cardProgressValue: 0.5, target: readyTarget })
    );
    const [notReady] = renderTravel(
      travelCoordinator({
        cardProgressValue: 0.5,
        target: notReadyTarget,
        drag: { x: -12, y: 34, scale: 0.8 },
      })
    );
    // Same key set as the windowed branch -- Reanimated keeps stale keys a
    // later run does not return, so a target that stops being ready
    // mid-flight (a rotation invalidating it) must reset every one of them,
    // not just omit them.
    expect(Object.keys(notReady).sort()).toEqual(Object.keys(ready).sort());
    expect(notReady).toMatchObject({
      position: "relative",
      width: "100%",
      height: "100%",
      borderRadius: 0,
      opacity: 1,
      transform: [
        { translateX: -12 },
        { translateY: 34 },
        { scale: 0.8 },
      ],
    });
  });

  it("resets contentTravelStyle to the identity key set when the target is not ready", () => {
    const [, ready] = renderTravel(
      travelCoordinator({ cardProgressValue: 0.5, target: readyTarget })
    );
    const [, notReady] = renderTravel(
      travelCoordinator({ cardProgressValue: 0.5, target: notReadyTarget })
    );
    expect(Object.keys(notReady).sort()).toEqual(Object.keys(ready).sort());
    expect(notReady).toMatchObject({
      position: "relative",
      width: "100%",
      height: "100%",
      transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }],
    });
  });

  it("keeps the windowed key set identical to both non-traveling identity variants", () => {
    // draggable-but-not-traveling (held card, still open) and
    // plain-identity (neither draggable nor traveling) must both restore
    // every key the windowed dragStyle branch can set.
    const registry = new SharedElementRegistry();
    const identityCoordinator = (draggableRoute: string | null) =>
      ({
        begin: () => false,
        canBeginInteractive: () => false,
        settleInteractive: () => false,
        deferUntilIdle: () => () => undefined,
        invalidateReturnCapsule: () => undefined,
        registerDismissGesture: () => undefined,
        registerScene: (
          ...args: Parameters<SharedElementRegistry["registerScene"]>
        ) => registry.registerScene(...args),
        registerElement: (
          ...args: Parameters<SharedElementRegistry["registerElement"]>
        ) => registry.registerElement(...args),
        progress: { value: 0 },
        gestureProgress: { value: 0 },
        gestureTranslationY: { value: 0 },
        interactiveReady: { value: 0 },
        dragX: { value: 0 },
        dragY: { value: 0 },
        dragScale: { value: 1 },
        dragHold: { value: 0 },
        cardProgress: { value: 0 },
        sceneTravelTarget: { value: notReadyTarget },
        sceneWidth: { value: 400 },
        sceneHeight: { value: 800 },
        closingRoute: null,
        draggableRoute,
        sceneRole: () => null,
        phase: "idle",
        direction: null,
        failure: null,
      } as unknown as CoordinatorContextValue);

    const [windowed] = renderTravel(
      travelCoordinator({ cardProgressValue: 0.5 })
    );
    const [draggableIdentity] = renderTravel(identityCoordinator("detail"));
    const [plainIdentity] = renderTravel(identityCoordinator(null));
    expect(Object.keys(draggableIdentity).sort()).toEqual(
      Object.keys(windowed).sort()
    );
    expect(Object.keys(plainIdentity).sort()).toEqual(
      Object.keys(windowed).sort()
    );
  });
});
