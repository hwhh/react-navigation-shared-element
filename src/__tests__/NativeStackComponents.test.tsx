import * as React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";

import { Scene, SharedElement } from "../native-stack/components";
import {
  CoordinatorContext,
  CoordinatorRegistrationContext,
  type CoordinatorContextValue,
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
