# Native-stack shared-element coordinator

`@hwhh/react-navigation-shared-element/native-stack` coordinates the Fabric shared-element primitive around navigation
actions owned by your app. It does not wrap `@react-navigation/native-stack`, read navigator internals, or use React
Native `Animated`.

The division of responsibility is deliberate:

- `@hwhh/react-native-shared-element` captures, measures, renders, hides, and restores exact native nodes.
- Reanimated 4 supplies one UI-thread `SharedValue<number>` for every element in a session.
- This package owns the deterministic capture/readiness/restoration protocol.
- A one-sided native-hierarchy backdrop fades the source residual scene out
  over the live destination. `Scene` supplies the route-opacity fallback only
  when that root capture is unavailable.
- The active clone surface is an absolute provider sibling on both platforms. It stays in the same mounted Fabric
  surface as its lifecycle event target, above the app-owned navigator.
- Your app owns the navigator and supplies the open or close action.

## Requirements

- React Native 0.86 with Fabric enabled.
- `@hwhh/react-native-shared-element 0.9.0-rc0-fabric.9` with the exact endpoint lifecycle protocol, hierarchy backdrop capture, and `./reanimated` entry point.
- `react-native-gesture-handler >=2.28` for the package-owned drag-to-dismiss gesture.
- `react-native-reanimated >=4.5 <5` and `react-native-worklets >=0.10.1 <1`.
- A native-stack route whose competing navigator animation and interactive gesture are disabled while this coordinator
  owns the transition. Coordinated destinations remain ordinary `presentation: "card"` screens; the provider's
  root-surface compositor owns continuity above native-stack.

This entry point does not import `@react-navigation/stack` or its gesture/safe-area peers. Those optional package peers
belong only to the root and `./js-stack` legacy adapter.

```tsx
<Stack.Navigator
  screenOptions={{
    animation: "none",
    gestureEnabled: false,
    presentation: "card",
  }}
>
  <Stack.Screen name="Expenses" component={ExpenseList} />
  <Stack.Screen
    name="Expense"
    component={ExpenseDetail}
    options={{ presentation: "card" }}
  />
</Stack.Navigator>
```

Each screen should keep its real background on `Scene` (or one of its
descendants). The provider captures the committed mounted native hierarchy
once, after its shared source leases are active, and that single source
residual is the backdrop's whole life: during the open flight it fades out
above the live destination scene (which carries pixel-identical content with
the same shared-element holes, so the reveal is exact), and a retained close
fades the same raster back in. There is no second whole-window capture at
destination readiness. The live route scenes stay opaque and the root endpoint
is never concealed. The coordinated options helper makes only native-stack's
outer card transparent; no app-authored transparent-route contract is
required. Fabric roots use a bounded UIKit hierarchy raster on iOS and a
forced full-view capture on Android; neither path recursively walks the React
tree.

Completed return capsules remain mounted at progress `1`. When a close starts,
the provider supplies a direction-independent UI-thread derived value
(`1 - progress`) from its first render, avoiding a transient endpoint reset
while JavaScript changes session direction. After native restoration, the
completed session remains locked until the UI thread parks active progress at
`0` and acknowledges that idle baseline. A later overlay can therefore consume
the clock directly without a begin-time reset, and a prearmed dismiss activation
cannot be overwritten by cleanup from the preceding session.

Interactive native-stack swipe progress is not exposed to this coordinator. Use `useSharedTransitionDismiss` for the
package-owned downward card gesture, or an app-owned close control. Leave the native-stack gesture enabled only on
routes where a normal native transition is acceptable.

## Setup

Mount one provider above the navigation container. Each mounted screen gets one scene id, and each endpoint gets an id
that is unique inside that scene.

```tsx
import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import {
  Provider,
  Scene,
  SharedElement,
  useSharedTransition,
} from "@hwhh/react-navigation-shared-element/native-stack";

const Stack = createNativeStackNavigator();

export function App() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <Provider motion="spring">
        <NavigationContainer>
          <Stack.Navigator
            screenOptions={{
              animation: "none",
              gestureEnabled: false,
              presentation: "card",
            }}
          >
            <Stack.Screen name="Expenses" component={ExpenseList} />
            <Stack.Screen
              name="Expense"
              component={ExpenseDetail}
              options={{ presentation: "card" }}
            />
          </Stack.Navigator>
        </NavigationContainer>
      </Provider>
    </GestureHandlerRootView>
  );
}
```

