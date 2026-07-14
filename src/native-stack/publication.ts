import { useIsFocused } from "@react-navigation/native";
import * as React from "react";

import { useSharedTransition } from "./components";

export type SharedTransitionPublicationGate = Readonly<{
  beginRequest: () => number;
  /** Resolves true only after the publication actually runs at coordinator idle. */
  publish: (generation: number, publication: () => void) => Promise<boolean>;
}>;

export type SharedTransitionPublicationGateOptions = Readonly<{
  routeKey: string;
  entityKey: string | undefined;
}>;

type PublicationState = {
  routeKey: string;
  entityKey: string | undefined;
  focused: boolean;
  mounted: boolean;
};

type PendingPublication = {
  token: object;
  cancel: () => void;
  settle: (published: boolean) => void;
};

/**
 * Publishes only the latest result for the currently focused route/entity.
 * Work that lands during capture, motion, or restoration waits for true idle,
 * preventing remote reconciliation from changing captured pixels.
 */
export function useSharedTransitionPublicationGate({
  routeKey,
  entityKey,
}: SharedTransitionPublicationGateOptions): SharedTransitionPublicationGate {
  const isFocused = useIsFocused();
  const { deferUntilIdle } = useSharedTransition();
  const generation = React.useRef(0);
  const state = React.useRef<PublicationState>({
    routeKey,
    entityKey,
    focused: isFocused,
    mounted: true,
  });
  const pending = React.useRef<PendingPublication | undefined>(undefined);

  const cancelPending = React.useCallback(() => {
    const queued = pending.current;
    pending.current = undefined;
    queued?.cancel();
    queued?.settle(false);
  }, []);

  React.useLayoutEffect(() => {
    if (
      state.current.routeKey !== routeKey ||
      state.current.entityKey !== entityKey
    ) {
      generation.current += 1;
      cancelPending();
    }
    state.current = {
      routeKey,
      entityKey,
      focused: isFocused,
      mounted: true,
    };
    if (!isFocused) cancelPending();
  }, [cancelPending, entityKey, isFocused, routeKey]);

  React.useLayoutEffect(() => {
    state.current.mounted = true;
    return () => {
      state.current.mounted = false;
      generation.current += 1;
      cancelPending();
    };
  }, [cancelPending]);

  const beginRequest = React.useCallback(() => {
    cancelPending();
    generation.current += 1;
    return generation.current;
  }, [cancelPending]);

  const publish = React.useCallback(
    (requestGeneration: number, publication: () => void) => {
      const isCurrent = () => {
        const current = state.current;
        return (
          current.mounted &&
          current.focused &&
          current.routeKey === routeKey &&
          current.entityKey === entityKey &&
          requestGeneration === generation.current
        );
      };
      if (!isCurrent()) return Promise.resolve(false);

      cancelPending();
      return new Promise<boolean>((resolve, reject) => {
        const token = {};
        let settled = false;
        const settle = (published: boolean) => {
          if (settled) return;
          settled = true;
          resolve(published);
        };
        let completedSynchronously = false;
        pending.current = { token, cancel: () => undefined, settle };

        let cancel: () => void;
        try {
          cancel = deferUntilIdle(() => {
            completedSynchronously = true;
            if (pending.current?.token !== token) {
              settle(false);
              return;
            }
            pending.current = undefined;
            if (!isCurrent()) {
              settle(false);
              return;
            }
            try {
              publication();
              settle(true);
            } catch (error) {
              settled = true;
              reject(error);
            }
          });
        } catch (error) {
          pending.current = undefined;
          settled = true;
          reject(error);
          return;
        }

        if (!completedSynchronously && pending.current?.token === token) {
          pending.current.cancel = cancel;
        }
      });
    },
    [cancelPending, deferUntilIdle, entityKey, routeKey]
  );

  return React.useMemo(
    () => ({ beginRequest, publish }),
    [beginRequest, publish]
  );
}
