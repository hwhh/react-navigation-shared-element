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

/**
 * Window of `cardProgress` over which the closing scene's CONTENT fades out.
 * Early and quick: the container keeps travelling, but it is empty well before
 * it reaches the card, so the two layouts never share the screen.
 */
const CONTENT_FADE_START = 0.1;
const CONTENT_FADE_END = 0.55;

export function SharedTransitionScene({
  routeKey,
  style,
  children,
}: SharedTransitionSceneProps) {
  const {
    cardProgress,
    closingRoute,
    dragHold,
    dragScale,
    dragX,
    dragY,
    draggableRoute,
    progress,
    registerScene,
    sceneRole,
    sceneTravelTarget,
    sceneWidth,
    sceneHeight,
  } = useCoordinator();
  const role = sceneRole(routeKey);
  const draggable = draggableRoute === routeKey;
  const traveling = closingRoute === routeKey;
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
  // screen is live pixels the overlay transform cannot reach. Carrying the
  // drag here — and, for a closing route, the flight itself — is what makes
  // the whole screen travel as one card instead of the shared bits flying off
  // a screen that stays put. Same worklet-closure discipline as motionStyle:
  // a scene that cannot be dragged or is not closing never mentions these
  // values, so it pays no per-frame evaluation for them.
  const dragStyle = useAnimatedStyle(
    traveling
      ? (): ViewStyle => {
          "worklet";
          const dx = dragX.value;
          const dy = dragY.value;
          const ds = dragScale.value;
          const target = sceneTravelTarget.value;
          const width = sceneWidth.value;
          const height = sceneHeight.value;
          if (target.ready !== 1 || width <= 0 || height <= 0) {
            // No measured card rect: keep the plain held-card transform and
            // let the classic dissolve close the flight. `ready` can flip
            // from 1 to 0 mid-flight (a rotation/resize invalidating the
            // captured target — see sceneTravelTarget's doc), so every key
            // the windowed branch below can set must be explicitly restored
            // here too, or the scene sticks at its last windowed size.
            return {
              position: "relative" as const,
              left: 0,
              top: 0,
              width: "100%" as const,
              height: "100%" as const,
              borderRadius: 0,
              opacity: 1,
              transform: [
                { translateX: dx },
                { translateY: dy },
                { scale: ds },
              ],
            };
          }
          // The card clock is 0 while the finger holds the card and rejoins
          // the flight continuously on release, so composing the drag with
          // the travel pointwise is seamless at every frame. The scene is a
          // WINDOW shrinking onto the card rect — the reference card-close —
          // not a fitted scale: the card is nearly screen-wide but a
          // fraction of the height, so a fitted scale would barely move.
          const q = unitProgress(cardProgress.value);
          const FADE_START = 0.75;
          return {
            position: "absolute" as const,
            left: 0,
            top: 0,
            width: width + (target.width - width) * q,
            height: height + (target.height - height) * q,
            borderRadius: target.radius * Math.max(q, dragHold.value),
            transform: [
              { translateX: dx + target.x * q },
              { translateY: dy + target.y * q },
              { scale: ds },
            ],
            opacity:
              q <= FADE_START ? 1 : 1 - (q - FADE_START) / (1 - FADE_START),
          };
        }
      : draggable
      ? (): ViewStyle => {
          "worklet";
          return {
            position: "relative" as const,
            left: 0,
            top: 0,
            width: "100%" as const,
            height: "100%" as const,
            borderRadius: 0,
            opacity: 1,
            transform: [
              { translateX: dragX.value },
              { translateY: dragY.value },
              { scale: dragScale.value },
            ],
          };
        }
      : (): ViewStyle => {
          "worklet";
          // Reanimated keeps previously-applied keys when a later run stops
          // returning them, so every key the traveling variant can set must
          // be explicitly restored here or a degraded close leaves the scene
          // shrunk and invisible.
          return {
            position: "relative" as const,
            left: 0,
            top: 0,
            width: "100%" as const,
            height: "100%" as const,
            borderRadius: 0,
            opacity: 1,
            transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }],
          };
        },
    [draggable, traveling]
  );
  // Content inside the shrinking window: eases toward the card's width scale
  // with its top edge tracking the window top and centers aligned, so the
  // hero region stays framed while lower content is clipped away.
  //
  // It also fades out EARLY, and this is the whole trick of the landing. The
  // scene's own surface and the card it lands on are both a white rounded rect
  // with a shadow, so handing one to the other is invisible. Their CONTENTS
  // are not alike at all — a centred hero on one side, a left-aligned row with
  // avatars and a right-aligned amount on the other. Leaving both lit while
  // the scene's opacity falls (which it only starts doing at 0.75) put that
  // mismatch on screen exactly at the landing, where the eye already is: two
  // copies of the same expense in two different layouts, each with a shadow.
  // Emptying the container first lets the last stretch of the flight be a
  // plain surface settling onto a plain surface.
  const contentTravelStyle = useAnimatedStyle(
    traveling
      ? (): ViewStyle => {
          "worklet";
          const target = sceneTravelTarget.value;
          const width = sceneWidth.value;
          const height = sceneHeight.value;
          if (target.ready !== 1 || width <= 0 || height <= 0) {
            // Same mid-flight invalidation as dragStyle above: restore the
            // identity key set instead of leaving a stale windowed frame's
            // absolute size/transform stuck in place.
            return {
              position: "relative" as const,
              left: 0,
              top: 0,
              width: "100%" as const,
              height: "100%" as const,
              opacity: 1,
              transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }],
            };
          }
          const q = unitProgress(cardProgress.value);
          const windowWidth = width + (target.width - width) * q;
          const endScale = target.width / width;
          const scale = 1 + (endScale - 1) * q;
          return {
            position: "absolute" as const,
            left: 0,
            top: 0,
            width,
            height,
            opacity:
              1 -
              unitProgress(
                (q - CONTENT_FADE_START) /
                  (CONTENT_FADE_END - CONTENT_FADE_START)
              ),
            transform: [
              { translateX: (windowWidth - width) / 2 },
              { translateY: -(height * (1 - scale)) / 2 },
              { scale },
            ],
          };
        }
      : (): ViewStyle => {
          "worklet";
          return {
            position: "relative" as const,
            left: 0,
            top: 0,
            width: "100%" as const,
            height: "100%" as const,
            opacity: 1,
            transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }],
          };
        },
    [traveling]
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
        <Animated.View
          style={
            traveling
              ? // The travel fade owns opacity while closing; the identity
                // opacity in the other variants must not shadow role fades,
                // so motionStyle wins whenever the scene is not traveling.
                [styles.fill, style, motionStyle, styles.clip, dragStyle]
              : [
                  styles.fill,
                  style,
                  draggable && styles.clip,
                  dragStyle,
                  motionStyle,
                ]
          }
        >
          <Animated.View style={[styles.fill, contentTravelStyle]}>
            {children}
          </Animated.View>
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
    cancelOpen,
    canBeginInteractive,
    deferUntilIdle,
    settleInteractive,
    phase,
    direction,
    failure,
  } = useCoordinator();
  return {
    begin,
    cancelOpen,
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
  // Clips the traveling/held scene to its animated corner radius. Static so
  // scenes that never travel keep an unclipped, untouched view.
  clip: { overflow: "hidden" },
});
