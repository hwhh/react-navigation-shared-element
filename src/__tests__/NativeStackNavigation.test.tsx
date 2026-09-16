import type { NavigationAction } from "@react-navigation/native";
import { act, create, type ReactTestRenderer } from "react-test-renderer";

import {
  type SharedTransitionDismissOptions,
  type SharedTransitionRemovalDescriptor,
  type SharedTransitionRemovalHandle,
  type SharedTransitionRemovalPolicy,
  useSharedTransitionDismiss,
  useSharedTransitionRemoval,
} from "../native-stack/navigation";
import type { SharedTransitionRequest } from "../native-stack/types";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

type PreventRemoveCallback = (options: {
  data: { action: NavigationAction };
}) => void;

let mockPreventRemove: PreventRemoveCallback | undefined;
let mockFocused = true;
let mockRequest: SharedTransitionRequest | undefined;
let mockRemovalHandle: SharedTransitionRemovalHandle | undefined;
let mockDeferredCallbacks = new Set<() => void>();
let mockRoutes: { key: string }[] = [{ key: "list:1" }, { key: "detail:1" }];
const mockDispatch = jest.fn();
const mockGoBack = jest.fn(() => ({ type: "GO_BACK" } as NavigationAction));
const mockInvalidateReturnCapsule = jest.fn();
const mockConsumeRemovalBypass = jest.fn(() => false);
const mockRegisterDismissGesture = jest.fn();
const mockCancelDeferred = jest.fn();
const mockBegin = jest.fn((request: SharedTransitionRequest) => {
  mockRequest = request;
  return true;
});
const mockDeferUntilIdle = jest.fn((callback: () => void) => {
  mockDeferredCallbacks.add(callback);
  return () => {
    mockCancelDeferred();
    mockDeferredCallbacks.delete(callback);
  };
});

jest.mock("@react-navigation/native", () => ({
  CommonActions: { goBack: () => mockGoBack() },
  useNavigation: () => ({
    dispatch: mockDispatch,
    getState: () => ({ routes: mockRoutes }),
  }),
  useRoute: () => ({ key: "detail:1" }),
  useIsFocused: () => mockFocused,
  usePreventRemove: (enabled: boolean, callback: PreventRemoveCallback) => {
    mockPreventRemove = enabled ? callback : undefined;
  },
}));

jest.mock("react-native", () => ({
  useWindowDimensions: () => ({ height: 844, width: 390 }),
}));

jest.mock("../native-stack/components", () => ({
  useSharedTransition: () => ({
    begin: mockBegin,
    deferUntilIdle: mockDeferUntilIdle,
  }),
}));

jest.mock("../native-stack/context", () => ({
  useCoordinator: () => ({
    consumeRemovalBypass: mockConsumeRemovalBypass,
    invalidateReturnCapsule: mockInvalidateReturnCapsule,
    registerDismissGesture: mockRegisterDismissGesture,
  }),
}));

const descriptor: SharedTransitionRemovalDescriptor = {
  fromRoute: "detail:1",
  toRoute: "list:1",
  elements: ["expense:1:surface"],
  duration: 520,
};

function Probe({
  transition,
  policy,
}: {
  transition?: SharedTransitionRemovalDescriptor;
  policy?: SharedTransitionRemovalPolicy;
}) {
  mockRemovalHandle = useSharedTransitionRemoval(transition, policy);
  return null;
}

function DismissProbe({
  transition,
  options,
  policy,
}: {
  transition?: SharedTransitionRemovalDescriptor;
  options?: SharedTransitionDismissOptions;
  policy?: SharedTransitionRemovalPolicy;
}) {
  mockRemovalHandle = useSharedTransitionDismiss(transition, options, policy);
  return null;
}

function remove(action: NavigationAction) {
  act(() => mockPreventRemove?.({ data: { action } }));
}

