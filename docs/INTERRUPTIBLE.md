# Interruptible opens

A drag that starts while the opening flight is still animating — or while its
teardown is settling — should grab the card and reverse it into a close,
instead of waiting for the full teardown + idle-prearm pipeline to publish
dismiss availability.

This document records the design in two parts:

1. **What shipped**: interception during the open's settle window (motion
   complete, return capsule not yet retained), by converting the completed
   open session in place into a retained close session that reuses the open's
   already-captured planes. Availability now lands at motion-complete instead
   of after restoration + idle acknowledgement + idle boundary + prearm.
2. **The full design**: true mid-`animating` reversal ("reverse-open"), with
   the analysis of why the shipped conversion cannot simply be moved earlier
   into the flight, and what the sound mid-flight version requires instead.

It closes with the GOAL B investigation (the second whole-window backdrop
raster) and the decision taken there.

## Background: where the old latency came from

After an open's flight ends, dismiss availability required this pipeline:

```
finish-motion            (motion complete; elements set inactive)
  → restoring            (one native visibility-restore round trip per element)
  → complete             (all `restored` pulses received)
  → scheduleIdleProgressReset   (UI round trip: park progress at 0, ack to JS)
  → ack                  (retain the return capsule, clear the session, unlock)
  → idle boundary        (busy → published → settled; ≥2 effect passes)
  → idle prearm          (a full invisible session: reactivate every plane,
                          re-capture every END, park, restore — several native
                          round trips)
  → captureReady         (dismiss becomes finger-synchronous)
```

`hasInteractiveReturnPoint` — the gate for `gestureAvailable = 1` — needed a
retained capsule **and** an unlocked coordinator, which exists only from the
ack onward; the tri-state gesture kept a touch inside that window `PENDING`
(2) rather than failing it, but the touch could not activate until the whole
pipe drained: ~1.3–2.8 s after the tap in practice.

The observation that unlocks everything: **at motion-complete the open session
already contains a complete return capsule.** Every element holds an immutable
START capture and a concrete, ready END identity — they were required for the
flight itself — and the retained-close machinery (`createRetainedCloseSession`)
is deliberately built to consume exactly that element array, preserving native
`transitionId` identity so React keeps the same native hosts mounted. Nothing
about the close needs the ack, the idle boundary, or the prearm to have
happened first; the prearm exists only to make the *first frame*
finger-synchronous (parked END pixels), and the on-demand late-rearm path
(`allowLateRearm`) already covers the unparked case for a live finger.

## What shipped: settle-window conversion

### The state-machine change

One new action:

```ts
{ type: "interrupt-open"; sessionId: number; session: SharedTransitionSession }
```

It atomically replaces a **cleanly finished** open with a retained close
session built from the open's own elements. `canInterruptOpenSession` defines
"cleanly finished", and is shared by the reducer guard, the provider's
availability carve-out, and `createInterruptedReturnCapsule`:

- `direction === "open"`, not retained;
- `phase === "restoring"` or `"complete"` — i.e. motion is over. During both
  phases the session is inactive (`active: false`), so every native host has
  already performed its **synchronous** restore-and-retain (the primitive
  restores endpoints and retains the capture inside `setActive:NO`; the JS
  `restored` pulses are notifications, not prerequisites);
- no failure, outcome not cancelled;
- navigation already dispatched (`action` / `fallback`) — the push happened,
  so the close must exist to undo it;
- a backdrop element exists (see "why a backdrop is required" below);
- every semantic element has a concrete END (guaranteed for a clean open, but
  asserted locally).

The replacement session is a bog-standard retained close
(`createRetainedCloseSession`, `prearmed: false`, phase `rearming`): the same
`SessionElement` objects, the same `transitionId`s, START/END untouched. From
the reducer's point of view the interrupted path is
`open @ restoring|complete → close @ rearming`, and everything downstream —
rearm pulses, `ready`, `interacting`/`animating`, `committing-navigation`,
`destination-revealed`, restore, clear, cancelled-close capsule re-retention —
is the existing retained-close lifecycle, byte for byte.

