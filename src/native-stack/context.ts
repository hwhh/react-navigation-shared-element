import type { SharedElementNode } from "@hwhh/react-native-shared-element";
import * as React from "react";
import type { SharedValue } from "react-native-reanimated";

import type { CancelDeferredCallback } from "./idleQueue";
import type { RegistrationOwner } from "./registry";
import type {
  SharedTransitionDirection,
  SharedTransitionFailure,
  SharedTransitionPhase,
  SharedTransitionRequest,
} from "./types";

export type CoordinatorContextValue = {
  begin: (request: SharedTransitionRequest) => boolean;
  canBeginInteractive: (request: SharedTransitionRequest) => boolean;
  /** Velocity is normalized transition progress per second. */
  settleInteractive: (commit: boolean, velocity?: number) => boolean;
  registerDismissGesture: (
    owner: RegistrationOwner,
    registration: SharedTransitionDismissRegistration | null
  ) => void;
  invalidateReturnCapsule: (
    descriptor: Pick<
      SharedTransitionRequest,
      "fromRoute" | "toRoute" | "elements"
    >
  ) => void;
  deferUntilIdle: (callback: () => void) => CancelDeferredCallback;
  registerScene: (
    routeId: string,
    owner: RegistrationOwner,
    node: SharedElementNode | null
  ) => void;
  registerElement: (
    routeId: string,
    elementId: string,
    owner: RegistrationOwner,
    node: SharedElementNode | null
  ) => void;
  progress: SharedValue<number>;
  gestureProgress: SharedValue<number>;
  gestureTranslationY: SharedValue<number>;
  interactiveReady: SharedValue<number>;
  sceneRole: (routeId: string) => SharedTransitionSceneRole;
  phase: SharedTransitionPhase;
  direction: SharedTransitionDirection | null;
  failure: SharedTransitionFailure | null;
};

export type SharedTransitionDismissRegistration = Readonly<{
  request: SharedTransitionRequest;
  scrollOffset?: SharedValue<number>;
  distance: number;
  refreshKey?: string | number;
}>;

export type SharedTransitionSceneRole =
  | "entering"
  | "exiting"
  | "background"
  | null;

export type SharedTransitionController = Pick<
  CoordinatorContextValue,
  | "begin"
  | "canBeginInteractive"
  | "settleInteractive"
  | "deferUntilIdle"
  | "phase"
  | "direction"
  | "failure"
> & {
  isRunning: boolean;
};

export const CoordinatorContext =
  React.createContext<CoordinatorContextValue | null>(null);
export const SceneContext = React.createContext<string | null>(null);

export function useCoordinator() {
  const context = React.useContext(CoordinatorContext);
  if (!context) {
    throw new Error(
      "Native-stack shared transition components require SharedTransitionProvider"
    );
  }
  return context;
}
