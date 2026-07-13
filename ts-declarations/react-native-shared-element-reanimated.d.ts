/**
 * Temporary development-only contract for the unpublished Fabric core version.
 * Runtime and generated declarations still resolve
 * react-native-shared-element/reanimated. Remove this file and the tsconfig path
 * mapping once 0.9.0-rc0-fabric.3 is installable from its release source; the
 * integration harness validates the concrete package boundary in the meantime.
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
