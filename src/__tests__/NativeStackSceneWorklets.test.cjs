const React = require("react");
const { act, create } = require("react-test-renderer");
const { transformSync } = require("@babel/core");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const root = path.resolve(__dirname, "../..");
const reanimated = path.dirname(
  require.resolve("react-native-reanimated/package.json")
);
const workletsPlugin = require.resolve("react-native-worklets/plugin");

function load(
  filename,
  bindings,
  transformed = true,
  environment = globalThis
) {
  const { code } = transformSync(readFileSync(filename, "utf8"), {
    filename,
    configFile: false,
    babelrc: false,
    presets: [
      [
        require.resolve("@babel/preset-typescript"),
        { allExtensions: true, isTSX: true },
      ],
      [require.resolve("@babel/preset-react"), { runtime: "automatic" }],
    ],
    plugins: [
      ...(transformed ? [workletsPlugin] : []),
      require.resolve("@babel/plugin-transform-modules-commonjs"),
    ],
  });
  const module = { exports: {} };
  // Source modules need an isolated native boundary, not Node's installed native runtime.
  const resolve = (name) => (name in bindings ? bindings[name] : require(name));
  new Function(
    "require",
    "module",
    "exports",
    "global",
    "__DEV__",
    "requestAnimationFrame",
    code
  )(resolve, module, module.exports, environment, true, () => {
    throw new Error("Unexpected animation-clock scheduling");
  });
  return module.exports;
}

function shared(value) {
  const listeners = new Map();
  return {
    value,
    _isReanimatedSharedValue: true,
    addListener: (id, listener) => listeners.set(id, listener),
    removeListener: (id) => listeners.delete(id),
    listeners,
  };
}

function fixture(platform, transformed = true) {
  const Context = React.createContext(null);
  const warnings = [];
  const captures = [];
  const updates = new Map();
  const environment = Object.create(globalThis);
  const boundary = {
    makeShareable: (value) => value,
    isWorkletFunction: (fn) => typeof fn.__workletHash === "number",
    scheduleOnUI: (fn) => fn(),
  };
  const utils = {
    isAnimated: () => false,
    shallowEqual: isDeepStrictEqual,
    validateAnimatedStyles: () => undefined,
  };
  const core = load(
    path.join(reanimated, "src/mappers.ts"),
    {
      "react-native-worklets": boundary,
      "./common": { IS_JEST: true },
      "./isSharedValue": load(
        path.join(reanimated, "src/isSharedValue.ts"),
        {}
      ),
    },
    true,
    environment
  );
  const originalStart = core.startMapper;
  let starts = 0;
  core.startMapper = (...args) => {
    ++starts;
    return originalStart(...args);
  };
  const common = load(
    path.join(reanimated, "src/hook/useAnimatedStyleCommon.ts"),
    {
      "./utils": utils,
      "../updateProps": {
        updateProps: (descriptor, style) => updates.set(descriptor, style),
      },
    }
  );
  const hook = load(
    path.join(
      reanimated,
      "src/hook",
      platform === "web" ? "useAnimatedStyle.ts" : "useAnimatedStyle.native.ts"
    ),
    {
      "react-native-worklets": boundary,
      "../animation": { initialUpdaterRun: (fn) => fn() },
      "../common": {
        IS_JEST: false,
        logger: { warn: (message) => warnings.push(message) },
      },
      "../core": core,
      "../updateProps": {
        updateProps: (descriptor, style) => updates.set(descriptor, style),
      },
      "../ViewDescriptorsSet": {
        makeViewDescriptorsSet: () => ({
          shareableViewDescriptors: shared([]),
        }),
      },
      "./useAnimatedStyleCommon": common,
      "./useSharedValue": {
        useSharedValue: (value) => React.useRef(shared(value)).current,
      },
      "./utils": utils,
    },
    true,
    environment
  );
  const styles = [];
  const { Scene } = load(
    path.join(root, "src/native-stack/components.tsx"),
    {
      "react-native": {
        Platform: { OS: platform },
        StyleSheet: { create: (value) => value },
      },
      "react-native-reanimated": {
        __esModule: true,
        default: { View: "AnimatedView" },
        useAnimatedStyle: (updater, dependencies) => {
          captures.push({
            keys: Object.keys(updater.__closure || {}),
            hash: updater.__workletHash,
          });
          const handle = hook.useAnimatedStyle(updater, dependencies);
          styles.push(handle);
          return handle;
        },
      },
      "@hwhh/react-native-shared-element": {
        SharedElement: "PrimitiveSharedElement",
      },
      "./context": {
        SceneContext: React.createContext(null),
        useCoordinator: () => React.useContext(Context),
      },
      "./motion": load(path.join(root, "src/native-stack/progress.ts"), {}),
    },
    transformed,
    environment
  );
  const values = {
    progress: shared(0.25),
    cardProgress: shared(0.5),
    dragX: shared(4),
    dragY: shared(8),
    dragScale: shared(0.9),
    dragHold: shared(1),
    sceneTravelTarget: shared({
      ready: 1,
      x: 10,
      y: 20,
      width: 100,
      height: 200,
      radius: 12,
    }),
    sceneWidth: shared(300),
    sceneHeight: shared(600),
  };
  const state = {
    ...values,
    closingRoute: null,
    draggableRoute: null,
    sceneRole: () => null,
    registerScene: () => undefined,
  };
  let tree;
  const render = (patch = {}) => {
    Object.assign(state, patch);
    captures.length = 0;
    styles.length = 0;
    const element = React.createElement(
      Context.Provider,
      { value: { ...state } },
      React.createElement(Scene, { routeKey: "detail" }, null)
    );
    act(() => {
      tree ? tree.update(element) : (tree = create(element));
    });
  };
  const style = (index) =>
    updates.get(styles[index].viewDescriptors.shareableViewDescriptors) ||
    styles[index].initial.value;
  return {
    render,
    values,
    captures,
    warnings,
    style,
    starts: () => starts,
    unmount: () => act(() => tree.unmount()),
  };
}

