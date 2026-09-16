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
  /** Cancel the active automatic open before invoking its app-owned removal. */
  cancelOpen: (
    action: SharedTransitionRequest["action"],
    fallback?: SharedTransitionRequest["fallback"]
  ) => boolean;
  /** Internal handoff from a provider-owned abort to the route removal hook. */
  consumeRemovalBypass: (routeId: string) => boolean;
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
  /**
   * Free-body drag of a held card. Published here because the LIVE scene has to
   * carry it too: a close conceals only the declared endpoints, so everything
   * else on the screen is live pixels that overlay transforms cannot reach. Move
   * only the planes and the shared bits travel while the rest of the screen
   * sits still — which is not a card being dragged.
   */
  dragX: SharedValue<number>;
  dragY: SharedValue<number>;
  dragScale: SharedValue<number>;
  /** Route whose live scene the drag applies to, or null when nothing is held. */
  draggableRoute: string | null;
  /**
   * The card clock: dismiss progress with the held fraction removed. The live
   * scene composes its travel transform from it so a close reads as one card.
   */
  cardProgress: SharedValue<number>;
  /** 1 for the whole hold, unwinding on release with the settle spring. */
  dragHold: SharedValue<number>;
  /** Source-card rect (overlay coordinates) the closing scene travels into. */
  sceneTravelTarget: SharedValue<SceneTravelTarget>;
  /** Live scene dimensions, published from the provider root's onLayout. */
  sceneWidth: SharedValue<number>;
  sceneHeight: SharedValue<number>;
  /** Route whose live scene is closing (travels as the card), or null. */
  closingRoute: string | null;
  sceneRole: (routeId: string) => SharedTransitionSceneRole;
  phase: SharedTransitionPhase;
  direction: SharedTransitionDirection | null;
  failure: SharedTransitionFailure | null;
};

export type SharedTransitionDismissRegistration = Readonly<{
  request: SharedTransitionRequest;
  /** Disabling the pan still keeps the return capture current for button closes. */
  gestureEnabled?: boolean;
  scrollOffset?: SharedValue<number>;
  distance: number;
  refreshKey?: string | number;
  /** Initial touch directions that may grab the card. Defaults to "down". */
  activationAxis?: "down" | "any";
}>;

/**
 * Where a closing scene lands: the source card's rect and corner radius in
 * overlay coordinates, measured from the retained close capture's START
 * endpoint. `ready: 0` means no measurement arrived — the scene then keeps
 * the plain dissolve close, never a flight to a guessed rect.
 */
export type SceneTravelTarget = Readonly<{
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  ready: 0 | 1;
}>;

export type SharedTransitionSceneRole =
  | "entering"
  | "exiting"
  | "background"
  | null;

export type SharedTransitionController = Pick<
  CoordinatorContextValue,
  | "begin"
  | "cancelOpen"
  | "canBeginInteractive"
  | "settleInteractive"
  | "deferUntilIdle"
  | "phase"
  | "direction"
  | "failure"
> & {
  isRunning: boolean;
};

/**
 * The registration-only view of the coordinator, stable for the provider's
 * lifetime.
 *
 * `CoordinatorContextValue` necessarily changes identity on every phase
 * transition, because it carries `phase`, `direction`, `failure` and the
 * session-derived `sceneRole`. Every `SharedElement` subscribing to that would
 * re-render each of the ~8 phase transitions an opening passes through — and a
 * content-heavy destination mounts dozens of them, all inside the window before
 * the transition can start moving. Elements only ever need to register, so they
 * subscribe here instead and re-render zero times per flight.
 */
export type CoordinatorRegistrationContextValue = Pick<
  CoordinatorContextValue,
  "registerElement"
>;

export const CoordinatorContext =
  React.createContext<CoordinatorContextValue | null>(null);
export const CoordinatorRegistrationContext =
  React.createContext<CoordinatorRegistrationContextValue | null>(null);
export const SceneContext = React.createContext<string | null>(null);

const MISSING_PROVIDER =
  "Native-stack shared transition components require SharedTransitionProvider";

export function useCoordinator() {
  const context = React.useContext(CoordinatorContext);
  if (!context) throw new Error(MISSING_PROVIDER);
  return context;
}

export function useElementRegistration() {
  const context = React.useContext(CoordinatorRegistrationContext);
  if (!context) throw new Error(MISSING_PROVIDER);
  return context;
}
