# react-navigation-shared-element (New Architecture fork)

React Navigation bindings for [`react-native-shared-element`](../rn-shared-element) — shared-element transitions for the **JS** Stack Navigator. 💫

This is a **New-Architecture (Fabric)** fork of the original
[react-navigation-shared-element](https://github.com/IjzerenHein/react-navigation-shared-element)
by Hein Rutjes, updated for **React Navigation v7/v8** and **React Native 0.86 / New Architecture**.
It is the JS **binding**; the native primitive it drives lives at
[`../rn-shared-element`](../rn-shared-element) (`react-native-shared-element`, `0.9.0-rc0`).

> Fork status: proven working on **Expo SDK 57 / React Native 0.86 / New Architecture**, on **both iOS and Android**,
> driving the React Navigation v7/v8 JS-stack binding. The shared element flies, resizes and cross-fades with correct
> rounded corners on all surfaces.
>
> Public API is **unchanged from upstream** — this is a compatibility/port fork, not a redesign.

## React Navigation 7 / 8 support

The original binding targeted React Navigation 4/5/6. This fork targets **React Navigation v7 and v8**, and wraps the
**JS `@react-navigation/stack`** — **not** `@react-navigation/native-stack`. `createSharedElementStackNavigator`
composes the JS Stack, so everything that works there (custom `cardStyleInterpolator`, gestures, header options) works here.

Porting to v7/v8 required reworking the internal route state machine because React Navigation reordered the transition
lifecycle: **`focus`/`didFocus` now fire _before_ `transitionStart`** (in v6 the order was reversed). This is handled
internally (`focusedRoute` / `prevFocusedRoute`); consumers don't need to do anything.

| Version | React Navigation | Stack | Comments |
| ------- | ---------------- | ----- | -------- |
| **this fork (3.1.3, NA)** | **7 & 8** | JS `@react-navigation/stack` v7/v8 | New Architecture (Fabric). Requires the transform-free Android interpolator — see [GOTCHA #1](#gotcha-1-android-must-use-a-transform-free-cardstyleinterpolator). |
| 3.x (upstream) | 4, 5 & 6 | JS stack | Import from `react-navigation-shared-element/build/v4` for RNav 4. |

## Requirements

- **React Native 0.86** with the **New Architecture (Fabric)** enabled. The native primitive still compiles on the old
  arch via `#ifdef`, but the old arch is unsupported on RN 0.86 (it was removed), so treat New Arch as mandatory.
- **iOS 15.1+**, **C++20** (inherited from the primitive).
- The native primitive [`react-native-shared-element`](../rn-shared-element) must be installed and building. It uses
  codegen (`codegenConfig` name `RNSharedElementSpec`); its `package.json` `"react-native"` field points at `src` so
  Metro bundles the **typed** codegen spec. Do not ship only the tsc-compiled spec — types get stripped and the Fabric
  view config can't be generated.

## Installation

```sh
yarn add react-navigation-shared-element react-native-shared-element
```

### Peer dependencies

This binding expects the following peers in your app:

| Peer | Range | Notes |
| ---- | ----- | ----- |
| `@react-navigation/native` | 7 / 8 | |
| `@react-navigation/stack` | 7 / 8 | The **JS** Stack — **not** `native-stack`. |
| `react-native-shared-element` | `0.9.0-rc0` (this fork) | The native primitive. |
| `react-native-gesture-handler` | `>=3` | Required by the JS Stack. |
| `react-native-safe-area-context` | `>=5.5` | |
| `react-native-screens` | any recent | Required by the JS Stack. |
| `react` / `react-native` | RN 0.86 | New Architecture. |

## Usage

Three steps enable a shared-element transition:

1. Create a stack with `createSharedElementStackNavigator`.
2. Wrap the elements you want to fly with `<SharedElement>` and give each a unique `id` on **both** screens.
3. Declare a `sharedElements` config on the destination `Screen`.

### Complete example — list → detail sharing a tile

```jsx
// App.jsx
import * as React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createSharedElementStackNavigator } from 'react-navigation-shared-element';
import ListScreen from './ListScreen';
import DetailScreen from './DetailScreen';

const Stack = createSharedElementStackNavigator();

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
import * as React from 'react';
import { FlatList, TouchableOpacity, Image, Text, View } from 'react-native';
import { SharedElement } from 'react-navigation-shared-element';

const DATA = [
  { id: '1', title: 'Aurora',  photoUrl: 'https://picsum.photos/id/10/600/600' },
  { id: '2', title: 'Harbor',  photoUrl: 'https://picsum.photos/id/20/600/600' },
];

export default function ListScreen({ navigation }) {
  return (
    <FlatList
      data={DATA}
      keyExtractor={(item) => item.id}
      renderItem={({ item }) => (
        <TouchableOpacity onPress={() => navigation.push('Detail', { item })}>
          {/* The tile that flies. Same id on both screens. */}
          <SharedElement id={`item.${item.id}.photo`}>
            <Image
              source={{ uri: item.photoUrl }}
              style={{ width: '100%', height: 200, borderRadius: 16 }}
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
import * as React from 'react';
import { Image, Text, ScrollView } from 'react-native';
import { SharedElement } from 'react-navigation-shared-element';

export default function DetailScreen({ route }) {
  const { item } = route.params;
  return (
    <ScrollView>
      {/* Matching ids — these are the destination endpoints of the flight. */}
      <SharedElement id={`item.${item.id}.photo`}>
        <Image
          source={{ uri: item.photoUrl }}
          style={{ width: '100%', height: 360, borderRadius: 24 }}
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

### GOTCHA #3 — iOS Fabric source-view resolution & absolute-fill

Under Fabric, the binding resolves source views by `UIView.tag`, stamped by `RCTComponentViewRegistry` (the
`RCTBridgeProxy` exposes no surface presenter under bridgeless). The native transition view is given
`style={StyleSheet.absoluteFill}` internally — without it Fabric sizes the transition view `0×0` and nothing is visible.
Consumer takeaway: none, but don't strip that absolute-fill if you fork the renderer.

### GOTCHA #4 — Android symlinked-lib rebuilds (maintainers only)

When the primitive is `file:`-linked (as in this monorepo), Android's build cache **misses symlink content changes**, so
edits to the native lib need a full `gradle clean` rebuild to take effect. This is a dev-loop note, not a consumer concern.

## API

The public API is identical to upstream. Full reference: [`docs/API.md`](./docs/API.md).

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

| Prop | Type | Description |
| ---- | ---- | ----------- |
| `children` | `element` | A single child mapping to a real native view. |
| `id` | `string` | Unique id of the shared element (must match across both screens). |
| _View props…_ | | Other `View` props. |

### `sharedElements` static

Defined on the destination `Screen` (preferred) or as a static on the component. Signature
`(route, otherRoute, showing) => config[] | undefined`:

- `route` — the current screen's route (use `route.params`, `route.name`).
- `otherRoute` — the other screen's route.
- `showing` — `true` when this screen is appearing, `false` when disappearing.

Return `undefined` (evaluation falls through to the other screen) or an array of ids / config objects. A bare string
`'myid'` is shorthand for `{ id: 'myid' }`.

| Field | Type | Description |
| ----- | ---- | ----------- |
| `id` | `string` | Matches the `<SharedElement>` `id`. |
| `otherId` | `string` | Optional matching id on the other screen. |
| `animation` | `move` \| `fade` | Transition type (default `move`). |
| `resize` | `auto` \| `stretch` \| `clip` \| `none` | Resize behavior (default `auto`). |
| `align` | `auto` \| `top-left` \| `…` | Align behavior (default `auto`). |

```jsx
<Stack.Screen
  name="Detail"
  component={DetailScreen}
  sharedElements={(route, otherRoute, showing) => {
    if (otherRoute.name === 'List' && showing) {
      const { item } = route.params;
      return [
        `item.${item.id}.photo`,
        { id: `item.${item.id}.title`, animation: 'fade', resize: 'clip' },
      ];
    }
  }}
/>
```

## Related packages

- Native primitive (this monorepo): [`../rn-shared-element`](../rn-shared-element) — `react-native-shared-element` `0.9.0-rc0`, exposes `<SharedElement>`, `<SharedElementTransition>`, `nodeFromRef`.
- Upstream original: [react-native-shared-element](https://github.com/IjzerenHein/react-native-shared-element) & [react-navigation-shared-element](https://github.com/IjzerenHein/react-navigation-shared-element) by Hein Rutjes.

## License

MIT — see [LICENSE.md](./LICENSE.md). Original work © Hein Rutjes (IjzerenHein).