### Reusing the planes without re-capture

No re-capture is needed to *start* the close. The native hosts stay mounted
(same keys), their START captures are retained, and their END identities are
the exact nodes the open captured. Because the open's MOVE lanes are permitted
to capture only START pixels, the converted close begins non-prearmed
(`rearming`), which renders the planes with `refreshRetainedEnd` — the
primitive's retained-reactivation path re-captures END pixels on demand while
keeping the plane hidden (`_outerStyleView.hidden` during refresh). This is
the *identical* native sequence as the existing on-demand late-rearm drag
(dormant capsule, unparked END), which is already exercised on both platforms.
The only novelty is that fewer commits separate `active: false` from
`active: true`; the primitive's restore is synchronous in the prop setter, so
there is no mid-restore state to race.

While the rearm is in flight the user is not waiting: `draggableRoute` and
`closingRoute` publish with the conversion commit, so the **live detail scene**
carries the drag transform (and the shrinking scene-travel window) from the
first moved frame. The planes join when their refresh lands, exactly as in the
late-rearm drag today.

### Progress hand-off

At motion-complete, open progress is parked at `p = 1`, and the close's plane
clocks are derived reversals (`1 - progress`). The hand-off is therefore the
degenerate, exact case of "open progress p becomes close progress 1 − p": the
conversion parks `progress` at `0` on the UI runtime
(`parkProgressForConversion`, scheduled *before* the session swap is
dispatched), and the close planes read `1 - 0 = 1` — the END rect — which is
where the open left them. No frame can render a wrong composition in between:

- the open's planes are inactive during `restoring`/`complete` (hidden, live
  pixels restored), so parking the shared clock is invisible;
- the converted close's planes stay natively hidden while their retained
  reactivation refreshes, and by the time they show, the park has run
  (`scheduleOnUI` is FIFO and the activation worklet is scheduled strictly
  later, from the `ready` phase).

One guard matters: if the finger has **already released** by the time the park
worklet runs, the release's terminal settle (started on the UI runtime at
`onEnd`) owns the clock, and its targets are already correct under close
semantics (commit → 1, cancel → 0, seeded from `gestureProgress`). The park
therefore skips when `gestureSettled` is set for an interactive conversion —
cancelling that settle would strand the session in `animating` until the
watchdog. Automatic conversions always park (a stale `gestureSettled` from a
long-past drag must not leave `progress` at 1, or the close spring would start
at its target and snap).

Interactive tracking then flows through the existing late-rearm activation:
at `ready`, `activatePrearmedDismissProgress` publishes the drag's full
accumulated travel into `progress`, so the surface catches up to the finger
and stays under it.

### Navigation

The open's navigation already committed (its gate was claimed at
`source-ready`). The conversion installs a **new** `NavigationGate` holding
the close request's `action`/`fallback` — for the package pan that is the
dismiss registration's `dispatchDismiss`, which arms `skipNextRemoval` and
dispatches `goBack`. A committed converted close claims it from
`committing-navigation` exactly like any retained close; a cancelled one never
claims it, and the ack re-retains the synthesized capsule with
`captureReady: true` (its ENDs were just refreshed by the rearm), so the next
drag is finger-synchronous.

Bookkeeping handed over inside `begin()`'s conversion branch, in order:

1. `pendingIdleProgressReset.current = null` — the completed open may already
   have scheduled its idle progress reset. Neutering the pending record makes
   the eventual UI acknowledgement a no-op (it re-checks the record and the
   session id), while the reset worklet itself — if it still runs — only parks
   progress at 0, which is the close's correct baseline anyway. Without this,
   the pending record would also deadlock the *close's* own eventual idle
   reset, which early-returns while any record exists.
