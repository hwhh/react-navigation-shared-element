# New Architecture example

A minimal Expo app that exercises the New-Architecture (Fabric) fork on **both** iOS and Android:

- **Screen A — Primitive** (`screens/DirectPrimitiveScreen.tsx`): drives `<SharedElementTransition>` directly with a plain `Animated` value (no navigator). Isolates the native Fabric primitive.
- **Screen B — Binding** (`screens/BindingStackScreen.tsx`): a `createSharedElementStackNavigator` list → detail push that flies a tile + title (React Navigation v7/v8 JS stack).

These are the exact sources validated on Expo SDK 57 / React Native 0.86 / New Architecture.

## Run it

```bash
# 1. A fresh Expo 57 app (new arch is on by default)
npx create-expo-app@latest rnse-example --template blank-typescript
cd rnse-example

# 2. Deps (Screen B needs the nav stack; the JS stack peers gesture-handler >= 3)
npx expo install react-native-screens react-native-safe-area-context
npm install @react-navigation/native@^8 @react-navigation/stack@^8 react-native-gesture-handler@^3
npm install react-native-shared-element react-navigation-shared-element   # or file: links to this fork

# 3. Copy these sources in (App.tsx, index.js, screens/), set "main": "index.js"
npm pkg set main=index.js

# 4. Build + run (new arch)
npx expo run:ios      # or: npx expo run:android
```

## The one Android gotcha

Screen B applies a **transform-free (fade) `cardStyleInterpolator`** at the navigator level:

```tsx
<Stack.Navigator
  screenOptions={{ cardStyleInterpolator: ({ current }) => ({ cardStyle: { opacity: current.progress } }) }}
>
```

On RN 0.86 Android the JS stack's default *slide* interpolator animates a `transform`, which trips a synchronous-mount assertion. The fade is also the classic shared-element look (the element flies; the card doesn't slide). See the binding README for details.
