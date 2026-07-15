import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const manifest = JSON.parse(readFileSync("package.json", "utf8"));

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function strings(value) {
  if (typeof value === "string") return [value];
  if (!value || typeof value !== "object") return [];
  return Object.values(value).flatMap(strings);
}

const exportPaths = [
  ...new Set(
    strings(manifest.exports).map((path) => path.replace(/^\.\//, ""))
  ),
];

const CORE_PACKAGE = "@hwhh/react-native-shared-element";
const coreVersion = manifest.peerDependencies?.[CORE_PACKAGE];
invariant(
  typeof coreVersion === "string" && coreVersion.length > 0,
  `${CORE_PACKAGE} must be an explicit peer dependency`
);
invariant(
  manifest.devDependencies?.[CORE_PACKAGE] === coreVersion,
  "The development core version must exactly match the published peer protocol"
);
invariant(
  manifest.name === "@hwhh/react-navigation-shared-element",
  "The GitHub package must use its owner scope"
);
invariant(
  manifest.publishConfig?.registry === "https://npm.pkg.github.com" &&
    manifest.publishConfig?.access === "restricted",
  "Private releases must target restricted GitHub Packages"
);
invariant(
  manifest.peerDependencies?.["@react-navigation/native"] &&
    !manifest.peerDependenciesMeta?.["@react-navigation/native"]?.optional,
  "Native-stack coordination requires @react-navigation/native"
);
invariant(
  manifest.peerDependencies?.["@react-navigation/native-stack"] &&
    manifest.devDependencies?.["@react-navigation/native-stack"],
  "Native-stack option types require an explicit native-stack dependency"
);
invariant(
  manifest.engines?.node === ">=20.19.4",
  "The package must declare the Node version used by its deterministic toolchain"
);
invariant(
  manifest.scripts?.build === "expo-module clean && expo-module build" &&
    manifest.scripts?.prepack === manifest.scripts.build,
  "Build and prepack must both regenerate output from a clean directory"
);

for (const section of [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
  "resolutions",
]) {
  for (const [name, range] of Object.entries(manifest[section] ?? {})) {
    if (
      /^(?:file|link|portal):/i.test(range) ||
      range.startsWith("/") ||
      /^[A-Za-z]:[\\/]/.test(range)
    ) {
      throw new Error(
        `Package manifest contains a local dependency: ${name}@${range}`
      );
    }
  }
}

for (const path of exportPaths) {
  invariant(
    path && existsSync(path),
    `Package export does not exist: ${String(path)}`
  );
}

const npmCache = mkdtempSync(join(tmpdir(), "rnav-shared-element-npm-"));
let output;
try {
  output = execFileSync(
    "npm",
    ["pack", "--dry-run", "--json", "--ignore-scripts"],
    {
      encoding: "utf8",
      env: { ...process.env, npm_config_cache: npmCache },
    }
  );
} finally {
  rmSync(npmCache, { recursive: true, force: true });
}

const packedFiles = new Set(
  JSON.parse(output)[0].files.map((file) => file.path)
);
for (const path of [
  ...exportPaths,
  "README.md",
  "LICENSE.md",
  "src/native-stack/SharedTransitionProvider.tsx",
  "src/native-stack/components.tsx",
  "src/native-stack/navigation.tsx",
  "src/native-stack/options.ts",
  "src/native-stack/publication.ts",
  "docs/NATIVE_STACK.md",
]) {
  invariant(packedFiles.has(path), `Package tarball is missing: ${path}`);
}

for (const workflow of [
  ".github/workflows/ci.yml",
  ".github/workflows/publish.yml",
]) {
  invariant(
    existsSync(workflow),
    `Repository workflow is missing: ${workflow}`
  );
}

for (const forbidden of [
  ".git/",
  ".github/",
  ".yarn/",
  "example/",
  "example-newarch/",
  "node_modules/",
  "scripts/",
  "ts-declarations/",
  "yarn.lock",
  "src/__tests__/",
]) {
  invariant(
    ![...packedFiles].some((path) => path.startsWith(forbidden)),
    `Package tarball contains development state: ${forbidden}`
  );
}

for (const path of packedFiles) {
  invariant(
    !/(?:^|\/)(?:__mocks__|__tests__)(?:\/|$)/.test(path),
    `Package tarball contains a test-only path: ${path}`
  );
}
