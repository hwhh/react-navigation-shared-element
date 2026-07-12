import * as React from "react";
import type { SharedElementNode } from "react-native-shared-element";

import type { RegistrationOwner } from "./registry";
import type {
  SharedTransitionDirection,
  SharedTransitionFailure,
  SharedTransitionPhase,
  SharedTransitionRequest,
} from "./types";

export type CoordinatorContextValue = {
  begin: (request: SharedTransitionRequest) => boolean;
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
  shouldConceal: (routeId: string, elementId: string) => boolean;
  phase: SharedTransitionPhase;
  direction: SharedTransitionDirection | null;
  failure: SharedTransitionFailure | null;
};

export type SharedTransitionController = Pick<
  CoordinatorContextValue,
  "begin" | "phase" | "direction" | "failure"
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
