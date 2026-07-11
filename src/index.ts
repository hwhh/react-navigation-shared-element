export * from "./types";

export { default as createSharedElementJSStackNavigator } from "./createSharedElementStackNavigator";

/**
 * @deprecated This adapter is specifically for `@react-navigation/stack`.
 * Prefer `createSharedElementJSStackNavigator` so the navigator boundary is
 * explicit. Native-stack integrations require a separate coordinator.
 */
export { default as createSharedElementStackNavigator } from "./createSharedElementStackNavigator";

export const sharedElementNavigationAdapter = "js-stack" as const;

export { default as SharedElement } from "./SharedElement";
