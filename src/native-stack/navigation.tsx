import {
  CommonActions,
  type NavigationAction,
  useIsFocused,
  useNavigation,
  usePreventRemove,
  useRoute,
} from "@react-navigation/native";
import * as React from "react";
import { useWindowDimensions } from "react-native";
import type { SharedValue } from "react-native-reanimated";

import { useSharedTransition } from "./components";
import { useCoordinator } from "./context";
import type { SharedTransitionElement } from "./types";

export type SharedTransitionRemovalDescriptor = Readonly<{
  fromRoute: string;
  toRoute: string;
  elements: readonly SharedTransitionElement[];
  duration?: number;
}>;

export type SharedTransitionRemovalPolicyRequest = Readonly<{
  action: NavigationAction;
  proceed: () => void;
  cancel: () => void;
}>;

/** A policy decides synchronously whether it owns an attempted removal. */
export type SharedTransitionRemovalPolicy = (
  request: SharedTransitionRemovalPolicyRequest
) => "continue" | "handled";

export type SharedTransitionRemovalHandle = Readonly<{
  /**
   * Invalidate this descriptor's retained return state, then bypass one
   * removal whose destination is no longer valid.
   */
  skipNextRemoval: () => void;
}>;

export type SharedTransitionDismissOptions = Readonly<{
  /** Enables the pan, not return-capture maintenance. Defaults to true while focused. */
  enabled?: boolean;
  /** Full drag distance. Defaults to 72% of the current window height. */
  distance?: number;
  /** The gesture activates only while this UI-thread scroll offset is at the top. */
  scrollOffset?: SharedValue<number>;
  /**
   * Change this value after shared or non-shared detail content mutates. The
   * retained return compositor is refreshed and parked while the route is
   * idle, keeping the next drag finger-synchronous.
   */
  refreshKey?: string | number;
  /**
   * Which initial touch directions may grab the card. `"down"` (default)
   * requires downward intent, leaving lateral movement to horizontal pagers.
   * `"any"` also grabs on lateral intent — the photo-viewer feel — for
   * screens with no horizontal paging of their own. Upward intent always
   * stays with the scroll view.
   */
  activationAxis?: "down" | "any";
}>;

type PendingRemoval = {
  cancel: () => void;
  token: object;
};

function removalDescriptorKey(
  descriptor: SharedTransitionRemovalDescriptor | undefined
) {
  if (!descriptor) return null;
  return JSON.stringify([
    descriptor.fromRoute,
    descriptor.toRoute,
    descriptor.duration ?? null,
    descriptor.elements.map((element) =>
      typeof element === "string"
        ? ["id", element]
        : [
            "config",
            element.id,
            element.fromId ?? null,
            element.toId ?? null,
            element.animation ?? null,
            element.resize ?? null,
            element.align ?? null,
            element.layer ?? null,
            element.optionalSource ?? null,
            element.debug ?? null,
          ]
    ),
  ]);
}

/**
 * Coordinates every React Navigation removal path through one close request.
 * The original action object is replayed unchanged and at most once, retaining
 * React Navigation's private visited-route metadata across guarded multi-pops.
 */
