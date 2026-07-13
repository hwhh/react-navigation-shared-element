export type CancelDeferredCallback = () => void;

type DeferredCallback = {
  callback: () => void;
  cancelled: boolean;
};

/**
 * Small ownership queue for work that must not publish while native endpoints
 * are captured, animated, or restored. It is independent of React render timing:
 * callers decide from the coordinator's synchronous lock whether work is safe
 * now, and a committed idle render flushes the deferred callbacks.
 */
export class IdleCallbackQueue {
  private readonly callbacks = new Set<DeferredCallback>();

  schedule(
    callback: () => void,
    runImmediately: boolean
  ): CancelDeferredCallback {
    if (runImmediately) {
      callback();
      return () => undefined;
    }
    const deferred: DeferredCallback = { callback, cancelled: false };
    this.callbacks.add(deferred);
    return () => {
      deferred.cancelled = true;
      this.callbacks.delete(deferred);
    };
  }

  flush() {
    const callbacks = [...this.callbacks];
    this.callbacks.clear();
    let firstError: unknown;
    let hasError = false;
    for (const { callback, cancelled } of callbacks) {
      if (cancelled) continue;
      try {
        callback();
      } catch (error) {
        if (!hasError) firstError = error;
        hasError = true;
      }
    }
    if (hasError) throw firstError;
  }

  clear() {
    this.callbacks.clear();
  }
}
