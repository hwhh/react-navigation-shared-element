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
  withTiming: (value: number) => value,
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
});
