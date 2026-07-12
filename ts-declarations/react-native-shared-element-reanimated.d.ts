/**
 * Minimum compile-time contract consumed by the native-stack coordinator.
 * Runtime resolution intentionally remains react-native-shared-element/reanimated;
 * the Fabric integration harness validates that concrete package boundary.
 */
import type * as React from "react";
import type { StyleProp, ViewStyle } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import type {
  SharedElementAlign,
  SharedElementAnimation,
  SharedElementNode,
  SharedElementResize,
} from "react-native-shared-element";

type Endpoint = Readonly<{
  node?: SharedElementNode | null;
  ancestor?: SharedElementNode | null;
}>;

type Identity = Readonly<{
  nodeHandle: number;
  surfaceId: number;
  mountGeneration: number;
}>;

type LifecycleEvent = Readonly<{
  nativeEvent: Readonly<{
    transitionId: number;
    phase:
      | "start-ready"
      | "end-ready"
      | "ready"
      | "restored"
      | "capture-failed"
      | "invalidated";
    reason: string;
    startNode: Identity;
    endNode: Identity;
  }>;
}>;

export type ReanimatedSharedElementTransitionProps = Readonly<{
  progress: SharedValue<number>;
  start?: Endpoint;
  end?: Endpoint;
  transitionId?: number;
  active?: boolean;
  animation?: SharedElementAnimation;
  resize?: SharedElementResize;
  align?: SharedElementAlign;
  debug?: boolean;
  style?: StyleProp<ViewStyle>;
  onLifecycle?: (event: LifecycleEvent) => void;
}>;

export declare const ReanimatedSharedElementTransition: React.ComponentType<ReanimatedSharedElementTransitionProps>;
