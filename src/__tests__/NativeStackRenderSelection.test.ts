import {
  isTransitionElementCaptureActive,
  selectTransitionElementsForRender,
} from "../native-stack/renderSelection";
import {
  createSharedTransitionSession,
  normalizeTransitionElements,
  type SharedTransitionSession,
} from "../native-stack/stateMachine";
import type {
  ExactSharedElementNode,
  SharedElementEndpoint,
} from "../native-stack/types";

type CaptureMode = NonNullable<ExactSharedElementNode["captureMode"]>;

function node(
  handle: number,
  captureMode: CaptureMode = "default"
): ExactSharedElementNode {
  return {
    ref: {},
    nodeHandle: handle,
    surfaceId: 3,
    mountGeneration: 1,
    isParent: true,
    captureMode,
  };
}

function endpoint(
  handle: number,
  captureMode: CaptureMode = "default"
): SharedElementEndpoint {
  return {
    node: node(handle, captureMode),
    ancestor: node(handle + 1_000),
  };
}

function opening(
  elements = normalizeTransitionElements([
    { id: "surface", layer: "surface" },
    "title",
    "avatar",
  ]),
  sourceCaptureModes: ReadonlyMap<string, CaptureMode> = new Map()
) {
  return createSharedTransitionSession({
    id: 4,
    firstTransitionId: 40,
    direction: "open",
    fromRoute: "list",
    toRoute: "detail",
    duration: 600,
    motion: "timing",
    elements,
    sources: new Map(
      elements.map((element, index) => [
        element.id,
        endpoint(index + 1, sourceCaptureModes.get(element.id)),
      ])
    ),
    destinations: new Map(elements.map((element) => [element.id, null])),
    backdrop: endpoint(90),
  });
}

function withCapturedSources(
  session: SharedTransitionSession,
  ids: readonly string[],
  phase: SharedTransitionSession["phase"] = "capturing-source"
): SharedTransitionSession {
  return {
    ...session,
    phase,
    elements: session.elements.map((element) => ({
      ...element,
      startReady: ids.includes(element.config.id),
    })),
  };
}

const renderedIds = (session: SharedTransitionSession) =>
  selectTransitionElementsForRender(session, []).map(
    (element) => element.config.id
  );

function withDestinations(
  session: SharedTransitionSession,
  capturedIds: readonly string[],
  captureModes: ReadonlyMap<string, CaptureMode> = new Map()
): SharedTransitionSession {
  return {
    ...session,
    phase: "waiting-destination",
    navigation: "action",
    elements: session.elements.map((element, index) =>
      element.kind === "backdrop"
        ? element
        : {
            ...element,
            end: endpoint(200 + index * 2, captureModes.get(element.config.id)),
            endReady: capturedIds.includes(element.config.id),
          }
    ),
  };
}

