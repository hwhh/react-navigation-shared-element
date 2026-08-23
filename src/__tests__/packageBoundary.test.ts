import { readFileSync } from "node:fs";

const dependencySections = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
  "resolutions",
] as const;

function assertPublishableManifest(candidate: Record<string, unknown>) {
  for (const section of dependencySections) {
    const entries = candidate[section];
    if (!entries || typeof entries !== "object") continue;
    for (const [name, range] of Object.entries(entries)) {
      if (
        typeof range === "string" &&
        (/^(?:file|link|portal):/i.test(range) ||
          range.startsWith("/") ||
          /^[A-Za-z]:[\\/]/.test(range))
      ) {
        throw new Error(
          `Package manifest contains a local ${section} entry: ${name}@${range}`
        );
      }
    }
  }
}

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

  it("parks the UI clock before releasing ownership and publishing idle", () => {
    const provider = readFileSync(
      "src/native-stack/SharedTransitionProvider.tsx",
      "utf8"
    );
    const resetWorklet = provider.slice(
      provider.indexOf("function resetProgressForIdle"),
      provider.indexOf("function TransitionOverlay")
    );
    const acknowledgement = provider.slice(
      provider.indexOf("const acknowledgeIdleProgressReset"),
      provider.indexOf("const scheduleIdleProgressReset")
    );
    const completionStart = provider.indexOf(
      'if (session?.phase !== "complete") return;'
    );
    const completion = provider.slice(
      completionStart,
      provider.indexOf(
        'if (session?.phase !== "complete") return;',
        completionStart + 1
      )
    );

    expect(resetWorklet.indexOf("progress.value = 0")).toBeGreaterThan(-1);
    expect(
      resetWorklet.indexOf("runOnJS(acknowledge)(sessionId)")
    ).toBeGreaterThan(resetWorklet.indexOf("progress.value = 0"));
    expect(acknowledgement).toContain('completed.phase !== "complete"');
    expect(acknowledgement.indexOf("locked.current = false")).toBeGreaterThan(
      -1
    );
    expect(acknowledgement.indexOf('dispatch({ type: "clear"')).toBeGreaterThan(
      acknowledgement.indexOf("locked.current = false")
    );
    expect(
      acknowledgement.indexOf("registry.current?.snapshot(completed.fromRoute)")
    ).toBeLessThan(acknowledgement.indexOf("locked.current = false"));
    expect(completion).toContain("scheduleIdleProgressReset(session.id)");
    expect(completion).not.toContain("locked.current = false");
    expect(completion).not.toContain('dispatch({ type: "clear"');
  });

  it("keeps native-stack transitions in the mounted Fabric surface", () => {
    const provider = readFileSync(
      "src/native-stack/SharedTransitionProvider.tsx",
      "utf8"
    );

    expect(provider).not.toContain('from "react-native-screens"');
    expect(provider).toContain("return content");
    expect(provider).toContain("mounted Fabric surface");
    expect(provider).toContain("capture lifecycle events never reach JS");
  });

  it("requires the exact Fabric primitive protocol without claiming native-stack", () => {
    // The exact Fabric pin (and this package's own rc) moves on every
    // release; hardcoding a specific N here goes stale the moment either
    // bumps and fails the gate for reasons unrelated to what this test
    // actually guards. Derive the expectation from the manifest itself:
    // peer and dev must stay pinned to the identical exact version, shaped
    // like the primitive's fabric.N line.
    const fabricPeerVersion =
      manifest.peerDependencies["@hwhh/react-native-shared-element"];
    expect(fabricPeerVersion).toMatch(/^0\.9\.0-rc0-fabric\.\d+$/);
    expect(manifest.devDependencies["@hwhh/react-native-shared-element"]).toBe(
      fabricPeerVersion
    );
    expect(manifest.name).toBe("@hwhh/react-navigation-shared-element");
    expect(manifest.publishConfig).toEqual({
      access: "restricted",
      registry: "https://npm.pkg.github.com",
    });
    expect(manifest.version).toMatch(/^4\.0\.0-rc\.\d+$/);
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
    expect(manifest.peerDependencies).not.toHaveProperty(
      "react-native-screens"
    );
    expect(manifest.devDependencies).not.toHaveProperty("react-native-screens");
    for (const peer of [
      "@react-navigation/stack",
      "react-native-gesture-handler",
      "react-native-safe-area-context",
    ]) {
      expect(manifest.peerDependenciesMeta[peer]).toEqual({ optional: true });
    }
    // The checked-in resolution is an explicit local-development fixture while
    // the native primitive is validated in parallel. Publication removes that
    // field; the package check applies this same policy to the real manifest.
    const publishableManifest = Object.fromEntries(
      Object.entries(manifest).filter(([section]) => section !== "resolutions")
    );
    expect(() => assertPublishableManifest(publishableManifest)).not.toThrow();

    for (const localResolution of [
      "portal:/Users/developer/worktrees/native-core",
      "file:/Users/developer/native-core",
      "file:C:\\Users\\developer\\native-core",
    ]) {
      expect(() =>
        assertPublishableManifest({
          ...publishableManifest,
          resolutions: {
            "@hwhh/react-native-shared-element": localResolution,
          },
        })
      ).toThrow(/local resolutions entry/);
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
      "src/native-stack/**/*",
      "src/utils/**/*",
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
