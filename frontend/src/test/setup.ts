import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterEach } from "vitest";

// How long findBy*/waitFor keep looking before giving up. Testing Library's 1s
// is too little for an App-level test once the full suite is running under
// coverage: the location picker an import opens can take longer than that to
// appear, and the test fails at the helper that waits for it (DEV-376). Only a
// failing wait is slowed by this — one that succeeds returns as soon as it can.
configure({ asyncUtilTimeout: 5000 });

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});
