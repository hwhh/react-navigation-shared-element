import {
  type NavigationAction,
  useIsFocused,
  useNavigation,
  usePreventRemove,
} from "@react-navigation/native";
import * as React from "react";

import { useSharedTransition } from "./components";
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
  /** Bypass coordination for one removal whose destination is no longer valid. */
  skipNextRemoval: () => void;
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
export function useSharedTransitionRemoval(
  descriptor?: SharedTransitionRemovalDescriptor,
  removalPolicy?: SharedTransitionRemovalPolicy
): SharedTransitionRemovalHandle {
  const navigation = useNavigation();
  const isFocused = useIsFocused();
  const { begin, deferUntilIdle } = useSharedTransition();
  const skipNextRemoval = React.useRef(false);
  const cancelPolicyOwnership = React.useRef<(() => void) | undefined>(
    undefined
  );
  const pendingRemoval = React.useRef<PendingRemoval | undefined>(undefined);
  const dispatchedActions = React.useRef(new WeakSet<object>());
  const descriptorKey = removalDescriptorKey(descriptor);

  const dispatchOnce = React.useCallback(
    (action: NavigationAction) => {
      if (dispatchedActions.current.has(action)) return;
      dispatchedActions.current.add(action);
      navigation.dispatch(action);
    },
    [navigation]
  );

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

  usePreventRemove(descriptor != null || removalPolicy != null, ({ data }) => {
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
  });

  const skip = React.useCallback(() => {
    skipNextRemoval.current = true;
  }, []);

  return React.useMemo(() => ({ skipNextRemoval: skip }), [skip]);
}
