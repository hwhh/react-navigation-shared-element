import SharedElementRendererData from "../SharedElementRendererData";
import type { ISharedElementRendererData } from "../SharedElementRendererData";
import { FakeSceneData, peek } from "./fakes";

/**
 * Unit tests for the reworked route state machine in SharedElementRendererData.
 *
 * Context: React Navigation v7/v8 reordered the stack lifecycle so that
 * focus/didFocus for the INCOMING screen now fire BEFORE transitionStart (v6
 * fired them after). The renderer was reworked to track focusedRoute /
 * prevFocusedRoute during focus and recover the outgoing route from them inside
 * startTransition. These tests drive that lifecycle in the v7/v8 order and assert
 * the machine resolves the correct (prevScene -> scene) pair and a live
 * routeAnimValue — the core fix without which nothing flew.
 *
 * The renderer is duck-typed against FakeSceneData (no native module needed); we
 * read its resolved state off private fields via peek().
 */

// updateSceneState only understands "willFocus" / "didFocus". A single stack
// focus fires both, in that order, on the same persistent sceneData instance.
function focus(
  rd: ISharedElementRendererData,
  scene: FakeSceneData,
  phase: "willFocus" | "didFocus"
) {
  rd.updateSceneState(scene as any, phase);
}

function focusScene(rd: ISharedElementRendererData, scene: FakeSceneData) {
  focus(rd, scene, "willFocus");
  focus(rd, scene, "didFocus");
}

function makeScenes() {
  const list = new FakeSceneData({ key: "list", name: "List" });
  const detail = new FakeSceneData({ key: "detail", name: "Detail" });
  return { list, detail };
}

// Drives a completed List->Detail push and leaves Detail focused & settled.
function pushToDetail(
  rd: ISharedElementRendererData,
  list: FakeSceneData,
  detail: FakeSceneData
) {
  focusScene(rd, list);
  // v7/v8 ordering: incoming screen focuses BEFORE the transition starts.
  focusScene(rd, detail);
  rd.startTransition(false, "stack", 0);
  rd.endTransition(false, "stack", 0);
}

