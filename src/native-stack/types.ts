import type {
  SharedElementAlign,
  SharedElementAnimation,
  SharedElementNode,
  SharedElementResize,
} from "@hwhh/react-native-shared-element";

export type SharedTransitionDirection = "open" | "close";

/** UI-thread clock policy shared by every element and route in a session. */
export type SharedTransitionMotion = "timing" | "spring";

export type SharedTransitionPhase =
  | "idle"
  | "capturing-source"
  | "source-ready"
  | "waiting-destination"
  | "ready"
  | "animating"
  | "restoring"
  | "complete";

export type SharedTransitionElementConfig = Readonly<{
  /** Stable identity for this transition entry. */
  id: string;
  /** Source scene id. Defaults to `id`. */
  fromId?: string;
  /** Destination scene id. Defaults to `id`. */
  toId?: string;
  animation?: SharedElementAnimation;
  resize?: SharedElementResize;
  align?: SharedElementAlign;
  /** Skip this entry when its source is not mounted at session start. */
  optionalSource?: boolean;
  debug?: boolean;
}>;

export type SharedTransitionElement = string | SharedTransitionElementConfig;

export type SharedTransitionRequest = Readonly<{
  direction: SharedTransitionDirection;
  fromRoute: string;
  toRoute: string;
  elements: readonly SharedTransitionElement[];
  /** The app-owned navigation dispatch. Called at most once. */
  action: () => void;
  /** Optional ordinary navigation path when no shared overlay runs. Called at most once. */
  fallback?: () => void;
  duration?: number;
}>;

export type SharedTransitionFailureCode =
  | "invalid-request"
  | "source-unavailable"
  | "source-timeout"
  | "destination-timeout"
  | "animation-timeout"
  | "restoration-timeout"
  | "capture-failed"
  | "invalidated"
  | "navigation-error";

export type SharedTransitionFailure = Readonly<{
  code: SharedTransitionFailureCode;
  message: string;
  sessionId?: number;
  elementId?: string;
  nativeReason?: string;
}>;

/** Fabric identity used to reject callbacks from recycled native tags. */
export type SharedElementIdentity = Readonly<{
  nodeHandle: number;
  surfaceId: number;
  mountGeneration: number;
}>;

export type ExactSharedElementNode = SharedElementNode &
  Readonly<{
    surfaceId: number;
    mountGeneration: number;
  }>;

export type SharedElementEndpoint = Readonly<{
  node: ExactSharedElementNode;
  ancestor: ExactSharedElementNode;
}>;

export type ResolvedSharedTransitionElement = Readonly<{
  id: string;
  fromId: string;
  toId: string;
  animation?: SharedElementAnimation;
  resize?: SharedElementResize;
  align?: SharedElementAlign;
  optionalSource?: boolean;
  debug?: boolean;
}>;
