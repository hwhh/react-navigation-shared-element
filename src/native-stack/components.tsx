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
  type SharedTransitionController,
} from "./context";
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
  const { progress, registerScene, sceneRole } = useCoordinator();
  const role = sceneRole(routeKey);
  const motionStyle = useAnimatedStyle(() => {
    "worklet";
    const position = Math.max(0, Math.min(1, progress.value));
    if (role === "entering") return { opacity: position };
    if (role === "exiting") return { opacity: 1 - position };
    return { opacity: 1 };
  }, [role]);
  const owner = React.useRef<RegistrationOwner>({});
  const onNode = React.useCallback(
    (node: SharedElementNode | null) =>
      registerScene(routeKey, owner.current, node),
    [registerScene, routeKey]
  );
  React.useEffect(
    () => () => registerScene(routeKey, owner.current, null),
    [registerScene, routeKey]
  );

  return (
    <SceneContext.Provider value={routeKey}>
      <PrimitiveSharedElement onNode={onNode} style={styles.fill}>
        <Animated.View style={[styles.fill, style, motionStyle]}>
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
  const { registerElement } = useCoordinator();
  if (!routeId) {
    throw new Error(
      "SharedElement must be rendered inside SharedTransitionScene"
    );
  }
  const owner = React.useRef<RegistrationOwner>({});
  const onNode = React.useCallback(
    (node: SharedElementNode | null) =>
      registerElement(routeId, id, owner.current, enabled ? node : null),
    [enabled, id, registerElement, routeId]
  );
  React.useEffect(
    () => () => registerElement(routeId, id, owner.current, null),
    [id, registerElement, routeId]
  );

  return (
    <PrimitiveSharedElement {...props} onNode={onNode} style={style}>
      {children}
    </PrimitiveSharedElement>
  );
}

export function useSharedTransition(): SharedTransitionController {
  const { begin, deferUntilIdle, phase, direction, failure } = useCoordinator();
  return {
    begin,
    deferUntilIdle,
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
