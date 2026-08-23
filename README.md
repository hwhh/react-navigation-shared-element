# @hwhh/react-navigation-shared-element

React Navigation bindings for
[`@hwhh/react-native-shared-element`](https://github.com/hwhh/react-native-shared-element-fabric) —
shared-element transitions for both app-owned native stacks and the legacy JS Stack Navigator. 💫

This is a **New-Architecture (Fabric)** fork of the original
[react-navigation-shared-element](https://github.com/IjzerenHein/react-navigation-shared-element)
by Hein Rutjes, updated for **React Navigation v7/v8** and **React Native 0.86 / New Architecture**.
It contains the navigator-neutral native-stack coordinator and the legacy JS-stack binding; their native primitive lives at
[`@hwhh/react-native-shared-element`](https://github.com/hwhh/react-native-shared-element-fabric)
(`0.9.0-rc0-fabric.9`).

The package has two explicit, non-overlapping entry points:

- `@hwhh/react-navigation-shared-element/native-stack` is the navigator-neutral Fabric coordinator for new code. The app owns its native-stack and passes navigation actions to the coordinator.
- `@hwhh/react-navigation-shared-element/js-stack` is the legacy `@react-navigation/stack` adapter. The root export remains an alias of this API for compatibility.

See [Native-stack coordinator](./docs/NATIVE_STACK.md) for the new architecture and complete API.

## React Navigation 7 / 8 support

The native-stack coordinator does not wrap or depend on a navigator. It works with an app-owned
`@react-navigation/native-stack` by coordinating the app's action callback. The legacy adapter targets React Navigation
v7/v8 and wraps the **JS `@react-navigation/stack`**. `createSharedElementJSStackNavigator` composes that JS Stack, so
its custom `cardStyleInterpolator`, gestures, and header options remain available.

Porting to v7/v8 required reworking the internal route state machine because React Navigation reordered the transition
lifecycle: **`focus`/`didFocus` now fire _before_ `transitionStart`** (in v6 the order was reversed). This is handled
internally (`focusedRoute` / `prevFocusedRoute`); consumers don't need to do anything.

| Version                    | React Navigation                 | Stack                              | Comments                                                                                                                                                          |
| -------------------------- | -------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`./native-stack`**       | App-owned React Navigation 7 / 8 | Native stack                       | Fabric root-surface compositor; one Reanimated 4 clock; coordinated destinations remain ordinary `card` screens.                                                  |
| **this fork (4.0.0-rc.8)** | **7 & 8**                        | JS `@react-navigation/stack` v7/v8 | New Architecture (Fabric). Requires the transform-free Android interpolator — see [GOTCHA #1](#gotcha-1-android-must-use-a-transform-free-cardstyleinterpolator). |
| 3.x (upstream)             | 4, 5 & 6                         | JS stack                           | Historical upstream line; React Navigation 4 is intentionally outside this RN 0.86 Fabric fork.                                                                   |

## Requirements

- **React Native 0.86** with the **New Architecture (Fabric)** enabled. Paper is not shipped or supported.
- **iOS 16.4+**, **C++20** (inherited from the primitive).
- The native primitive
  [`@hwhh/react-native-shared-element`](https://github.com/hwhh/react-native-shared-element-fabric)
  must be installed and building. It uses
  codegen (`codegenConfig` name `RNSharedElementSpec`); its `package.json` `"react-native"` field points at `src` so
  Metro bundles the **typed** codegen spec. Do not ship only the tsc-compiled spec — types get stripped and the Fabric
  view config can't be generated.
- The `./native-stack` entry point additionally requires Gesture Handler 2.28+, Reanimated 4.5+, and Worklets 0.10.1+.
  The root and `./js-stack` entry points do not load Reanimated or Worklets.

## Installation

These private packages are hosted on GitHub Packages. Configure an environment-provided token with `read:packages`
(and repository access) before installing; never commit the token:

```yaml
# .yarnrc.yml
npmScopes:
  hwhh:
    npmAlwaysAuth: true
    npmAuthToken: "${NODE_AUTH_TOKEN}"
    npmRegistryServer: "https://npm.pkg.github.com"
```

```sh
yarn add @hwhh/react-navigation-shared-element @hwhh/react-native-shared-element
```

For the native-stack coordinator, also install its gesture and animation runtimes:

```sh
yarn add react-native-gesture-handler react-native-reanimated react-native-worklets
```

### Peer dependencies

Peer requirements are entry-point specific. JS-stack-only peers are marked optional at the package level so native-stack
consumers do not install a second navigator:

| Peer                                | Range                | Notes                                                             |
| ----------------------------------- | -------------------- | ----------------------------------------------------------------- |
| `@react-navigation/native`          | 7 / 8                | Required by both adapter entry points.                            |
| `@react-navigation/native-stack`    | 7 / 8                | Required by native-stack option helpers.                          |
| `@react-navigation/stack`           | 7 / 8                | Required only by `./js-stack`.                                    |
| `@hwhh/react-native-shared-element` | `0.9.0-rc0-fabric.9` | Exact Fabric lifecycle/capture protocol required by this release. |
| `react-native-gesture-handler`      | `>=2.28`             | Required by both adapters; Expo 57's 2.32 line is supported.      |
| `react-native-safe-area-context`    | `>=5.5`              | Required only by `./js-stack`.                                    |
| `react` / `react-native`            | RN 0.86              | New Architecture.                                                 |
| `react-native-reanimated`           | 4.5+                 | Required only by `./native-stack`.                                |
| `react-native-worklets`             | 0.10.1+              | Required only by `./native-stack`.                                |

## Native-stack usage

The coordinator exposes `Provider`, `Scene`, `SharedElement`, `useSharedTransition` (including provider-shield
`cancelOpen`), generic removal/publication hooks,
and native-stack option helpers. It captures foreground sources before their
owning surfaces, then retains a committed native scene-hierarchy capture before
dispatching an open. That single source-residual capture and all shared
elements use one Reanimated shared value; there is no second whole-window
capture at destination readiness. `Scene` supplies an opacity fallback only
when root capture is unavailable, and a retained close route is popped only
after the shared elements land. Retained END pixels are refreshed and parked
while the destination route is idle, so a dismiss follows the finger
immediately instead of waiting for capture. An opened card is dragged rather
than swiped away: it tracks the finger in two dimensions and shrinks as it
travels, while the scene behind it dissolves in by how far it has been pulled
down; on close, the whole screen travels as the card, shrinking from
fullscreen onto the measured source-card rect (falling back to the classic
dissolve when no rect was measured, or when a rotation/resize invalidates one
already captured). `dismissDragScaleFloor` (default `0.86`) tunes the shrink,
and `dismissOptions.activationAxis: "any"` also grabs on a lateral first
movement (a diagonal or sideways fling then counts toward the dismiss commit)
instead of requiring a downward one. Navigation remains app-owned; the package
never creates a navigator or dispatches an action twice.

The retained hierarchy backdrop is captured by the native primitive, not by
recursively walking the React tree. Fabric roots use a bounded UIKit hierarchy
raster on iOS and a forced full-view capture on Android. The root endpoint
lease stays visible: the backdrop is one-sided for its whole life — captured
once as the source residual and drawn `fade-out` above the live destination
(or, on close, the live source) — never concealing the navigator root.

Set `motion="spring"` once on `Provider` for a bounded, duration-based, critically damped spring across the entire
session. The default `motion="timing"` uses an emphasized-decelerate curve; motion is snapshotted when a session begins,
so changing provider props cannot mix policies mid-transition.

Both clocks are monotonic — a flight lasts the duration it was given. Requests without an explicit `duration` use
`openDurationMs` (default 440 ms) and `closeDurationMs` (default 360 ms) on `Provider`; tune those if an expansion reads
too fast or too slow.

```tsx
import {
  Provider,
  Scene,
  SharedElement,
  useSharedTransition,
} from "@hwhh/react-navigation-shared-element/native-stack";
import { GestureHandlerRootView } from "react-native-gesture-handler";

<GestureHandlerRootView style={{ flex: 1 }}>
  <Provider motion="spring">{/* navigation container */}</Provider>
</GestureHandlerRootView>;
```

Use `sharedTransitionNativeStackOptions(active, regularOptions)` to keep ordinary routes fully native while applying
the coordinated no-animation options only to participating routes. `useSharedTransitionRemoval` covers custom,
hardware, header, and multi-pop removals without double dispatch. `useSharedTransitionPublicationGate` holds remote
state publication until the coordinator is truly idle. Their complete contracts and examples are in
[docs/NATIVE_STACK.md](./docs/NATIVE_STACK.md).

The complete setup, request contract, failure semantics, deadlines, and native-stack options are documented in
[docs/NATIVE_STACK.md](./docs/NATIVE_STACK.md).

## Legacy JS-stack usage

Three steps enable a shared-element transition:

1. Create a stack with `createSharedElementJSStackNavigator`.
2. Wrap the elements you want to fly with `<SharedElement>` and give each a unique `id` on **both** screens.
3. Declare a `sharedElements` config on the destination `Screen`.

### Complete example — list → detail sharing a tile

```jsx
// App.jsx
import * as React from "react";
import { NavigationContainer } from "@react-navigation/native";
import { createSharedElementJSStackNavigator } from "@hwhh/react-navigation-shared-element/js-stack";
import ListScreen from "./ListScreen";
import DetailScreen from "./DetailScreen";

const Stack = createSharedElementJSStackNavigator();

export default function App() {
  return (
    <NavigationContainer>
      <Stack.Navigator
        initialRouteName="List"
        // GOTCHA #1 — transform-free interpolator (required on Android, nice on iOS).
        // The element flies; the card cross-fades. See the callout below.
        screenOptions={{
          cardStyleInterpolator: ({ current }) => ({
            cardStyle: { opacity: current.progress },
          }),
        }}
      >
        <Stack.Screen name="List" component={ListScreen} />
        <Stack.Screen
          name="Detail"
          component={DetailScreen}
          sharedElements={(route) => {
            const { item } = route.params;
            return [`item.${item.id}.photo`, `item.${item.id}.title`];
          }}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
```

```jsx
// ListScreen.jsx
import * as React from "react";
import { FlatList, TouchableOpacity, Image, Text, View } from "react-native";
import { SharedElement } from "@hwhh/react-navigation-shared-element";

const DATA = [
  { id: "1", title: "Aurora", photoUrl: "https://picsum.photos/id/10/600/600" },
  { id: "2", title: "Harbor", photoUrl: "https://picsum.photos/id/20/600/600" },
];

export default function ListScreen({ navigation }) {
  return (
    <FlatList
      data={DATA}
      keyExtractor={(item) => item.id}
      renderItem={({ item }) => (
        <TouchableOpacity onPress={() => navigation.push("Detail", { item })}>
          {/* The tile that flies. Same id on both screens. */}
          <SharedElement id={`item.${item.id}.photo`}>
            <Image
              source={{ uri: item.photoUrl }}
              style={{ width: "100%", height: 200, borderRadius: 16 }}
            />
          </SharedElement>
          <SharedElement id={`item.${item.id}.title`}>
            <Text style={{ fontSize: 18, padding: 12 }}>{item.title}</Text>
          </SharedElement>
        </TouchableOpacity>
      )}
    />
  );
}
```

```jsx
// DetailScreen.jsx
import * as React from "react";
import { Image, Text, ScrollView } from "react-native";
import { SharedElement } from "@hwhh/react-navigation-shared-element";

export default function DetailScreen({ route }) {
  const { item } = route.params;
  return (
    <ScrollView>
      {/* Matching ids — these are the destination endpoints of the flight. */}
      <SharedElement id={`item.${item.id}.photo`}>
        <Image
          source={{ uri: item.photoUrl }}
          style={{ width: "100%", height: 360, borderRadius: 24 }}
        />
      </SharedElement>
      <SharedElement id={`item.${item.id}.title`}>
        <Text style={{ fontSize: 28, padding: 16 }}>{item.title}</Text>
      </SharedElement>
    </ScrollView>
  );
}
```

A ready-to-copy A/B example lives in [`example-newarch/`](./example-newarch) (`App.tsx` + `screens/`, with a
setup recipe): Screen A drives the primitive directly with `Animated`; Screen B is exactly the list → detail
`createSharedElementStackNavigator` above, flying a tile + title. See its README for the create-app/deps/run steps
(Metro must dedup the singletons and `index.js` must import `react-native-gesture-handler` first).

## Facts & gotchas

Things a consumer or maintainer of this fork must know.

### GOTCHA #1 — Android: MUST use a transform-free `cardStyleInterpolator`

On **Android + RN 0.86 + New Architecture**, the JS stack's default (slide) `cardStyleInterpolator` animates a
**transform**, which trips RN 0.86 Android's synchronous-mount transform-override assert and **crashes in debug**.

Use a **transform-free** card interpolator that animates only `opacity`. This is also the classic shared-element look —
the element flies while the card **fades** underneath it:

```jsx
<Stack.Navigator
  screenOptions={{
    cardStyleInterpolator: ({ current }) => ({
      cardStyle: { opacity: current.progress },
    }),
  }}
>
  {/* ...screens... */}
</Stack.Navigator>
```

Set it in `screenOptions` (applies to every screen) or per-`Screen`. This is required on Android and recommended on iOS.

### GOTCHA #2 — lifecycle reordering handled internally (v7/v8)

React Navigation v7/v8 fire `focus`/`didFocus` **before** `transitionStart` (v6 was the reverse). The binding's route
state machine was reworked to track `focusedRoute` / `prevFocusedRoute` around this. Nothing to do as a consumer — just
know that upgrading the underlying navigator changed the ordering the binding depends on.

### GOTCHA #3 — exact Fabric source identity & absolute-fill

Each endpoint host registers an exact `(surfaceId, tag, mountGeneration)` identity in a window-scoped native registry.
The transition resolves that complete identity, so recycled Fabric tags cannot silently target a newer mount. The native
transition view is given `style={StyleSheet.absoluteFill}` internally; without a definite containing block Fabric can
size the overlay `0×0`. Mount the provider around a screen-sized navigation subtree and do not strip that absolute fill.

### GOTCHA #4 — Android symlinked-lib rebuilds (maintainers only)

When the primitive is `file:`-linked (as in this monorepo), Android's build cache **misses symlink content changes**, so
edits to the native lib need a full `gradle clean` rebuild to take effect. This is a dev-loop note, not a consumer concern.

## Legacy JS-stack API

The root and `./js-stack` public APIs remain compatible with upstream. Full reference: [`docs/API.md`](./docs/API.md).

### `createSharedElementStackNavigator()`

Wraps the JS `@react-navigation/stack` navigator and enables shared-element transitions. It:

- creates a top-level renderer that hosts the in-flight shared elements,
- wraps each route in a shared-element scene, and
- detects route changes and triggers the transitions.

Returns `{ Navigator, Screen }` just like `createStackNavigator`, and accepts the same generic param for typing routes:

```tsx
type SharedStackParams = {
  List: undefined;
  Detail: { item: { id: string; title: string; photoUrl: string } };
};

const Stack = createSharedElementStackNavigator<SharedStackParams>();
```

### `<SharedElement>`

Accepts a **single child** (mapping to a real native view) and a shared `id`. `<Image>` children get special handling
for load/resize. This is the higher-level wrapper over the primitive's `<SharedElement>`; instead of a `node` it takes an
`id` that ties into the scenes created by `createSharedElementStackNavigator`.

| Prop          | Type      | Description                                                       |
| ------------- | --------- | ----------------------------------------------------------------- |
| `children`    | `element` | A single child mapping to a real native view.                     |
| `id`          | `string`  | Unique id of the shared element (must match across both screens). |
| _View props…_ |           | Other `View` props.                                               |

### `sharedElements` static

Defined on the destination `Screen` (preferred) or as a static on the component. Signature
`(route, otherRoute, showing) => config[] | undefined`:

- `route` — the current screen's route (use `route.params`, `route.name`).
- `otherRoute` — the other screen's route.
- `showing` — `true` when this screen is appearing, `false` when disappearing.

Return `undefined` (evaluation falls through to the other screen) or an array of ids / config objects. A bare string
`'myid'` is shorthand for `{ id: 'myid' }`.

| Field       | Type                                        | Description                               |
| ----------- | ------------------------------------------- | ----------------------------------------- |
| `id`        | `string`                                    | Matches the `<SharedElement>` `id`.       |
| `otherId`   | `string`                                    | Optional matching id on the other screen. |
| `animation` | `move` \| `fade` \| `fade-in` \| `fade-out` | Transition type (default `move`).         |
| `resize`    | `auto` \| `stretch` \| `clip` \| `none`     | Resize behavior (default `auto`).         |
| `align`     | `auto` \| `left-top` \| `…`                 | Align behavior (default `auto`).          |

```jsx
<Stack.Screen
  name="Detail"
  component={DetailScreen}
  sharedElements={(route, otherRoute, showing) => {
    if (otherRoute.name === "List" && showing) {
      const { item } = route.params;
      return [
        `item.${item.id}.photo`,
        { id: `item.${item.id}.title`, animation: "fade", resize: "clip" },
      ];
    }
  }}
/>
```

## Related packages

- Native primitive:
  [`@hwhh/react-native-shared-element`](https://github.com/hwhh/react-native-shared-element-fabric)
  `0.9.0-rc0-fabric.9`, exposing `<SharedElement>`, `<SharedElementTransition>`, and
  `nodeFromRef`.
- Upstream original: [react-native-shared-element](https://github.com/IjzerenHein/react-native-shared-element) & [react-navigation-shared-element](https://github.com/IjzerenHein/react-navigation-shared-element) by Hein Rutjes.

## License

MIT — see [LICENSE.md](./LICENSE.md). Original work © Hein Rutjes (IjzerenHein).
