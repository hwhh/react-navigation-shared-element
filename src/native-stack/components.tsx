import * as React from "react";
import { StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import {
  SharedElement as PrimitiveSharedElement,
  type SharedElementNode,
  type SharedElementProps as PrimitiveSharedElementProps,
} from "react-native-shared-element";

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
  const { registerScene } = useCoordinator();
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
      <PrimitiveSharedElement onNode={onNode} style={[styles.fill, style]}>
        {children}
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
  const { registerElement, shouldConceal } = useCoordinator();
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
    <PrimitiveSharedElement
      {...props}
      onNode={onNode}
      style={[style, shouldConceal(routeId, id) && styles.concealed]}
    >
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
  concealed: { opacity: 0 },
});
