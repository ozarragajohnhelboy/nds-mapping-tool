import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import type { PendingPlace } from "../types";
import { IconSearch, IconX } from "./icons";

type MapsStatus = "loading" | "ready" | "error";

interface Props {
  mapsStatus: MapsStatus;
  mapsError: string;
  /** Bumped when the map instance is created, so we can bind bounds biasing. */
  mapTick: number;
  getMap: () => google.maps.Map | null;
  /**
   * Picking a result shows it on the map — a temporary marker the map flies
   * to (DEV-379). Nothing is added: no pin, no area, no row.
   */
  onSelectResult: (place: PendingPlace) => void;
  /** Whether the map is showing a search result's marker right now. */
  resultShown: boolean;
  /** The box's × was pressed: the marker goes with the text. */
  onClearResult: () => void;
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
  mapTick,
  getMap,
  onSelectResult,
  resultShown,
  onClearResult,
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
  const onSelectResultRef = useRef(onSelectResult);
  onSelectResultRef.current = onSelectResult;
  // The text of the result on the map, which the box shows once it is picked —
  // so it is not looked up again as though it had been typed, and so the box
  // can let go of it when the marker goes. Empty while nothing is picked.
  const pickedTextRef = useRef("");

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
    // The picked result's own text is an answer, not a question: asking Places
    // about it would only drop the list open again under the choice just made.
    if (!input || query === pickedTextRef.current) {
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

  // The marker has gone — something was added to the map, or the × was
  // pressed — so the box lets go of the result it was showing, ready for the
  // next lookup. Only if it still shows it: a new search typed meanwhile is
  // the analyst's, and stays.
  useEffect(() => {
    if (resultShown) return;
    const picked = pickedTextRef.current;
    pickedTextRef.current = "";
    if (picked) setQuery((current) => (current === picked ? "" : current));
  }, [resultShown]);

  const select = useCallback(
    async (suggestion: Suggestion) => {
      // Stop an in-flight debounce from reopening the list behind the choice.
      const seq = ++requestSeqRef.current;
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
      // The box says which result the marker is — the row as the list showed
      // it — unless a new search has been typed while the place was fetched.
      if (seq === requestSeqRef.current) {
        const text = suggestion.secondary
          ? `${suggestion.main}, ${suggestion.secondary}`
          : suggestion.main;
        pickedTextRef.current = text;
        setQuery(text);
      }
      onSelectResultRef.current({
        lat: location.lat(),
        lon: location.lng(),
        name: place.displayName || place.formattedAddress || suggestion.main,
      });
    },
    [closeList],
  );

  // The ×: empties the box and takes the result's marker off the map with it.
  const clear = () => {
    requestSeqRef.current++;
    pickedTextRef.current = "";
    setQuery("");
    setSuggestions([]);
    closeList();
    if (resultShown) onClearResult();
  };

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
          {(query !== "" || resultShown) && (
            <button
              type="button"
              className="map-search-clear"
              aria-label={resultShown ? "Clear search and its marker" : "Clear search"}
              title={resultShown ? "Clear the search and take its marker off the map" : "Clear the search"}
              onClick={clear}
            >
              <IconX size={13} />
            </button>
          )}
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
