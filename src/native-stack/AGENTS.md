# Scene worklets

Reanimated's native `useAnimatedStyle` ignores explicit dependency arrays and builds
React effect dependencies from worklet closure values. Keep each Scene style's
compiled closure keys and hash stable across roles. Memoized finite active capture
objects preserve zero inactive shared-value subscriptions; the mapper recursively
extracts plain-object inputs. Pass capture dependencies only on web, including the
untransformed web path and same-role shared-value identity replacement.

`NativeStackSceneWorklets.test.cjs` loads the pinned native/web hooks and mapper with
the real Worklets transform. The existing mocked style tests cannot detect native
dependency-size warnings.
