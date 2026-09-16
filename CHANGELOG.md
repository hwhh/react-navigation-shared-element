# Changelog

This project adheres to [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Entries below the
`4.0.0-rc.1` section are inherited from upstream
[react-navigation-shared-element](https://github.com/IjzerenHein/react-navigation-shared-element).

## [4.0.0-rc.20] - 2026-09-16

### Fixed

- Focused removal hooks maintain idle return captures even when swipe dismissal
  is disabled, allowing button closes to reuse prepared END pixels.
- Idle prearm retries when a temporarily detached endpoint republishes its
  existing Fabric identity.

## [4.0.0-rc.19] - 2026-09-16

### Fixed

- Destination controls accept taps as soon as opening motion finishes, while
  native captures are still restoring. Active motion and closing restoration
  keep their input shield.
- Replayed removals only re-arm their guard if the route remains in the
  navigator, avoiding a prevent-remove registration for an already-removed route.
- Automatic motion waits for steady UI frame cadence, capped at 250 ms, so
  overlay mounting does not consume the beginning of the visible animation.

## [4.0.0-rc.18] - 2026-08-22

### Added

- `useSharedTransition().cancelOpen(action, fallback)` lets a provider-owned
  input-shield close control cancel an opening before the destination route's
  removal guard has published. The provider restores native ownership first,
  then hands the queued removal through the guard exactly once.

### Changed

- Requires core `0.9.0-rc0-fabric.12`, which bounds hierarchy backdrop capture
  cost and reuses iOS's existing model-layer fallback candidate.

### Fixed

- Replaying a guarded removal now waits for React Navigation's passive
  prevent-remove publication commit, preventing a stale nested guard from
  registering after its route has already been removed.
- An early abort accepts the exact pre-destination native generation it
  restored when the destination endpoint and `active={false}` coalesce into
  one Fabric commit. Captured destinations keep strict identity matching.

## [4.0.0-rc.16] - 2026-07-31

### Fixed

- A settled screen's shadows no longer pulse. A plane that is only re-parking
  a retained capture was still painting: its geometry and content match the
  live view exactly, so the clone itself is invisible — but its shadow is
  synthesized on top of the real one and the two composite to roughly double
  the darkness for the length of every idle refresh. With image decodes
  driving several refreshes per visit, the card's shadow visibly went darker
  and lighter a few times after the screen had landed. Parked planes now
  paint nothing; nothing conceals the live view during a refresh, so there is
  nothing for them to stand in for. Measured on a settled hero card: shadow
  depth swing 13.6 levels -> 0.3.

### Changed

- The scene backdrop now retires the source residual over the first 45% of an
  opening flight rather than blending it linearly across the whole thing. A
  linear cross-fade leaves both screens near half opacity through the middle
  of the transition, and two complete layouts superimposed reads as ghosting
  — most visibly as the source's and destination's card shadows pulsing
  through each other.

### Fixed

- A settled screen no longer flashes its source card. The idle clock park
  writes 0 to the shared progress value, and 0 means "render START" to every
  plane still joined to that clock — so when a retained plane reactivated for
  an idle capture refresh it painted the SOURCE capture (the list row) over
  the destination for a frame. Planes now leave the live clock as soon as the
  session reaches `complete`, pinned to the endpoint the flight came to rest
  on (1 for an open, 0 for a close), which is also the phase the park is
  scheduled from.

## [4.0.0-rc.15] - 2026-07-31

### Changed

- Requires core `0.9.0-rc0-fabric.11`, which stops idle capture refreshes from
  concealing live endpoints (see its changelog: overlapping app UI was being
  covered by overlay clones for ~300ms per refresh).

## [4.0.0-rc.14] - 2026-07-31

### Fixed

- The `interacting` phase gains a watchdog (`interactiveTimeoutMs`, default
  30s): a public interactive caller that never settles can no longer wedge the
  coordinator permanently.
- `sceneTravelTarget` invalidates on provider-root size changes (rotation /
  resize) after capture — the close falls back to the classic dissolve instead
  of flying to a stale rect; the ready-fallback worklets now restore the full
  identity key set.
- A downward drag started while availability reads "settling" with nothing
  actually settling is released to the scroll view instead of being swallowed
  for the rest of the touch.
- Package-boundary gate derives expected versions from the manifest; scene
  travel, the progress hub, and activationAxis gain dedicated unit coverage
  (201 tests).

## [4.0.0-rc.13] - 2026-07-30

### Added

- The provider adopts the primitive's single-clock progress hub on iOS: one
  Fabric commit per frame fans progress out natively to every element plane
  of the active session, with per-plane progress as the automatic fallback
  on Android and pre-hub binaries. A hub lives as long as its retained
  plane-set and holds a parked clock while no session owns the set, so the
  idle progress reset can never snap dormant planes back to their START
  rasters.

- **Opens are interruptible at motion-complete.** Dismiss availability used to
  land only after the completed open's full teardown — restoration, the idle
  progress-reset acknowledgement, two idle boundaries and an invisible prearm
  cycle (~1.3–2.8 s after tap). At motion-complete the open session already
  *is* a return capsule (immutable STARTs, concrete ready END identities), so
  a close arriving in that settle window now converts the open in place: a new
  `interrupt-open` state transition atomically replaces the finished open with
  a retained close built from the open's own elements — same native hosts,
  same transition ids, reactivated through the standard dormant/rearm
  sequence. Availability publishes at the first commit after the last motion
  frame, so a touch the tri-state pan kept PENDING through the flight activates
  there with its accumulated travel and the live scene follows the finger while
  the END pixels rearm. Programmatic closes (back button, `begin`) in the
  settle window convert and fly the same way; a cancelled interrupted close
  re-retains the capsule with its freshly rearmed capture, so the next drag is
  finger-synchronous. Public interactive callers and reduced motion keep their
  strict paths. Full design — including the mid-`animating` "reverse-open"
  follow-up and why the retained-close route cannot run mid-flight — in
  `docs/INTERRUPTIBLE.md`.

### Changed

- **One whole-window raster per open, not two.** The second root capture (the
  immutable destination residual, taken after destination leases were ready)
  is retired from the open's pre-motion critical path. The backdrop is now
  one-sided for its whole life: captured once as the source residual and drawn
  `fade-out` — at progress p it fades at opacity 1−p over the live destination
  beneath, which carries pixel-identical content with the same shared-element
  holes, so the reveal is exact. The scene-travel close already drew only the
  source residual, and the fallback dissolve close now fades it over the
  *live* detail (strictly fresher than the retired raster). Prearm/rearm no
  longer refresh a backdrop END. `capturing-backdrop` therefore appears once
  per open in `onTiming` phase dwell. Trade-off: a destination mutation racing
  the flight becomes visible behind the flying card instead of after it;
  publication-gated apps are unaffected.

### Added

- **The whole screen now travels as the card on close.** A closing scene
  becomes a shrinking rounded WINDOW that morphs from fullscreen onto the
  measured source-card rect (the reference card-close), its content easing to
  the card's width scale with progressively clipped overflow — so transaction
  rows and every other non-shared pixel ride the card instead of dissolving
  in place. Works for button closes, drag commits (composed pointwise with
  the drag transform on one clock), and cancels; the close backdrop plane
  stays mounted for its capture lifecycle but paints nothing. Falls back to
  the classic dissolve when no source rect was measured, and reduced motion
  is unaffected.

- `activationAxis` on dismiss options (`"down"` default, `"any"`): on `"any"`,
  a lateral first movement grabs the card exactly like a downward one — the
  photo-viewer feel — and lateral travel/velocity counts toward the dismiss
  commit (judged on total travel, so a diagonal or sideways fling dismisses).
  Upward intent always stays with the scroll view. The default is unchanged so
  screens with horizontal pagers keep their touches.

### Fixed

- **An eager drag right after arriving no longer dies.** Dismiss availability
  lands only when the opening flight retains its return point — roughly a
  second after the screen settles — and a touch inside that window was failed
  terminally. A registered-but-settling screen now keeps the touch PENDING
  instead: if readiness lands while the finger is still down (it routinely
  does), the drag activates mid-touch with its accumulated travel, so holding
  the card through the settle "catches" it instead of doing nothing. A screen
  with no dismiss registration at all still fails the touch immediately, so
  scrolling pays nothing new.

- **A held card now actually moves.** The drag transform was applied only to the
  overlay's raster planes, but a close conceals just the DECLARED endpoints — so
  everything else on the screen was live pixels the overlay could not reach, and
  the shared elements flew off a screen that sat perfectly still. The live scene
  now carries the same transform, published through the coordinator as
  `dragX`/`dragY`/`dragScale` plus the `draggableRoute` it applies to. A scene
  that cannot be dragged never mentions those values in its worklet closure, so
  it pays no per-frame cost for them.
- **The dismiss gesture no longer kills the finger on a jittery first sample.**
  The lateral release now waits until the touch has travelled far enough to have
  a direction at all; previously a few pixels of noise in any non-downward
  direction called `stateManager.fail()`, which is terminal for that touch with
  no retry. That was much of why the gesture felt dead.
- **A settled detail screen can be grabbed again.** The scroll guard refused a
  drag at any offset above half a pixel, so the smallest inertial drift left the
  card ungrabbable. It now tolerates 4pt, and applies at the moment of the grab
  only — once the card is held, scroll position is irrelevant to it.

### Added

- The card is now dragged rather than swiped away. Activation is unchanged and
  still requires a downward intent, so vertical scrolling and horizontal pagers
  keep their touches — but once the card is grabbed it follows the finger in two
  dimensions and shrinks as it travels, instead of being pinned to a single
  vertical axis. Lateral travel is unresisted; travel back above the open
  position is rubber-banded, since there is nothing above it to move toward.
- `dismissDragScaleFloor` on `Provider` (default `0.86`) sets how small a held
  card gets once it has been dragged a full dismiss distance in any direction.
  `1` opts out of the shrink and leaves a pure translation.

### Changed

- A held card no longer interpolates toward the source rect. The scene backdrop
  keeps following the downward channel — so the source scene dissolves in behind
  the card by exactly how far the drag has travelled — while the card planes are
  held out of the flight for as long as the finger owns them. Driving both from
  one clock is what made the previous gesture read as a swipe: the card was
  travelling toward wherever the list row happened to be, which is not under the
  finger, so it could only be allowed to move on the one axis where those two
  paths roughly agreed.
- Only the card planes carry the drag transform; the scene backdrop is
  deliberately left in place. Translating it too would carry the revealed source
  scene along with the card and expose the bare provider background at the
  trailing edge.
- Release rejoins the two channels continuously rather than switching between
  them. The drag transform and the card's share of the flight settle on one
  spring with one duration, so a committed dismiss sheds its translation and
  scale at exactly the rate it travels to the source rect. Off a drag both
  clocks are identical, so automatic flights are byte-for-byte unchanged.

### Fixed

- Registering shared elements no longer costs a route snapshot per read.
  `registerScene`/`registerElement` compared identity by materializing a
  `RouteSnapshot` — which allocates a `Map` of every element in the route —
  twice per call, once before and once after. Registration runs once per shared
  element and sits on the pre-motion critical path, so mounting a scene was
  quadratic in its own element count: a destination with 90 shared elements paid
  tens of thousands of `Map` insertions, and hundreds of `Map` allocations, in
  the window the user experiences as the transition hesitating. Both reads are
  now O(1) via `SharedElementRegistry.peekAncestor`/`peekElement`, which mirror
  what a snapshot exposes for one key.
- `SharedElement` no longer re-renders on every phase transition.
  `CoordinatorContextValue` necessarily changes identity whenever the session
  phase, direction, failure or `sceneRole` changes, and every element subscribed
  to it — so an opening's ~8 phase transitions re-rendered every shared element
  on the destination, again inside the pre-roll. Elements now subscribe to a new
  `CoordinatorRegistrationContext` that is stable for the provider's lifetime.

  A consumer that renders `SharedElement` under a hand-built
  `CoordinatorContext.Provider` (rather than under `Provider`) must now also
  provide `CoordinatorRegistrationContext`.

### Added

- `SharedTransitionProvider` accepts `onTiming`, which reports once per session
  where that session's time went: `sourceMs` (source captures plus the source
  whole-window residual, before navigation), `destinationMs` (the destination
  screen's first render, its endpoint captures, and the destination
  whole-window residual), `flightMs` (the only interval the user sees moving),
  `tailMs` (post-motion, with the input shield still up), per-phase dwell times,
  and the failure code when one occurred. It costs nothing when unset — no
  timestamps are taken and no objects are built.

  `sourceMs` and `destinationMs` are null on every close, and on any session
  that failed before dispatching navigation: only an open dispatches from
  `source-ready`, where the dispatch genuinely splits the pre-roll. The report
  is delivered on a later task than the one that clears the session, so a
  handler cannot extend the `tailMs` it is reporting.

  This exists because a stall before motion and a phase timeout are visually
  indistinguishable: both present as dead time followed by the screen simply
  being there, and they have unrelated fixes. Measure before attributing a slow
  transition to the clock.

## [4.0.0-rc.12] - 2026-07-29

Published on core `fabric.8`. **History correction:** rc.11 and rc.12 were
published without their own changelog entries; the work landed across both
was later squashed into the [4.0.0-rc.13](#4000-rc13---2026-07-30) entry
above instead of being split out retroactively. This stub exists so the
version history does not silently skip a version that was actually
published. See rc.13 for the changes.

## [4.0.0-rc.11] - 2026-07-28

Published on core `fabric.8`. See the history-correction note on
[4.0.0-rc.12](#4000-rc12---2026-07-29) above — its changes are also
documented under rc.13.

## [4.0.0-rc.10] - 2026-07-25

### Changed

- Automatic flights are critically damped and use an emphasized-decelerate
  timing curve. An underdamped spring reached its target well before `duration`
  elapsed and `overshootClamping` ended the animation at that first arrival, so
  the visible flight was materially shorter than the one the caller asked for —
  a card-to-screen expansion read as a snap rather than an expand. The timing
  branch had the same problem for a different reason: `(0.22, 1, 0.36, 1)` puts
  roughly 40% of the travel in the first 10% of the duration. The clock is now
  monotonic, so `duration` is what the user sees.
- Default flight durations are 440ms (open) and 360ms (close), down from 650 and
  520. The previous values were chosen against a curve that never spent them.
- `SharedTransitionProvider` accepts `openDurationMs` and `closeDurationMs` so
  this can be tuned per app without a release.

### Fixed

- Interactive dismissal no longer refuses a live finger while its retained
  capture is unparked. Availability now distinguishes "a return point exists"
  from "its END is already parked": the former activates the pan and rearms on
  demand, the latter is finger-synchronous from the first frame. Previously the
  pan hard-failed its first move sample unless an invisible capture cycle
  happened to have finished, which made drag-to-dismiss silently dead for the
  first frames after every arrival, for the whole of every content
  invalidation, and after any scroll away from the top.
- A drag that lands while the idle prearm owns the coordinator lock is
  activated and replayed with its original options instead of being dropped, so
  a coalesced pan keeps its terminal guard.
- An on-demand rearm publishes the translation the finger accumulated while the
  capture was refreshing, so the surface catches up to the finger instead of
  trailing it by that distance for the rest of the drag.
- A retained capsule still matches its close descriptor when an `optionalSource`
  element was trimmed at open time. An opening retains only what it captured
  while the close descriptor is written once for the full element list, so any
  entity with a virtualized or overflowed endpoint — an avatar past a stack's
  visible limit, a recycled row — had interactive dismissal permanently
  disabled.
- The dismiss pan judges a lateral drift by direction rather than an absolute
  12px budget, so an arcing thumb no longer kills a clearly downward drag.
- A prearmed retained close no longer starts its clock in the same commit that
  first publishes its overlay props. Reanimated timestamps t0 at first
  evaluation, so the head of that flight was spent on frames Fabric had not
  drawn yet and the visible remainder played out compressed.
- Destination endpoints reach the reducer from a layout effect rather than a
  passive one, removing a paint per registry publication from the pre-motion
  critical path.
- `@hwhh/react-native-shared-element` is documented as `0.9.0-rc0-fabric.8`
  throughout, matching the manifest.

## [4.0.0-rc.9] - 2026-07-21

### Fixed

- The dismiss pan no longer fails itself one commit after activation. Gesture
  availability now only gates *starting* a drag: once the pan has activated,
  `begin()` locking the session (which recomputes `canBeginInteractive()` to
  false and zeroes the availability flags) can no longer fail the live gesture,
  so deliberate slow drags survive instead of snapping back mid-touch.
- A second finger touching down mid-drag no longer re-seeds the gesture start
  point or clears the activation latch.
- Interactive dismiss releases always settle with the bounded spring so the
  finger's release velocity carries into the terminal animation. The session's
  configured `motion` still shapes automatic flights; previously a `timing`
  session discarded velocity at finger-up, producing a visible speed kink.
- The legacy JS-stack binding tracks focus by route *key* instead of route
  *name*. Stacks that push the same screen type repeatedly no longer corrupt
  focus tracking on pop.
- Scene opacity mappers for background/idle scenes no longer capture the
  progress shared value, so Reanimated stops evaluating them on every flight
  frame.
- The animating-phase watchdog budgets for the spring settling envelope on
  interactive sessions (whose releases always settle with the spring).

## [4.0.0-rc.8] - 2026-07-16

### Fixed

- Interactive native-stack dismissal now starts its terminal spring or timing
  animation on the UI thread at finger-up. A busy JavaScript runtime can no
  longer pause the card before it restores or commits.
- A release that reaches the UI runtime before React publishes the interactive
  session keeps its terminal progress. Late activation cannot overwrite that
  clock with the final drag sample, eliminating restore snaps.

## [4.0.0-rc.7] - 2026-07-16

### Changed

- Native-stack backdrops now use the primitive's retained native-hierarchy
  capture mode instead of an opaque staging cover or an experimental live mode.
- A backdrop owns immutable source and destination residual captures. Semantic
  elements and their chrome fly above that paired crossfade while live route
  scenes remain opaque, so one compositor—not nested scene opacity—owns the
  handoff.
- Retained closes refresh the destination residual only after foreground and
  surface END leases are ready, preserving continuity after the detail screen
  scrolls or changes.
- Retained END pixels now refresh and park at a committed idle boundary. The
  package-owned dismiss gesture reuses that capture from its first frame,
  preserving all finger travel instead of anchoring after a late rearm.
- `useSharedTransitionDismiss` accepts `refreshKey`; scroll-top and route
  refocus also invalidate the parked capture automatically. Queued app
  publications flush before prearm, and a navigation tap during that invisible
  maintenance is replayed exactly once afterward.

### Fixed

- Opening and closing no longer blank the visible source while a full-scene
  backdrop is prepared, preserving native-rendered and effect-backed pixels.
- Dormant retained captures stay pinned at progress `1`, and closing derives
  reverse progress directly on the UI thread. A rearmed close therefore cannot
  briefly render the retained full-screen backdrop at its source-card endpoint.
- A completed session stays locked until the UI thread parks active progress at
  `0` and acknowledges the idle baseline. Consecutive opens and closes therefore
  mount at their source frame, and a prearmed dismiss remains the only writer
  that can activate the next interactive clock.
- Destination controls, body content, and backgrounds no longer appear in a
  final-frame swap or disappear before close motion; they crossfade as the
  residual scene behind the shared card.

## [4.0.0-rc.6] - 2026-07-14

### Added

- Native-stack openings retain an immutable return capsule, so the same native
  captures and exact endpoint identities drive a symmetric close without
  depending on a detached or virtualized source screen.
- `useSharedTransitionDismiss` coordinates a full-screen downward drag with
  optional UI-thread scroll-offset arbitration. Release velocity feeds the same
  session spring used by automatic motion.
- Element configs accept a `surface` composition layer below semantic title,
  amount, and avatar lanes.

### Changed

- Coordinated destinations are ordinary native-stack `card` screens. The
  provider-root compositor replaces the former transparent-modal contract while
  navigator animation and its competing gesture remain disabled.
- Foreground elements capture first, surface owners capture with their nested
  semantic pixels leased out, and the scene backdrop captures last. The
  cumulative leases prevent doubled text, avatars, and translucent card edges.
- Opening reveals the live destination beneath the still-opaque backdrop once
  exact destinations are ready; retained close MOVE lanes render refreshed END
  pixels while geometry returns to START.

### Fixed

- Interactive tracking no longer shares the animation deadline, so a held drag
  cannot time out. Capture failures cancel tentative dismissals, failed pops
  release coordinator ownership, and input is shielded after finger-up through
  navigation restoration.

## [4.0.0-rc.5] - 2026-07-14

### Added

- Native-stack `Provider` accepts one session-wide `motion` policy. `timing`
  remains the compatibility default; `spring` uses a bounded duration-based
  Reanimated spring for every shared element and the route composition clock.
- Element configs accept `optionalSource: true` for virtualized semantic parts.
  An absent optional source is skipped before capture while every mounted
  sibling retains the exact lifecycle protocol; an all-optional miss uses the
  ordinary navigation fallback without reporting a transition failure.

### Fixed

- Route opacity now treats non-finite progress as zero and clamps the shared
  clock to unit progress, preventing invalid animation samples from blanking a
  scene.

## [4.0.0-rc.4] - 2026-07-14

### Fixed

- `Scene` and `SharedElement` now republish their retained exact nodes when
  React Activity reconnects a paused tab's effects. The paired core
  `0.9.0-rc0-fabric.5` release preserves a registration only when the identical
  Fabric host ref reconnects, so resumed first-card presses animate without
  weakening replacement-generation protection.
- Native-stack restoration remains bound to the endpoint identities captured by
  the active session. Replacement registry publications are ignored after
  restoration begins, allowing the original native acknowledgements to finish
  a deferred close without waiting for the timeout.

### Changed

- The coordinator now requires the exact core `0.9.0-rc0-fabric.5` lifecycle
  protocol.

## [4.0.0-rc.3] - 2026-07-13

### Fixed

- Native-stack sessions now retain an already-captured destination across a
  transient null registry publication. Exact non-null identity or generation
  changes still invalidate the session, preserving stale-node protection.
- The coordinator now requires core `0.9.0-rc0-fabric.4`, whose Android host
  distinguishes native-only detach from final Fabric disposal without redundant
  teardown events.

## [4.0.0-rc.2] - 2026-07-13

### Changed

- The root-surface transition overlay now absorbs input for the complete session
  on iOS and Android, including native-stack controls outside the provider's
  React subtree. Navigation input is restored after endpoint restoration as
  before; the public API and accessibility contract are unchanged.

## [4.0.0-rc.1] - 2026-07-11

### Added

- A navigator-neutral `/native-stack` coordinator for app-owned React Navigation
  7/8 native stacks. It snapshots exact Fabric identities, enforces source and
  destination readiness barriers, and drives every element in a session from one
  Reanimated UI-thread clock.
- Bounded capture, destination, animation, close-remount, and restoration phases
  with one-shot action/fallback ownership and typed failure telemetry.
- Atomic input and accessibility gating for the navigation subtree while native
  endpoint visibility is leased.
- Explicit `/js-stack` and `/native-stack` package entry points.

### Changed

- The root remains the upstream-compatible React Navigation JS-stack API. Its
  route state machine now follows the v7/v8 focus/transition event ordering.
- React Navigation 4 and the stale `build/v4` surface are no longer shipped.
- The native-stack coordinator requires the exact
  `react-native-shared-element@0.9.0-rc0-fabric.3` protocol.
- Coordinator ownership is released before the public phase becomes idle, so a
  queued hardware-back action cannot observe an idle-but-locked state.

### Compatibility

- React Native 0.86 Fabric; iOS 16.4+; Android API 24+.
- Native-stack: Reanimated 4.5+ and Worklets 0.10+.
- JS-stack: React Navigation 7/8 and a transform-free Android card interpolator.
- Interactive native-stack swipe progress is not exposed by React Navigation;
  coordinated routes therefore disable that competing gesture. The JS-stack
  adapter retains gesture-driven compatibility.

---

# [3.1.3](https://github.com/IjzerenHein/react-navigation-shared-element/compare/v3.1.2...v3.1.3) (2021-09-01)

### Bug Fixes

- Fix double-tap on bottom tab not resetting navigation (V5/6) (#191 thanks @Whichoney)
- Fix `<StackView>` not wrapped in `<NavigationContent>` (V5/6)

# [3.1.2](https://github.com/IjzerenHein/react-navigation-shared-element/compare/v2.3.0...v3.1.2) (2021-08-19)

### Features

- Suppport for react-navigation 5 & 6 🚀
- Unifies codebase to support both the react-navigation 4 and 5/6 APIs
- New `example` app to showcase and test navigation scenarios
- Recommended upgrading to react-native-shared-element@0.8.x for the latest bug-fixes

### Breaking changes

- React navigation 4 is now supported through the `createSharedElementStackNavigator/build/v4` import
- `sharedElements` function replaces `navigation/otherNavigation` by `route/otherRoute` arguments
- See migration guide in `./docs/Migration.md` for upgrading instructions

### Bug Fixes

- Fixes blink artefact on Android transitions (disables `detachInactiveScreens` by default on Android)

# [2.3.0](https://github.com/IjzerenHein/react-navigation-shared-element/compare/v2.2.0...v2.3.0) (2020-04-13)

### Features

- Add ‘debug’ option to `createSharedElementStackNavigator`
- Add new example/test app in `./example`
- Updated internal tooling to use `expo-module-scripts`

### Bug Fixes

- Fix back navigation no longer working with latest navigation/stack
- Fix element stuck after navigating back on nested navigators
- Fix transition when starting a new transition before previous had ended
- Fix result typings for `createSharedElementStackNavigator`

# [2.2.0](https://github.com/IjzerenHein/react-navigation-shared-element/compare/v2.1.0...v2.2.0) (2020-03-15)

### Bug Fixes

- Fix `defaultNavigationOptions` when it's a function. (thanks @praveen-me)

# [2.1.0](https://github.com/IjzerenHein/react-navigation-shared-element/compare/v2.0.2...v2.1.0) (2020-02-22)

### Bug Fixes

- Fix no transition when navigators are nested inside `createSharedElementStackNavigator`.
- Fix exception when nesting a Navigator inside `createSharedElementStackNavigator`.

## [2.0.2](https://github.com/IjzerenHein/react-navigation-shared-element/compare/v2.0.1...v2.0.2) (2020-02-13)

### Bug Fixes

- Fix `defaultNavigationOptions` settings not working for `createSharedElementStackNavigator`
- Add missing typings to `createSharedElementStackNavigator` for routeConfig and navigatorConfig.

## [2.0.1](https://github.com/IjzerenHein/react-navigation-shared-element/compare/v2.0.0...v2.0.1) (2020-02-09)

- Add support for react-navigation-stack@2
- Add support for nested navigators

### BREAKING CHANGES

- The `createSharedElementStackNavigator` function has changed. It no longer takes the `createStackNavigator` function as an input.

Previous (v1):

```js
import { createSharedElementStackNavigator } from 'react-navigation-shared-element';
import { createStackNavigator } from 'react-navigation-stack';

const stackNav = createSharedElementStackNavigator(
  createStackNavigator,
  {
    Main: MainScreen,
    ...
  },
  {...}
);
```

Now (v2):

```js
import { createSharedElementStackNavigator } from 'react-navigation-shared-element';

const stackNav = createSharedElementStackNavigator(
  {
    Main: MainScreen,
    ...
  },
  {...}
);
```

# [1.0.0](https://github.com/IjzerenHein/react-navigation-shared-element/compare/v0.5.0...v1.0.0) (2020-01-26)

- update major version to `1` to correspond to `react-navigation-stack@1`

### Bug Fixes

- fixed type information on `SharedElement` to support all underlying props (thanks @iamsuneeth)

# [0.5.0](https://github.com/IjzerenHein/react-navigation-shared-element/compare/v0.4.6...v0.5.0) (2019-09-06)

### chore

- renamed package to `react-navigation-shared-element` ([47f6a8a](https://github.com/IjzerenHein/react-navigation-shared-element/commit/47f6a8a))

### BREAKING CHANGES

- The package has been renamed to `react-navigation-shared-element`

## [0.4.5](https://github.com/IjzerenHein/react-navigation-shared-element/compare/v0.4.4...v0.4.5) (2019-09-04)

### Bug Fixes

- fixed no transition on initial route ([edde1d1](https://github.com/IjzerenHein/react-navigation-shared-element/commit/edde1d1))

## [0.4.4](https://github.com/IjzerenHein/react-navigation-shared-element/compare/v0.4.3...v0.4.4) (2019-09-03)

### Bug Fixes

- fixed no or stale transition when switching route (goBack) too fast ([f154a93](https://github.com/IjzerenHein/react-navigation-shared-element/commit/f154a93))

## [0.4.3](https://github.com/IjzerenHein/react-navigation-shared-element/compare/v0.4.2...v0.4.3) (2019-09-02)

### Bug Fixes

- fixed animation/resize/align fields & typing information ([df11a0f](https://github.com/IjzerenHein/react-navigation-shared-element/commit/df11a0f))

## [0.4.2](https://github.com/IjzerenHein/react-navigation-shared-element/compare/v0.4.1...v0.4.2) (2019-09-02)

### Bug Fixes

- fixed `onTransitionStart` exception ([5adb650](https://github.com/IjzerenHein/react-navigation-shared-element/commit/5adb650))

## [0.4.1](https://github.com/IjzerenHein/react-navigation-shared-element/compare/v0.4.0...v0.4.1) (2019-09-01)

# [0.4.0](https://github.com/IjzerenHein/react-navigation-shared-element/compare/v0.3.3...v0.4.0) (2019-09-01)

### Bug Fixes

- fixed `navigation.setParams` not working ([c0a5f6a](https://github.com/IjzerenHein/react-navigation-shared-element/commit/c0a5f6a))

### Features

- added new API which supports pop as well ([9c4136d](https://github.com/IjzerenHein/react-navigation-shared-element/commit/9c4136d))

### BREAKING CHANGES

- The old API where the shared elements could be passed as props has been dropped. Instead you should define a static variable called `sharedElements` on your Screen component. That variable can be either a function or a static array. See the README for more details

## [0.3.3](https://github.com/IjzerenHein/react-navigation-shared-element/compare/v0.3.2...v0.3.3) (2019-08-30)

### Bug Fixes

- fixed transitions not triggering in release builds ([56b11d3](https://github.com/IjzerenHein/react-navigation-shared-element/commit/56b11d3))

## [0.3.2](https://github.com/IjzerenHein/react-navigation-shared-element/compare/v0.3.1...v0.3.2) (2019-08-30)

### Bug Fixes

- fixed funky transition stuff from happening when popping a route ([4567dc6](https://github.com/IjzerenHein/react-navigation-shared-element/commit/4567dc6))
- fixed routeConfigs that used {screen: Component} style config ([00c74a5](https://github.com/IjzerenHein/react-navigation-shared-element/commit/00c74a5))

## [0.3.1](https://github.com/IjzerenHein/react-navigation-shared-element/compare/v0.3.0...v0.3.1) (2019-08-29)

### Features

- added support for nested stack navigators ([69ddd7a](https://github.com/IjzerenHein/react-navigation-shared-element/commit/69ddd7a))

# [0.3.0](https://github.com/IjzerenHein/react-navigation-shared-element/compare/v0.2.1...v0.3.0) (2019-08-29)

### Initial release
