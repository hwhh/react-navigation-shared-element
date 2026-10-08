// Focused unit-test config for the pure TS route state machine
// (SharedElementRendererData). Runs in a plain Node env — no React Native
// preset — because the tested code and its runtime import graph pull in no
// native modules (react-native-shared-element is imported types-only and elided
// by ts-jest's isolatedModules transpile).
/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  testEnvironment: "node",
  roots: ["<rootDir>/src"],
  testMatch: [
    "**/__tests__/**/*.test.ts",
    "**/__tests__/**/*.test.tsx",
    "**/__tests__/**/*.test.cjs",
  ],
  transform: {
    "^.+\\.tsx?$": [
      "ts-jest",
      {
        // isolatedModules is set in tsconfig.jest.json so the
        // react-native-shared-element types-only import graph is transpiled
        // away without full type resolution.
        tsconfig: "tsconfig.jest.json",
      },
    ],
  },
};
