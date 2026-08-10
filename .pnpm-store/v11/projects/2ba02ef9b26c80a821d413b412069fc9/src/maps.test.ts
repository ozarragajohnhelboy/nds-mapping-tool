import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * maps.ts memoizes the loader in a module-level variable, so every test imports
 * a fresh copy to get a clean slate.
 */
async function freshLoader() {
  vi.resetModules();
  const { loadGoogleMaps } = await import("./maps");
  return loadGoogleMaps;
}

const scriptTag = () =>
  document.head.querySelector<HTMLScriptElement>('script[src*="maps.googleapis.com"]');

beforeEach(() => {
  document.head.querySelectorAll("script").forEach((el) => el.remove());
  // Reflect.deleteProperty, not `delete`: `window.google` is declared
  // non-optional by @types/google.maps.
  for (const key of ["google", "__onMapsReady", "gm_authFailure"]) {
    Reflect.deleteProperty(window, key);
  }
});

afterEach(() => vi.useRealTimers());

describe("loadGoogleMaps", () => {
  it("injects the script with the key, places library and async loading", async () => {
    const loadGoogleMaps = await freshLoader();
    loadGoogleMaps("KEY-123", () => {});

    const src = scriptTag()?.src ?? "";
    const params = new URL(src).searchParams;
    expect(params.get("key")).toBe("KEY-123");
    expect(params.get("libraries")).toBe("places");
    expect(params.get("callback")).toBe("__onMapsReady");
    expect(params.get("loading")).toBe("async");
    expect(scriptTag()?.async).toBe(true);
  });

  it("resolves with window.google once the callback fires", async () => {
    const loadGoogleMaps = await freshLoader();
    const promise = loadGoogleMaps("KEY", () => {});

    window.google = { maps: {} } as unknown as typeof google;
    window.__onMapsReady?.();

    await expect(promise).resolves.toBe(window.google);
  });

  it("resolves immediately when Maps is already on the page", async () => {
    window.google = { maps: { places: {} } } as unknown as typeof google;
    const loadGoogleMaps = await freshLoader();

    await expect(loadGoogleMaps("KEY", () => {})).resolves.toBe(window.google);
    expect(scriptTag()).toBeNull();
  });

  it("loads only once, however many callers ask", async () => {
    const loadGoogleMaps = await freshLoader();
    const first = loadGoogleMaps("KEY", () => {});
    const second = loadGoogleMaps("KEY", () => {});

    expect(second).toBe(first);
    expect(document.head.querySelectorAll('script[src*="maps.googleapis.com"]')).toHaveLength(1);
  });

  it("rejects with a configuration message when no key is set", async () => {
    const loadGoogleMaps = await freshLoader();
    await expect(loadGoogleMaps("", () => {})).rejects.toThrow(/No Google Maps API key configured/);
    expect(scriptTag()).toBeNull();
  });

  it("rejects when the script loads but Maps is not there", async () => {
    const loadGoogleMaps = await freshLoader();
    const promise = loadGoogleMaps("KEY", () => {});

    window.__onMapsReady?.();

    await expect(promise).rejects.toThrow("Google Maps loaded but is unavailable.");
  });

  it("rejects when the script itself fails to load", async () => {
    const loadGoogleMaps = await freshLoader();
    const promise = loadGoogleMaps("KEY", () => {});

    scriptTag()?.onerror?.(new Event("error"));

    await expect(promise).rejects.toThrow(/Failed to load the Google Maps script/);
  });

  it("rejects after 20 seconds of silence", async () => {
    vi.useFakeTimers();
    const loadGoogleMaps = await freshLoader();
    const promise = loadGoogleMaps("KEY", () => {});

    vi.advanceTimersByTime(20000);

    await expect(promise).rejects.toThrow(/took too long to load/);
  });

  it("does not fire the timeout once the callback has run", async () => {
    vi.useFakeTimers();
    const loadGoogleMaps = await freshLoader();
    const promise = loadGoogleMaps("KEY", () => {});

    window.google = { maps: {} } as unknown as typeof google;
    window.__onMapsReady?.();
    vi.advanceTimersByTime(60000);

    await expect(promise).resolves.toBe(window.google);
  });

  it("routes a rejected key to the auth-failure callback", async () => {
    const onAuthFailure = vi.fn();
    const loadGoogleMaps = await freshLoader();
    loadGoogleMaps("BAD-KEY", onAuthFailure);

    // Google calls this global itself when it rejects the key.
    window.gm_authFailure?.();

    expect(onAuthFailure).toHaveBeenCalledWith(expect.stringContaining("rejected the API key"));
  });

  it("re-registers the auth-failure handler even on a repeat call", async () => {
    const first = vi.fn();
    const second = vi.fn();
    const loadGoogleMaps = await freshLoader();

    loadGoogleMaps("KEY", first);
    loadGoogleMaps("KEY", second);
    window.gm_authFailure?.();

    expect(second).toHaveBeenCalled();
    expect(first).not.toHaveBeenCalled();
  });
});
