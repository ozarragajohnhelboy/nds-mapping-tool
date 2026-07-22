import { useEffect, useRef } from "react";
import { buildNames } from "../naming";
import type { MapPolygon, Pin } from "../types";
import { pinIconUrl } from "../types";
import { IconAlert, IconPin, IconSpinner } from "./icons";

type MapsStatus = "loading" | "ready" | "error";

interface Props {
  mapsStatus: MapsStatus;
  mapsError: string;
  pins: Pin[];
  /** Read-only study-area outlines parsed from an uploaded KMZ/KML. */
  polygons: MapPolygon[];
  defaultOtherKey: string;
  /** The map's own light/dark setting — independent of the workspace theme. */
  mapTheme: "light" | "dark";
  mapView: "roadmap" | "satellite";
  /** Click-to-place mode: a map click drops a pin at that point. */
  dropMode: boolean;
  sidebarCollapsed: boolean;
  panelOpen: boolean;
  hoveredPinId: string | null;
  focusPinId: string | null;
  focusPinSignal: number;
  onMapReady: (map: google.maps.Map) => void;
  onMapClick: (lat: number, lon: number) => void;
  onMarkerDragState: (id: string | null) => void;
  onMarkerDragged: (id: string, lat: number, lon: number) => void;
  onMarkerClick: (id: string) => void;
}

const US_CENTER = { lat: 39.8283, lng: -98.5795 };
// One Google Maps zoom level = 2x magnification, so 18 is roughly twice as
// close as 17 — street level, close enough to read the kerb the pin sits on.
const PIN_FOCUS_ZOOM = 18;

// Uploaded study areas are drawn in the app's TMC-polygon accent so they read
// as native to Google Earth's yellow squares, but translucent and unclickable.
const POLYGON_STROKE = "#e7ad4a";
const POLYGON_FILL = "#f2c56f";

const googleMapType = (view: "roadmap" | "satellite"): google.maps.MapTypeId =>
  view === "satellite"
    ? google.maps.MapTypeId.HYBRID
    : google.maps.MapTypeId.ROADMAP;

