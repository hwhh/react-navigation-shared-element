import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";

/** Options required while the shared-element coordinator owns route motion. */
export const coordinatedSharedTransitionNativeStackOptions: NativeStackNavigationOptions =
  Object.freeze({
    animation: "none",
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
