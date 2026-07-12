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

  it("keeps the Fabric prerelease range compatible without claiming native-stack", () => {
    expect(manifest.peerDependencies["react-native-shared-element"]).toBe(
      ">=0.9.0-rc0 <0.10.0"
    );
    expect(manifest.devDependencies["react-native-shared-element"]).toBe(
      ">=0.9.0-rc0 <0.10.0"
    );
    expect(manifest.peerDependencies).toHaveProperty("@react-navigation/stack");
    expect(manifest.peerDependencies).not.toHaveProperty(
      "@react-navigation/native-stack"
    );
    expect(manifest.peerDependencies["react-native-reanimated"]).toBe(
      ">=4.5.0 <5"
    );
    expect(manifest.peerDependenciesMeta["react-native-reanimated"]).toEqual({
      optional: true,
    });
    for (const peer of [
      "@react-navigation/native",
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
});