2. `emitTiming(openSession)` before `beginTiming(closeSession)` — the open
   reports a complete timing record (its tail simply ends at interception).
3. `callbacks.current` is replaced with the close's gate; the open can no
   longer fail (terminal phases have no timeout) and its gate was already
   claimed, so nothing can double-dispatch.
4. `returningCapsule.current` = the synthesized capsule
   (`createInterruptedReturnCapsule`), so cancel-restoration works.
5. `sceneTravelTarget` publishes from `surfaceStartRects` — the rects persist
   per `transitionId` for exactly as long as the planes are mounted, and the
   planes never unmounted.

The coordinator lock is *kept* (it was held by the open; the close inherits
it), and `nextSessionId` advances, so every existing "one visible session"
invariant holds.

### Gesture availability semantics

`gestureAvailable` keeps its tri-state meaning; only the boundary moved:

- `0` — no dismiss registration: fail the touch immediately (scrolling pays
  nothing).
- `2` — registered but settling. This now covers only `begin()` →
  end-of-motion. A touch during the flight stays PENDING.
- `1` — a return point exists **or the live open session is itself
  interceptable** (`canInterruptOpenSession` + descriptor match via
  `returnCapsuleMatches` on the synthesized capsule). Publishes at the
  `restoring` commit — the first commit after the last motion frame.

The practical consequence for a mid-flight grab: the touch goes PENDING during
`animating` (as before), and activates at the `restoring` commit — so holding
a card mid-flight now catches it the instant the motion lands, with all
accumulated travel, instead of ~1–2 s later. `canBeginInteractive` (the public
"finger-synchronous right now" probe) is unchanged and still requires a parked
capture.

### Scene travel composition

Nothing new was needed. The conversion produces a normal retained close, so
the closing (previously entering) scene travels as the shrinking rounded
window onto `sceneTravelTarget` exactly as a post-idle close does; the close
backdrop renders `fade-out` (the only source of list pixels); every
non-traveling scene worklet variant still returns its full identity style set.

**Why a backdrop is required to convert:** with a backdrop, both live routes
render at opacity 1 (`sceneRole` → "background") and the overlay owns the
crossfade, so parking the shared clock between conversion commits changes no
visible pixel. Without a backdrop, the entering scene's opacity follows
`progress` directly, and the park would blank the live detail for the frames
before the close session's `exiting` role takes over. Backdropless providers
(root capture unavailable) therefore keep the previous deferred-close
behavior; `begin()` refuses and the removal hook's idle retry handles it.

### Failure modes

- Conversion predicate and reducer guard are the same function evaluated on
  the same object within one synchronous JS task, so a refused `interrupt-open`
  dispatch is unreachable by construction (the guard remains as
  defense-in-depth).
- A converted close that fails mid-rearm takes the standard interactive-close
  failure path: outcome `cancelled`, progress parked at 0 (stay on detail),
  capsule dropped, ordinary navigation takes over. Bounded, no dead ends.
- Reduced motion never reaches conversion (`hasInteractiveReturnPoint` is
  false; programmatic closes under lock return `false` and replay at idle, as
  before).

### Residual risks (explicitly)

1. **One narrow UI-thread race**: if the completed open's idle-reset worklet
   was already queued *and* the user activates **and releases** the drag in
   the ≲1-frame window before that worklet runs, the reset can cancel the
   release's terminal settle; the session then stalls in `animating` until the
   animation watchdog cancels it (~1.4 s) and restores cleanly. This needs
   activation + release inside ~16 ms and is watchdog-recovered; judged
   acceptable.
2. **Quick fling during the settle window** can commit the close while the
   backdrop plane is still refreshing (hidden), briefly exposing the provider
   background behind the shrinking scene window. This artifact class is shared
   with the existing late-rearm quick-fling and lasts until the backdrop's
   refresh lands.
