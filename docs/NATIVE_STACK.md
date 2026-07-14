# Native-stack shared-element coordinator

`@hwhh/react-navigation-shared-element/native-stack` coordinates the Fabric shared-element primitive around navigation
actions owned by your app. It does not wrap `@react-navigation/native-stack`, read navigator internals, or use React
Native `Animated`.

The division of responsibility is deliberate:

- `@hwhh/react-native-shared-element` captures, measures, renders, hides, and restores exact native nodes.
- Reanimated 4 supplies one UI-thread `SharedValue<number>` for every element in a session.
- This package owns the deterministic capture/readiness/restoration protocol.
- `Scene` composes the incoming/outgoing route opacity from that same Reanimated clock.
- On iOS, the active clone surface is hosted in `react-native-screens`' `FullWindowOverlay`, above presented native
  view controllers; Android keeps the same surface as an absolute provider sibling.
- Your app owns the navigator and supplies the open or close action.

## Requirements

- React Native 0.86 with Fabric enabled.
- `@hwhh/react-native-shared-element 0.9.0-rc0-fabric.5` with the exact endpoint lifecycle protocol and `./reanimated` entry point.
- `react-native-reanimated >=4.5 <5` and `react-native-worklets >=0.10 <1`.
- `react-native-screens >=4.25 <5` for the iOS `FullWindowOverlay` presentation plane.
- A native-stack route whose competing navigator animation and interactive gesture are disabled while this coordinator
  owns the transition. Coordinated destination screens must use `presentation: "transparentModal"` so native-stack
  retains the previous route as the compositor backing surface.

This entry point does not import `@react-navigation/stack` or its gesture/safe-area peers. Those optional package peers
belong only to the root and `./js-stack` legacy adapter.

```tsx
<Stack.Navigator
  screenOptions={{
    animation: "none",
    gestureEnabled: false,
    contentStyle: { backgroundColor: "transparent" },
  }}
>
  <Stack.Screen name="Expenses" component={ExpenseList} />
  <Stack.Screen
    name="Expense"
    component={ExpenseDetail}
    options={{ presentation: "transparentModal" }}
  />
</Stack.Navigator>
```

`contentStyle: { backgroundColor: "transparent" }` alone is not sufficient. Without `transparentModal`, native-stack
may remove or cover the source route before the shared overlay is ready, exposing an unpainted frame. `Scene` owns the
route cross-fade; keep each screen's real background on the `Scene` style (or one of its descendants).

Interactive native-stack swipe progress is not exposed to this coordinator. Use an app-owned close control for a
coordinated transition; leave the native gesture enabled only on routes where a normal native-stack transition is
acceptable.

## Setup

Mount one provider above the navigation container. Each mounted screen gets one scene id, and each endpoint gets an id
that is unique inside that scene.

```tsx
import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import {
  Provider,
  Scene,
  SharedElement,
  useSharedTransition,
} from "@hwhh/react-navigation-shared-element/native-stack";

const Stack = createNativeStackNavigator();

export function App() {
  return (
    <Provider motion="spring">
      <NavigationContainer>
        <Stack.Navigator
          screenOptions={{
            animation: "none",
            gestureEnabled: false,
            contentStyle: { backgroundColor: "transparent" },
          }}
        >
          <Stack.Screen name="Expenses" component={ExpenseList} />
          <Stack.Screen
            name="Expense"
            component={ExpenseDetail}
            options={{ presentation: "transparentModal" }}
          />
        </Stack.Navigator>
      </NavigationContainer>
    </Provider>
  );
}
```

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

`coordinatedSharedTransitionNativeStackOptions` is the immutable coordinated preset used by the helper. It disables
the competing navigator animation and gesture, hides the native header, retains the source with `transparentModal`,
and keeps the native-stack content surface transparent.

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

A removal policy receives `{ action, proceed, cancel }` and returns `"continue"` or `"handled"`. Returning
`"handled"` transfers ownership to the policy until it calls `proceed` or `cancel`; repeated removal attempts are
ignored during that ownership window. If the coordinator is busy, the hook retries once at committed idle and then
falls back to the original removal without recursive scheduling.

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

`begin(request)` returns `false` only when another session already owns the coordinator. That is a debounce signal: do
not dispatch a second navigation action. Every non-busy request is consumed and returns `true`.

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

1. Snapshot exact source nodes and mount every native transition.
2. Wait for `start-ready` from every generation-matched source.
3. On open, dispatch navigation only after that source barrier. On a normal close, retain the transparent-modal source
   and defer the pop beyond the shared clock reaching `1`.
4. Track destination mounts and wait for `ready` from every exact destination.
5. On close, give detached or virtualized destinations a short remount window behind the still-opaque source route. A
   target that still does not exist becomes a source-only fade-out; ready targets continue their configured transition.
6. Start every element and the route scene handoff from the same Reanimated shared value.
7. Set every transition inactive in one state change, then wait for every `restored` event before popping a close route
   or unlocking the coordinator.

Native lifecycle callbacks include `nodeHandle`, `surfaceId`, and `mountGeneration`. A callback from a recycled tag or a
superseded session is ignored. A destination generation change after readiness fails the session instead of jumping to a
new view.

React Activity may temporarily disconnect a paused tab's effects and native refs without replacing its Fabric hosts.
`Scene` and `SharedElement` republish their retained exact identities when those lifecycles reconnect. Once a transition
starts restoring, registry updates cannot replace its captured endpoints; only lifecycle events from those captured
identities can complete restoration.

Duplicate `Scene` route ids or duplicate `SharedElement` ids within one mounted scene throw immediately. Registration
ownership tokens make late ref cleanup idempotent and prevent an old component from unregistering a newer mount.

## Reduced motion, deadlines, and failures

System Reduce Motion is the default. The provider listens for accessibility changes and passes the selected policy to
its Reanimated clock. `reducedMotion="always"` and `reducedMotion="never"` are available for deterministic app policy
and tests.

`motion="timing"` is the compatibility default. `motion="spring"` selects a duration-based, overshoot-clamped spring
for the whole session: route composition and every shared element still consume the same scalar clock. The provider
snapshots this policy at `begin`, so a prop update cannot mix timing and spring motion during one transition.

While a session owns the provider, its navigation subtree is non-interactive and hidden from accessibility traversal.
The full-window transition surface is a native hit-test target for the same lifetime, so it also absorbs input aimed at
native-stack controls outside that React subtree. This prevents hidden endpoints and transparent screens underneath the
overlay from receiving accidental touches. Input is restored only after every native endpoint reports `restored` (or
the bounded restoration deadline).

`phaseTimeoutMs` defaults to 2000 ms for source capture and destination readiness. `closeDestinationGraceMs` defaults to
180 ms; it is the pre-pop window in which a detached close target can remount before only that missing element
degrades to an in-place fade-out. Timing has a bounded deadline of `duration + 500 ms`; spring allows Reanimated's
documented 1.5x settling window before the same 500 ms slack. `restorationTimeoutMs` defaults
to 750 ms. A timeout marks all transitions inactive together, uses the fallback only if navigation has not already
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