function useSharedTransitionRemovalInternal(
  descriptor?: SharedTransitionRemovalDescriptor,
  removalPolicy?: SharedTransitionRemovalPolicy,
  dismissOptions?: SharedTransitionDismissOptions
): SharedTransitionRemovalHandle {
  const navigation = useNavigation();
  const route = useRoute();
  const isFocused = useIsFocused();
  const { begin, deferUntilIdle } = useSharedTransition();
  const {
    consumeRemovalBypass,
    invalidateReturnCapsule,
    registerDismissGesture,
  } = useCoordinator();
  const { height: windowHeight } = useWindowDimensions();
  const skipNextRemoval = React.useRef(false);
  const dismissOwner = React.useRef({});
  const cancelPolicyOwnership = React.useRef<(() => void) | undefined>(
    undefined
  );
  const pendingRemoval = React.useRef<PendingRemoval | undefined>(undefined);
  const pendingDispatch = React.useRef<NavigationAction | undefined>(undefined);
  const dispatchedActions = React.useRef(new WeakSet<object>());
  const [removalGuardEnabled, setRemovalGuardEnabled] = React.useState(true);
  const [removalGuardSettled, setRemovalGuardSettled] = React.useState(false);
  const descriptorKey = removalDescriptorKey(descriptor);

  const dispatchOnce = React.useCallback((action: NavigationAction) => {
    if (dispatchedActions.current.has(action)) return;
    dispatchedActions.current.add(action);
    pendingDispatch.current = action;
    setRemovalGuardSettled(false);
    setRemovalGuardEnabled(false);
  }, []);

  React.useLayoutEffect(() => {
    if (!removalGuardSettled) return;
    const action = pendingDispatch.current;
    if (!action) return;
    pendingDispatch.current = undefined;
    try {
      navigation.dispatch(action);
    } finally {
      setRemovalGuardSettled(false);
      // Only a stale action that left this route mounted still needs a guard.
      // Re-arming after the dispatch removed this route would register a
      // `preventRemove` entry for a key the navigator no longer holds, which
      // @react-navigation/core rejects by throwing.
      const stillMounted =
        navigation
          .getState()
          ?.routes.some((candidate) => candidate.key === route.key) ?? false;
      if (stillMounted) setRemovalGuardEnabled(true);
    }
  }, [navigation, removalGuardSettled, route.key]);

  const cancelPendingRemoval = React.useCallback(() => {
    const pending = pendingRemoval.current;
    pendingRemoval.current = undefined;
    pending?.cancel();
  }, []);

  const cancelRemovalOwnership = React.useCallback(() => {
    cancelPendingRemoval();
    cancelPolicyOwnership.current?.();
  }, [cancelPendingRemoval]);

  React.useEffect(
    () => cancelRemovalOwnership,
    [cancelRemovalOwnership, descriptorKey]
  );

  const attemptCoordinatedRemoval = React.useCallback(
    (action: NavigationAction) => {
      const replay = () => dispatchOnce(action);
      if (!descriptor || !isFocused) {
        replay();
        return true;
      }
      return begin({
        direction: "close",
        ...descriptor,
        action: replay,
        fallback: replay,
      });
    },
    [begin, descriptor, dispatchOnce, isFocused]
  );

  const coordinateRemoval = React.useCallback(
    (action: NavigationAction) => {
      if (attemptCoordinatedRemoval(action)) return;

      // begin() and deferUntilIdle() share the coordinator's synchronous lock.
      // Retry once after committed idle; if another owner wins that boundary,
      // preserve the intercepted removal instead of recursively queueing it.
      const token = {};
      let completedSynchronously = false;
      pendingRemoval.current = {
        token,
        cancel: () => undefined,
      };

      let cancel: () => void;
      try {
        cancel = deferUntilIdle(() => {
          completedSynchronously = true;
          if (pendingRemoval.current?.token !== token) return;
          pendingRemoval.current = undefined;
          if (!attemptCoordinatedRemoval(action)) dispatchOnce(action);
        });
      } catch {
        if (pendingRemoval.current?.token === token) {
          pendingRemoval.current = undefined;
        }
        dispatchOnce(action);
        return;
      }

      if (!completedSynchronously && pendingRemoval.current?.token === token) {
        pendingRemoval.current.cancel = cancel;
      }
    },
    [attemptCoordinatedRemoval, deferUntilIdle, dispatchOnce]
  );

  usePreventRemove(
    removalGuardEnabled && (descriptor != null || removalPolicy != null),
    ({ data }) => {
      if (descriptor && consumeRemovalBypass(descriptor.fromRoute)) {
        cancelRemovalOwnership();
        dispatchOnce(data.action);
        return;
      }
      if (skipNextRemoval.current) {
        skipNextRemoval.current = false;
        cancelRemovalOwnership();
        dispatchOnce(data.action);
        return;
      }
      if (pendingRemoval.current || cancelPolicyOwnership.current) return;

      let settled = false;
      let cancel: () => void;
      const releasePolicy = () => {
        if (cancelPolicyOwnership.current === cancel) {
          cancelPolicyOwnership.current = undefined;
        }
      };
      const proceed = () => {
        if (settled) return;
        settled = true;
        releasePolicy();
        coordinateRemoval(data.action);
      };
      cancel = () => {
        if (settled) return;
        settled = true;
        releasePolicy();
      };
      cancelPolicyOwnership.current = cancel;

      try {
        const decision = removalPolicy?.({
          action: data.action,
          proceed,
          cancel,
        });
        if (decision == null || decision === "continue") proceed();
      } catch (error) {
        cancel();
        throw error;
      }
    }
  );

  React.useEffect(() => {
    if (removalGuardEnabled || !pendingDispatch.current) return;
    // usePreventRemove publishes its insertion-effect registry through a
    // passive provider update. Join that update, then replay from the next
    // committed layout so nested guards cannot re-register a removed route.
    setRemovalGuardSettled(true);
  }, [removalGuardEnabled]);

  const skip = React.useCallback(() => {
    if (descriptor) invalidateReturnCapsule(descriptor);
    skipNextRemoval.current = true;
  }, [descriptor, invalidateReturnCapsule]);

  const dispatchDismiss = React.useCallback(() => {
    skipNextRemoval.current = true;
    navigation.dispatch(CommonActions.goBack());
  }, [navigation]);

  const dismissDistance =
    dismissOptions?.distance != null &&
    Number.isFinite(dismissOptions.distance) &&
    dismissOptions.distance > 0
      ? dismissOptions.distance
      : Math.max(1, windowHeight * 0.72);
  const dismissEnabled =
    descriptor != null &&
    isFocused &&
    dismissOptions != null &&
    dismissOptions.enabled !== false;

  React.useEffect(() => {
    if (!isFocused || !descriptor) {
      registerDismissGesture(dismissOwner.current, null);
      return;
    }
    registerDismissGesture(dismissOwner.current, {
      gestureEnabled: dismissEnabled,
      request: {
        direction: "close",
        ...descriptor,
        interaction: "interactive",
        action: dispatchDismiss,
        fallback: dispatchDismiss,
      },
      distance: dismissDistance,
      scrollOffset: dismissOptions?.scrollOffset,
      refreshKey: dismissOptions?.refreshKey,
      activationAxis: dismissOptions?.activationAxis,
    });
    return () => registerDismissGesture(dismissOwner.current, null);
  }, [
    descriptorKey,
    dismissDistance,
    dismissEnabled,
    dismissOptions?.scrollOffset,
    dismissOptions?.refreshKey,
    dismissOptions?.activationAxis,
    dispatchDismiss,
    isFocused,
    registerDismissGesture,
  ]);

  return React.useMemo(() => ({ skipNextRemoval: skip }), [skip]);
}

export function useSharedTransitionRemoval(
  descriptor?: SharedTransitionRemovalDescriptor,
  removalPolicy?: SharedTransitionRemovalPolicy
): SharedTransitionRemovalHandle {
  return useSharedTransitionRemovalInternal(descriptor, removalPolicy);
}

/**
 * Coordinates every removal path and installs a full-screen downward drag.
 * Use this in place of `useSharedTransitionRemoval` on expandable card screens.
 */
export function useSharedTransitionDismiss(
  descriptor?: SharedTransitionRemovalDescriptor,
  options: SharedTransitionDismissOptions = {},
  removalPolicy?: SharedTransitionRemovalPolicy
): SharedTransitionRemovalHandle {
  return useSharedTransitionRemovalInternal(descriptor, removalPolicy, options);
}