3. Converting during `restoring` re-activates hosts whose JS `restored`
   pulses have not arrived yet. Native has already restored synchronously
   (verified in the primitive: `setActive:NO` restores and retains inline),
   and the close reducer ignores stale `restored` pulses in `rearming`; the
   risk is confined to a hypothetical platform where restore is asynchronous —
   the failure there is a `capture-failed` → bounded cancelled close.

## The full design: mid-`animating` reversal ("reverse-open")

### Why the shipped conversion cannot simply run earlier

Running `interrupt-open` during `animating` is visually and natively unsound:

1. **Composition snap.** The retained-close rendering starts from the fully
   open composition: element planes pinned at END while held
   (`cardProgress = 0`), backdrop `fade-out` at the un-dismissed fraction
   (transparent), traveling scene fullscreen. Mid-flight at progress `p`, the
   open's overlay shows the crossfade at `p` with planes mid-path. Swapping
   rendering modes at that moment snaps the screen from "p-fraction open" to
   "fully open" in one frame, then drags back — the card visibly teleports.
2. **Rearm under live leases.** Mid-flight, every END host is concealed by its
   own active plane. Asking the primitive to `refreshRetainedEnd` would
   re-capture concealed (transparent) endpoints; the retained-reactivation
   path is only defined from the restored/dormant state.
3. **Restore/lease flapping.** The open's elements have never restored;
   flipping `active` false→true inside the same frame as an in-flight capture
   pipeline is a native sequence nothing exercises today.

### What the sound mid-flight version is instead

Do **not** change rendering modes at all. Keep the open session — planes,
clocks, `moveContent: "start"`, backdrop crossfade — and reverse its *clock*:

- **New session state**: `interaction: "interactive"` on an open, entered by a
  new action `interrupt-flight` valid only in `animating` (open, navigation
  dispatched, no failure). It cancels the progress animation at its current
  value `p₀` and marks the session `interrupted: true`. No element flag
  changes; every capture and lease stays exactly as it is.
- **Progress hand-off**: literally the same shared value. The gesture drives
  `progress` *downward* from `p₀`:
  `progress = clamp(p₀ − travel/distance, 0, 1)`. The planes keep reading raw
  `progress`, so "open progress p becomes close progress 1 − p on the same
  planes" is satisfied identically — the session is reused with direction
  semantics flipped in the *terminal handling*, not in the render path. This
  needs a gesture mode flag (a shared value read by the pan worklets) because
  today's worklets assume the close mapping (`0 = open, rising = dismissed`);
  under reverse-open the mapping is inverted and the commit threshold applies
  to `p₀ − p` travel. The free-body drag channel (`dragX/dragY/dragScale`,
  `dragHold`) is unchanged and is what keeps the card under the finger; the
  path interpolation continues beneath it at reduced weight, which is the
  iOS-native interruptible feel.
- **Release, cancel side**: spring `progress → 1` and let the *existing*
  `finish-motion` complete the open as if it was never touched. Cancel is
  free.
- **Release, commit side**: spring `progress → 0`, then a new terminal edge:
  `animating (interrupted) → committing-close-navigation`. The open's gate is
  spent, so the session must dispatch the *dismiss registration's* action
  (`goBack` with `skipNextRemoval` armed) through a second gate installed at
  interception. The reveal condition is the mirror of the retained close's:
  wait until `toRoute` (the pushed detail) unregisters while `fromRoute` (the
  list) remains, then `restoring → complete → clear` with **no capsule
  retained** (the composition ended at START; there is nothing to return to).
  At `progress = 0` the source residual covers the window and the planes sit
  at START over their concealed list twins, so the pop commits invisibly —
  the same trick the retained close uses at its END.
- **Scene travel**: none mid-flight. The reversal reads as the flight
  rewinding (planes retrace, crossfade reverses); the shrink-to-card window
  only exists for closes that start from a fully open scene. If the flight
  completes while the finger is still down (grab near `p = 1`), the session
  falls through to the shipped settle-window conversion, which then owns
  scene travel — the two mechanisms compose by phase.
