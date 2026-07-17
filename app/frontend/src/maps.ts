/**
 * Google Maps JS API loader. The key comes from the backend (/api/config),
 * so a single .env controls the whole stack and key changes need no rebuild.
 */

declare global {
  interface Window {
    google?: typeof google;
    gm_authFailure?: () => void;
    __onMapsReady?: () => void;
  }
}

let loader: Promise<typeof google> | null = null;

export function loadGoogleMaps(
  apiKey: string,
  onAuthFailure: (message: string) => void,
): Promise<typeof google> {
  // Fires whenever Google rejects the key (bad key, referrer blocked, billing) —
  // possibly after the script itself loaded fine.
  window.gm_authFailure = () =>
    onAuthFailure(
      "Google Maps rejected the API key (check key, referrer restrictions and billing).",
    );

  if (loader) return loader;

  loader = new Promise<typeof google>((resolve, reject) => {
    if (window.google?.maps?.places) {
      resolve(window.google);
      return;
    }
    if (!apiKey) {
      reject(new Error("No Google Maps API key configured — set GOOGLE_MAPS_API_KEY in .env."));
      return;
    }

    const timer = window.setTimeout(
      () => reject(new Error("Google Maps took too long to load — check your connection.")),
      20000,
    );

    window.__onMapsReady = () => {
      window.clearTimeout(timer);
      if (window.google?.maps) resolve(window.google);
      else reject(new Error("Google Maps loaded but is unavailable."));
    };

    const script = document.createElement("script");
    const params = new URLSearchParams({
      key: apiKey,
      libraries: "places",
      callback: "__onMapsReady",
      loading: "async",
    });
    script.src = `https://maps.googleapis.com/maps/api/js?${params}`;
    script.async = true;
    script.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error("Failed to load the Google Maps script (network/ad-block?)."));
    };
    document.head.appendChild(script);
  });

  return loader;
}
