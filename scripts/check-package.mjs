import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const manifest = JSON.parse(readFileSync("package.json", "utf8"));
const exportPaths = [
  manifest.exports?.["."]?.default,
  manifest.exports?.["."]?.types,
  manifest.exports?.["."]?.["react-native"],
  manifest.exports?.["./js-stack"]?.default,
  manifest.exports?.["./js-stack"]?.types,
  manifest.exports?.["./js-stack"]?.["react-native"],
  manifest.exports?.["./package.json"],
].map((path) => path?.replace(/^\.\//, ""));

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
for (const path of [...exportPaths, "README.md", "LICENSE.md"]) {
  if (!packedFiles.has(path)) {
    throw new Error(`Package tarball is missing: ${path}`);
  }
}

for (const forbidden of [".yarn/install-state.gz", "yarn.lock"]) {
  if (packedFiles.has(forbidden)) {
    throw new Error(`Package tarball contains development state: ${forbidden}`);
  }
}