describe("useSharedTransitionRemoval", () => {
  let tree: ReactTestRenderer;

  beforeEach(() => {
    mockPreventRemove = undefined;
    mockFocused = true;
    mockRequest = undefined;
    mockRemovalHandle = undefined;
    mockDeferredCallbacks = new Set();
    mockRoutes = [{ key: "list:1" }, { key: "detail:1" }];
    mockDispatch.mockReset();
    mockGoBack.mockClear();
    mockConsumeRemovalBypass.mockReset();
    mockConsumeRemovalBypass.mockReturnValue(false);
    mockInvalidateReturnCapsule.mockReset();
    mockRegisterDismissGesture.mockReset();
    mockCancelDeferred.mockReset();
    mockBegin.mockReset();
    mockBegin.mockImplementation((request: SharedTransitionRequest) => {
      mockRequest = request;
      return true;
    });
    mockDeferUntilIdle.mockReset();
    mockDeferUntilIdle.mockImplementation((callback: () => void) => {
      mockDeferredCallbacks.add(callback);
      return () => {
        mockCancelDeferred();
        mockDeferredCallbacks.delete(callback);
      };
    });
    act(() => {
      tree = create(<Probe transition={descriptor} />);
    });
  });

  afterEach(() => {
    act(() => tree.unmount());
  });

  it("replays the exact intercepted action at most once", () => {
    const action = { type: "POP", payload: { count: 2 } } as NavigationAction;
    let guardedAtDispatch: boolean | undefined;
    mockDispatch.mockImplementation(() => {
      guardedAtDispatch = mockPreventRemove != null;
    });
    Object.defineProperty(action, "visitedRouteKeys", {
      value: ["detail:1"],
      enumerable: false,
    });

    remove(action);

    expect(mockBegin).toHaveBeenCalledWith({
      direction: "close",
      ...descriptor,
      action: expect.any(Function),
      fallback: expect.any(Function),
    });
    act(() => {
      mockRequest?.action();
      mockRequest?.fallback?.();
      mockRequest?.action();
    });
    expect(mockDispatch).toHaveBeenCalledTimes(1);
    expect(mockDispatch).toHaveBeenCalledWith(action);
    expect(guardedAtDispatch).toBe(false);
    expect(mockDispatch.mock.calls[0][0]).toBe(action);
    expect(
      (
        mockDispatch.mock.calls[0][0] as NavigationAction & {
          visitedRouteKeys: string[];
        }
      ).visitedRouteKeys
    ).toEqual(["detail:1"]);
  });

  it("restores the guard when a replay leaves the route mounted", () => {
    const action = { type: "GO_BACK" } as NavigationAction;
    let guardedAtDispatch: boolean | undefined;
    mockDispatch.mockImplementation(() => {
      guardedAtDispatch = mockPreventRemove != null;
    });

    remove(action);
    act(() => mockRequest?.action());

    expect(guardedAtDispatch).toBe(false);
    expect(mockPreventRemove).toBeDefined();

    remove({ type: "POP" } as NavigationAction);
    expect(mockBegin).toHaveBeenCalledTimes(2);
  });

  it("leaves the guard down when the replay removed this route", () => {
    const action = { type: "GO_BACK" } as NavigationAction;
    // The real navigator drops the route synchronously inside `dispatch`.
    mockDispatch.mockImplementation(() => {
      mockRoutes = [{ key: "list:1" }];
    });

    remove(action);
    act(() => mockRequest?.action());

    // Re-arming here would re-register `preventRemove` for a key the navigator
    // no longer holds, which @react-navigation/core rejects by throwing.
    expect(mockPreventRemove).toBeUndefined();
  });

  it("gives a removal policy exclusive ownership until it settles", () => {
    let policyRequest: Parameters<SharedTransitionRemovalPolicy>[0] | undefined;
    const policy: SharedTransitionRemovalPolicy = (request) => {
      policyRequest = request;
      return "handled";
    };
    act(() => tree.update(<Probe transition={descriptor} policy={policy} />));
    const first = { type: "GO_BACK" } as NavigationAction;

    remove(first);
    remove({ type: "GO_BACK" } as NavigationAction);
    expect(mockBegin).not.toHaveBeenCalled();
    expect(policyRequest?.action).toBe(first);

    act(() => policyRequest?.proceed());
    expect(mockBegin).toHaveBeenCalledTimes(1);
    act(() => {
      policyRequest?.proceed();
      policyRequest?.cancel();
      mockRequest?.action();
    });
    expect(mockDispatch).toHaveBeenCalledTimes(1);
    expect(mockDispatch).toHaveBeenCalledWith(first);
  });

  it("retries once at idle then falls back without recursive scheduling", () => {
    mockBegin.mockReturnValue(false);
    const action = { type: "POP_TO_TOP" } as NavigationAction;

    remove(action);
    expect(mockBegin).toHaveBeenCalledTimes(1);
    expect(mockDeferUntilIdle).toHaveBeenCalledTimes(1);
    expect(mockDeferredCallbacks.size).toBe(1);

    const retry = [...mockDeferredCallbacks][0];
    act(() => retry());
    act(() => retry());

    expect(mockBegin).toHaveBeenCalledTimes(2);
    expect(mockDeferUntilIdle).toHaveBeenCalledTimes(1);
    expect(mockDispatch).toHaveBeenCalledTimes(1);
    expect(mockDispatch).toHaveBeenCalledWith(action);
  });

  it("lets the idle retry claim the transition when ownership clears", () => {
    mockBegin.mockReturnValueOnce(false).mockReturnValueOnce(true);
    const action = { type: "GO_BACK" } as NavigationAction;

    remove(action);
    act(() => [...mockDeferredCallbacks][0]());
    expect(mockDispatch).not.toHaveBeenCalled();
    const retriedRequest = mockBegin.mock.calls[1][0];
    expect(retriedRequest).toBeDefined();

    act(() => retriedRequest.action());
    expect(mockDispatch).toHaveBeenCalledTimes(1);
    expect(mockDispatch).toHaveBeenCalledWith(action);
  });

  it("invalidates retained state before one destructive bypass", () => {
    const bypassed = { type: "GO_BACK" } as NavigationAction;
    let guardedAtDispatch: boolean | undefined;
    mockDispatch.mockImplementation(() => {
      guardedAtDispatch = mockPreventRemove != null;
    });
    act(() => mockRemovalHandle?.skipNextRemoval());
    expect(mockInvalidateReturnCapsule).toHaveBeenCalledTimes(1);
    expect(mockInvalidateReturnCapsule).toHaveBeenCalledWith(descriptor);
    remove(bypassed);

    expect(mockBegin).not.toHaveBeenCalled();
    expect(mockDispatch).toHaveBeenCalledWith(bypassed);
    expect(
      mockInvalidateReturnCapsule.mock.invocationCallOrder[0]
    ).toBeLessThan(mockDispatch.mock.invocationCallOrder[0]);
    expect(guardedAtDispatch).toBe(false);
    expect(mockPreventRemove).toBeDefined();
  });

  it("replays a provider-owned abort without starting a second transition", () => {
    const action = { type: "GO_BACK" } as NavigationAction;
    mockConsumeRemovalBypass.mockReturnValueOnce(true);

    remove(action);

    expect(mockConsumeRemovalBypass).toHaveBeenCalledWith(descriptor.fromRoute);
    expect(mockBegin).not.toHaveBeenCalled();
    expect(mockDispatch).toHaveBeenCalledTimes(1);
    expect(mockDispatch).toHaveBeenCalledWith(action);
  });

  it("does not invalidate retained state when no descriptor exists", () => {
    act(() => tree.update(<Probe policy={() => "handled"} />));
    act(() => mockRemovalHandle?.skipNextRemoval());

    expect(mockInvalidateReturnCapsule).not.toHaveBeenCalled();
  });

  it("does not guard without a descriptor or policy", () => {
    act(() => tree.update(<Probe />));

    expect(mockPreventRemove).toBeUndefined();
    expect(mockBegin).not.toHaveBeenCalled();
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it("lets a standalone policy proceed through ordinary navigation", () => {
    const policy = jest.fn(() => "continue" as const);
    act(() => tree.update(<Probe policy={policy} />));
    const action = { type: "GO_BACK" } as NavigationAction;

    remove(action);

    expect(policy).toHaveBeenCalledTimes(1);
    expect(mockBegin).not.toHaveBeenCalled();
    expect(mockDispatch).toHaveBeenCalledTimes(1);
    expect(mockDispatch).toHaveBeenCalledWith(action);
  });

  it("uses ordinary navigation when the descriptor route is unfocused", () => {
    mockFocused = false;
    act(() => tree.update(<Probe transition={descriptor} />));
    const action = { type: "GO_BACK" } as NavigationAction;

    remove(action);

    expect(mockBegin).not.toHaveBeenCalled();
    expect(mockDispatch).toHaveBeenCalledWith(action);
  });

  it("releases policy ownership after cancellation", () => {
    let cancel: (() => void) | undefined;
    const policy: SharedTransitionRemovalPolicy = (request) => {
      cancel = request.cancel;
      return "handled";
    };
    act(() => tree.update(<Probe transition={descriptor} policy={policy} />));

    remove({ type: "GO_BACK" } as NavigationAction);
    remove({ type: "POP" } as NavigationAction);
    expect(mockBegin).not.toHaveBeenCalled();
    act(() => cancel?.());

    act(() => tree.update(<Probe transition={descriptor} />));
    remove({ type: "GO_BACK" } as NavigationAction);
    expect(mockBegin).toHaveBeenCalledTimes(1);
  });

  it("cancels asynchronous policy ownership when the descriptor changes", () => {
    let staleProceed: (() => void) | undefined;
    const policy: SharedTransitionRemovalPolicy = (request) => {
      staleProceed = request.proceed;
      return "handled";
    };
    act(() => tree.update(<Probe transition={descriptor} policy={policy} />));
    remove({ type: "GO_BACK" } as NavigationAction);

    act(() =>
      tree.update(
        <Probe transition={{ ...descriptor, fromRoute: "detail:2" }} />
      )
    );
    act(() => staleProceed?.());

    expect(mockBegin).not.toHaveBeenCalled();
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it("releases policy ownership when the policy throws", () => {
    const error = new Error("editor policy failed");
    const policy: SharedTransitionRemovalPolicy = () => {
      throw error;
    };
    act(() => tree.update(<Probe transition={descriptor} policy={policy} />));

    expect(() => remove({ type: "GO_BACK" } as NavigationAction)).toThrow(
      error
    );
    act(() => tree.update(<Probe transition={descriptor} />));
    remove({ type: "GO_BACK" } as NavigationAction);
    expect(mockBegin).toHaveBeenCalledTimes(1);
  });

  it("suppresses a second removal while one waits for idle", () => {
    mockBegin.mockReturnValue(false);
    const first = { type: "GO_BACK" } as NavigationAction;
    remove(first);
    remove({ type: "POP_TO_TOP" } as NavigationAction);

    expect(mockBegin).toHaveBeenCalledTimes(1);
    expect(mockDeferUntilIdle).toHaveBeenCalledTimes(1);
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it("retains pending ownership across equivalent inline descriptors", () => {
    mockBegin.mockReturnValue(false);
    const action = { type: "GO_BACK" } as NavigationAction;
    remove(action);

    act(() =>
      tree.update(
        <Probe
          transition={{
            fromRoute: "detail:1",
            toRoute: "list:1",
            elements: ["expense:1:surface"],
            duration: 520,
          }}
        />
      )
    );
    expect(mockCancelDeferred).not.toHaveBeenCalled();

    act(() => [...mockDeferredCallbacks][0]());
    expect(mockBegin).toHaveBeenCalledTimes(2);
    expect(mockDispatch).toHaveBeenCalledTimes(1);
    expect(mockDispatch).toHaveBeenCalledWith(action);
  });

  it("cancels pending ownership when the descriptor changes and ignores stale idle", () => {
    mockBegin.mockReturnValue(false);
    const action = { type: "GO_BACK" } as NavigationAction;
    remove(action);
    const staleIdle = [...mockDeferredCallbacks][0];

    act(() =>
      tree.update(
        <Probe
          transition={{
            ...descriptor,
            fromRoute: "detail:2",
            elements: ["expense:2:surface"],
          }}
        />
      )
    );
    expect(mockCancelDeferred).toHaveBeenCalledTimes(1);
    act(() => staleIdle());

    expect(mockDispatch).not.toHaveBeenCalled();
    expect(mockBegin).toHaveBeenCalledTimes(1);
  });

  it("treats optional-source policy as descriptor identity", () => {
    mockBegin.mockReturnValue(false);
    act(() =>
      tree.update(
        <Probe
          transition={{
            ...descriptor,
            elements: [{ id: "expense:1:surface" }],
          }}
        />
      )
    );
    remove({ type: "GO_BACK" } as NavigationAction);

    act(() =>
      tree.update(
        <Probe
          transition={{
            ...descriptor,
            elements: [{ id: "expense:1:surface", optionalSource: true }],
          }}
        />
      )
    );

    expect(mockCancelDeferred).toHaveBeenCalledTimes(1);
  });

  it("treats composition layer as descriptor identity", () => {
    mockBegin.mockReturnValue(false);
    act(() =>
      tree.update(
        <Probe
          transition={{
            ...descriptor,
            elements: [{ id: "expense:1:surface", layer: "surface" }],
          }}
        />
      )
    );
    remove({ type: "GO_BACK" } as NavigationAction);

    act(() =>
      tree.update(
        <Probe
          transition={{
            ...descriptor,
            elements: [{ id: "expense:1:surface", layer: "foreground" }],
          }}
        />
      )
    );

    expect(mockCancelDeferred).toHaveBeenCalledTimes(1);
  });

  it("registers one focused interactive dismiss using the same removal contract", () => {
    const scrollOffset = { value: 0 };
    act(() => {
      tree.update(
        <DismissProbe transition={descriptor} options={{ scrollOffset }} />
      );
    });

    const registration = [...mockRegisterDismissGesture.mock.calls]
      .reverse()
      .find((call) => call[1] != null)?.[1];
    expect(registration).toMatchObject({
      distance: 844 * 0.72,
      scrollOffset,
      request: {
        direction: "close",
        interaction: "interactive",
        ...descriptor,
      },
    });

    act(() => registration.request.action());
    expect(mockGoBack).toHaveBeenCalledTimes(1);
    const action = mockDispatch.mock.calls[0][0] as NavigationAction;
    remove(action);

    expect(mockBegin).not.toHaveBeenCalled();
    expect(mockDispatch).toHaveBeenCalledTimes(2);
    expect(mockDispatch.mock.calls[1][0]).toBe(action);
  });

  it("unregisters the interactive dismiss when focus is lost", () => {
    act(() => tree.update(<DismissProbe transition={descriptor} />));
    const owner = [...mockRegisterDismissGesture.mock.calls]
      .reverse()
      .find((call) => call[1] != null)?.[0];

    mockFocused = false;
    act(() => tree.update(<DismissProbe transition={descriptor} />));

    expect(mockRegisterDismissGesture).toHaveBeenLastCalledWith(owner, null);
  });

  it.each([false, true])(
    "registers return-capture maintenance without a gesture (dismiss hook: %s)",
    (dismissHook) => {
      const scrollOffset = { value: 0 };
      mockRegisterDismissGesture.mockClear();
      act(() => {
        tree.update(
          dismissHook ? (
            <DismissProbe
              transition={descriptor}
              options={{ enabled: false, scrollOffset, refreshKey: 1 }}
            />
          ) : (
            <Probe transition={{ ...descriptor, fromRoute: "detail:2" }} />
          )
        );
      });

      const registration = mockRegisterDismissGesture.mock.calls.at(-1)?.[1];
      expect(registration).toMatchObject({
        gestureEnabled: false,
        request: {
          direction: "close",
          fromRoute: dismissHook ? "detail:1" : "detail:2",
          toRoute: "list:1",
          elements: descriptor.elements,
        },
      });
      if (dismissHook) {
        expect(registration).toMatchObject({ scrollOffset, refreshKey: 1 });
      }
    }
  );

  it("republishes the same gesture owner when refreshKey changes", () => {
    act(() =>
      tree.update(
        <DismissProbe transition={descriptor} options={{ refreshKey: 1 }} />
      )
    );
    const first = [...mockRegisterDismissGesture.mock.calls]
      .reverse()
      .find((call) => call[1]?.refreshKey === 1);
    expect(first?.[1]).toMatchObject({ refreshKey: 1 });

    act(() =>
      tree.update(
        <DismissProbe transition={descriptor} options={{ refreshKey: 2 }} />
      )
    );
    const second = [...mockRegisterDismissGesture.mock.calls]
      .reverse()
      .find((call) => call[1]?.refreshKey === 2);
    expect(second?.[0]).toBe(first?.[0]);
    expect(second?.[1]).toMatchObject({ refreshKey: 2 });
  });

  it("preserves the removal policy for non-gesture back attempts", () => {
    const policy = jest.fn(() => "handled" as const);
    act(() =>
      tree.update(<DismissProbe transition={descriptor} policy={policy} />)
    );
    const action = { type: "GO_BACK" } as NavigationAction;

    remove(action);

    expect(policy).toHaveBeenCalledWith(
      expect.objectContaining({ action, proceed: expect.any(Function) })
    );
    expect(mockBegin).not.toHaveBeenCalled();
  });

  it("cancels pending ownership on unmount", () => {
    mockBegin.mockReturnValue(false);
    remove({ type: "GO_BACK" } as NavigationAction);

    act(() => tree.unmount());

    expect(mockCancelDeferred).toHaveBeenCalledTimes(1);
    expect(mockDispatch).not.toHaveBeenCalled();
  });

  it("handles a synchronous idle retry without retaining stale cancellation", () => {
    mockBegin.mockReturnValue(false);
    mockDeferUntilIdle.mockImplementation((callback: () => void) => {
      callback();
      return mockCancelDeferred;
    });
    const action = { type: "GO_BACK" } as NavigationAction;

    remove(action);
    act(() => tree.update(<Probe transition={{ ...descriptor }} />));

    expect(mockBegin).toHaveBeenCalledTimes(2);
    expect(mockDispatch).toHaveBeenCalledTimes(1);
    expect(mockDispatch).toHaveBeenCalledWith(action);
    expect(mockCancelDeferred).not.toHaveBeenCalled();
  });

  it("preserves removal when idle scheduling itself fails", () => {
    mockBegin.mockReturnValue(false);
    mockDeferUntilIdle.mockImplementation(() => {
      throw new Error("idle queue unavailable");
    });
    const action = { type: "GO_BACK" } as NavigationAction;

    remove(action);

    expect(mockDispatch).toHaveBeenCalledTimes(1);
    expect(mockDispatch).toHaveBeenCalledWith(action);
  });
});
