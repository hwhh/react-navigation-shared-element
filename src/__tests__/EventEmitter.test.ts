import { EventEmitter } from "../utils/EventEmitter";

describe("EventEmitter", () => {
  it("cleans subscriptions idempotently without removing another listener", () => {
    const emitter = new EventEmitter();
    const first = jest.fn();
    const second = jest.fn();
    const removeFirst = emitter.addListener("focus", first);
    emitter.addListener("focus", second);

    removeFirst();
    removeFirst();
    emitter.emit("focus", "detail");

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith("detail");
  });
});
