import {
  SharedElement as PrimitiveSharedElement,
  type SharedElementNode,
  type SharedElementProps as PrimitiveSharedElementProps,
} from "@hwhh/react-native-shared-element";
import * as React from "react";
import { StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";

import {
  SceneContext,
  useCoordinator,
  useElementRegistration,
  type SharedTransitionController,
} from "./context";
import { unitProgress } from "./motion";
import type { RegistrationOwner } from "./registry";

export type SharedTransitionSceneProps = React.PropsWithChildren<{
  routeKey: string;
  style?: StyleProp<ViewStyle>;
}>;

export function SharedTransitionScene({
  routeKey,
  style,
  children,
}: SharedTransitionSceneProps) {
  const {
    dragScale,
    dragX,
    dragY,
    draggableRoute,
    progress,
    registerScene,
    sceneRole,
  } = useCoordinator();
  const role = sceneRole(routeKey);
  const draggable = draggableRoute === routeKey;
  // Reanimated subscribes a mapper to every shared value in its CLOSURE
  // (extracted statically), not to values a run happens to read — so skipping
  // the per-frame evaluation for constant roles requires a worklet whose
  // closure does not mention progress at all. Three distinct worklets, chosen
  // by role: background/null scenes (the common case — the backdrop forces
  // both active routes to "background") register the static one and stop
  // paying a worklet evaluation on every flight frame.
  const motionStyle = useAnimatedStyle(
    role === "entering"
      ? () => {
          "worklet";
          return { opacity: unitProgress(progress.value) };
        }
      : role === "exiting"
      ? () => {
          "worklet";
          return { opacity: 1 - unitProgress(progress.value) };
        }
      : () => {
          "worklet";
          return { opacity: 1 };
        },
    [role]
  );
  // A close conceals only the DECLARED endpoints, so everything else on the
  // screen is live pixels the overlay transform cannot reach. Carrying the drag
  // here as well is what makes the whole screen travel as one card instead of
  // the shared bits flying off a screen that stays put. Same worklet-closure
  // discipline as motionStyle: a scene that cannot be dragged never mentions the
  // drag values, so it pays no per-frame evaluation for them.
  const dragStyle = useAnimatedStyle(
    draggable
      ? () => {
          "worklet";
          return {
            transform: [
              { translateX: dragX.value },
              { translateY: dragY.value },
              { scale: dragScale.value },
            ],
          };
        }
      : () => {
          "worklet";
          return {};
        },
    [draggable]
  );
  const owner = React.useRef<RegistrationOwner>({});
  const latestNode = React.useRef<SharedElementNode | null>(null);
  const onNode = React.useCallback(
    (node: SharedElementNode | null) => {
      latestNode.current = node;
      registerScene(routeKey, owner.current, node);
    },
    [registerScene, routeKey]
  );
  React.useEffect(() => {
    // React Activity disconnects effects while preserving the component and
    // its native ref. Republish that exact retained identity when the scene is
    // activated again; relying only on a future ref callback leaves resumed
    // tab scenes absent from the registry.
    registerScene(routeKey, owner.current, latestNode.current);
    return () => registerScene(routeKey, owner.current, null);
  }, [registerScene, routeKey]);

  return (
    <SceneContext.Provider value={routeKey}>
      <PrimitiveSharedElement onNode={onNode} style={styles.fill}>
        <Animated.View style={[styles.fill, style, motionStyle, dragStyle]}>
          {children}
        </Animated.View>
      </PrimitiveSharedElement>
    </SceneContext.Provider>
  );
}

export type SharedElementProps = Omit<PrimitiveSharedElementProps, "onNode"> & {
  id: string;
  /**
   * Keep the native host mounted for layout, but publish it only when its
   * semantic content is ready to capture. This avoids snapshotting a loading
   * placeholder without remounting the destination subtree.
   */
  enabled?: boolean;
};

export function SharedElement({
  id,
  enabled = true,
  style,
  children,
  ...props
}: SharedElementProps) {
  const routeId = React.useContext(SceneContext);
  // Registration only: subscribing to the full coordinator would re-render
  // every shared element on every phase transition, during the pre-roll.
  const { registerElement } = useElementRegistration();
  if (!routeId) {
    throw new Error(
      "SharedElement must be rendered inside SharedTransitionScene"
    );
  }
  const owner = React.useRef<RegistrationOwner>({});
  const latestNode = React.useRef<SharedElementNode | null>(null);
  const onNode = React.useCallback(
    (node: SharedElementNode | null) => {
      latestNode.current = node;
      registerElement(routeId, id, owner.current, enabled ? node : null);
    },
    [enabled, id, registerElement, routeId]
  );
  React.useEffect(() => {
    registerElement(
      routeId,
      id,
      owner.current,
      enabled ? latestNode.current : null
    );
    return () => registerElement(routeId, id, owner.current, null);
  }, [enabled, id, registerElement, routeId]);

  return (
    <PrimitiveSharedElement {...props} onNode={onNode} style={style}>
      {children}
    </PrimitiveSharedElement>
  );
}

export function useSharedTransition(): SharedTransitionController {
  const {
    begin,
    canBeginInteractive,
    deferUntilIdle,
    settleInteractive,
    phase,
    direction,
    failure,
  } = useCoordinator();
  return {
    begin,
    canBeginInteractive,
    deferUntilIdle,
    settleInteractive,
    phase,
    direction,
    failure,
    isRunning: phase !== "idle",
  };
}

export const Scene = SharedTransitionScene;

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
