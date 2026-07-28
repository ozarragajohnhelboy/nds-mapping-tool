import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import type { PendingPlace } from "../types";
import { IconSearch } from "./icons";

type MapsStatus = "loading" | "ready" | "error";

interface Props {
  mapsStatus: MapsStatus;
  mapsError: string;
  /** Bumped by the parent after a pin is added, so the input clears itself. */
  clearSignal: number;
  /** Bumped when the map instance is created, so we can bind bounds biasing. */
  mapTick: number;
  getMap: () => google.maps.Map | null;
  /** Picking a result drops a pin at that place straight away. */
  onAddPlace: (place: PendingPlace) => void;
}

/** One row of the dropdown, flattened out of the Places response. */
interface Suggestion {
  placeId: string;
  main: string;
  secondary: string;
  prediction: google.maps.places.PlacePrediction;
}

const DEBOUNCE_MS = 200;

export function SearchPanel({
  mapsStatus,
  mapsError,
  clearSignal,
  mapTick,
  getMap,
  onAddPlace,
}: Props) {
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [open, setOpen] = useState(false);

  // Places bills a whole autocomplete session (keystrokes + the details fetch)
  // as one unit when every request shares a token. A fresh token starts after
  // each selection.
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const boundsRef = useRef<google.maps.LatLngBounds | null>(null);
  const boundToMapRef = useRef(false);
  // Guards against a slow response for an old query overwriting a newer one.
  const requestSeqRef = useRef(0);
  const onAddPlaceRef = useRef(onAddPlace);
  onAddPlaceRef.current = onAddPlace;

  // Bias suggestions toward the current map view (v3 parity).
  useEffect(() => {
    const map = getMap();
    if (!map || boundToMapRef.current) return;
    const readBounds = () => {
      boundsRef.current = map.getBounds() ?? null;
    };
    map.addListener("bounds_changed", readBounds);
    readBounds();
    boundToMapRef.current = true;
  }, [mapTick, getMap]);

  const closeList = useCallback(() => {
    setOpen(false);
    setActiveIndex(-1);
  }, []);

  // Fetch predictions as the user types, one debounced request per pause.
  useEffect(() => {
    if (mapsStatus !== "ready") return;
    const input = query.trim();
    if (!input) {
      setSuggestions([]);
      closeList();
      return;
    }

    const seq = ++requestSeqRef.current;
    const timer = window.setTimeout(async () => {
      sessionTokenRef.current ??= new google.maps.places.AutocompleteSessionToken();
      try {
        const { suggestions: results } =
          await google.maps.places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
            input,
            sessionToken: sessionTokenRef.current,
            ...(boundsRef.current ? { locationBias: boundsRef.current } : {}),
          });
        if (seq !== requestSeqRef.current) return; // a newer keystroke won

        const rows = results.flatMap<Suggestion>((result) => {
          const prediction = result.placePrediction;
          if (!prediction) return [];
          return [
            {
              placeId: prediction.placeId,
              main: prediction.mainText?.text ?? prediction.text.text,
              secondary: prediction.secondaryText?.text ?? "",
              prediction,
            },
          ];
        });
        setSuggestions(rows);
        setActiveIndex(-1);
        setOpen(rows.length > 0);
      } catch {
        if (seq !== requestSeqRef.current) return;
        setSuggestions([]);
        closeList();
      }
    }, DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [query, mapsStatus, closeList]);

  // Parent added the pin — reset for the next lookup.
  useEffect(() => {
    if (clearSignal > 0) {
      setQuery("");
      setSuggestions([]);
      closeList();
    }
  }, [clearSignal, closeList]);

  const select = useCallback(
    async (suggestion: Suggestion) => {
      // Stop an in-flight debounce from reopening the list behind the choice.
      requestSeqRef.current++;
      setSuggestions([]);
      closeList();

      const place = suggestion.prediction.toPlace();
      try {
        // A prediction carries no coordinates — they arrive with fetchFields.
        await place.fetchFields({ fields: ["displayName", "formattedAddress", "location"] });
      } catch {
        return;
      } finally {
        sessionTokenRef.current = null; // the billed session ends here
      }

      const location = place.location;
      if (!location) return;
      onAddPlaceRef.current({
        lat: location.lat(),
        lon: location.lng(),
        name: place.displayName || place.formattedAddress || suggestion.main,
      });
    },
    [closeList],
  );

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      closeList();
      return;
    }
    if (!open || suggestions.length === 0) return;

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((current) => {
        const next = current + step;
        if (next < 0) return suggestions.length - 1;
        if (next >= suggestions.length) return 0;
        return next;
      });
    } else if (event.key === "Enter" && activeIndex >= 0) {
      event.preventDefault();
      void select(suggestions[activeIndex]);
    }
  }

  // On the map the placeholder carries the instructions, so the hint line is
  // only for the states that block searching entirely.
  const statusHint =
    mapsStatus === "loading"
      ? "Loading Google Maps…"
      : mapsStatus === "error"
        ? `Search unavailable — ${mapsError}`
        : "";

  const listId = "search-suggestions";

  return (
    <div className="map-search">
      <div className="search-field map-search-field">
        <div className="map-search-box">
          <IconSearch size={15} />
          <input
            type="text"
            className="map-search-input"
            value={query}
            placeholder="Search an address or intersection…"
            disabled={mapsStatus !== "ready"}
            aria-label="Search an address or intersection"
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={
              activeIndex >= 0 ? `${listId}-${suggestions[activeIndex].placeId}` : undefined
            }
            autoComplete="off"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            onFocus={() => setOpen(suggestions.length > 0)}
            onBlur={closeList}
          />
        </div>
        {open && suggestions.length > 0 && (
          <ul className="search-suggestions" id={listId} role="listbox">
            {suggestions.map((suggestion, index) => (
              <li
                key={suggestion.placeId}
                id={`${listId}-${suggestion.placeId}`}
                role="option"
                aria-selected={index === activeIndex}
                className={`search-suggestion ${index === activeIndex ? "is-active" : ""}`}
                // mousedown, not click: blur would close the list first.
                onMouseDown={(event) => {
                  event.preventDefault();
                  void select(suggestion);
                }}
                onMouseEnter={() => setActiveIndex(index)}
              >
                <IconSearch size={12} />
                <span className="search-suggestion-text">
                  <strong>{suggestion.main}</strong>
                  {suggestion.secondary && <small>{suggestion.secondary}</small>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {statusHint && (
        <p className={`hint map-search-hint ${mapsStatus === "error" ? "hint-warn" : ""}`}>
          {statusHint}
        </p>
      )}
    </div>
  );
}