describe("native-stack transition render selection", () => {
  it("keeps each captured tier mounted while adding surface then backdrop", () => {
    const session = opening();

    expect(renderedIds(session)).toEqual(["title", "avatar"]);

    const foregroundCaptured = withCapturedSources(session, [
      "title",
      "avatar",
    ]);
    expect(renderedIds(foregroundCaptured)).toEqual([
      "surface",
      "title",
      "avatar",
    ]);

    const surfaceCaptured = withCapturedSources(
      session,
      ["surface", "title", "avatar"],
      "capturing-backdrop"
    );
    expect(renderedIds(surfaceCaptured)).toEqual([
      "@@native-stack:scene-backdrop",
      "surface",
      "title",
      "avatar",
    ]);
  });

  it("starts with a surface when no foreground lane exists", () => {
    const session = opening(
      normalizeTransitionElements([{ id: "surface", layer: "surface" }])
    );

    expect(renderedIds(session)).toEqual(["surface"]);
  });

  it("captures a pixel-free chrome surface alongside foreground sources", () => {
    const session = opening(undefined, new Map([["surface", "chrome"]]));

    expect(renderedIds(session)).toEqual(["surface", "title", "avatar"]);
  });

  it("withholds a nested surface END until every foreground END is captured", () => {
    const waiting = withDestinations(
      withCapturedSources(
        opening(),
        ["surface", "title", "avatar"],
        "source-ready"
      ),
      []
    );

    const initial = selectTransitionElementsForRender(waiting, []);
    expect(
      initial.find((element) => element.config.id === "surface")?.end
    ).toBeNull();
    expect(
      initial.find((element) => element.config.id === "title")?.end
    ).not.toBeNull();
    expect(
      initial.find((element) => element.config.id === "avatar")?.end
    ).not.toBeNull();

    const titleCaptured = withDestinations(waiting, ["title"]);
    expect(
      selectTransitionElementsForRender(titleCaptured, []).find(
        (element) => element.config.id === "surface"
      )?.end
    ).toBeNull();

    const foregroundCaptured = withDestinations(waiting, ["title", "avatar"]);
    expect(
      selectTransitionElementsForRender(foregroundCaptured, []).find(
        (element) => element.config.id === "surface"
      )?.end
    ).not.toBeNull();
  });

  it("does not withhold a pixel-free chrome surface destination", () => {
    const waiting = withDestinations(
      withCapturedSources(
        opening(undefined, new Map([["surface", "chrome"]])),
        ["surface", "title", "avatar"],
        "source-ready"
      ),
      [],
      new Map([["surface", "chrome"]])
    );

    const initial = selectTransitionElementsForRender(waiting, []);
    expect(
      initial.find((element) => element.config.id === "surface")?.end
    ).not.toBeNull();
  });

  it("does not block a surface behind an intentionally degraded foreground END", () => {
    const waiting = withDestinations(
      withCapturedSources(
        opening(),
        ["surface", "title", "avatar"],
        "source-ready"
      ),
      ["title"]
    );
    const degraded: SharedTransitionSession = {
      ...waiting,
      degraded: true,
      elements: waiting.elements.map((element) =>
        element.config.id === "avatar"
          ? { ...element, end: null, ready: true }
          : element
      ),
    };

    expect(
      selectTransitionElementsForRender(degraded, []).find(
        (element) => element.config.id === "surface"
      )?.end
    ).not.toBeNull();
  });

  it("keeps retained endpoint identities stable while rearming foreground before surface", () => {
    const opened = withDestinations(
      withCapturedSources(
        opening(),
        ["surface", "title", "avatar"],
        "source-ready"
      ),
      ["surface", "title", "avatar"]
    );
    const rearming: SharedTransitionSession = {
      ...opened,
      retained: true,
      direction: "close",
      phase: "rearming",
      navigation: "deferred",
      elements: opened.elements.map((element) => ({
        ...element,
        end:
          element.kind === "backdrop" ? endpoint(90, "hierarchy") : element.end,
        startReady: false,
        endReady: false,
        ready: false,
      })),
    };

    const initial = selectTransitionElementsForRender(rearming, []);
    const surface = initial.find((element) => element.config.id === "surface")!;
    const title = initial.find((element) => element.config.id === "title")!;
    const backdrop = initial.find((element) => element.kind === "backdrop")!;

    // Removing END would invalidate native's retained START as a different
    // endpoint set, leaving an offscreen source impossible to recapture.
    expect(surface.end).not.toBeNull();
    expect(isTransitionElementCaptureActive(rearming, surface)).toBe(false);
    expect(isTransitionElementCaptureActive(rearming, title)).toBe(true);
    expect(isTransitionElementCaptureActive(rearming, backdrop)).toBe(false);

    const foregroundReady: SharedTransitionSession = {
      ...rearming,
      elements: rearming.elements.map((element) =>
        element.kind === "element" && element.config.layer !== "surface"
          ? { ...element, endReady: true }
          : element
      ),
    };
    const readySurface = selectTransitionElementsForRender(
      foregroundReady,
      []
    ).find((element) => element.config.id === "surface")!;

    expect(
      isTransitionElementCaptureActive(foregroundReady, readySurface)
    ).toBe(true);
    expect(isTransitionElementCaptureActive(foregroundReady, backdrop)).toBe(
      false
    );

    const ordinaryReady: SharedTransitionSession = {
      ...foregroundReady,
      elements: foregroundReady.elements.map((element) =>
        element.kind === "element"
          ? {
              ...element,
              startReady: true,
              endReady: true,
              ready: true,
            }
          : element
      ),
    };
    const readyBackdrop = selectTransitionElementsForRender(
      ordinaryReady,
      []
    ).find((element) => element.kind === "backdrop")!;
    expect(isTransitionElementCaptureActive(ordinaryReady, readyBackdrop)).toBe(
      true
    );
  });

  it("rearms a retained chrome surface alongside foreground destinations", () => {
    const captureModes = new Map<string, CaptureMode>([["surface", "chrome"]]);
    const opened = withDestinations(
      withCapturedSources(
        opening(undefined, captureModes),
        ["surface", "title", "avatar"],
        "source-ready"
      ),
      ["surface", "title", "avatar"],
      captureModes
    );
    const rearming: SharedTransitionSession = {
      ...opened,
      retained: true,
      direction: "close",
      phase: "rearming",
      navigation: "deferred",
      elements: opened.elements.map((element) => ({
        ...element,
        startReady: false,
        endReady: false,
        ready: false,
      })),
    };

    const surface = selectTransitionElementsForRender(rearming, []).find(
      (element) => element.config.id === "surface"
    )!;

    expect(isTransitionElementCaptureActive(rearming, surface)).toBe(true);
  });

  it("renders every dormant retained host in composition order", () => {
    const session = opening();

    expect(
      selectTransitionElementsForRender(null, session.elements).map(
        (element) => element.config.id
      )
    ).toEqual(["@@native-stack:scene-backdrop", "surface", "title", "avatar"]);
  });
});
