import type {
  SharedElementAlign,
  SharedElementAnimation,
  SharedElementNode,
  SharedElementResize,
} from "@hwhh/react-native-shared-element";

export type SharedTransitionDirection = "open" | "close";

/** UI-thread clock policy shared by every element and route in a session. */
export type SharedTransitionMotion = "timing" | "spring";

/** Surfaces capture after, and compose below, foreground semantic clones. */
export type SharedTransitionLayer = "surface" | "foreground";

export type SharedTransitionInteraction = "automatic" | "interactive";

export type SharedTransitionPhase =
  | "idle"
  | "capturing-backdrop"
  | "capturing-source"
  | "source-ready"
  | "waiting-destination"
  | "rearming"
  | "ready"
  | "interacting"
  | "animating"
  | "committing-navigation"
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
  layer?: SharedTransitionLayer;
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
  /** Package-owned gestures use the same coordinator without a second clock. */
  interaction?: SharedTransitionInteraction;
}>;

export type SharedTransitionFailureCode =
  | "invalid-request"
  | "source-unavailable"
  | "source-timeout"
  | "destination-timeout"
  | "animation-timeout"
  | "interactive-timeout"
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
  layer?: SharedTransitionLayer;
  optionalSource?: boolean;
  debug?: boolean;
}>;
