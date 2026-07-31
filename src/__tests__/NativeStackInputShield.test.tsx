import * as React from "react";
import { Pressable } from "react-native";
import {
  act,
  create,
  type ReactTestInstance,
  type ReactTestRenderer,
} from "react-test-renderer";

import { SharedTransitionProvider } from "../native-stack/SharedTransitionProvider";
import {
  CoordinatorContext,
  type CoordinatorContextValue,
} from "../native-stack/context";
import * as stateMachine from "../native-stack/stateMachine";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("react-native", () => ({
  AccessibilityInfo: {
    addEventListener: () => ({ remove: jest.fn() }),
    isReduceMotionEnabled: () => Promise.resolve(false),
  },
  Pressable: "Pressable",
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
  useAnimatedReaction: jest.fn(),
  useAnimatedStyle: (factory: () => unknown) => factory(),
  useDerivedValue: (factory: () => unknown) => ({ value: factory() }),
  useReducedMotion: () => false,
  useSharedValue: (value: number) => ({ value }),
  withSpring: jest.fn((value: number) => value),
  withTiming: jest.fn((value: number) => value),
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
    pan[method] = jest.fn(() => pan);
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

let coordinator: CoordinatorContextValue | null = null;
const onPress = jest.fn();

function Probe() {
  coordinator = React.useContext(CoordinatorContext);
  return <Pressable testID="control" onPress={onPress} />;
}

function navigationTree(root: ReactTestInstance) {
  return root.find(
    (node) => node.props.importantForAccessibility !== undefined
  );
}

function startSession() {
  const sceneOwner = {};
  const elementOwner = {};
  const scene = { nodeHandle: 1, surfaceId: 1, mountGeneration: 1 };
  const element = { nodeHandle: 2, surfaceId: 1, mountGeneration: 1 };

  act(() => {
    coordinator!.registerScene("list", sceneOwner, scene);
    coordinator!.registerElement("list", "card", elementOwner, element);
  });

  let accepted = false;
  act(() => {
    accepted = coordinator!.begin({
      direction: "open",
      fromRoute: "list",
      toRoute: "detail",
      elements: ["card"],
      action: jest.fn(),
    });
  });
  expect(accepted).toBe(true);
}

describe("SharedTransitionProvider input shield", () => {
  let tree: ReactTestRenderer;

  beforeEach(() => {
    coordinator = null;
    onPress.mockReset();
    act(() => {
      tree = create(
        <SharedTransitionProvider reducedMotion="never">
          <Probe />
        </SharedTransitionProvider>
      );
    });
  });

  afterEach(() => {
    act(() => tree.unmount());
    jest.restoreAllMocks();
  });

  it("leaves the navigation subtree interactive while idle", () => {
    const navigation = navigationTree(tree.root);

    expect(navigation.props).toMatchObject({
      pointerEvents: "auto",
      accessibilityElementsHidden: false,
      importantForAccessibility: "auto",
    });

    act(() => tree.root.findByProps({ testID: "control" }).props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("mounts an in-surface hit target for every active session", () => {
    startSession();

    expect(navigationTree(tree.root).props).toMatchObject({
      pointerEvents: "none",
      accessibilityElementsHidden: true,
      importantForAccessibility: "no-hide-descendants",
    });
    const shield = tree.root.find(
      (node) => node.type === "View" && node.props.collapsable === false
    );
    expect(shield.props).toMatchObject({
      collapsable: false,
      pointerEvents: "auto",
    });
    expect(shield.props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ position: "absolute", inset: 0 }),
      ])
    );
  });

  it("uses the same absolute transition layer on every platform", () => {
    startSession();

    const shield = tree.root.find(
      (node) => node.type === "View" && node.props.collapsable === false
    );
    expect(shield.props).toMatchObject({
      pointerEvents: "auto",
    });
    expect(shield.props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ position: "absolute", inset: 0 }),
      ])
    );
  });

  it("falls back normally when every optional source is unmounted", () => {
    const action = jest.fn();
    const fallback = jest.fn();
    const onFailure = jest.fn();
    act(() => {
      tree.update(
        <SharedTransitionProvider reducedMotion="never" onFailure={onFailure}>
          <Probe />
        </SharedTransitionProvider>
      );
    });
    act(() => {
      coordinator!.registerScene(
        "list",
        {},
        { nodeHandle: 1, surfaceId: 1, mountGeneration: 1 }
      );
    });

    let accepted = false;
    act(() => {
      accepted = coordinator!.begin({
        direction: "open",
        fromRoute: "list",
        toRoute: "detail",
        elements: [{ id: "virtualized", optionalSource: true }],
        action,
        fallback,
      });
    });

    expect(accepted).toBe(true);
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(action).not.toHaveBeenCalled();
    expect(onFailure).not.toHaveBeenCalled();
    expect(navigationTree(tree.root).props.pointerEvents).toBe("auto");
  });

  it("keeps mounted siblings exact while skipping an optional source", () => {
    const sceneOwner = {};
    const elementOwner = {};
    act(() => {
      coordinator!.registerScene("list", sceneOwner, {
        nodeHandle: 1,
        surfaceId: 1,
        mountGeneration: 1,
      });
      coordinator!.registerElement("list", "card", elementOwner, {
        nodeHandle: 2,
        surfaceId: 1,
        mountGeneration: 1,
      });
      coordinator!.begin({
        direction: "open",
        fromRoute: "list",
        toRoute: "detail",
        elements: ["card", { id: "virtualized", optionalSource: true }],
        action: jest.fn(),
      });
    });

    expect(
      tree.root.findAllByType("SharedElementTransition" as never)
    ).toHaveLength(1);
  });

  it("snapshots the provider motion when a session begins", () => {
    const createSession = jest.spyOn(
      stateMachine,
      "createSharedTransitionSession"
    );
    act(() => {
      tree.update(
        <SharedTransitionProvider motion="spring" reducedMotion="never">
          <Probe />
        </SharedTransitionProvider>
      );
    });
    startSession();
    expect(createSession).toHaveBeenCalledWith(
      expect.objectContaining({ motion: "spring" })
    );

    act(() => {
      tree.update(
        <SharedTransitionProvider motion="timing" reducedMotion="never">
          <Probe />
        </SharedTransitionProvider>
      );
    });
    expect(createSession).toHaveBeenCalledTimes(1);
  });
});
