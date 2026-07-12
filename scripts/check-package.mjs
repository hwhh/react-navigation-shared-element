import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const manifest = JSON.parse(readFileSync("package.json", "utf8"));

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

for (const section of [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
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
  if (!path || !existsSync(path)) {
    throw new Error(`Package export does not exist: ${String(path)}`);
  }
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
  "docs/NATIVE_STACK.md",
]) {
  if (!packedFiles.has(path)) {
    throw new Error(`Package tarball is missing: ${path}`);
  }
}

for (const forbidden of [
  ".yarn/install-state.gz",
  "yarn.lock",
  "src/__tests__/",
]) {
  if ([...packedFiles].some((path) => path.startsWith(forbidden))) {
    throw new Error(`Package tarball contains development state: ${forbidden}`);
  }
}