`GestureHandlerRootView` must be the outer wrapper so the provider-owned dismiss
detector and the app-owned navigator share the same Gesture Handler root.

Use a predictable destination scene id. If the same logical destination can be pushed more than once, generate a unique
scene id before `begin` and pass it in the navigation params; scene ids must be unique among mounted screens.

```tsx
const LIST_SCENE = "expenses";

function ExpenseList({ navigation }) {
  const { begin, isRunning } = useSharedTransition();

  const open = (expense) => {
    const detailScene = `expense:${expense.id}`;
    begin({
      direction: "open",
      fromRoute: LIST_SCENE,
      toRoute: detailScene,
      elements: [
        `expense.${expense.id}.icon`,
        {
          id: `expense.${expense.id}.title`,
          animation: "fade",
          resize: "clip",
        },
      ],
      action: () => navigation.navigate("Expense", { expense, detailScene }),
      fallback: () => navigation.navigate("Expense", { expense, detailScene }),
    });
  };

  return (
    <Scene routeKey={LIST_SCENE}>
      <Pressable disabled={isRunning} onPress={() => open(expense)}>
        <SharedElement id={`expense.${expense.id}.icon`}>
          <ExpenseIcon expense={expense} />
        </SharedElement>
      </Pressable>
    </Scene>
  );
}

function ExpenseDetail({ route, navigation }) {
  const { expense, detailScene } = route.params;
  const { begin } = useSharedTransition();

  const close = () =>
    begin({
      direction: "close",
      fromRoute: detailScene,
      toRoute: LIST_SCENE,
      elements: [
        `expense.${expense.id}.icon`,
        {
          id: `expense.${expense.id}.title`,
          animation: "fade",
          resize: "clip",
        },
      ],
      action: () => navigation.goBack(),
      fallback: () => navigation.goBack(),
    });

  return (
    <Scene routeKey={detailScene}>
      <SharedElement id={`expense.${expense.id}.icon`}>
        <ExpenseIcon expense={expense} />
      </SharedElement>
      <Button title="Done" onPress={close} />
    </Scene>
  );
}
```

## Native-stack integration helpers

Ordinary routes should retain native-stack's standard animation, presentation, header, and gesture. Apply the
coordinated options only while a route has a shared-transition descriptor:

```tsx
import {
  coordinatedSharedTransitionNativeStackOptions,
  sharedTransitionNativeStackOptions,
} from "@hwhh/react-navigation-shared-element/native-stack";

<Stack.Screen
  name="Expense"
  component={ExpenseDetail}
  options={({ route }) =>
    sharedTransitionNativeStackOptions(route.params.transition != null, {
      animation: "default",
      headerShown: true,
    })
  }
/>;
```

`coordinatedSharedTransitionNativeStackOptions` is the immutable coordinated
preset used by the helper. It disables the competing navigator animation and
gesture, hides the native header, and keeps an ordinary `card` presentation.
The outer native-stack card is transparent so the previous route remains
available beneath the provider compositor. Each scene content tree paints its
own final background; the backdrop's source residual capture owns continuity
during coordinated motion.

### Coordinating every removal path

`useSharedTransitionRemoval` intercepts header buttons, hardware back, `goBack`, `pop`, and multi-pop actions through
React Navigation's removal guard. It replays the exact intercepted action object at most once, so guarded multi-pops
retain React Navigation's private visited-route metadata.

```tsx
const removal = useSharedTransitionRemoval(
  transition && {
    fromRoute: transition.detailScene,
    toRoute: transition.listScene,
    elements: [transition.elementId],
    duration: 520,
  },
  editorRemovalPolicy
);

// If a destructive operation deleted the destination intentionally:
removal.skipNextRemoval();
navigation.goBack();
```

Calling `skipNextRemoval()` is destructive for the hook's current descriptor:
it invalidates that exact retained return capsule and every newer descendant
before arming one uncoordinated removal. A missing or stale descriptor leaves
other retained capsules unchanged.

A removal policy receives `{ action, proceed, cancel }` and returns `"continue"` or `"handled"`. Returning
`"handled"` transfers ownership to the policy until it calls `proceed` or `cancel`; repeated removal attempts are
ignored during that ownership window. If the coordinator is busy, the hook retries once at committed idle and then
falls back to the original removal without recursive scheduling.

