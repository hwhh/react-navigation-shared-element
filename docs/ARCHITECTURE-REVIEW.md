# Architecture review: the snapshot + overlay model

Written 2026-07-31 after a production device shook out a class of defects the
simulator structurally cannot show. This is the reasoning behind moving CoPAY
to a container transform, and the brief for reworking the model here.

## The model today

For each declared element the engine:

1. captures the source and destination endpoints (bitmap or replicant view),
2. conceals the live views via reference-counted visibility leases,
3. renders clones in an overlay above the whole application, interpolating
   geometry and style between the two rects,
4. restores the live views and drops the clones.

## Two consequences are structural

**Clones outrank the app's own view hierarchy.** The overlay sits above
everything, so any consumer UI that visually overlaps a flown element is
covered for exactly as long as a clone exists, and revealed when it goes. In
CoPAY a "paid" badge rendered as an absolutely-positioned sibling of an avatar
appeared to jump in front of and behind that avatar. Nothing the consumer can
do about it short of not overlapping shared elements — an unreasonable
constraint, and one nothing in the API communicates.

**Captures are bounds-clipped, so shadows cannot survive them.** Snapshots
render into `view.bounds` (`RNSharedElementNode.m`); a shadow is drawn outside
those bounds. The clone therefore re-synthesises a shadow from interpolated
style values, and for a `borderCurve: 'continuous'` card the synthesised path
does not match what Core Animation draws for the real view. The mismatch is
visible at every conceal/reveal boundary.

Both cost fidelity in proportion to how much a design relies on overlap and
depth — i.e. exactly the modern card designs this library exists to animate.

## Every defect in the 2026-07 series traces back here

| Symptom | Mechanism |
| --- | --- |
| Badge z-flips against its avatar | clone in overlay above app views |
| Card shadows flicker at hand-off | shadow outside captured bounds, re-faked |
| Card metadata vanishes during pre-roll | Fabric replay produced a flat capture |
| Blank screen after a degraded close | capture/visibility lifecycle |
| Poison cache degrades captures app-wide | capture heuristics compensating for 3 |
| Lease churn on idle screens | refresh captures re-running the whole dance |

Six symptoms, one cause. They were fixed individually, and each fix surfaced
the next — the signature of treating a design property as a bug.

## What works

The scene-travel close added in 4.0.0-rc.13 transforms the **real** exiting
scene into the source card rect. No snapshot, no overlay, no concealment — and
it has been the most robust part of the system since it landed. Shadows,
badges and every other pixel come along because they are the actual views.

## Direction

Prefer transforming real views over snapshotting clones:

1. **Container transform as the default.** One declared surface; contents
   cross-fade. Consumers get correct depth and overlap for free because
   nothing is lifted out of the hierarchy. CoPAY moved to this and the entire
   defect class above became unreachable.
2. **Promote, don't photograph.** Where an element genuinely must fly
   independently, investigate reparenting the live view into the overlay for
   the flight and restoring it afterwards, rather than capturing it. Fabric
   owns the view hierarchy, so this needs care — but it removes capture
   fidelity, capture staleness, and refresh churn in one move.
3. **Keep snapshots for what only snapshots can do.** Cross-fading two
   genuinely different subtrees (source and destination showing different
   content) needs both endpoints rendered at once. That is a real use case;
   it just should not be the default path for every element.
4. **Document the overlap contract** until 2 lands: any consumer UI that
   overlaps a shared element will z-fight its clone.

## Not yet addressed

- Landing mismatch: flown content lands a few points off the settled layout
  and snaps (measured on device: ~4pt right, 3pt down, 0.5% wide).
- Header/chrome that belongs to no declared element cannot appear until the
  destination is revealed, so it pops in at the end of a flight.
