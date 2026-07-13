import { IdleCallbackQueue } from "../native-stack/idleQueue";

describe("IdleCallbackQueue", () => {
  it("publishes immediately only when the synchronous coordinator lock is idle", () => {
    const queue = new IdleCallbackQueue();
    const callback = jest.fn();

    queue.schedule(callback, true);
    expect(callback).toHaveBeenCalledTimes(1);

    queue.schedule(callback, false);
    expect(callback).toHaveBeenCalledTimes(1);
    queue.flush();
    expect(callback).toHaveBeenCalledTimes(2);
  });

  it("cancels orphaned publications and isolates callbacks during a flush", () => {
    const queue = new IdleCallbackQueue();
    const cancelled = jest.fn();
    const retained = jest.fn();
    const cancel = queue.schedule(cancelled, false);
    queue.schedule(() => {
      retained();
      throw new Error("publication failed");
    }, false);
    const afterFailure = jest.fn();
    queue.schedule(afterFailure, false);

    cancel();
    expect(() => queue.flush()).toThrow("publication failed");
    expect(cancelled).not.toHaveBeenCalled();
    expect(retained).toHaveBeenCalledTimes(1);
    expect(afterFailure).toHaveBeenCalledTimes(1);
    expect(() => queue.flush()).not.toThrow();
  });

  it("owns duplicate callback registrations independently", () => {
    const queue = new IdleCallbackQueue();
    const callback = jest.fn();
    const cancelFirst = queue.schedule(callback, false);
    queue.schedule(callback, false);

    cancelFirst();
    queue.flush();
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it("retains later work when an earlier callback reacquires ownership", () => {
    const queue = new IdleCallbackQueue();
    const calls: string[] = [];
    let idle = true;
    queue.schedule(() => {
      calls.push("first");
      idle = false;
    }, false);
    queue.schedule(() => calls.push("second"), false);

    queue.flush(() => idle);
    expect(calls).toEqual(["first"]);

    idle = true;
    queue.flush(() => idle);
    expect(calls).toEqual(["first", "second"]);
  });
});
