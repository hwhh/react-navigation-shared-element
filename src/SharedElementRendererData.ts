import { SharedElementCompatRouteProxy } from "./SharedElementCompatRouteProxy";
import SharedElementSceneData, {
  SharedElementSceneEventType,
} from "./SharedElementSceneData";
import {
  SharedElementEventSubscription,
  SharedElementsStrictConfig,
  SharedElementAnimatedValue,
  SharedElementTransitionProps,
  SharedElementRoute,
} from "./types";
import { normalizeSharedElementsConfig } from "./utils";

export type SharedElementRendererUpdateHandler = () => any;

export interface ISharedElementRendererData {
  startTransition(
    closing: boolean,
    navigatorId: string,
    nestingDepth: number
  ): void;
  endTransition(
    closing: boolean,
    navigatorId: string,
    nestingDepth: number
  ): void;
  updateSceneState(
    scene: SharedElementSceneData,
    eventType: SharedElementSceneEventType
  ): void;
  // Optional so implementations that don't manage a scene table (and the
  // v4 renderer path) remain valid. The concrete renderer implements it and
  // callers invoke it defensively.
  removeScene?(scene: SharedElementSceneData): void;
  readonly nestingDepth: number;
  addDebugRef(): number;
  releaseDebugRef(): number;
}

function getSharedElements(
  scene: SharedElementSceneData,
  otherScene: SharedElementSceneData,
  showing: boolean
): SharedElementsStrictConfig | null {
  const sharedElements = scene.getSharedElements();
  if (!sharedElements) return null;
  return normalizeSharedElementsConfig(
    sharedElements(
      new SharedElementCompatRouteProxy(scene.route),
      new SharedElementCompatRouteProxy(otherScene.route),
      showing
    )
  );
}

const NO_SHARED_ELEMENTS: any[] = [];

type SceneRoute = {
  scene: SharedElementSceneData;
  subscription: SharedElementEventSubscription | null;
};

/**
 * TODO
 * - [ ] Not all lifecycle events not emitted by stack when using gestures (close modal)
 */

