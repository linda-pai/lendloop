import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Same runtime Convex functions run in.
    environment: "edge-runtime",
    server: { deps: { inline: ["convex-test"] } },
    include: ["convex/**/*.test.ts", "src/**/*.test.ts"],
  },
});
