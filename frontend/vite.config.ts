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
    // 15s went the same way: the App-level tests that type into the real App
    // take 3–8s each alone under coverage, and up to ~18s once the whole suite
    // has every core busy, so a slow runner failed them as timeouts (DEV-376).
    // One limit for every file — none sets its own.
    testTimeout: 60_000,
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
