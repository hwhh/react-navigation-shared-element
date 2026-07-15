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

  it("prevents duplicate scene and element ownership", () => {
    const registry = new SharedElementRegistry();
    const first = {};
    const second = {};
    registry.registerScene("list", first, node(1_001, 1));
    expect(() =>
      registry.registerScene("list", second, node(1_002, 1))
    ).toThrow("Duplicate shared transition scene");
    registry.registerElement("list", "photo", first, node(1, 1));
    expect(() =>
      registry.registerElement("list", "photo", second, node(2, 1))
    ).toThrow('Duplicate shared element id "photo"');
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
});