Automatic opening sessions can expose one safe control above the provider's
input shield. This is intended for an idempotent close affordance, not general
interaction with a destination whose capture is still settling:

```tsx
function DismissButton() {
  const { cancelOpen } = useSharedTransition();
  const goBack = () => navigationRef.goBack();

  return (
    <Pressable
      accessibilityLabel="Close"
      onPress={() => {
        if (!cancelOpen(goBack, goBack)) goBack();
      }}
    />
  );
}

<Provider inputShieldOverlay={<DismissButton />}>
  {/* navigation container */}
</Provider>;
```

The overlay appears only after opening navigation has dispatched. `cancelOpen`
derives the exact reverse descriptor from the active session, cancels its
clock, restores every native endpoint, and invokes the close once. Use this
controller method rather than dispatching from the shield directly: the
destination's React Navigation removal guard may not have published during its
first mounted frame. The coordinator queues that intent itself, then hands the
event to the guard only after restoration. Outside the active abort window
`cancelOpen` returns `false`, so the control can use its ordinary close path.

An exact reverse automatic `begin` request from a fully-published destination
uses the same abort path. Mismatched descriptors and interactive gestures
retain the ordinary busy behavior.

Expandable card screens can use `useSharedTransitionDismiss` in place of the
removal hook. It installs the same removal guard plus a full-screen downward
gesture. Pass a Reanimated `SharedValue<number>` through `scrollOffset` to
activate dismissal only at the scroll view's top edge; `enabled` can exclude
editing or mutation-locked states. Returning to scroll-top automatically
refreshes and parks the retained END capture before the gesture is re-enabled.
Change `refreshKey` whenever detail pixels mutate without replacing a shared
element's Fabric identity.

Setting `enabled: false` disables the pan while keeping idle return-capture
maintenance active for button closes. `useSharedTransitionRemoval` also
maintains the focused route's return capture without installing a dismiss pan.

```tsx
useSharedTransitionDismiss(descriptor, {
  enabled: !editing && !saving,
  scrollOffset,
  refreshKey: expense.updatedAt,
});
```

### Publishing remote state safely

`useSharedTransitionPublicationGate({ routeKey, entityKey })` lets data loaders prevent a result from replacing pixels
while native endpoints are captured, animated, or restored:

```tsx
const gate = useSharedTransitionPublicationGate({
  routeKey: route.key,
  entityKey: expenseId,
});

const generation = gate.beginRequest();
const response = await fetchExpense(expenseId);
const published = await gate.publish(generation, () => setExpense(response));
```

Only the latest generation for the separately compared route and entity keys may publish. Blur, key changes, unmount,
or a newer request cancel queued work and resolve it as `false`. Publication exceptions reject the promise and do not
poison the next request.

## Request contract

`begin(request)` returns `false` when another visible session owns the
coordinator, or when a caller tries to start interactive tracking before its
retained END capture is parked. The exception is an exact reverse automatic
close during a navigated active open; that request cancels the open and is
owned immediately. A busy refusal is a debounce signal: do not dispatch a
second navigation action. Invisible idle prearm is different: it owns and
coalesces the first request, returns `true`, then replays it after native
restoration and queued publications. Every other non-busy request is consumed.

For a consumed request:

- Reduced motion or `duration: 0` dispatches `fallback` immediately when one is supplied, otherwise `action`. No overlay
  is mounted, so apps can keep their ordinary native route options and accessibility behavior.
- Invalid configuration or an unavailable source dispatches `fallback`, or `action` when no fallback was supplied.
- A failure before navigation uses that same fallback rule.
- A failure after navigation only restores visibility; it never dispatches another callback.

The coordinator claims the selected callback before invoking it, so an exception, native invalidation, timeout, or late
lifecycle event cannot double-dispatch navigation. Do not add `if (!begin(...)) action()` logic around this API.

A completed close retains its outgoing `Scene` at zero opacity until that scene unregisters. The close `action` or
`fallback` must therefore remove `fromRoute` (normally with `goBack`, `pop`, or `replace`); this registry boundary keeps
native-stack from exposing a stale outgoing frame while it commits the navigation action.

### Elements

An element can be a string or a config object:

```ts
type SharedTransitionElementConfig = {
  id: string;
  fromId?: string; // defaults to id
  toId?: string; // defaults to id
  animation?: "move" | "fade" | "fade-in" | "fade-out";
  layer?: "surface" | "foreground"; // defaults to foreground
  optionalSource?: boolean; // skip when its source is unmounted at begin
  resize?: "auto" | "stretch" | "clip" | "none";
  align?: SharedElementAlign;
  debug?: boolean;
};
```

`optionalSource` applies only at `begin`: an absent source entry is omitted from
that session. If its source is mounted, the entry joins the exact lifecycle and
its destination remains subject to the normal readiness or close-degradation
rules. If every requested entry is skipped, the coordinator takes the ordinary
navigation fallback without reporting a transition failure.

`fromId` and `toId` support endpoints with different scene-local ids. Transition ids, resolved source ids, and resolved
destination ids must each be unique in one request. Any number of elements can participate; all of them share one clock
and one atomic active/restore state.

Use one `layer: "surface"` entry for the visual owner of a card. It may wrap
the real card, including the title and avatars also registered as foreground
entries. The coordinator first captures and leases every foreground source,
then captures the surface while those nested pixels are hidden. A full-screen
destination endpoint can supply final geometry while the destination scene
supplies body pixels. The clone surface still composes below the
independently captured title, amount, and avatars.

When the destination layout is mounted before its real content is available, keep the host stable and delay only its
registration:

```tsx
<SharedElement id="expense.surface" enabled={expense != null}>
  <ExpenseScreen expense={expense} />
</SharedElement>
```

Changing `enabled` does not remount the child subtree. It prevents the coordinator from treating a skeleton, stale cache
entry, or zero-content placeholder as the final capture target.

## Lifecycle guarantees

The protocol is intentionally strict:

1. Snapshot exact foreground sources and wait for their generation-matched
   `start-ready` leases.
2. Add surface sources without unmounting foreground capture hosts, then wait
   for the surface leases. Nested semantic pixels are therefore absent from
   each surface snapshot.
3. Capture the rendered native scene hierarchy after both source barriers, leaving holes where shared pixels were
   removed and avoiding duplicate translucent/text rasters. The primitive owns a bounded native capture rather than a
   recursive React-level screenshot.
4. Dispatch the opening navigation only after all source barriers.
5. Capture foreground destinations first, then refresh their owning surface
   with those nested pixels concealed.
6. Start motion once every destination lease is ready. The backdrop keeps its
   single one-sided source residual and fades it out over the live destination
   from the same Reanimated shared value that drives every shared element; no
   destination residual is captured.
7. On each successful nested opening, push an inactive return capsule with
   immutable START captures and concrete endpoint identities. Opening MOVE is
   permitted to capture only selected START pixels, so this capsule is not yet
   interactive-ready. At the next committed idle boundary, after queued remote
   publications flush, refresh foreground ENDs at endpoint progress, then
   their owning surface (the one-sided backdrop has nothing to refresh). Park
   the capture only after
   every tier reports `ready` and then `restored`. The next drag reuses those
   current END pixels without a capture barrier and publishes its full
   accumulated translation on the first overlay commit. Scroll-top, route
   refocus, identity-stable content `refreshKey` changes, and endpoint
   republication invalidate and repeat this idle prearm. A navigation request
   arriving during invisible prearm is owned, coalesced, and replayed exactly
   once after the authoritative idle boundary. A close still discards newer
   stale descendants, reverses the same clock, and defers `goBack` until every
   clone has landed. A cancelled close restores that capsule; a committed close
   reveals the parent capsule. A new opening reconciles direct-removed sibling
   branches before it appends.
   `maxRetainedDepth` bounds native bitmap ownership (default `2`, hard cap
   `8`); deeper history falls back to ordinary navigation.
8. Set every transition inactive in one state change, then wait for every
   `restored` event before unlocking the coordinator. A committed close keeps
   the compositor above native-stack until its outgoing route is gone.

Native lifecycle callbacks include `nodeHandle`, `surfaceId`, and `mountGeneration`. A callback from a recycled tag or a
superseded session is ignored. A destination generation change after readiness fails the session instead of jumping to a
new view.

