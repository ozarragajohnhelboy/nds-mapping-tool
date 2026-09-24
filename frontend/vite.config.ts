import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Dev server proxies /api to the FastAPI backend so the browser stays
// same-origin (mirrors the nginx setup used in Docker).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8000",
        changeOrigin: true,
      },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}", "tests/**/*.test.{ts,tsx}"],
    // My Places autosave waits 2s, and several App tests wait for that write.
    // The default 5s cap is used up by setup once the runner is busy, which is
    // how coverage on the GitHub runner reports a timeout instead of a result.
    testTimeout: 15_000,
    coverage: {
      provider: "v8",
      reporter: ["text", "cobertura"],
      reportsDirectory: "./coverage",
      // Deliberately scoped to the units that can be tested without a live
      // Google Maps JS API. App.tsx and MapCanvas.tsx are the app shell and the
      // Maps integration — they are exercised by hand, not measured here, so
      // that this number describes code the suite actually covers.
      include: [
        "src/api.ts",
        "src/auth.ts",
        "src/maps.ts",
        "src/naming.ts",
        "src/types.ts",
        "src/components/ConfirmDialog.tsx",
        "src/components/Toasts.tsx",
        "src/components/UploadPanel.tsx",
      ],
      thresholds: { lines: 70, functions: 70, branches: 70, statements: 70 },
    },
  },
});
