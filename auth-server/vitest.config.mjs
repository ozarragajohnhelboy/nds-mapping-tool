import { defineConfig } from "vitest/config";

// The auth-server is CommonJS; the tests are ESM and import it through Vite's
// interop, which is also what lets vi.mock() intercept ldapjs and ./users.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.mjs"],
    // auth-server.js is required by the route tests, so it has to go through
    // the transform pipeline rather than being externalized.
    server: { deps: { inline: [/auth-server\.js$/] } },
    coverage: {
      provider: "v8",
      reporter: ["text", "cobertura"],
      reportsDirectory: "./coverage",
      include: ["auth-utils.js", "users.js", "auth-server.js"],
      thresholds: { lines: 70, functions: 70, branches: 70, statements: 70 },
    },
  },
});