const DARK_MAP_STYLES: google.maps.MapTypeStyle[] = [
  { elementType: "geometry", stylers: [{ color: "#162723" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#a9bdb6" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#162723" }] },
  { featureType: "administrative", elementType: "geometry.stroke", stylers: [{ color: "#3b514a" }] },
  { featureType: "landscape.natural", elementType: "geometry", stylers: [{ color: "#1b302b" }] },
  { featureType: "poi", elementType: "geometry", stylers: [{ color: "#1c332d" }] },
  { featureType: "poi.park", elementType: "geometry", stylers: [{ color: "#183c30" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#31443e" }] },
  { featureType: "road.arterial", elementType: "geometry", stylers: [{ color: "#3a5049" }] },
  { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#53645b" }] },
  { featureType: "transit", elementType: "geometry", stylers: [{ color: "#263b35" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#0b3a46" }] },
  { featureType: "water", elementType: "labels.text.fill", stylers: [{ color: "#6f9ca5" }] },
];

const easeInOutCubic = (progress: number): number =>
  progress < 0.5
    ? 4 * progress * progress * progress
    : 1 - Math.pow(-2 * progress + 2, 3) / 2;

export function MapCanvas({
  mapsStatus,
  mapsError,
  pins,
  polygons,
  defaultOtherKey,
  mapTheme,
  mapView,
  dropMode,
  sidebarCollapsed,
  panelOpen,
  hoveredPinId,
  focusPinId,
  focusPinSignal,
  onMapReady,
  onMapClick,
  onMarkerDragState,
  onMarkerDragged,
  onMarkerClick,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const markersRef = useRef(new Map<string, google.maps.Marker>());
  const polygonOverlaysRef = useRef<google.maps.Polygon[]>([]);
  const focusAnimationRef = useRef<number | null>(null);
  const pulseAnimationRef = useRef<number | null>(null);
  const pulseCircleRef = useRef<google.maps.Circle | null>(null);
  const pulseDelayRef = useRef<number | null>(null);
  const markerRevealAnimationRef = useRef<number | null>(null);
  const previousPanelOpenRef = useRef(false);

  // Latest polygons for camera-fit math, without re-running marker sync.
  const polygonsRef = useRef(polygons);
  polygonsRef.current = polygons;

  // Keep latest callbacks available to marker listeners without re-binding.
  const dragRef = useRef(onMarkerDragged);
  dragRef.current = onMarkerDragged;
  const clickRef = useRef(onMarkerClick);
  clickRef.current = onMarkerClick;
  const dragStateRef = useRef(onMarkerDragState);
  dragStateRef.current = onMarkerDragState;
  const mapClickRef = useRef(onMapClick);
  mapClickRef.current = onMapClick;

  // Create the map once Google Maps is ready.
  useEffect(() => {
    if (mapsStatus !== "ready" || mapRef.current || !containerRef.current) return;
    const map = new google.maps.Map(containerRef.current, {
      center: US_CENTER,
      zoom: 4,
      isFractionalZoomEnabled: true,
      disableDefaultUI: true,
      zoomControl: true,
      gestureHandling: "greedy",
      styles: mapTheme === "dark" ? DARK_MAP_STYLES : [],
      mapTypeId: googleMapType(mapView),
    });
    mapRef.current = map;
    onMapReady(map);
    syncMarkers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapsStatus]);

  useEffect(() => {
    mapRef.current?.setOptions({ styles: mapTheme === "dark" ? DARK_MAP_STYLES : [] });
  }, [mapTheme, mapsStatus]);

  useEffect(() => {
    mapRef.current?.setMapTypeId(googleMapType(mapView));
  }, [mapView, mapsStatus]);

  // Click-to-place mode: a crosshair cursor plus a map-click listener that
  // hands the clicked coordinates back to the parent (which reverse-geocodes
  // them into a pending pin). The listener is bound only while the mode is on.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.setOptions({ draggableCursor: dropMode ? "crosshair" : null });
    if (!dropMode) return;
    const listener = map.addListener("click", (event: google.maps.MapMouseEvent) => {
      if (event.latLng) mapClickRef.current(event.latLng.lat(), event.latLng.lng());
    });
    return () => listener.remove();
  }, [dropMode, mapsStatus]);

  // The map container grows when the setup sidebar is hidden. Refresh Google
  // Maps after the layout transition and preserve the current geographic view.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const center = map.getCenter();
    const timer = window.setTimeout(() => {
      google.maps.event.trigger(map, "resize");
      if (center) map.setCenter(center);
    }, 380);
    return () => window.clearTimeout(timer);
  }, [sidebarCollapsed, mapsStatus]);

  const drawerShift = (): number => {
    const width = containerRef.current?.getBoundingClientRect().width ?? 0;
    if (width < 700) return 0;
    return Math.min(420, width * 0.96) / 2;
  };

  function fitAllPins(currentPins: Pin[]) {
    const map = mapRef.current;
    if (!map || currentPins.length === 0) return;
    const bounds = new google.maps.LatLngBounds();
    currentPins.forEach((p) => bounds.extend({ lat: p.lat, lng: p.lon }));
    polygonsRef.current.forEach((poly) =>
      poly.ring.forEach((pt) => bounds.extend({ lat: pt.lat, lng: pt.lon })),
    );
    map.fitBounds(bounds);
    if (currentPins.length === 1) {
      google.maps.event.addListenerOnce(map, "bounds_changed", () => {
        const zoom = map.getZoom();
        if (zoom !== undefined && zoom > 16) map.setZoom(16);
      });
    }
  }

  /**
   * Reconcile markers with the pins array. Markers are created/removed only
   * when pins appear/disappear; field edits just refresh the icon in place so
   * dragging and panning are never disrupted (same approach as the v3 macro).
   */
  function syncMarkers() {
    const map = mapRef.current;
    if (!map) return;
    const markers = markersRef.current;
    const seen = new Set<string>();
    const newMarkers: google.maps.Marker[] = [];
    const currentNames = buildNames(pins);

    if (markerRevealAnimationRef.current !== null) {
      window.cancelAnimationFrame(markerRevealAnimationRef.current);
      markerRevealAnimationRef.current = null;
      markers.forEach((marker) => marker.setOpacity(1));
    }

    for (const [index, pin] of pins.entries()) {
      const currentName = currentNames[index];
      seen.add(pin.id);
      const existing = markers.get(pin.id);
      if (!existing) {
        const marker = new google.maps.Marker({
          position: { lat: pin.lat, lng: pin.lon },
          map,
          draggable: true,
          icon: pinIconUrl(pin, defaultOtherKey),
          title: currentName,
          opacity: 0,
        });
        newMarkers.push(marker);
        marker.addListener("dragstart", () => {
          marker.setZIndex(google.maps.Marker.MAX_ZINDEX + 2);
          dragStateRef.current(pin.id);
        });
        marker.addListener("dragend", () => {
          const position = marker.getPosition();
          if (position) dragRef.current(pin.id, position.lat(), position.lng());
          marker.setZIndex(undefined);
          dragStateRef.current(null);
        });
        marker.addListener("click", () => clickRef.current(pin.id));
        markers.set(pin.id, marker);
      } else {
        existing.setIcon(pinIconUrl(pin, defaultOtherKey));
        existing.setTitle(currentName);
        const position = existing.getPosition();
        if (
          position &&
          (Math.abs(position.lat() - pin.lat) > 1e-9 ||
            Math.abs(position.lng() - pin.lon) > 1e-9)
        ) {
          existing.setPosition({ lat: pin.lat, lng: pin.lon });
        }
      }
    }

    for (const [id, marker] of markers) {
      if (!seen.has(id)) {
        marker.setMap(null);
        markers.delete(id);
      }
    }

    // New pins enter together with a restrained opacity transition. A single
    // animation frame updates the whole batch, keeping large imports smooth
    // without the playful, cascading Google Maps DROP animation.
    if (newMarkers.length > 0) {
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reduceMotion) {
        newMarkers.forEach((marker) => marker.setOpacity(1));
      } else {
        const startedAt = performance.now();
        const duration = 420;
        const revealMarkers = (now: number) => {
          const progress = Math.min((now - startedAt) / duration, 1);
          const opacity = 1 - Math.pow(1 - progress, 3);
          newMarkers.forEach((marker) => marker.setOpacity(opacity));
          if (progress < 1) {
            markerRevealAnimationRef.current = window.requestAnimationFrame(revealMarkers);
          } else {
            markerRevealAnimationRef.current = null;
          }
        };
        markerRevealAnimationRef.current = window.requestAnimationFrame(revealMarkers);
      }
    }

    // Frame the whole set only for bulk changes (an import) or the very first
    // pin. A single interactive add — a search pick or a map click — is instead
    // framed by the parent's focus animation (pan + zoom to that one pin), so
    // the map goes to the new pin rather than zooming out to fit everything.
    // Deletions leave the camera where it is.
    if (newMarkers.length > 1 || (newMarkers.length === 1 && pins.length === 1)) {
      fitAllPins(pins);
    }
  }

  useEffect(() => {
    syncMarkers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pins, mapsStatus]);

  // Draw the uploaded study-area outlines. They are display-only: not
  // draggable, not clickable, and never re-exported (generate redraws its own
  // polygons around TMC pins). Rebuilt wholesale whenever the set changes.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    polygonOverlaysRef.current.forEach((overlay) => overlay.setMap(null));
    polygonOverlaysRef.current = polygons.map(
      (polygon) =>
        new google.maps.Polygon({
          map,
          paths: polygon.ring.map((pt) => ({ lat: pt.lat, lng: pt.lon })),
          clickable: false,
          strokeColor: POLYGON_STROKE,
          strokeOpacity: 0.9,
          strokeWeight: 2,
          fillColor: POLYGON_FILL,
          fillOpacity: 0.18,
          zIndex: 1,
        }),
    );
    // With no pins to drive the camera, frame the polygons themselves.
    if (pins.length === 0 && polygons.length > 0) {
      const bounds = new google.maps.LatLngBounds();
      polygons.forEach((polygon) =>
        polygon.ring.forEach((pt) => bounds.extend({ lat: pt.lat, lng: pt.lon })),
      );
      map.fitBounds(bounds);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [polygons, mapsStatus]);

  // The drawer overlays the right side of the map. Shift the camera just
  // enough that the geographic center remains centered in the visible area.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || previousPanelOpenRef.current === panelOpen) return;
    const shift = drawerShift();
    if (shift > 0) map.panBy(panelOpen ? shift : -shift, 0);
    previousPanelOpenRef.current = panelOpen;
  }, [panelOpen, mapsStatus]);

  // Keep the map and location editor visually connected. Only the hovered
  // marker animates, which keeps the effect clear even with a large pin set.
  useEffect(() => {
    for (const [id, marker] of markersRef.current) {
      const active = id === hoveredPinId;
      marker.setAnimation(active ? google.maps.Animation.BOUNCE : null);
      marker.setZIndex(active ? google.maps.Marker.MAX_ZINDEX + 1 : undefined);
    }
  }, [hoveredPinId, mapsStatus]);

  // Repeated clicks on the same card are supported through focusPinSignal.
  // Pan and zoom together with an eased camera move instead of jumping.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusPinId || focusPinSignal === 0) return;
    const position = markersRef.current.get(focusPinId)?.getPosition();
    if (!position) return;

    if (focusAnimationRef.current !== null) {
      window.cancelAnimationFrame(focusAnimationRef.current);
    }

    const startZoom = map.getZoom() ?? PIN_FOCUS_ZOOM;
    const zoomDistance = PIN_FOCUS_ZOOM - startZoom;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (pulseAnimationRef.current !== null) window.cancelAnimationFrame(pulseAnimationRef.current);
    if (pulseDelayRef.current !== null) window.clearTimeout(pulseDelayRef.current);
    pulseCircleRef.current?.setMap(null);
    pulseCircleRef.current = null;

    const shift = panelOpen ? drawerShift() : 0;
    if (reduceMotion) map.setCenter(position);
    else map.panTo(position);

    const showArrivalPulse = () => {
      if (reduceMotion) return;
      const circle = new google.maps.Circle({
        map,
        center: position,
        radius: 8,
        clickable: false,
        strokeColor: "#f2c56f",
        strokeOpacity: 0.9,
        strokeWeight: 3,
        fillColor: "#e7ad4a",
        fillOpacity: 0.2,
        zIndex: google.maps.Marker.MAX_ZINDEX - 1,
      });
      pulseCircleRef.current = circle;
      const pulseStartedAt = performance.now();
      const animatePulse = (now: number) => {
        const progress = Math.min((now - pulseStartedAt) / 720, 1);
        const eased = 1 - Math.pow(1 - progress, 3);
        circle.setOptions({
          radius: 8 + 52 * eased,
          strokeOpacity: 0.9 * (1 - progress),
          fillOpacity: 0.2 * (1 - progress),
        });
        if (progress < 1) {
          pulseAnimationRef.current = window.requestAnimationFrame(animatePulse);
        } else {
          circle.setMap(null);
          pulseCircleRef.current = null;
          pulseAnimationRef.current = null;
        }
      };
      pulseAnimationRef.current = window.requestAnimationFrame(animatePulse);
    };

    const completeFocus = () => {
      if (shift > 0) {
        map.panBy(shift, 0);
        pulseDelayRef.current = window.setTimeout(() => {
          pulseDelayRef.current = null;
          showArrivalPulse();
        }, reduceMotion ? 0 : 280);
      } else {
        showArrivalPulse();
      }
    };

    if (reduceMotion || Math.abs(zoomDistance) < 0.01) {
      map.setZoom(PIN_FOCUS_ZOOM);
      completeFocus();
      return;
    }

    const duration = Math.min(900, Math.max(520, Math.abs(zoomDistance) * 150));
    const startedAt = performance.now();
    let lastPaint = 0;

    const animateZoom = (now: number) => {
      const progress = Math.min((now - startedAt) / duration, 1);

      // About 30 camera updates per second keeps tile work light while the
      // browser still interpolates the movement smoothly.
      if (now - lastPaint >= 32 || progress === 1) {
        map.setZoom(startZoom + zoomDistance * easeInOutCubic(progress));
        lastPaint = now;
      }

      if (progress < 1) {
        focusAnimationRef.current = window.requestAnimationFrame(animateZoom);
      } else {
        map.setZoom(PIN_FOCUS_ZOOM);
        focusAnimationRef.current = null;
        completeFocus();
      }
    };

    focusAnimationRef.current = window.requestAnimationFrame(animateZoom);

    return () => {
      if (focusAnimationRef.current !== null) {
        window.cancelAnimationFrame(focusAnimationRef.current);
        focusAnimationRef.current = null;
      }
      if (pulseDelayRef.current !== null) {
        window.clearTimeout(pulseDelayRef.current);
        pulseDelayRef.current = null;
      }
    };
  }, [focusPinId, focusPinSignal]);

  useEffect(() => () => {
    if (focusAnimationRef.current !== null) window.cancelAnimationFrame(focusAnimationRef.current);
    if (pulseAnimationRef.current !== null) window.cancelAnimationFrame(pulseAnimationRef.current);
    if (pulseDelayRef.current !== null) window.clearTimeout(pulseDelayRef.current);
    pulseCircleRef.current?.setMap(null);
    polygonOverlaysRef.current.forEach((overlay) => overlay.setMap(null));
    if (markerRevealAnimationRef.current !== null) {
      window.cancelAnimationFrame(markerRevealAnimationRef.current);
    }
  }, []);

  return (
    <div className="map-canvas">
      <div ref={containerRef} className="map-container" />

      {mapsStatus === "loading" && (
        <div className="map-overlay">
          <div className="map-overlay-card">
            <IconSpinner size={20} />
            <span>Loading Google Maps…</span>
          </div>
        </div>
      )}

      {mapsStatus === "error" && (
        <div className="map-overlay">
          <div className="map-overlay-card map-overlay-error">
            <IconAlert size={20} />
            <strong>Map unavailable</strong>
            <span>{mapsError}</span>
            <span className="hint">
              You can still upload a KMZ/KML and generate the output — only
              search, geocoding and the visual map need Google Maps.
            </span>
          </div>
        </div>
      )}

      {mapsStatus === "ready" && pins.length === 0 && (
        <div className="map-overlay map-overlay-passive">
          <div className="map-overlay-card map-empty-state">
            <IconPin size={22} />
            <strong>No pins yet</strong>
            <ol>
              <li>Search an address up top and add a pin, or</li>
              <li>drop a KMZ / KML / CSV in the sidebar, then</li>
              <li>tag pins &amp; export your KMZ.</li>
            </ol>
          </div>
        </div>
      )}
    </div>
  );
}
