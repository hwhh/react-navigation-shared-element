import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";

const transparentContentStyle = Object.freeze({
  backgroundColor: "transparent",
});

/** Options required while the shared-element coordinator owns route motion. */
export const coordinatedSharedTransitionNativeStackOptions: NativeStackNavigationOptions =
  Object.freeze({
    animation: "none",
    // The provider's paired residual captures animate the actual route
    // backgrounds. A transparent native-stack outer card keeps those planes
    // authoritative instead of flashing an opaque navigator card at either
    // edge of coordinated motion.
    contentStyle: transparentContentStyle,
    gestureEnabled: false,
    headerShown: false,
    presentation: "card",
  });

/** Keeps ordinary routes fully native and coordinates only opted-in routes. */
export function sharedTransitionNativeStackOptions(
  active: boolean,
  regularOptions: NativeStackNavigationOptions
): NativeStackNavigationOptions {
  return active
    ? {
        ...regularOptions,
        ...coordinatedSharedTransitionNativeStackOptions,
      }
    : regularOptions;
}
