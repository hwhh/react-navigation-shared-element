import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";

const coordinatedContentStyle = Object.freeze({
  backgroundColor: "transparent" as const,
});

/** Options required while the shared-element coordinator owns route motion. */
export const coordinatedSharedTransitionNativeStackOptions: NativeStackNavigationOptions =
  Object.freeze({
    animation: "none",
    contentStyle: coordinatedContentStyle,
    gestureEnabled: false,
    headerShown: false,
    presentation: "transparentModal",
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
