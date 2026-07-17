import {
  retainedCaptureIsStaged,
  sourceCaptureStage,
  surfaceCaptureNeedsForegroundBarrier,
  type SessionElement,
  type SharedTransitionSession,
} from "./stateMachine";

function renderOrder(element: SessionElement) {
  if (element.kind === "backdrop") return 0;
  return element.config.layer === "surface" ? 1 : 2;
}

function foregroundDestinationSettled(session: SharedTransitionSession) {
  return session.elements
    .filter(
      (element) =>
        element.kind === "element" && element.config.layer !== "surface"
    )
    .every((element) => (element.end ? element.endReady : element.ready));
}

function stageDestinationCaptures(
  session: SharedTransitionSession | null,
  elements: readonly SessionElement[]
) {
  if (!session || session.retained || foregroundDestinationSettled(session)) {
    return elements;
  }

  // Keep the already-captured source surface host mounted so its visibility
  // lease remains active, but withhold its END until nested foreground ENDs
  // have been captured and concealed. A one-sided lifecycle pulse from this
  // temporary host cannot match the session's concrete END identity and is
  // therefore ignored by the reducer.
  return elements.map((element) =>
    element.kind === "element" &&
    element.config.layer === "surface" &&
    element.end &&
    surfaceCaptureNeedsForegroundBarrier(element, "end")
      ? { ...element, end: null }
      : element
  );
}

/**
 * A retained surface keeps its complete endpoint identity while dormant. On
 * close, reactivate foreground lanes first so their refreshed END leases are
 * already concealing nested pixels before the surface refreshes its END.
 */
export function isTransitionElementCaptureActive(
  session: SharedTransitionSession | null,
  element: SessionElement
) {
  if (!session?.active) return false;
  // The state machine owns the monotonic foreground → surface → backdrop
  // barrier so rendering and lifecycle validation cannot disagree.
  return !retainedCaptureIsStaged(session, element);
}

/**
 * Keeps completed capture hosts mounted while adding the next source tier.
 * Their native visibility leases therefore remain active for every later
 * snapshot: foreground, then surface, then scene backdrop.
 */
export function selectTransitionElementsForRender(
  session: SharedTransitionSession | null,
  retainedElements: readonly SessionElement[]
): readonly SessionElement[] {
  const elements = session?.elements ?? retainedElements;
  let selected = elements;

  if (session?.phase === "capturing-source") {
    const sources = elements.filter((element) => element.kind === "element");
    selected =
      sourceCaptureStage(elements) === "foreground"
        ? sources.filter(
            (element) =>
              element.config.layer !== "surface" ||
              !surfaceCaptureNeedsForegroundBarrier(element, "start")
          )
        : sources;
  }

  return [...stageDestinationCaptures(session, selected)].sort(
    (first, second) => renderOrder(first) - renderOrder(second)
  );
}
