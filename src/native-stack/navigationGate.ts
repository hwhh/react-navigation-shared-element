export type NavigationClaim = Readonly<{
  dispatch: "action" | "fallback";
  callback: () => void;
}>;

/** Claims exactly one app-owned navigation callback for a transition session. */
export class NavigationGate {
  private dispatched = false;

  constructor(
    private readonly action: () => void,
    private readonly fallback: (() => void) | null
  ) {}

  claim(preferFallback: boolean): NavigationClaim | null {
    if (this.dispatched) return null;
    this.dispatched = true;
    return preferFallback && this.fallback
      ? { dispatch: "fallback", callback: this.fallback }
      : { dispatch: "action", callback: this.action };
  }
}
