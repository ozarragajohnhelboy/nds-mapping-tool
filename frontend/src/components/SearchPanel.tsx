import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import {
  closestMatch,
  hitName,
  isJunction,
  looksLikeIntersection,
  parseCoordinates,
} from "../searchMatch";
import type { GeocodeHit } from "../searchMatch";
import type { LatLon, PendingPlace } from "../types";
import { IconSearch, IconX } from "./icons";

type MapsStatus = "loading" | "ready" | "error";

interface Props {
  mapsStatus: MapsStatus;
  mapsError: string;
  /** Bumped when the map instance is created, so we can bind bounds biasing. */
  mapTick: number;
  getMap: () => google.maps.Map | null;
  /**
   * Finding a place shows it on the map — a temporary marker the map flies
   * to (DEV-379). Nothing is added: no pin, no area, no row. A suggestion
   * picked, Enter on what was typed and a typed coordinate all end here
   * (DEV-394).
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
  /** Google's place types — "intersection" among them for a junction. */
  types: string[];
  prediction: google.maps.places.PlacePrediction;
}

/** What the geocoder said about the typed text: its answers (none for text it
 *  could not place anywhere), or why it could not be asked. */
type Geocoded = { ok: true; hits: GeocodeHit[] } | { ok: false; reason: string };

const DEBOUNCE_MS = 200;

const noMatch = (text: string) => `No match for '${text}'`;
const FAILED = "Search failed — Google could not be reached. Try again in a moment.";

function toSuggestions(results: google.maps.places.AutocompleteSuggestion[]): Suggestion[] {
  return results.flatMap<Suggestion>((result) => {
    const prediction = result.placePrediction;
    if (!prediction) return [];
    return [
      {
        placeId: prediction.placeId,
        main: prediction.mainText?.text ?? prediction.text.text,
        secondary: prediction.secondaryText?.text ?? "",
        types: prediction.types ?? [],
        prediction,
      },
    ];
  });
}

/**
 * Ask the geocoder about typed text, leaning toward the map's view — Earth's
 * search for an address, an intersection or a near miss of one. Never
 * rejects: a status other than OK or "nothing there" is a failure to say so.
 */