export default class SharedElementRendererData
  implements ISharedElementRendererData
{
  private scenes: SceneRoute[] = [];
  private updateSubscribers = new Set<SharedElementRendererUpdateHandler>();
  private sharedElements: SharedElementsStrictConfig | null = null;
  private isShowing: boolean = true;

  private route: SharedElementRoute | null = null;
  private prevRoute: SharedElementRoute | null = null;
  private routeAnimValue: SharedElementAnimatedValue;

  // React Navigation 7/8 fires focus/didFocus for the incoming screen BEFORE
  // transitionStart (v6 fired them after). We track the focused route and the
  // one focused just before it so startTransition can recover the outgoing
  // (prev) route even though `this.route` has already advanced.
  private focusedRoute: SharedElementRoute | null = null;
  private prevFocusedRoute: SharedElementRoute | null = null;

  private scene: SharedElementSceneData | null = null;
  private prevScene: SharedElementSceneData | null = null;
  private sceneAnimValue: SharedElementAnimatedValue;

  private isTransitionStarted: boolean = false;
  private isTransitionClosing: boolean = false;
  private transitionNavigatorId: string = "";
  private transitionNestingDepth: number = -1;

  public debugRefCount: number = 0;

  startTransition(closing: boolean, navigatorId: string, nestingDepth: number) {
    if (this.debug)
      console.debug(
        `[${navigatorId}]startTransition, closing: ${closing}, nestingDepth: ${nestingDepth}`
      );

    // When navigators are nested, startTransition may fire for several of them.
    // Ignore anything STRICTLY deeper than the transition we're already tracking
    // (the most shallow navigator owns the transition). A start at the SAME
    // depth is an INTERRUPT on the same-level navigator (e.g. a pop that begins
    // while a push is still flying) — fall through and SUPERSEDE the in-flight
    // transition, reconfiguring route/prevRoute from the latest focus below.
    if (this.isTransitionStarted && nestingDepth > this.transitionNestingDepth) {
      return;
    }

    this.isTransitionStarted = true;
    this.isTransitionClosing = closing;
    this.transitionNavigatorId = navigatorId;
    this.transitionNestingDepth = nestingDepth;

    // React Navigation 7/8 fires the focus lifecycle around transitionStart in
    // OPPOSITE orders for push vs pop, so we handle them separately:
    //
    //  PUSH (closing=false): focus/didFocus for the incoming screen already ran,
    //    so `focusedRoute` is the incoming route and `prevFocusedRoute` is the
    //    outgoing one. Configure the whole transition here.
    //
    //  POP (closing=true): transitionStart fires BEFORE the revealed screen
    //    re-focuses. So the currently `focusedRoute` is the CLOSING (source)
    //    screen, and the target (destination) route isn't known yet — it arrives
    //    via the upcoming willFocusScene, which sets `this.route` and re-runs
    //    updateSharedElements. We seed prevRoute + the (inverted) anim value from
    //    the closing scene now; `route` stays null until willFocus lands.
    //    (Reading prevFocusedRoute here — as a push does — would be stale/null on
    //    a pop and the reverse flight would never run.)
    // A "clean pop" is a pop whose destination has NOT re-focused yet — the
    // closing (top) screen is still the focused one, so `focusedRoute === route`.
    // (On a push, or a pop that INTERRUPTS an in-flight push, focus has already
    // moved to the destination, so this is false and we take the push branch.)
    const cleanPop = closing && this.focusedRoute === this.route;
    if (cleanPop) {
      // Destination focuses AFTER this (see didFocusScene): seed prevRoute + the
      // inverted anim value from the closing scene now, leave `route` for the
      // upcoming didFocus to land and run the flight.
      this.prevRoute = this.focusedRoute;
      this.route = null;
      const closingScene = this.getScene(this.prevRoute);
      this.routeAnimValue = closingScene ? closingScene.getAnimValue(true) : null;
    } else {
      // Push, or a pop that interrupts an in-flight push: focus already moved, so
      // the incoming route is `focusedRoute` and the outgoing is `prevFocusedRoute`.
      this.route = this.focusedRoute;
      this.prevRoute = this.prevFocusedRoute;
      const animScene = closing
        ? this.getScene(this.prevRoute)
        : this.getScene(this.route);
      this.routeAnimValue = animScene ? animScene.getAnimValue(closing) : null;
    }

    this.updateSceneListeners();
    this.updateSharedElements();
  }

  endTransition(closing: boolean, navigatorId: string, nestingDepth: number) {
    if (this.debug)
      console.debug(
        `[${navigatorId}]endTransition, closing: ${closing}, nestingDepth: ${nestingDepth}`
      );

    // Only settle the transition we actually started. If a same-navigator
    // transition superseded this one (see startTransition), the superseded
    // transition's late transitionEnd reports the OTHER `closing` value — e.g.
    // the interrupted push's end (closing:false) arriving after a pop
    // (closing:true) took over. Matching on `closing` keeps end#1 from tearing
    // down the in-flight superseding transition; its real end settles it later.
    if (
      !this.isTransitionStarted ||
      this.transitionNavigatorId !== navigatorId ||
      this.isTransitionClosing !== closing
    ) {
      return;
    }

    this.isTransitionStarted = false;

    // Settle: the flight is over, keep only the now-focused route.
    this.prevRoute = null;
    this.prevFocusedRoute = null;
    this.routeAnimValue = null;
    this.route = this.focusedRoute;
    this.updateSceneListeners();
    this.updateSharedElements();
  }

  updateSceneState(
    scene: SharedElementSceneData,
    eventType: SharedElementSceneEventType
  ): void {
    switch (eventType) {
      case "willFocus":
        return this.willFocusScene(scene);
      case "didFocus":
        return this.didFocusScene(scene);
      /*case "willBlur":
        return this.willBlurScene(scene);*/
    }
  }

  addDebugRef(): number {
    return ++this.debugRefCount;
  }

  releaseDebugRef(): number {
    return --this.debugRefCount;
  }

  get debug() {
    return this.debugRefCount > 0;
  }

  willFocusScene(scene: SharedElementSceneData): void {
    if (this.debug)
      console.debug(
        `[${scene.navigatorId}]willFocus, scene: "${scene.name}", depth: ${scene.nestingDepth}, closing: ${this.isTransitionClosing}`
      );
    this.registerScene(scene);

    // Wait for a transition start, before starting any animations
    if (!this.isTransitionStarted) return;

    // Use the animation value from the navigator that
    // started the transition
    if (this.prevRoute) {
      const routeScene = this.isTransitionClosing
        ? this.getScene(this.prevRoute)
        : scene;
      if (routeScene?.navigatorId === this.transitionNavigatorId) {
        this.routeAnimValue = routeScene?.getAnimValue(
          this.isTransitionClosing
        );
      }
    }

    // In case of nested navigators, multiple scenes will become
    // activated. Make sure to use the scene that is nested most deeply,
    // as this will be the one visible to the user
    if (!this.route) {
      this.route = scene.route;
    } else {
      const routeScene = this.getScene(this.route);
      if (routeScene && routeScene.nestingDepth <= scene.nestingDepth) {
        this.route = scene.route;
      }
    }

    // Update transition
    if (this.prevRoute && this.route && this.routeAnimValue) {
      this.updateSceneListeners();
      this.updateSharedElements();
    }
  }

  didFocusScene(scene: SharedElementSceneData): void {
    if (this.debug)
      console.debug(
        `[${scene.navigatorId}]didFocus, scene: "${scene.name}", depth: ${scene.nestingDepth}`
      );

    // Track the focus change so startTransition (which fires AFTER focus on a
    // push) can recover the outgoing route.
    if (!this.focusedRoute || this.focusedRoute.key !== scene.route.key) {
      this.prevFocusedRoute = this.focusedRoute;
      this.focusedRoute = scene.route;
    }
    this.registerScene(scene);

    if (!this.isTransitionStarted) {
      // Idle: keep `route` on the settled screen.
      this.route = scene.route;
    } else if (this.isTransitionClosing && !this.route) {
      // POP: the revealed (destination) screen re-focuses AFTER startTransition,
      // which seeded prevRoute + the inverted anim value from the closing scene
      // but left `route` null. This didFocus is the destination landing — set it
      // and run the transition so the element flies back. (Without this, a pop
      // never completes because willFocusScene ran before the transition started
      // and returned early.)
      this.route = scene.route;
      this.updateSceneListeners();
      this.updateSharedElements();
    }
  }

  /*willBlurScene(scene: SharedElementSceneData): void {
    if (this.debug)
      console.debug(
        `[${scene.navigatorId}]willBlur, scene: "${scene.name}", depth: ${scene.nestingDepth}`
      );

    // Wait for a transition start, before starting any animations
    if (!this.isTransitionStarted) return;

    // Use the animation value from the navigator that
    // started the transition
    if (
      this.isTransitionClosing &&
      scene.navigatorId === this.transitionNavigatorId &&
      !this.routeAnimValue
    ) {
      this.routeAnimValue = scene.getAnimValue(this.isTransitionClosing);
    }

    // Update transition
    if (this.prevRoute && this.route && this.routeAnimValue) {
      this.updateSceneListeners();
      this.updateSharedElements();
    }
  }*/

  private registerScene(scene: SharedElementSceneData) {
    // Dedup by route.key. `scene` is the SAME persistent sceneData instance for
    // the lifetime of a SharedElementSceneView, and willFocus/didFocus both call
    // this on every visit. Without this guard the same scene was pushed ~2x per
    // focus, fanning out duplicate update subscriptions and growing the array
    // until the blind FIFO cap could evict a still-active scene. If it's already
    // registered there is nothing to update — subscriptions are (re)attached by
    // updateSceneListeners as route/prevRoute change.
    if (this.scenes.some((sc) => sc.scene.route.key === scene.route.key)) {
      return;
    }
    this.scenes.push({
      scene,
      subscription: null,
    });
    if (this.scenes.length > 10) {
      const { subscription } = this.scenes[0];
      this.scenes.splice(0, 1);
      subscription?.();
    }
    this.updateSceneListeners();
  }

  // Explicitly drop a scene when its SharedElementSceneView unmounts, so popped
  // screens are unsubscribed and removed immediately instead of lingering in the
  // scene table until FIFO eviction.
  removeScene(scene: SharedElementSceneData) {
    const index = this.scenes.findIndex(
      (sc) => sc.scene.route.key === scene.route.key
    );
    if (index < 0) return;
    const { subscription } = this.scenes[index];
    this.scenes.splice(index, 1);
    subscription?.();
  }

  private updateSceneListeners() {
    this.scenes.forEach((sceneRoute) => {
      const { scene, subscription } = sceneRoute;
      const isActive =
        (this.route && this.route.key === scene.route.key) ||
        (this.prevRoute && this.prevRoute.key === scene.route.key);
      if (isActive && !subscription) {
        sceneRoute.subscription = scene.addUpdateListener(() => {
          // TODO: optimize?
          this.emitUpdateEvent();
        });
      } else if (!isActive && subscription) {
        sceneRoute.subscription = null;
        subscription();
      }
    });
  }

  private getScene(
    route: SharedElementRoute | null
  ): SharedElementSceneData | null {
    const sceneRoute = route
      ? this.scenes.find((sc) => sc.scene.route.key === route.key)
      : undefined;
    return sceneRoute ? sceneRoute.scene : null;
  }

  private updateSharedElements() {
    const { route, prevRoute, routeAnimValue } = this;
    const scene = this.getScene(route);
    const prevScene = this.getScene(prevRoute);
    const sceneAnimValue = routeAnimValue;

    // Update current scene & previous scene
    if (
      scene === this.scene &&
      prevScene === this.prevScene &&
      sceneAnimValue === this.sceneAnimValue
    )
      return;
    this.scene = scene;
    this.prevScene = prevScene;
    this.sceneAnimValue = sceneAnimValue;

    // Update shared elements
    let sharedElements: SharedElementsStrictConfig | null = null;
    let isShowing = true;
    if (sceneAnimValue && scene && prevScene && route && prevRoute) {
      sharedElements = getSharedElements(scene, prevScene, true);
      if (!sharedElements) {
        isShowing = false;
        sharedElements = getSharedElements(prevScene, scene, false);
      }
    }
    if (this.sharedElements !== sharedElements) {
      if (this.debug) {
        if (sharedElements) {
          console.debug(
            `Transition start: "${prevScene?.name}" -> "${
              scene?.name
            }", elements: ${JSON.stringify(sharedElements, undefined, 2)}`
          );
        } else {
          console.debug(`Transition end: "${scene?.name}"`);
        }
      }
      this.sharedElements = sharedElements;
      this.isShowing = isShowing;
      /*console.log(
        'updateSharedElements: ',
        sharedElements,
        ' ,isShowing: ',
        isShowing,
        ', animValue: ',
        animValue
      );*/
      this.emitUpdateEvent();
    }
  }

  addUpdateListener(
    handler: SharedElementRendererUpdateHandler
  ): SharedElementEventSubscription {
    this.updateSubscribers.add(handler);
    return () => this.updateSubscribers.delete(handler);
  }

  private emitUpdateEvent(): void {
    this.updateSubscribers.forEach((handler) => handler());
  }

  getTransitions(): SharedElementTransitionProps[] {
    const { sharedElements, prevScene, scene, isShowing, sceneAnimValue } =
      this;

    if (!sharedElements || !scene || !prevScene) return NO_SHARED_ELEMENTS;
    return sharedElements.map(({ id, otherId, ...other }) => {
      const startId = isShowing ? otherId || id : id;
      const endId = isShowing ? id : otherId || id;
      return {
        key: scene.route.key,
        position: sceneAnimValue,
        start: {
          ancestor: (prevScene ? prevScene.getAncestor() : undefined) || null,
          node: (prevScene ? prevScene.getNode(startId) : undefined) || null,
        },
        end: {
          ancestor: (scene ? scene.getAncestor() : undefined) || null,
          node: (scene ? scene.getNode(endId) : undefined) || null,
        },
        ...other,
      };
    });
  }

  get nestingDepth(): number {
    return 0;
  }
}