- **Native safety**: zero new native sequences. No re-captures, no lease
  changes, no `active` toggles; the primitive only ever sees its progress
  input move non-monotonically, which it already supports for interactive
  closes.

Cost and why it was not shipped now: the pan worklets (`onTouchesMove`,
`onUpdate`, `onEnd`, `onFinalize`), `settleInteractiveDismissProgress`, and
the settlement recording pipeline all branch on the mode flag; the reducer
gains two actions and an inverted reveal condition; the input-shield rules
gain a phase (`animating` + interrupted must not shield). Each is mechanical
but the surface is the most delicate worklet code in the package, and every
step needs on-device validation the settle-window version does not. The
shipped version delivers the availability win and the "hold the card through
the settle and it catches" interaction; reverse-open remains the follow-up
that makes the catch instantaneous mid-flight.

## GOAL B: the second whole-window backdrop raster

### What was investigated

On every open, after destination semantic and surface leases are ready, the
provider re-captured the same stable root as an immutable *destination
residual* (`stateMachine.ts` `deriveReadiness`, "root is captured again with
destination semantic leases active"), and the backdrop crossfaded
source-residual → destination-residual above the live routes. That second
whole-window raster sat on the pre-motion critical path (`destinationMs`,
usually the largest term) and cost a full-screen bitmap per open.

### What the destination residual actually protected

1. **The open flight's reveal.** At progress `p` the backdrop drew
   `START·(1−p)` over `END·p`. But the END raster is pixel-identical to the
   live destination directly beneath it (both captured with the same leases
   active, both with the same holes where shared pixels are concealed, both
   opaque). Compositing `START·(1−p)` over the live destination is the same
   image. The only behavioral difference is that a destination mutation
   mid-flight becomes visible mid-flight instead of at session end — the exact
   trade the scene-travel close already made by showing the live closing
   scene, and the publication-gate API exists to defer such mutations either
   way.
2. **The dissolve-fallback close** (no measured surface rect) crossfaded
   detail-residual → list-residual. Under the scene-travel close the backdrop
   is forced `fade-out` and *never draws its END*; the fallback dissolve now
   draws the START residual fading in over the **live** detail — which is
   strictly fresher than a retained raster, and relies on the same fact the
   scene-travel close already relies on (the closing route stays mounted until
   `goBack` lands).
3. **The retained capsule / prearm.** The close needs current END pixels for
   its *element* planes; the backdrop's END raster was refreshed by every
   prearm but, since the fade-out close never draws it, the refresh was pure
   cost.

A one-sided `fade-out` plane animating through a session is not a novel native
mode: the degraded-close path (`Missing virtualized targets … degrade to an
in-place fade-out`) already animates end-less planes, and the fade-out opacity
mapping is direction-agnostic (`opacity = 1 − planeProgress`): the open feeds
forward progress (cover → reveal), the close feeds the reversed clock
(reveal → cover).

### Decision: shipped

The destination-residual pairing was removed. The backdrop is now one-sided
for its whole life: captured once (source residual, unchanged), `fade-out`
through the open flight, retained end-less in the capsule, drawn as `fade-out`
by both close modes, with nothing to refresh at prearm/rearm time. The
`waiting-destination` gate on the residual, the second `capturing-backdrop`
phase, and the in-flight residual-invalidation branch in `sync-destination`
were deleted with it. Consequences:

- one full-screen raster and its native round trip removed from every open's
  pre-roll (and from every prearm/rearm);
- `capturing-backdrop` now appears **once** per open in `onTiming` phase
  dwell;
- destination mutations that race the 440 ms flight are visible behind the
  flying card instead of after it (gated apps unaffected);
- the last consumer of a backdrop END is gone, which is also what makes the
  interrupted-open capsule synthesis uniform (a converted close's backdrop is
  shaped exactly like a post-idle one's).