function geocodeText(
  geocoder: google.maps.Geocoder,
  address: string,
  bounds: google.maps.LatLngBounds | null,
): Promise<Geocoded> {
  return new Promise((resolve) => {
    try {
      const answer = geocoder.geocode(
        { address, ...(bounds ? { bounds } : {}) },
        (results, status) => {
          if (status === "OK") {
            resolve({
              ok: true,
              hits: (results ?? []).map((result) => ({
                at: { lat: result.geometry.location.lat(), lon: result.geometry.location.lng() },
                address: result.formatted_address ?? "",
                types: result.types ?? [],
                partial: result.partial_match === true,
              })),
            });
          } else if (status === "ZERO_RESULTS") {
            resolve({ ok: true, hits: [] });
          } else {
            resolve({ ok: false, reason: String(status) });
          }
        },
      );
      // The SDK answers as a promise too, and that rejects whenever the
      // callback hears anything but OK — which the callback has covered.
      void Promise.resolve(answer).catch(() => {});
    } catch {
      resolve({ ok: false, reason: "" });
    }
  });
}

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
  // The line under the box when a search found nothing, or could not be made.
  const [notice, setNotice] = useState("");
  // A search sent with Enter is out — the geocoder can take a moment.
  const [searching, setSearching] = useState(false);

  // Places bills a whole autocomplete session (keystrokes + the details fetch)
  // as one unit when every request shares a token. A fresh token starts after
  // each selection.
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const boundsRef = useRef<google.maps.LatLngBounds | null>(null);
  const boundToMapRef = useRef(false);
  const geocoderRef = useRef<google.maps.Geocoder | null>(null);
  // Guards against a slow response for an old query overwriting a newer one.
  const requestSeqRef = useRef(0);
  const debounceRef = useRef<number | undefined>(undefined);
  // The text `suggestions` answer. Enter takes the top one only when it is for
  // what the box says now, not for a few keystrokes ago.
  const suggestionsForRef = useRef("");
  // Every way of finding a place — a suggestion, Enter, the × — takes the next
  // number, and only the newest one's answer is shown: a slow lookup never
  // lands on top of a later one, or after the box was cleared.
  const pickSeqRef = useRef(0);
  // The lookup that is out, and the text it is for, so Enter pressed again on
  // that text while it runs sends nothing more.
  const pendingRef = useRef<{ text: string; pick: number } | null>(null);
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

  const fetchSuggestions = useCallback(async (input: string): Promise<Suggestion[]> => {
    sessionTokenRef.current ??= new google.maps.places.AutocompleteSessionToken();
    const { suggestions: results } =
      await google.maps.places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
        input,
        sessionToken: sessionTokenRef.current,
        ...(boundsRef.current ? { locationBias: boundsRef.current } : {}),
      });
    return toSuggestions(results);
  }, []);

  // Fetch predictions as the user types, one debounced request per pause.
  useEffect(() => {
    if (mapsStatus !== "ready") return;
    // Any answer still on its way is for text the box no longer says.
    const seq = ++requestSeqRef.current;
    const input = query.trim();
    // The picked result's own text is an answer, not a question: asking Places
    // about it would only drop the list open again under the choice just made.
    // Typed coordinates are no question for Places either — Enter goes there.
    if (!input || query === pickedTextRef.current || parseCoordinates(input)) {
      suggestionsForRef.current = "";
      setSuggestions([]);
      closeList();
      return;
    }

    const timer = window.setTimeout(async () => {
      try {
        const rows = await fetchSuggestions(input);
        if (seq !== requestSeqRef.current) return; // a newer keystroke won
        suggestionsForRef.current = input;
        setSuggestions(rows);
        setActiveIndex(-1);
        setOpen(rows.length > 0);
      } catch {
        if (seq !== requestSeqRef.current) return;
        suggestionsForRef.current = "";
        setSuggestions([]);
        closeList();
      }
    }, DEBOUNCE_MS);
    debounceRef.current = timer;

    return () => window.clearTimeout(timer);
  }, [query, mapsStatus, closeList, fetchSuggestions]);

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

  /** Starts a lookup for `text`: the newest pick, the list shut behind it so
   *  nothing still on its way opens it again, and the last notice gone. */
  const begin = useCallback(
    (text: string) => {
      const pick = ++pickSeqRef.current;
      const seq = ++requestSeqRef.current;
      window.clearTimeout(debounceRef.current);
      suggestionsForRef.current = "";
      setSuggestions([]);
      closeList();
      setNotice("");
      pendingRef.current = { text, pick };
      return { pick, seq };
    },
    [closeList],
  );

  const finish = useCallback((pick: number) => {
    if (pendingRef.current?.pick !== pick) return; // a later lookup owns it now
    pendingRef.current = null;
    setSearching(false);
  }, []);

  /** Says why a lookup found nothing — unless a later one has taken over. */
  const tell = useCallback((pick: number, text: string) => {
    if (pick === pickSeqRef.current) setNotice(text);
  }, []);

  /**
   * Puts what a search found on the map. Every way of finding a place ends
   * here — a suggestion picked, the top one taken with Enter, a typed
   * coordinate, the geocoder's closest match — so each is marked and flown to
   * the same way, and the box says what it is.
   */
  const show = useCallback((pick: number, seq: number, place: PendingPlace, boxText: string) => {
    if (pick !== pickSeqRef.current) return; // a later search, or the ×, came first
    sessionTokenRef.current = null; // the billed session ends here
    // The box says which result the marker is, unless a new search has been
    // typed while it was being found.
    if (seq === requestSeqRef.current) {
      pickedTextRef.current = boxText;
      setQuery(boxText);
    }
    setNotice("");
    onSelectResultRef.current(place);
  }, []);

  /** A suggestion's place, fetched — a prediction carries no coordinates. */
  const placeSuggestion = useCallback(
    async (suggestion: Suggestion, pick: number, seq: number) => {
      const place = suggestion.prediction.toPlace();
      try {
        await place.fetchFields({ fields: ["displayName", "formattedAddress", "location"] });
      } catch {
        tell(pick, FAILED);
        return;
      } finally {
        sessionTokenRef.current = null; // the billed session ends here
      }

      const location = place.location;
      if (!location) {
        tell(pick, noMatch(suggestion.main));
        return;
      }
      // The box shows the row as the list showed it.
      show(
        pick,
        seq,
        {
          lat: location.lat(),
          lon: location.lng(),
          name: place.displayName || place.formattedAddress || suggestion.main,
        },
        suggestion.secondary ? `${suggestion.main}, ${suggestion.secondary}` : suggestion.main,
      );
    },
    [show, tell],
  );

  const select = useCallback(
    async (suggestion: Suggestion) => {
      const { pick, seq } = begin(query.trim());
      try {
        await placeSuggestion(suggestion, pick, seq);
      } finally {
        finish(pick);
      }
    },
    [begin, finish, placeSuggestion, query],
  );

  /**
   * Enter with no suggestion highlighted — Google Earth's search. A typed
   * coordinate is gone to as it is, with no lookup. Otherwise the top
   * suggestion is taken, as Enter on a search box does; and when there is
   * none — an intersection Places did not predict, a mistyped address — the
   * geocoder is asked, and its closest match to the map's view is shown.
   * An intersection is asked of the geocoder even with suggestions up, since
   * Places often answers one with only its first street.
   */
  const search = async () => {
    const text = query.trim();
    // Nothing typed, the result already on the map, or a lookup for this very
    // text still out: one search, one marker.
    if (!text || query === pickedTextRef.current || pendingRef.current?.text === text) return;
    // What the list offers, if it is for this text.
    const listed = suggestionsForRef.current === text ? suggestions : null;

    const typed = parseCoordinates(text);
    if (typed) {
      const { pick, seq } = begin(text);
      if (typed.kind === "coordinates") show(pick, seq, { ...typed.at, name: typed.text }, typed.text);
      else tell(pick, `${noMatch(text)} — latitude runs from -90 to 90 and longitude from -180 to 180`);
      finish(pick);
      return;
    }

    const { pick, seq } = begin(text);
    setSearching(true);
    try {
      let rows = listed;
      if (rows === null) {
        try {
          rows = await fetchSuggestions(text);
        } catch {
          rows = []; // the geocoder may still know it
        }
      }
      if (pick !== pickSeqRef.current) return;
      const top = rows[0] ?? null;
      const junctionWanted = looksLikeIntersection(text) && !top?.types.includes("intersection");
      if (top && !junctionWanted) {
        await placeSuggestion(top, pick, seq);
        return;
      }

      geocoderRef.current ??= new google.maps.Geocoder();
      const answer = await geocodeText(geocoderRef.current, text, boundsRef.current);
      if (pick !== pickSeqRef.current) return;
      if (!answer.ok) {
        // Places had an answer, even if not the junction itself.
        if (top) await placeSuggestion(top, pick, seq);
        else tell(pick, answer.reason ? `Search failed (${answer.reason}). Try again in a moment.` : FAILED);
        return;
      }
      // For an intersection only a junction beats the suggestion; with no
      // suggestion, the junction if there is one and the closest of the rest if not.
      const junctions = junctionWanted ? answer.hits.filter(isJunction) : [];
      const pool = junctions.length > 0 ? junctions : top ? [] : answer.hits;
      const hit = closestMatch(pool, viewCentre(boundsRef.current));
      if (hit) {
        show(pick, seq, { ...hit.at, name: hitName(hit) || text }, hit.address || text);
      } else if (top) {
        await placeSuggestion(top, pick, seq);
      } else {
        tell(pick, noMatch(text));
      }
    } finally {
      finish(pick);
    }
  };

  // The ×: empties the box and takes the result's marker off the map with it.
  const clear = () => {
    requestSeqRef.current++;
    pickSeqRef.current++; // a lookup still out lands nowhere
    pendingRef.current = null;
    pickedTextRef.current = "";
    setSearching(false);
    setNotice("");
    setQuery("");
    setSuggestions([]);
    closeList();
    if (resultShown) onClearResult();
  };

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      closeList();
      setNotice("");
      return;
    }
    if (event.key === "Enter") {
      // Enter that confirms an input method's composition is not a search.
      if (event.nativeEvent.isComposing) return;
      event.preventDefault();
      if (open && activeIndex >= 0 && suggestions[activeIndex]) void select(suggestions[activeIndex]);
      else void search();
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
    }
  }

  // On the map the placeholder carries the instructions, so the hint line is
  // only for the states that block searching entirely — and, once the list is
  // shut, for a search that is out or that found nothing.
  const statusHint =
    mapsStatus === "loading"
      ? "Loading Google Maps…"
      : mapsStatus === "error"
        ? `Search unavailable — ${mapsError}`
        : "";
  const listShown = open && suggestions.length > 0;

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
            placeholder="Search an address, intersection or lat, long…"
            disabled={mapsStatus !== "ready"}
            aria-label="Search an address, intersection or coordinates"
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={
              activeIndex >= 0 ? `${listId}-${suggestions[activeIndex].placeId}` : undefined
            }
            autoComplete="off"
            onChange={(event) => {
              setQuery(event.target.value);
              setNotice("");
            }}
            onKeyDown={onKeyDown}
            onFocus={() => setOpen(suggestions.length > 0)}
            onBlur={() => {
              closeList();
              setNotice("");
            }}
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
        {listShown && (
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

      {statusHint ? (
        <p className={`hint map-search-hint ${mapsStatus === "error" ? "hint-warn" : ""}`}>
          {statusHint}
        </p>
      ) : listShown ? null : searching ? (
        <p className="hint map-search-hint" role="status">
          Searching…
        </p>
      ) : notice ? (
        <p className="hint map-search-hint hint-warn" role="alert">
          {notice}
        </p>
      ) : null}
    </div>
  );
}

/** The middle of the map's view, which a search's closest match is measured
 *  from — none before the map has reported one. */
function viewCentre(bounds: google.maps.LatLngBounds | null): LatLon | null {
  const centre = bounds?.getCenter();
  return centre ? { lat: centre.lat(), lon: centre.lng() } : null;
}
