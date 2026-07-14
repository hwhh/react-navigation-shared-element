import { readFileSync } from "node:fs";

describe("package boundary", () => {
  const manifest = JSON.parse(readFileSync("package.json", "utf8"));

  it("exposes an explicit JS-stack subpath and package manifest", () => {
    expect(manifest.exports["./js-stack"]).toEqual({
      types: "./build/js-stack.d.ts",
      "react-native": "./src/js-stack.ts",
      default: "./build/js-stack.js",
    });
    expect(manifest.exports["./native-stack"]).toEqual({
      types: "./build/native-stack.d.ts",
      "react-native": "./src/native-stack.ts",
      default: "./build/native-stack.js",
    });
    expect(manifest.exports["./package.json"]).toBe("./package.json");
  });

  it("releases coordinator ownership before publishing the idle render", () => {
    const provider = readFileSync(
      "src/native-stack/SharedTransitionProvider.tsx",
      "utf8"
    );
    const completeBoundary = provider.slice(
      provider.indexOf('session?.phase !== "complete"'),
      provider.indexOf(
        "React.useEffect(() => {\n    if (session || !callbacks.current)"
      )
    );

    expect(completeBoundary.indexOf("locked.current = false")).toBeGreaterThan(
      -1
    );
    expect(
      completeBoundary.indexOf('dispatch({ type: "clear"')
    ).toBeGreaterThan(completeBoundary.indexOf("locked.current = false"));
    expect(
      completeBoundary.indexOf("registry.current?.snapshot(session.fromRoute)")
    ).toBeLessThan(completeBoundary.indexOf("locked.current = false"));
  });

  it("renders iOS native-stack transitions above presented view controllers", () => {
    const provider = readFileSync(
      "src/native-stack/SharedTransitionProvider.tsx",
      "utf8"
    );

    expect(provider).toContain(
      'import { FullWindowOverlay } from "react-native-screens"'
    );
    expect(provider).toContain('Platform.OS === "ios"');
    expect(provider).toContain(
      "<FullWindowOverlay>{content}</FullWindowOverlay>"
    );
  });

  it("requires the exact Fabric primitive protocol without claiming native-stack", () => {
    expect(manifest.peerDependencies["@hwhh/react-native-shared-element"]).toBe(
      "0.9.0-rc0-fabric.4"
    );
    expect(manifest.devDependencies["@hwhh/react-native-shared-element"]).toBe(
      "0.9.0-rc0-fabric.4"
    );
    expect(manifest.name).toBe("@hwhh/react-navigation-shared-element");
    expect(manifest.publishConfig).toEqual({
      access: "restricted",
      registry: "https://npm.pkg.github.com",
    });
    expect(manifest.version).toBe("4.0.0-rc.3");
    expect(manifest.repository.url).toContain(
      "hwhh/react-navigation-shared-element"
    );
    expect(manifest.peerDependencies).toHaveProperty("@react-navigation/stack");
    expect(manifest.peerDependencies).toHaveProperty(
      "@react-navigation/native-stack"
    );
    expect(manifest.devDependencies).toHaveProperty(
      "@react-navigation/native-stack"
    );
    expect(manifest.peerDependenciesMeta).not.toHaveProperty(
      "@react-navigation/native"
    );
    expect(
      manifest.peerDependenciesMeta["@react-navigation/native-stack"]
    ).toEqual({ optional: true });
    expect(manifest.peerDependencies["react-native-reanimated"]).toBe(
      ">=4.5.0 <5"
    );
    expect(manifest.peerDependenciesMeta["react-native-reanimated"]).toEqual({
      optional: true,
    });
    for (const peer of [
      "@react-navigation/stack",
      "react-native-gesture-handler",
      "react-native-safe-area-context",
      "react-native-screens",
    ]) {
      expect(manifest.peerDependenciesMeta[peer]).toEqual({ optional: true });
    }
    for (const dependencies of [
      manifest.dependencies,
      manifest.devDependencies,
      manifest.peerDependencies,
    ]) {
      expect(Object.values(dependencies)).not.toEqual(
        expect.arrayContaining([
          expect.stringMatching(
            /^(?:file|link|portal):|^(?:\/|[A-Za-z]:[\\/])/
          ),
        ])
      );
    }
  });

  it("ships generic native-stack coordination helpers", () => {
    const entry = readFileSync("src/native-stack/index.ts", "utf8");
    expect(entry).toContain("useSharedTransitionRemoval");
    expect(entry).toContain("useSharedTransitionPublicationGate");
    expect(entry).toContain("sharedTransitionNativeStackOptions");
    expect(entry).toContain("coordinatedSharedTransitionNativeStackOptions");
  });

  it("builds a clean consumer-only package deterministically", () => {
    expect(manifest.engines).toEqual({ node: ">=20.19.4" });
    expect(manifest.scripts.build).toBe(
      "expo-module clean && expo-module build"
    );
    expect(manifest.scripts.prepack).toBe(
      "expo-module clean && expo-module build"
    );
    expect(manifest.scripts.verify).toContain("yarn package:check");
    expect(manifest.files).toEqual([
      "src/*.ts",
      "src/*.tsx",
      "src/native-stack/",
      "src/utils/",
      "build/",
      "docs/",
    ]);
    expect(manifest.files).not.toContain("src/");
  });

  it("gives endpoint visibility to native and route composition to Reanimated", () => {
    const components = readFileSync("src/native-stack/components.tsx", "utf8");

    expect(components).toContain("useAnimatedStyle");
    expect(components).toContain('role === "entering"');
    expect(components).toContain('role === "exiting"');
    expect(components).toContain("style={style}");
    expect(components).not.toContain("shouldConceal");
    expect(components).not.toContain("styles.concealed");
  });
});