describe("SharedElementRendererData route state machine", () => {
  test("(a) v7/v8-ordered push resolves prevScene=List, scene=Detail with a live routeAnimValue", () => {
    const rd = new SharedElementRendererData();
    const { list, detail } = makeScenes();

    // List is on-screen and focused.
    focusScene(rd, list);

    // Push Detail. Under v7/v8 the focus events fire BEFORE startTransition.
    focusScene(rd, detail);

    // Sanity: focus tracking captured the reorder — incoming=Detail, outgoing=List.
    expect(peek(rd).focusedRoute).toBe(detail.route);
    expect(peek(rd).prevFocusedRoute).toBe(list.route);

    rd.startTransition(false, "stack", 0);

    const p = peek(rd);
    // The core fix: the outgoing scene is recovered from prevFocusedRoute.
    expect(p.prevScene).toBe(list);
    expect(p.scene).toBe(detail);
    // A non-null anim value is the crux — pre-fix this was null and nothing flew.
    expect(p.routeAnimValue).not.toBeNull();
    expect(p.routeAnimValue).toBeDefined();
    // Push is driven by the INCOMING (Detail) card progress, un-inverted.
    expect(p.routeAnimValue).toBe(detail.getAnimValue(false));
    expect(p.routeAnimValue.closing).toBe(false);
  });

  test("(b) a pop reverses it: scene=List, prevScene=Detail, inverted anim value", () => {
    const rd = new SharedElementRendererData();
    const { list, detail } = makeScenes();
    pushToDetail(rd, list, detail);

    // Real RN 7/8 CLEAN-POP event order (verified on-device): willFocus(dest) →
    // startTransition(closing) → didFocus(dest). transitionStart fires BEFORE the
    // revealed screen lands its didFocus, so the transition is completed by that
    // didFocus, not by startTransition.
    focus(rd, list, "willFocus"); // registers List; transition not started yet
    rd.startTransition(true, "stack", 0); // seeds prevRoute=Detail + inverted value; route still null
    expect(peek(rd).prevRoute).toBe(detail.route);
    expect(peek(rd).route).toBeNull();

    focus(rd, list, "didFocus"); // destination lands → runs the reverse flight
    const p = peek(rd);
    // Reversed relative to the push.
    expect(p.route).toBe(list.route);
    expect(p.prevRoute).toBe(detail.route);
    expect(p.scene).toBe(list);
    expect(p.prevScene).toBe(detail);
    // A pop is driven by the OUTGOING (Detail) scene's INVERTED progress.
    expect(p.routeAnimValue).toBe(detail.getAnimValue(true));
    expect(p.routeAnimValue.closing).toBe(true);
  });

  test("(c) endTransition settles: prevRoute/prevScene/animValue cleared, route stays on the focused screen", () => {
    const rd = new SharedElementRendererData();
    const { list, detail } = makeScenes();

    focusScene(rd, list);
    focusScene(rd, detail);
    rd.startTransition(false, "stack", 0);

    // In-flight: prev side populated.
    expect(peek(rd).prevRoute).not.toBeNull();
    expect(peek(rd).prevScene).toBe(list);
    expect(peek(rd).isTransitionStarted).toBe(true);

    rd.endTransition(false, "stack", 0);

    const p = peek(rd);
    expect(p.isTransitionStarted).toBe(false);
    expect(p.prevRoute).toBeNull();
    expect(p.prevFocusedRoute).toBeNull();
    expect(p.routeAnimValue).toBeNull();
    expect(p.prevScene).toBeNull();
    // Route settles on the now-focused screen (Detail).
    expect(p.route).toBe(detail.route);
    expect(p.scene).toBe(detail);
  });

  test("(c') endTransition ignores a mismatched-closing end (superseded transition's late end)", () => {
    const rd = new SharedElementRendererData();
    const { list, detail } = makeScenes();

    focusScene(rd, list);
    focusScene(rd, detail);
    rd.startTransition(false, "stack", 0); // push in flight (closing:false)

    // The interrupted push's stray end reports closing:false, but suppose a pop
    // (closing:true) is now the tracked transition. Simulate the current tracked
    // transition being a close, then feed the OTHER closing value.
    rd.startTransition(true, "stack", 0); // supersede -> now closing:true
    rd.endTransition(false, "stack", 0); // stale end from the old push

    // Stale end must NOT tear down the in-flight close.
    const p = peek(rd);
    expect(p.isTransitionStarted).toBe(true);
    expect(p.isTransitionClosing).toBe(true);
    expect(p.prevRoute).not.toBeNull();
  });

  test("(d) a remounted scene replaces its route key and stale cleanup is ignored", () => {
    const rd = new SharedElementRendererData();
    const { list, detail } = makeScenes();

    // willFocus + didFocus both call registerScene for the same instance.
    focusScene(rd, list);
    expect(peek(rd).scenes).toHaveLength(1);

    focusScene(rd, detail);
    expect(peek(rd).scenes).toHaveLength(2);

    // A DIFFERENT sceneData instance sharing List's route.key replaces the old
    // owner without duplicating the record.
    const listRemount = new FakeSceneData({ key: "list", name: "List" });
    focus(rd, listRemount, "willFocus");
    focus(rd, listRemount, "didFocus");
    expect(peek(rd).scenes).toHaveLength(2);
    expect(
      peek(rd).scenes.find((record) => record.scene.route.key === "list")?.scene
    ).toBe(listRemount);

    // The old component may unmount after the replacement has registered. Its
    // cleanup must not delete the new owner.
    rd.removeScene!(list as any);
    expect(peek(rd).scenes.map((record) => record.scene.route.key)).toEqual([
      "list",
      "detail",
    ]);

    rd.removeScene!(listRemount as any);
    const keys = peek(rd).scenes.map((s) => s.scene.route.key);
    expect(keys).toEqual(["detail"]);
    expect(keys).not.toContain("list");
  });

  test("(e) startTransition supersede: deeper start ignored, equal-depth start reconfigures from latest focus", () => {
    const rd = new SharedElementRendererData();
    const { list, detail } = makeScenes();

    // Push List->Detail in flight.
    focusScene(rd, list);
    focusScene(rd, detail);
    rd.startTransition(false, "stack", 0);

    // A STRICTLY deeper navigator's start is ignored (shallow navigator owns it).
    rd.startTransition(false, "nestedDeeper", 1);
    let p = peek(rd);
    expect(p.transitionNestingDepth).toBe(0);
    expect(p.transitionNavigatorId).toBe("stack");
    expect(p.isTransitionClosing).toBe(false);
    expect(p.route).toBe(detail.route);
    expect(p.prevRoute).toBe(list.route);

    // User pops back to List mid-flight: List re-focuses (focusedRoute=List,
    // prevFocusedRoute=Detail) while the push is still marked started.
    focus(rd, list, "didFocus");
    expect(peek(rd).focusedRoute).toBe(list.route);
    expect(peek(rd).prevFocusedRoute).toBe(detail.route);

    // An EQUAL-depth start is an interrupt: it supersedes and reconfigures
    // route/prevRoute from the latest focus rather than being ignored.
    rd.startTransition(true, "stack", 0);
    p = peek(rd);
    expect(p.isTransitionClosing).toBe(true);
    expect(p.transitionNestingDepth).toBe(0);
    expect(p.route).toBe(list.route);
    expect(p.prevRoute).toBe(detail.route);
    expect(p.scene).toBe(list);
    expect(p.prevScene).toBe(detail);
    expect(p.routeAnimValue).toBe(detail.getAnimValue(true));
  });
});