React Activity may temporarily disconnect a paused tab's effects and native refs without replacing its Fabric hosts.
`Scene` and `SharedElement` republish their retained exact identities when those lifecycles reconnect. Once a transition
starts restoring, registry updates cannot replace its captured endpoints; only lifecycle events from those captured
identities can complete restoration. Because Activity disconnect and permanent removal share the same React lifecycle
signals, neither one directly prunes return capsules; bounded reconciliation and newest-match close selection discard
stale branches safely.

Duplicate `Scene` route ids or duplicate `SharedElement` ids within one mounted scene throw immediately. Registration
ownership tokens make late ref cleanup idempotent and prevent an old component from unregistering a newer mount.

## Measuring a transition

An opening is mostly invisible. Before motion can start, the coordinator serializes the source element captures, a
whole-window residual raster of the source, the navigation dispatch and the destination screen's entire first render, and
the destination element captures. Only after all of that does the clock start. So
when an expansion "feels laggy", the question is always _which_ of those terms is large — and a phase timeout produces
dead time followed by an instant jump to the end state, which looks the same as a slow-but-working transition and has a
completely different cause.

`onTiming` answers that in one run and costs nothing when unset:

```tsx
<Provider
  onTiming={(timing) => {
    console.log(
      `${timing.direction} ${timing.sessionId}: source ${timing.sourceMs}ms + ` +
        `destination ${timing.destinationMs}ms pre-roll, flight ${timing.flightMs}ms, ` +
        `tail ${timing.tailMs}ms` +
        (timing.failure ? ` FAILED ${timing.failure.code}` : ""),
      timing.phases
    );
  }}
>
  {/* navigation container */}
</Provider>
```

Read it as follows. `sourceMs + destinationMs` is the pre-roll, and none of it moves. `flightMs` is the only interval the
user sees animating; if it is much shorter than the configured duration, the clock ended early. `tailMs` is time after
the motion finished during which the input shield is still up, so the screen looks arrived but rejects touches. `phases`
gives the dwell time of each phase in order, which is how you find a single slow capture barrier — `capturing-backdrop`
appears once per open (the source residual; there is no destination-side raster). A non-null `failure` means you are
looking at the degradation path, not the animation.

`sourceMs` and `destinationMs` are **null on every close**, and on any session that failed before dispatching
navigation. Only an open dispatches navigation from `source-ready`, where it genuinely splits the pre-roll in two; a
retained close claims navigation from `committing-navigation`, which is entered _after_ the flight, so there is no
pre-roll there to divide. `totalMs`, `flightMs`, `tailMs` and `phases` are meaningful in both directions.

The report is delivered on a later task than the one that clears the session, so a handler that logs, serializes or
ships the payload cannot extend the `tailMs` it is reporting. Idle prearm sessions are capture maintenance rather than
transitions and are never reported.

## Reduced motion, deadlines, and failures

System Reduce Motion is the default. The provider listens for accessibility changes and passes the selected policy to
its Reanimated clock. `reducedMotion="always"` and `reducedMotion="never"` are available for deterministic app policy
and tests.

`motion="timing"` is the compatibility default. `motion="spring"` selects a duration-based, critically damped,
overshoot-clamped spring for the whole session: route composition and every shared element still consume the same scalar
clock. The provider snapshots this policy at `begin`, so a prop update cannot mix timing and spring motion during one
transition.

Both clocks are monotonic, so a flight lasts the duration it was given. A request without an explicit `duration` uses
`openDurationMs` (default 440 ms) or `closeDurationMs` (default 360 ms) from the provider — the tuning knob for how an
expansion reads, without a release. Underdamping is deliberately not offered: an underdamped spring reaches its target
before its duration elapses and `overshootClamping` ends the animation there, so the motion the user sees is shorter
than the motion that was configured, and a card-to-screen expansion reads as a snap.
For the package-owned dismiss gesture, finger-up transfers that same clock
directly into its terminal animation on the UI runtime. JavaScript records the
commit or cancellation but cannot delay the visible settle.

### Holding the card

A dismiss is a drag, not a swipe. By default activation requires a downward
intent, so vertical scrolling and horizontal pagers keep their touches. Screens
with no horizontal paging of their own can pass
`dismissOptions.activationAxis: "any"` to also grab on a lateral first
movement — the photo-viewer feel — in which case total travel (and a lateral
fling) counts toward the dismiss commit; upward intent always stays with the
scroll view. Once the card is grabbed it follows the finger in two dimensions,
shrinking toward `dismissDragScaleFloor` (default `0.86`) as it travels.

