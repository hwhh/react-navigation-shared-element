import * as React from "react";
import { Platform, Pressable } from "react-native";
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
  Platform: { OS: "ios" },
  Pressable: "Pressable",
  StyleSheet: { create: (styles: unknown) => styles },
  View: "View",
}));

jest.mock("react-native-reanimated", () => ({
  cancelAnimation: jest.fn(),
  Easing: { bezier: jest.fn(() => jest.fn()) },
  ReduceMotion: {
    Always: "always",
    Never: "never",
    System: "system",
  },
  runOnJS: (callback: (...args: unknown[]) => unknown) => callback,
  useReducedMotion: () => false,
  useSharedValue: (value: number) => ({ value }),
  withSpring: jest.fn((value: number) => value),
  withTiming: jest.fn((value: number) => value),
}));

jest.mock("react-native-screens", () => ({
  FullWindowOverlay: "FullWindowOverlay",
}));

jest.mock("@hwhh/react-native-shared-element/reanimated", () => ({
  ReanimatedSharedElementTransition: "SharedElementTransition",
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
    Object.assign(Platform, { OS: "ios" });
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
    expect(tree.root.findAllByType("FullWindowOverlay" as never)).toHaveLength(
      0
    );

    act(() => tree.root.findByProps({ testID: "control" }).props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("mounts a full-window native hit target for every active session", () => {
    startSession();

    expect(navigationTree(tree.root).props).toMatchObject({
      pointerEvents: "none",
      accessibilityElementsHidden: true,
      importantForAccessibility: "no-hide-descendants",
    });
    const fullWindowOverlay = tree.root.findByType(
      "FullWindowOverlay" as never
    );
    const shield = fullWindowOverlay.findByType("View" as never);
    expect(shield.props).toMatchObject({
      collapsable: false,
      pointerEvents: "auto",
      style: { position: "absolute", inset: 0 },
    });
  });

  it("uses the same hit target for Android's absolute transition layer", () => {
    Object.assign(Platform, { OS: "android" });
    startSession();

    expect(tree.root.findAllByType("FullWindowOverlay" as never)).toHaveLength(
      0
    );
    const shield = tree.root.find(
      (node) => node.type === "View" && node.props.collapsable === false
    );
    expect(shield.props).toMatchObject({
      pointerEvents: "auto",
      style: { position: "absolute", inset: 0 },
    });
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
    expect(tree.root.findAllByType("FullWindowOverlay" as never)).toHaveLength(
      0
    );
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
