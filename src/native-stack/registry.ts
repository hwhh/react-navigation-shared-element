import type { SharedElementNode } from "@hwhh/react-native-shared-element";

import type { ExactSharedElementNode, SharedElementIdentity } from "./types";

export type RegistrationOwner = object;

type OwnedNode = {
  owner: RegistrationOwner;
  node: ExactSharedElementNode;
};

type RouteRegistration = {
  scene: OwnedNode | null;
  elements: Map<string, OwnedNode>;
};

export type RouteSnapshot = Readonly<{
  ancestor: ExactSharedElementNode;
  elements: ReadonlyMap<string, ExactSharedElementNode>;
}>;

function finiteInteger(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    Number.isInteger(value)
  );
}

function assertKey(kind: "route" | "element", value: string) {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Shared transition ${kind} ids must be non-empty strings`);
  }
}

export function exactNode(node: SharedElementNode): ExactSharedElementNode {
  const candidate = node as SharedElementNode & {
    surfaceId?: unknown;
    mountGeneration?: unknown;
  };
  if (
    !finiteInteger(node.nodeHandle) ||
    node.nodeHandle <= 0 ||
    !finiteInteger(candidate.surfaceId) ||
    candidate.surfaceId <= 0 ||
    !finiteInteger(candidate.mountGeneration) ||
    candidate.mountGeneration <= 0
  ) {
    throw new Error(
      "Native-stack shared elements require an exact Fabric node identity " +
        "(nodeHandle, surfaceId, and mountGeneration)"
    );
  }
  return node as ExactSharedElementNode;
}

export function nodeIdentity(
  node: ExactSharedElementNode
): SharedElementIdentity {
  return {
    nodeHandle: node.nodeHandle,
    surfaceId: node.surfaceId,
    mountGeneration: node.mountGeneration,
  };
}

export function sameIdentity(
  first: SharedElementIdentity,
  second: SharedElementIdentity
) {
  return (
    first.nodeHandle === second.nodeHandle &&
    first.surfaceId === second.surfaceId &&
    first.mountGeneration === second.mountGeneration
  );
}

export function sameNode(
  first: ExactSharedElementNode,
  second: ExactSharedElementNode
) {
  return sameIdentity(nodeIdentity(first), nodeIdentity(second));
}

/**
 * Mutable host registry with ownership tokens. The transition session only ever
 * receives immutable snapshots, so late ref cleanup cannot remove a newer mount.
 */
export class SharedElementRegistry {
  private readonly routes = new Map<string, RouteRegistration>();

  constructor(private readonly onChange: () => void = () => undefined) {}

  registerScene(
    routeId: string,
    owner: RegistrationOwner,
    node: SharedElementNode | null
  ) {
    assertKey("route", routeId);
    if (!node) {
      const route = this.routes.get(routeId);
      if (!route) return;
      if (route.scene?.owner !== owner) return;
      route.scene = null;
      this.prune(routeId, route);
      this.onChange();
      return;
    }

    const route = this.route(routeId);
    const next = exactNode(node);
    if (route.scene && route.scene.owner !== owner) {
      throw new Error(`Duplicate shared transition scene: ${routeId}`);
    }
    if (route.scene && sameNode(route.scene.node, next)) return;
    route.scene = { owner, node: next };
    this.onChange();
  }

  registerElement(
    routeId: string,
    elementId: string,
    owner: RegistrationOwner,
    node: SharedElementNode | null
  ) {
    assertKey("route", routeId);
    assertKey("element", elementId);
    if (!node) {
      const route = this.routes.get(routeId);
      const current = route?.elements.get(elementId);
      if (!route) return;
      if (current?.owner !== owner) return;
      route.elements.delete(elementId);
      this.prune(routeId, route);
      this.onChange();
      return;
    }

    const route = this.route(routeId);
    const current = route.elements.get(elementId);
    const next = exactNode(node);
    if (current && current.owner !== owner) {
      throw new Error(
        `Duplicate shared element id "${elementId}" in scene "${routeId}"`
      );
    }
    if (current && sameNode(current.node, next)) return;
    route.elements.set(elementId, { owner, node: next });
    this.onChange();
  }

  snapshot(routeId: string): RouteSnapshot | null {
    const route = this.routes.get(routeId);
    if (!route?.scene) return null;
    return {
      ancestor: route.scene.node,
      elements: new Map(
        [...route.elements].map(([id, registration]) => [id, registration.node])
      ),
    };
  }

  /**
   * O(1) reads of what `snapshot` would expose for one key, without
   * materializing a snapshot. Registration runs once per shared element and
   * sits on the pre-motion critical path, so reading it through `snapshot`
   * makes mounting a scene quadratic in its own element count: a route with 90
   * shared elements pays tens of thousands of Map insertions, and hundreds of
   * Map allocations, inside the window before a transition can start moving.
   *
   * Both deliberately mirror `snapshot` in exposing nothing for a route whose
   * scene is not registered yet.
   */
  peekAncestor(routeId: string): ExactSharedElementNode | null {
    return this.routes.get(routeId)?.scene?.node ?? null;
  }

  peekElement(
    routeId: string,
    elementId: string
  ): ExactSharedElementNode | null {
    const route = this.routes.get(routeId);
    if (!route?.scene) return null;
    return route.elements.get(elementId)?.node ?? null;
  }

  private route(routeId: string) {
    let route = this.routes.get(routeId);
    if (!route) {
      route = { scene: null, elements: new Map() };
      this.routes.set(routeId, route);
    }
    return route;
  }

  private prune(routeId: string, route: RouteRegistration) {
    if (!route.scene && route.elements.size === 0) this.routes.delete(routeId);
  }
}
