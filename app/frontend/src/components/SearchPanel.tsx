import { useEffect, useRef } from "react";
import type { PendingPlace } from "../types";
import { IconPin, IconSearch } from "./icons";

type MapsStatus = "loading" | "ready" | "error";

interface Props {
  mapsStatus: MapsStatus;
  mapsError: string;
  pendingPlace: PendingPlace | null;
  /** Bumped by the parent after a pin is added, so the input clears itself. */
  clearSignal: number;
  /** Bumped when the map instance is created, so we can bind bounds biasing. */
  mapTick: number;
  getMap: () => google.maps.Map | null;
  onPlaceSelected: (place: PendingPlace | null) => void;
  onAdd: () => void;
}

export function SearchPanel({
  mapsStatus,
  mapsError,
  pendingPlace,
  clearSignal,
  mapTick,
  getMap,
  onPlaceSelected,
  onAdd,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const autocompleteRef = useRef<google.maps.places.Autocomplete | null>(null);
  const boundToMapRef = useRef(false);
  const onPlaceSelectedRef = useRef(onPlaceSelected);
  onPlaceSelectedRef.current = onPlaceSelected;

  useEffect(() => {
    if (mapsStatus !== "ready" || !inputRef.current) return;
    if (!autocompleteRef.current) {
      const autocomplete = new google.maps.places.Autocomplete(inputRef.current, {
        fields: ["geometry", "name", "formatted_address"],
      });
      autocomplete.addListener("place_changed", () => {
        const place = autocomplete.getPlace();
        const location = place.geometry?.location;
        if (!location) {
          onPlaceSelectedRef.current(null);
          return;
        }
        onPlaceSelectedRef.current({
          lat: location.lat(),
          lon: location.lng(),
          name: place.name || place.formatted_address || "Searched Location",
        });
      });
      autocompleteRef.current = autocomplete;
    }
    // Bias suggestions toward the current map view (v3 parity).
    const map = getMap();
    if (map && !boundToMapRef.current) {
      autocompleteRef.current.bindTo("bounds", map);
      boundToMapRef.current = true;
    }
  }, [mapsStatus, mapTick, getMap]);

  // Parent added the pin — reset for the next lookup.
  useEffect(() => {
    if (clearSignal > 0 && inputRef.current) inputRef.current.value = "";
  }, [clearSignal]);

  const hint =
    mapsStatus === "loading"
      ? "Loading Google Maps…"
      : mapsStatus === "error"
        ? `Search unavailable — ${mapsError}`
        : pendingPlace
          ? `Ready to add: ${pendingPlace.name}`
          : "Search, pick a result, then click “Add Pin”.";

  return (
    <section className="side-panel">
      <h3 className="side-panel-title">
        <IconSearch size={13} /> Search &amp; add intersection
      </h3>
      <div className="search-row">
        <input
          ref={inputRef}
          type="text"
          placeholder="Search an address or intersection…"
          disabled={mapsStatus !== "ready"}
          aria-label="Search an address or intersection"
        />
        <button
          className="btn btn-primary"
          disabled={!pendingPlace}
          onClick={onAdd}
        >
          <IconPin size={14} /> Add Pin
        </button>
      </div>
      <p className={`hint ${mapsStatus === "error" ? "hint-warn" : ""}`}>{hint}</p>
    </section>
  );
}
