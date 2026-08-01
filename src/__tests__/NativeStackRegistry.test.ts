import { SharedElementRegistry, nodeIdentity } from "../native-stack/registry";
import type { ExactSharedElementNode } from "../native-stack/types";

function node(
  nodeHandle: number,
  mountGeneration: number
): ExactSharedElementNode {
  return {
    ref: {},
    nodeHandle,
    surfaceId: 4,
    mountGeneration,
    isParent: true,
  };
}

describe("native-stack exact node registry", () => {
  it("requires Fabric surface and mount-generation identity", () => {
    const registry = new SharedElementRegistry();
    expect(() =>
      registry.registerScene("list", {}, {
        ref: {},
        nodeHandle: 1,
        isParent: true,
      } as ExactSharedElementNode)
    ).toThrow("exact Fabric node identity");
    expect(() =>
      registry.registerScene(
        "list",
        {},
        {
          ref: {},
          nodeHandle: 1,
          surfaceId: 0,
          mountGeneration: 0,
          isParent: true,
        }
      )
    ).toThrow("exact Fabric node identity");
  });

  it("hands a doubly-owned id to the newest owner instead of throwing", () => {
    // React runs the incoming ref callback before the outgoing cleanup on a
    // keyed remount, so both instances are briefly registered. That must not
    // take the screen down; the live (newest) one wins, and the stale owner's
    // later cleanup is already a no-op.
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const registry = new SharedElementRegistry();
    const first = {};
    const second = {};

    registry.registerScene("list", first, node(1_001, 1));
    registry.registerScene("list", second, node(1_002, 1));
    registry.registerElement("list", "photo", first, node(1, 1));
    registry.registerElement("list", "photo", second, node(2, 1));
    expect(warn).toHaveBeenCalledTimes(2);

    // The newest node is the one a flight would fly.
    expect(registry.snapshot("list")?.ancestor.nodeHandle).toBe(1_002);
    expect(registry.snapshot("list")?.elements.get("photo")?.nodeHandle).toBe(
      2
    );

    // The outgoing instance unmounting afterwards must not revoke either.
    registry.registerScene("list", first, null);
    registry.registerElement("list", "photo", first, null);
    expect(registry.snapshot("list")?.ancestor.nodeHandle).toBe(1_002);
    expect(registry.snapshot("list")?.elements.get("photo")?.nodeHandle).toBe(
      2
    );
    warn.mockRestore();
  });

  it("ignores stale cleanup and preserves the newer generation", () => {
    let changes = 0;
    const registry = new SharedElementRegistry(() => changes++);
    const scene = {};
    const oldOwner = {};
    const newOwner = {};
    registry.registerScene("list", scene, node(1_001, 1));
    registry.registerElement("list", "photo", oldOwner, node(1, 1));
    registry.registerElement("list", "photo", oldOwner, null);
    registry.registerElement("list", "photo", newOwner, node(1, 2));
    registry.registerElement("list", "photo", oldOwner, null);

    expect(
      nodeIdentity(registry.snapshot("list")!.elements.get("photo")!)
    ).toEqual({
      nodeHandle: 1,
      surfaceId: 4,
      mountGeneration: 2,
    });
    expect(changes).toBe(4);
  });

  it("does not publish registry churn for the same exact native identity", () => {
    let changes = 0;
    const registry = new SharedElementRegistry(() => changes++);
    const owner = {};
    registry.registerScene("list", owner, node(1_001, 3));
    registry.registerScene("list", owner, node(1_001, 3));
    expect(changes).toBe(1);
  });

  it("ignores stale scene cleanup after a replacement publishes", () => {
    const registry = new SharedElementRegistry();
    const oldOwner = {};
    const newOwner = {};

    registry.registerScene("list", oldOwner, node(1_001, 1));
    registry.registerScene("list", oldOwner, null);
    expect(registry.snapshot("list")).toBeNull();
    registry.registerScene("list", newOwner, node(1_002, 1));
    registry.registerScene("list", oldOwner, null);
    expect(registry.snapshot("list")?.ancestor).toEqual(node(1_002, 1));
  });

  it("peeks the same values a snapshot exposes, for every key state", () => {
    const registry = new SharedElementRegistry();
    const owner = {};

    // No route at all.
    expect(registry.peekAncestor("detail")).toBeNull();
    expect(registry.peekElement("detail", "card")).toBeNull();

    // An element registered before its scene is invisible to `snapshot`, which
    // returns null without a scene — `peekElement` must agree, or the provider
    // would see a spurious identity change and invalidate a live capture.
    registry.registerElement("detail", "card", owner, node(2_001, 1));
    expect(registry.snapshot("detail")).toBeNull();
    expect(registry.peekAncestor("detail")).toBeNull();
    expect(registry.peekElement("detail", "card")).toBeNull();

    registry.registerScene("detail", owner, node(2_000, 1));
    expect(registry.peekAncestor("detail")).toBe(
      registry.snapshot("detail")!.ancestor
    );
    expect(registry.peekElement("detail", "card")).toBe(
      registry.snapshot("detail")!.elements.get("card")
    );

    // A key that was never registered, and one that was removed.
    expect(registry.peekElement("detail", "absent")).toBeNull();
    registry.registerElement("detail", "card", owner, null);
    expect(registry.peekElement("detail", "card")).toBeNull();
    expect(registry.snapshot("detail")!.elements.get("card")).toBeUndefined();
  });

  it("reads one element without materializing the whole route", () => {
    const registry = new SharedElementRegistry();
    const owner = {};
    registry.registerScene("detail", owner, node(3_000, 1));
    for (let index = 0; index < 200; index += 1) {
      registry.registerElement(
        "detail",
        `card:${index}`,
        owner,
        node(4_000 + index, 1)
      );
    }

    const snapshotSpy = jest.spyOn(registry, "snapshot");
    // Registration reads before and after through peek. A snapshot per read
    // costs O(route size) and would make mounting a scene quadratic in its own
    // element count, on the pre-motion critical path.
    expect(registry.peekElement("detail", "card:199")).toEqual(node(4_199, 1));
    expect(registry.peekAncestor("detail")).toEqual(node(3_000, 1));
    expect(snapshotSpy).not.toHaveBeenCalled();
    snapshotSpy.mockRestore();
  });
});
