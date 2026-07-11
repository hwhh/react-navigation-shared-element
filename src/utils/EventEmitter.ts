type Listener = (routeKey: string) => void;

/** Minimal focus emitter with idempotent subscription cleanup. */
export class EventEmitter {
  private readonly listeners = new Map<string, Set<Listener>>();

  emit(name: string, routeKey: string): void {
    const listeners = this.listeners.get(name);
    if (!listeners) return;
    for (const listener of [...listeners]) listener(routeKey);
  }

  addListener(name: string, listener: Listener): () => void {
    let listeners = this.listeners.get(name);
    if (!listeners) {
      listeners = new Set();
      this.listeners.set(name, listeners);
    }
    listeners.add(listener);

    let subscribed = true;
    return () => {
      if (!subscribed) return;
      subscribed = false;
      const current = this.listeners.get(name);
      current?.delete(listener);
      if (current?.size === 0) this.listeners.delete(name);
    };
  }
}