describe.each([
  ["ios", true],
  ["web", true],
  ["web", false],
])(
  "Scene native-aware worklets (%s, transform=%s)",
  (platform, transformed) => {
    let errors;
    let consoleError;
    let current;
    beforeEach(() => {
      errors = [];
      consoleError = jest
        .spyOn(console, "error")
        .mockImplementation((...args) => errors.push(args));
      current = fixture(platform, transformed);
    });
    afterEach(() => {
      current?.unmount();
      consoleError.mockRestore();
    });

    it("keeps native dependency shape and worklet identity stable through scene variants", () => {
      current.render();
      const identities = current.captures.map((value) => ({ ...value }));
      const variants = [];
      for (const patch of [
        { sceneRole: () => "entering" },
        { sceneRole: () => "exiting", draggableRoute: "detail" },
        { closingRoute: "detail" },
        { closingRoute: null, draggableRoute: null, sceneRole: () => null },
      ]) {
        current.render(patch);
        variants.push(current.captures.map((value) => ({ ...value })));
      }
      expect(
        errors
          .filter((args) => /final argument|changed size/.test(args.join(" ")))
          .map(() => "useEffect dependency size changed")
      ).toEqual([]);
      expect(current.warnings).toEqual([]);
      if (transformed)
        for (const variant of variants) expect(variant).toEqual(identities);
    });

    it("subscribes only active exact values, replaces identities, and cleans up", () => {
      current.render();
      const listenerCounts = () =>
        Object.fromEntries(
          Object.entries(current.values).map(([key, value]) => [
            key,
            value.listeners.size,
          ])
        );
      expect(Object.values(listenerCounts())).toEqual(Array(9).fill(0));
      const starts = current.starts();
      current.render();
      expect(current.starts()).toBe(starts);
      current.render({ sceneRole: () => "entering" });
      expect(current.values.progress.listeners.size).toBe(1);
      const activeStarts = current.starts();
      current.render();
      expect(current.starts()).toBe(activeStarts);
      const replacement = shared(0.75);
      current.render({ progress: replacement });
      expect(current.values.progress.listeners.size).toBe(0);
      expect(replacement.listeners.size).toBe(1);
      expect(current.style(0)).toEqual({ opacity: 0.75 });
      current.render({ sceneRole: () => null, draggableRoute: "detail" });
      expect(replacement.listeners.size).toBe(0);
      expect(listenerCounts()).toMatchObject({
        dragX: 1,
        dragY: 1,
        dragScale: 1,
      });
      current.render({ closingRoute: "detail" });
      expect(listenerCounts()).toEqual({
        progress: 0,
        cardProgress: 2,
        dragX: 1,
        dragY: 1,
        dragScale: 1,
        dragHold: 1,
        sceneTravelTarget: 2,
        sceneWidth: 2,
        sceneHeight: 2,
      });
      current.render({ closingRoute: null, draggableRoute: null });
      expect(Object.values(listenerCounts())).toEqual(Array(9).fill(0));
      expect(current.style(1)).toMatchObject({
        position: "relative",
        left: 0,
        top: 0,
        width: "100%",
        height: "100%",
        borderRadius: 0,
        opacity: 1,
        transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }],
      });
      expect(current.style(2)).toMatchObject({
        position: "relative",
        width: "100%",
        height: "100%",
        opacity: 1,
        transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }],
      });
      current.render({ closingRoute: "detail" });
      current.unmount();
      expect(Object.values(listenerCounts())).toEqual(Array(9).fill(0));
    });

    it("preserves travel geometry and resets it on lost readiness and input replacement", () => {
      current.render({ sceneRole: () => "exiting", closingRoute: "detail" });
      expect(current.style(0)).toEqual({ opacity: 0.75 });
      expect(current.style(1)).toEqual({
        position: "absolute",
        left: 0,
        top: 0,
        width: 200,
        height: 400,
        borderRadius: 12,
        opacity: 1,
        transform: [{ translateX: 9 }, { translateY: 18 }, { scale: 0.9 }],
      });
      expect(current.style(2)).toMatchObject({
        position: "absolute",
        width: 300,
        height: 600,
      });
      expect(current.style(2).opacity).toBeCloseTo(1 / 9);
      expect(current.style(2).transform[0].translateX).toBe(-50);
      expect(current.style(2).transform[1].translateY).toBeCloseTo(-100);
      expect(current.style(2).transform[2].scale).toBeCloseTo(2 / 3);
      const replacementTarget = shared({
        ...current.values.sceneTravelTarget.value,
        ready: 0,
      });
      const replacementX = shared(20);
      current.render({
        sceneTravelTarget: replacementTarget,
        dragX: replacementX,
      });
      expect(current.values.sceneTravelTarget.listeners.size).toBe(0);
      expect(current.values.dragX.listeners.size).toBe(0);
      expect(replacementTarget.listeners.size).toBe(2);
      expect(replacementX.listeners.size).toBe(1);
      expect(current.style(1)).toMatchObject({
        position: "relative",
        width: "100%",
        height: "100%",
        borderRadius: 0,
        opacity: 1,
        transform: [{ translateX: 20 }, { translateY: 8 }, { scale: 0.9 }],
      });
      expect(current.style(2)).toMatchObject({
        position: "relative",
        width: "100%",
        height: "100%",
        opacity: 1,
        transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }],
      });
      replacementTarget.value = { ...replacementTarget.value, ready: 1 };
      for (const listener of replacementTarget.listeners.values()) listener();
      expect(current.style(1)).toMatchObject({
        position: "absolute",
        width: 200,
        height: 400,
      });
      current.values.sceneWidth.value = 0;
      for (const listener of current.values.sceneWidth.listeners.values())
        listener();
      expect(current.style(1)).toMatchObject({
        position: "relative",
        width: "100%",
        opacity: 1,
      });
      expect(current.style(2)).toMatchObject({
        position: "relative",
        width: "100%",
        opacity: 1,
      });
      current.render({ closingRoute: null, sceneRole: () => null });
      expect(replacementTarget.listeners.size).toBe(0);
      expect(replacementX.listeners.size).toBe(0);
      expect(current.style(0)).toEqual({ opacity: 1 });
    });
  }
);
