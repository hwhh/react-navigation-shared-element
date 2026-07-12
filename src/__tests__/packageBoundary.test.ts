import { readFileSync } from "node:fs";

describe("package boundary", () => {
  const manifest = JSON.parse(readFileSync("package.json", "utf8"));

  it("exposes an explicit JS-stack subpath and package manifest", () => {
    expect(manifest.exports["./js-stack"]).toEqual({
      types: "./build/js-stack.d.ts",
      "react-native": "./src/js-stack.ts",
      default: "./build/js-stack.js",
    });
    expect(manifest.exports["./package.json"]).toBe("./package.json");
  });

  it("keeps the Fabric prerelease range compatible without claiming native-stack", () => {
    expect(manifest.peerDependencies["react-native-shared-element"]).toBe(
      ">=0.9.0-rc0 <0.10.0"
    );
    expect(manifest.peerDependencies).toHaveProperty("@react-navigation/stack");
    expect(manifest.peerDependencies).not.toHaveProperty(
      "@react-navigation/native-stack"
    );
  });
});
