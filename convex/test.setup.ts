/// <reference types="vite/client" />
// Every Convex module, for convex-test, without tests and type declarations.
export const modules = import.meta.glob([
  "./**/*.ts",
  "./**/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
  "!./test.setup.ts",
]);
