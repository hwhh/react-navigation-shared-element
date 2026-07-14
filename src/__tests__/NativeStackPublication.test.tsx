import { act, create, type ReactTestRenderer } from "react-test-renderer";

import {
  type SharedTransitionPublicationGate,
  useSharedTransitionPublicationGate,
} from "../native-stack/publication";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let mockFocused = true;
let mockGate: SharedTransitionPublicationGate | undefined;
let mockDeferredCallbacks = new Set<() => void>();
const mockCancel = jest.fn();
const mockDeferUntilIdle = jest.fn((callback: () => void) => {
  mockDeferredCallbacks.add(callback);
  return () => {
    mockCancel();
    mockDeferredCallbacks.delete(callback);
  };
});

jest.mock("@react-navigation/native", () => ({
  useIsFocused: () => mockFocused,
}));

jest.mock("../native-stack/components", () => ({
  useSharedTransition: () => ({ deferUntilIdle: mockDeferUntilIdle }),
}));

function Probe({
  routeKey = "route:1",
  entityKey = "entity:1",
}: {
  routeKey?: string;
  entityKey?: string;
}) {
  mockGate = useSharedTransitionPublicationGate({ routeKey, entityKey });
  return null;
}

function flushIdle() {
  const callbacks = [...mockDeferredCallbacks];
  mockDeferredCallbacks.clear();
  act(() => callbacks.forEach((callback) => callback()));
}

describe("useSharedTransitionPublicationGate", () => {
  let tree: ReactTestRenderer;

  beforeEach(() => {
    mockFocused = true;
    mockGate = undefined;
    mockDeferredCallbacks = new Set();
    mockCancel.mockReset();
    mockDeferUntilIdle.mockReset();
    mockDeferUntilIdle.mockImplementation((callback: () => void) => {
      mockDeferredCallbacks.add(callback);
      return () => {
        mockCancel();
        mockDeferredCallbacks.delete(callback);
      };
    });
    act(() => {
      tree = create(<Probe />);
    });
  });

  afterEach(() => {
    act(() => tree.unmount());
  });

  it("publishes only the latest request generation", async () => {
    const firstGeneration = mockGate!.beginRequest();
    const firstPublication = jest.fn();
    const first = mockGate!.publish(firstGeneration, firstPublication);

    const secondGeneration = mockGate!.beginRequest();
    const secondPublication = jest.fn();
    const second = mockGate!.publish(secondGeneration, secondPublication);
    expect(await first).toBe(false);
    expect(firstPublication).not.toHaveBeenCalled();

    flushIdle();
    expect(await second).toBe(true);
    expect(secondPublication).toHaveBeenCalledTimes(1);
  });

  it("compares route and entity keys separately instead of concatenating", async () => {
    act(() => tree.update(<Probe routeKey="ab" entityKey="c" />));
    const generation = mockGate!.beginRequest();
    const publication = jest.fn();
    const result = mockGate!.publish(generation, publication);

    // Both pairs concatenate to `abc`; separate fields must still invalidate.
    act(() => tree.update(<Probe routeKey="a" entityKey="bc" />));

    expect(await result).toBe(false);
    expect(publication).not.toHaveBeenCalled();
    expect(mockCancel).toHaveBeenCalledTimes(1);
  });

  it("invalidates queued work on blur and while unfocused", async () => {
    const generation = mockGate!.beginRequest();
    const queued = mockGate!.publish(generation, jest.fn());
    mockFocused = false;
    act(() => tree.update(<Probe />));

    expect(await queued).toBe(false);
    const unfocusedGeneration = mockGate!.beginRequest();
    expect(await mockGate!.publish(unfocusedGeneration, jest.fn())).toBe(false);
    expect(mockDeferUntilIdle).toHaveBeenCalledTimes(1);
  });

  it("cancels and settles queued publication on unmount", async () => {
    const generation = mockGate!.beginRequest();
    const result = mockGate!.publish(generation, jest.fn());

    act(() => tree.unmount());

    expect(await result).toBe(false);
    expect(mockCancel).toHaveBeenCalledTimes(1);
  });

  it("rejects a throwing publication without poisoning the next request", async () => {
    mockDeferUntilIdle.mockImplementation((callback: () => void) => {
      callback();
      return mockCancel;
    });
    const error = new Error("publication failed");
    const firstGeneration = mockGate!.beginRequest();

    await expect(
      mockGate!.publish(firstGeneration, () => {
        throw error;
      })
    ).rejects.toBe(error);

    const secondGeneration = mockGate!.beginRequest();
    const secondPublication = jest.fn();
    await expect(
      mockGate!.publish(secondGeneration, secondPublication)
    ).resolves.toBe(true);
    expect(secondPublication).toHaveBeenCalledTimes(1);
  });

  it("rejects a defer error and accepts a later request", async () => {
    mockDeferUntilIdle.mockImplementationOnce(() => {
      throw new Error("coordinator unavailable");
    });
    const firstGeneration = mockGate!.beginRequest();
    await expect(mockGate!.publish(firstGeneration, jest.fn())).rejects.toThrow(
      "coordinator unavailable"
    );

    mockDeferUntilIdle.mockImplementation((callback: () => void) => {
      callback();
      return mockCancel;
    });
    const secondGeneration = mockGate!.beginRequest();
    await expect(mockGate!.publish(secondGeneration, jest.fn())).resolves.toBe(
      true
    );
  });

  it("handles a synchronous idle boundary without retaining stale cancellation", async () => {
    mockDeferUntilIdle.mockImplementation((callback: () => void) => {
      callback();
      return mockCancel;
    });
    const generation = mockGate!.beginRequest();

    await expect(mockGate!.publish(generation, jest.fn())).resolves.toBe(true);
    mockGate!.beginRequest();

    expect(mockCancel).not.toHaveBeenCalled();
  });
});
