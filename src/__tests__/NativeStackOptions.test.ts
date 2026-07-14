import {
  coordinatedSharedTransitionNativeStackOptions,
  sharedTransitionNativeStackOptions,
} from "../native-stack/options";

describe("native-stack route options", () => {
  it("returns ordinary options by identity for an inactive route", () => {
    const regular = { animation: "default" as const, headerShown: true };
    expect(sharedTransitionNativeStackOptions(false, regular)).toBe(regular);
  });

  it("overrides competing motion only for a coordinated route", () => {
    const regular = {
      animation: "slide_from_right" as const,
      gestureEnabled: true,
      headerShown: true,
    };

    expect(sharedTransitionNativeStackOptions(true, regular)).toEqual({
      ...regular,
      ...coordinatedSharedTransitionNativeStackOptions,
    });
    expect(coordinatedSharedTransitionNativeStackOptions).toEqual({
      animation: "none",
      contentStyle: { backgroundColor: "transparent" },
      gestureEnabled: false,
      headerShown: false,
      presentation: "transparentModal",
    });
    expect(Object.isFrozen(coordinatedSharedTransitionNativeStackOptions)).toBe(
      true
    );
    expect(
      Object.isFrozen(
        coordinatedSharedTransitionNativeStackOptions.contentStyle
      )
    ).toBe(true);
  });
});