Opens have two interruption paths. An exact reverse automatic close during
destination capture or flight aborts immediately back to the source-looking
composition, restores native ownership, and then dispatches the close once.
Interactive drags are not snapped: a drag that starts while the opening flight
is still animating is kept pending rather than failed, and the first commit
after the last motion frame publishes dismiss availability. The completed open
hands its already-captured planes to a retained close in place
(`interrupt-open`), so the touch the user is still holding activates there
with its accumulated travel — the card comes to the finger while the close
rearms its END pixels on demand — instead of waiting for teardown, the idle
acknowledgement, and the invisible prearm cycle. A programmatic close arriving
in that settle window converts the same way and flies immediately. Cancelling
an interrupted close re-retains the return point with its freshly rearmed
capture, so the next drag is finger-synchronous.
Design notes, including the follow-up for true mid-flight reversal, live in
`docs/INTERRUPTIBLE.md`. Lateral movement is unresisted; travel back above the
origin is rubber-banded, because there is nothing above the open position to
travel toward.

Two clocks run during the hold. The scene backdrop keeps following the downward
channel, so the source scene dissolves in behind the card exactly as far as the
drag has travelled. The card planes are held out of that interpolation for as
long as the finger owns them: a card that interpolated toward the source rect
would pull away from the finger toward wherever the list row happens to be.
Only the card planes carry the drag transform — moving the backdrop with them
would carry the revealed source scene along and expose the bare provider
background at the trailing edge.

Release rejoins the two continuously. The drag transform and the card's share of
the flight settle on one spring with one duration, so a committed dismiss sheds
its translation and scale at exactly the rate it travels to the source rect. Off
a drag both clocks are identical, so automatic flights are unchanged.

**The whole screen travels as the card on close.** The closing scene becomes a
shrinking rounded window that morphs from fullscreen onto the measured
source-card rect — the reference card-close — so everything on screen rides the
card instead of dissolving in place. The target rect (`SceneTravelTarget`) is
measured once, from the retained close plane's START endpoint, and published
when the close begins; native never re-measures that endpoint mid-flight (only
the retained END refreshes on reactivation), so a list scroll or a
rotation/resize after the target was captured can leave it stale. The provider
tracks its own root layout size and degrades the target back to the classic
dissolve (`ready: 0`) whenever that size changes after a capture, rather than
flying to a rect that may no longer be where the card is. A close with no
measured rect at all — or one degraded this way mid-flight — always falls back
to the plain dissolve; reduced motion is unaffected either way.

While a session owns the provider, its navigation subtree is hidden from
accessibility traversal. Automatic motion and the post-release interactive
settle also make the root-surface overlay a native hit-test target, absorbing
input aimed at controls outside the React subtree. During finger tracking only,
the gesture detector retains touch ownership without that shield. Input is
restored after cancellation or after every committed endpoint reports
`restored` (or the bounded restoration deadline).

`phaseTimeoutMs` defaults to 2000 ms for source capture and destination readiness. `closeDestinationGraceMs` defaults to
180 ms; it is the pre-pop window in which a detached close target can remount before only that missing element
degrades to an in-place fade-out. Timing has a bounded deadline of `duration + 500 ms`; spring allows Reanimated's
documented 1.5x settling window before the same 500 ms slack. `restorationTimeoutMs` defaults
to 750 ms. `interactiveTimeoutMs` defaults to 30000 ms and only guards the `interacting` phase, which is otherwise
host-driven (a public `settleInteractive` caller, or the package-owned pan — whose `onFinalize` always settles on its
own) with no other deadline; it force-cancels a session whose gesture never calls back. A timeout marks all transitions inactive together, uses the fallback only if navigation has not already
occurred, and eventually clears the session even if native restoration events never arrive.

Use `onFailure` for telemetry. `useSharedTransition()` also exposes the current `failure`, `phase`, `direction`, and
`isRunning` values.

Async route data that would replace pixels or editor state can use
`deferUntilIdle(callback)`. It checks the coordinator's synchronous ownership
lock, so a promise that resolves before React publishes the busy render is still
deferred until native restoration and the committed idle render. The returned
function cancels a queued callback during unmount or request supersession.

```tsx
<Provider onFailure={(failure) => reportTransitionFailure(failure)}>
  {/* navigation */}
</Provider>
```
