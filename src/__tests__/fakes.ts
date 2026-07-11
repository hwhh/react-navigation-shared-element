import type { SharedElementRoute } from "../types";

/**
 * A stable, identity-comparable stand-in for the animated value a real
 * SharedElementSceneData derives from its card-progress context. The renderer
 * only ever passes it through, so any object works — we just want the same
 * object back on repeated getAnimValue() calls so tests can assert identity.
 */
export type FakeAnimValue = { closing: boolean; scene: string };

export interface FakeSceneOptions {
  key: string;
  name: string;
  navigatorId?: string;
  nestingDepth?: number;
  /**
   * Optional sharedElements(route, otherRoute, showing) config function. Most
   * tests inspect the renderer's resolved scene/prevScene directly and don't
   * need this; supply it only when exercising the shared-element resolution.
   */
  sharedElements?: (route: any, otherRoute: any, showing: boolean) => any;
}

/**
 * Lightweight duck-typed fake of SharedElementSceneData. Implements exactly the
 * surface SharedElementRendererData touches: route/name/navigatorId/nestingDepth,
 * getSharedElements/getAnimValue/getAncestor/getNode and addUpdateListener. No
 * native module, no React, no react-native-shared-element required.
 */
export class FakeSceneData {
  public readonly route: SharedElementRoute;
  public readonly name: string;
  public readonly navigatorId: string;
  public readonly nestingDepth: number;
  public readonly listeners = new Set<() => void>();

  private readonly sharedElementsFn?: FakeSceneOptions["sharedElements"];
  private readonly animValues: Record<string, FakeAnimValue> = {};

  constructor(opts: FakeSceneOptions) {
    this.route = { key: opts.key, name: opts.name, params: {} };
    this.name = opts.name;
    this.navigatorId = opts.navigatorId ?? "stack";
    this.nestingDepth = opts.nestingDepth ?? 0;
    this.sharedElementsFn = opts.sharedElements;
  }

  getSharedElements() {
    return this.sharedElementsFn;
  }

  // Returns a STABLE object per `closing` so tests can assert identity, e.g.
  // expect(rendererPrivate.routeAnimValue).toBe(detail.getAnimValue(false)).
  getAnimValue(closing: boolean): FakeAnimValue {
    const k = String(closing);
    if (!this.animValues[k]) {
      this.animValues[k] = { closing, scene: this.name };
    }
    return this.animValues[k];
  }

  getAncestor(): undefined {
    return undefined;
  }

  getNode(_id: string): undefined {
    return undefined;
  }

  addUpdateListener(handler: () => void): () => void {
    this.listeners.add(handler);
    return () => this.listeners.delete(handler);
  }
}

/**
 * Private-state accessor. The reworked route state machine keeps its result on
 * private fields (route/prevRoute/scene/prevScene/routeAnimValue/…); tests read
 * them through this narrow cast rather than depending on rendering output.
 */
export interface RendererInternals {
  route: SharedElementRoute | null;
  prevRoute: SharedElementRoute | null;
  focusedRoute: SharedElementRoute | null;
  prevFocusedRoute: SharedElementRoute | null;
  routeAnimValue: any;
  scene: FakeSceneData | null;
  prevScene: FakeSceneData | null;
  sceneAnimValue: any;
  isTransitionStarted: boolean;
  isTransitionClosing: boolean;
  transitionNavigatorId: string;
  transitionNestingDepth: number;
  scenes: { scene: FakeSceneData; subscription: (() => void) | null }[];
}

export function peek(renderer: unknown): RendererInternals {
  return renderer as unknown as RendererInternals;
}
