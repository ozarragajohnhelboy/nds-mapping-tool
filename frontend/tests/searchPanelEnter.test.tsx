/**
 * Enter in the map's search box — DEV-394. Like Google Earth's search: with
 * nothing highlighted Enter takes the top suggestion, and with none it asks
 * the geocoder and shows the closest match to the map's view. A typed
 * latitude and longitude is gone to as it is. Nothing found, or a failed
 * request, says so under the box. One search is one marker.
 *
 * Google is a stand-in: Places (suggestions, and the place a prediction turns
 * into) and the geocoder, whose answers each test sets.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { SearchPanel } from "../src/components/SearchPanel";

type Done = (results: unknown[], status: string) => void;

const fetchSuggestions = vi.fn();
const fetchFields = vi.fn();
const geocode = vi.fn<(request: { address?: string; bounds?: unknown }, done: Done) => void>();

function prediction(
  main: string,
  secondary: string,
  placeId: string,
  coords: { lat: number; lng: number },
  types: string[] = ["street_address", "geocode"],
) {
  return {
    placePrediction: {
      placeId,
      mainText: { text: main },
      secondaryText: { text: secondary },
      text: { text: `${main}, ${secondary}` },
      types,
      toPlace: () => ({
        displayName: main,
        formattedAddress: `${main}, ${secondary}`,
        location: { lat: () => coords.lat, lng: () => coords.lng },
        fetchFields,
      }),
    },
  };
}

/** One geocoder answer, as google.maps.GeocoderResult has it. */
function geocoded(
  address: string,
  lat: number,
  lng: number,
  types: string[] = ["street_address"],
  partial = false,
) {
  return {
    formatted_address: address,
    geometry: { location: { lat: () => lat, lng: () => lng } },
    types,
    ...(partial ? { partial_match: true } : {}),
  };
}

const answers = (results: unknown[], status = "OK") =>
  geocode.mockImplementation((_request, done) => done(results, status));

const RALEIGH_VIEW = { lat: 35.7796, lng: -78.6382 };
const RALEIGH_JUNCTION = geocoded(
  "Main St & Oak Ave, Raleigh, NC 27601, USA",
  35.7801,
  -78.6391,
  ["intersection"],
);
const SPRINGFIELD_JUNCTION = geocoded(
  "Main St & Oak Ave, Springfield, IL 62701, USA",
  39.8017,
  -89.6436,
  ["intersection"],
);

/** A map looking at Raleigh, for the search to lean toward. */
const viewBounds = {
  getCenter: () => ({ lat: () => RALEIGH_VIEW.lat, lng: () => RALEIGH_VIEW.lng }),
};
const map = { addListener: () => {}, getBounds: () => viewBounds } as unknown as google.maps.Map;

beforeEach(() => {
  fetchSuggestions.mockReset().mockResolvedValue({ suggestions: [] });
  fetchFields.mockReset().mockResolvedValue({});
  geocode.mockReset();
  answers([], "ZERO_RESULTS");
  (window as unknown as { google: unknown }).google = {
    maps: {
      Geocoder: class {
        geocode = geocode;
      },
      places: {
        AutocompleteSessionToken: class {},
        AutocompleteSuggestion: { fetchAutocompleteSuggestions: fetchSuggestions },
      },
    },
  };
});

afterEach(() => {
  Reflect.deleteProperty(window, "google");
});

const renderPanel = (overrides: Partial<ComponentProps<typeof SearchPanel>> = {}) => {
  const props: ComponentProps<typeof SearchPanel> = {
    mapsStatus: "ready",
    mapsError: "",
    mapTick: 1,
    getMap: () => map,
    onSelectResult: vi.fn(),
    resultShown: false,
    onClearResult: vi.fn(),
    ...overrides,
  };
  return { ...render(<SearchPanel {...props} />), props };
};

const searchBox = () => screen.getByRole("combobox", { name: /Search an address/i });
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("Enter with suggestions showing", () => {
  it("takes the top one when none is highlighted", async () => {
    fetchSuggestions.mockResolvedValue({
      suggestions: [
        prediction("620 Main Street", "Los Angeles, CA, USA", "p1", { lat: 34.05, lng: -118.24 }),
        prediction("620 Broadway", "New York, NY, USA", "p2", { lat: 40.72, lng: -73.99 }),
      ],
    });
    const user = userEvent.setup();
    const { props } = renderPanel();

    await user.type(searchBox(), "620");
    await screen.findAllByRole("option");
    await user.keyboard("{Enter}");

    await waitFor(() =>
      expect(props.onSelectResult).toHaveBeenCalledWith({
        lat: 34.05,
        lon: -118.24,
        name: "620 Main Street",
      }),
    );
    expect(props.onSelectResult).toHaveBeenCalledTimes(1);
    expect(geocode).not.toHaveBeenCalled();
    // Exactly as a picked row: the list shuts and the box names the result.
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
    expect(searchBox()).toHaveValue("620 Main Street, Los Angeles, CA, USA");
  });

  it("still takes the highlighted one when there is one", async () => {
    fetchSuggestions.mockResolvedValue({
      suggestions: [
        prediction("620 Main Street", "Los Angeles, CA, USA", "p1", { lat: 34.05, lng: -118.24 }),
        prediction("620 Broadway", "New York, NY, USA", "p2", { lat: 40.72, lng: -73.99 }),
      ],
    });
    const user = userEvent.setup();
    const { props } = renderPanel();

    await user.type(searchBox(), "620");
    await screen.findAllByRole("option");
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");

    await waitFor(() =>
      expect(props.onSelectResult).toHaveBeenCalledWith(
        expect.objectContaining({ name: "620 Broadway" }),
      ),
    );
    expect(props.onSelectResult).toHaveBeenCalledTimes(1);
  });

  it("asks about the text as it is now when Enter beats the list", async () => {
    fetchSuggestions.mockImplementation(async ({ input }: { input: string }) => ({
      suggestions:
        input === "620 main st"
          ? [prediction("620 Main Street", "Los Angeles, CA, USA", "p1", { lat: 34.05, lng: -118.24 })]
          : [prediction("620 Broadway", "New York, NY, USA", "p2", { lat: 40.72, lng: -73.99 })],
    }));
    const user = userEvent.setup();
    const { props } = renderPanel();

    await user.type(searchBox(), "620 main st{Enter}");

    await waitFor(() =>
      expect(props.onSelectResult).toHaveBeenCalledWith(
        expect.objectContaining({ name: "620 Main Street" }),
      ),
    );
    // The pause the list would have waited for passes without a second request.
    await pause(300);
    expect(fetchSuggestions).toHaveBeenCalledTimes(1);
    expect(props.onSelectResult).toHaveBeenCalledTimes(1);
  });
});

describe("Enter with no suggestions — the closest match", () => {
  it("asks the geocoder, leaning toward the map's view, and shows its answer", async () => {
    answers([geocoded("4820 Dovetail Dr, Columbus, OH 43235, USA", 40.1, -83.05)]);
    const user = userEvent.setup();
    const { props } = renderPanel();

    await user.type(searchBox(), "4820 Dovtail Dr Columbus{Enter}");

    await waitFor(() =>
      expect(props.onSelectResult).toHaveBeenCalledWith({
        lat: 40.1,
        lon: -83.05,
        name: "4820 Dovetail Dr",
      }),
    );
    expect(geocode).toHaveBeenCalledWith(
      { address: "4820 Dovtail Dr Columbus", bounds: viewBounds },
      expect.any(Function),
    );
    expect(searchBox()).toHaveValue("4820 Dovetail Dr, Columbus, OH 43235, USA");
    expect(fetchFields).not.toHaveBeenCalled();
  });

  it("drops it at the answer nearest the map's view", async () => {
    answers([SPRINGFIELD_JUNCTION, RALEIGH_JUNCTION]);
    const user = userEvent.setup();
    const { props } = renderPanel();

    await user.type(searchBox(), "Main St & Oak Ave{Enter}");

    await waitFor(() =>
      expect(props.onSelectResult).toHaveBeenCalledWith({
        lat: 35.7801,
        lon: -78.6391,
        name: "Main St & Oak Ave",
      }),
    );
  });

  it("works without the Places list at all", async () => {
    fetchSuggestions.mockRejectedValue(new Error("REQUEST_DENIED"));
    answers([RALEIGH_JUNCTION]);
    const user = userEvent.setup();
    const { props } = renderPanel();

    await user.type(searchBox(), "Main St & Oak Ave, Raleigh, NC{Enter}");

    await waitFor(() => expect(props.onSelectResult).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("an intersection", () => {
  it("lands on the junction when Places only offers the first street", async () => {
    fetchSuggestions.mockResolvedValue({
      suggestions: [
        prediction("Main Street", "Raleigh, NC, USA", "p1", { lat: 35.77, lng: -78.65 }, ["route"]),
      ],
    });
    answers([RALEIGH_JUNCTION]);
    const user = userEvent.setup();
    const { props } = renderPanel();

    await user.type(searchBox(), "Main St & Oak Ave, Raleigh, NC");
    await screen.findByRole("option");
    await user.keyboard("{Enter}");

    await waitFor(() =>
      expect(props.onSelectResult).toHaveBeenCalledWith({
        lat: 35.7801,
        lon: -78.6391,
        name: "Main St & Oak Ave",
      }),
    );
    expect(fetchFields).not.toHaveBeenCalled();
  });

  it("takes Places' own junction when it offers one, without the geocoder", async () => {
    fetchSuggestions.mockResolvedValue({
      suggestions: [
        prediction("Main St & Oak Ave", "Raleigh, NC, USA", "p1", { lat: 35.7801, lng: -78.6391 }, [
          "intersection",
          "geocode",
        ]),
      ],
    });
    const user = userEvent.setup();
    const { props } = renderPanel();

    await user.type(searchBox(), "Main St & Oak Ave, Raleigh");
    await screen.findByRole("option");
    await user.keyboard("{Enter}");

    await waitFor(() => expect(props.onSelectResult).toHaveBeenCalledTimes(1));
    expect(geocode).not.toHaveBeenCalled();
  });

  it("keeps the suggestion for a name that only reads like one", async () => {
    fetchSuggestions.mockResolvedValue({
      suggestions: [
        prediction("Barnes & Noble", "Crabtree Valley Mall, Raleigh, NC", "p1", { lat: 35.84, lng: -78.68 }, [
          "book_store",
          "establishment",
        ]),
      ],
    });
    answers([geocoded("4325 Glenwood Ave, Raleigh, NC 27612, USA", 35.84, -78.68, ["establishment"])]);
    const user = userEvent.setup();
    const { props } = renderPanel();

    await user.type(searchBox(), "Barnes & Noble Raleigh");
    await screen.findByRole("option");
    await user.keyboard("{Enter}");

    await waitFor(() =>
      expect(props.onSelectResult).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Barnes & Noble" }),
      ),
    );
  });
});

describe("typed coordinates", () => {
  it.each(["35.7796, -78.6382", "35.7796 -78.6382", "35.7796,-78.6382"])(
    "goes straight to %j, with no lookup",
    async (typed) => {
      const user = userEvent.setup();
      const { props } = renderPanel();

      await user.type(searchBox(), `${typed}{Enter}`);

      expect(props.onSelectResult).toHaveBeenCalledWith({
        lat: 35.7796,
        lon: -78.6382,
        name: "35.7796, -78.6382",
      });
      expect(searchBox()).toHaveValue("35.7796, -78.6382");
      await pause(300);
      expect(fetchSuggestions).not.toHaveBeenCalledWith(expect.objectContaining({ input: typed }));
      expect(geocode).not.toHaveBeenCalled();
      expect(fetchFields).not.toHaveBeenCalled();
    },
  );

  it.each(["95.5, -78.6", "35.7, -181"])(
    "puts nothing anywhere for %j, which is off the globe",
    async (typed) => {
      const user = userEvent.setup();
      const { props } = renderPanel();

      await user.type(searchBox(), `${typed}{Enter}`);

      expect(await screen.findByRole("alert")).toHaveTextContent(
        `No match for '${typed}' — latitude runs from -90 to 90 and longitude from -180 to 180`,
      );
      expect(props.onSelectResult).not.toHaveBeenCalled();
      expect(geocode).not.toHaveBeenCalled();
    },
  );
});

describe("nothing found", () => {
  it("says so under the box", async () => {
    const user = userEvent.setup();
    const { props } = renderPanel();

    await user.type(searchBox(), "qqqzzz{Enter}");

    expect(await screen.findByRole("alert")).toHaveTextContent("No match for 'qqqzzz'");
    expect(props.onSelectResult).not.toHaveBeenCalled();
    expect(searchBox()).toHaveValue("qqqzzz");
  });

  it("says a failed request failed", async () => {
    answers([], "REQUEST_DENIED");
    const user = userEvent.setup();
    const { props } = renderPanel();

    await user.type(searchBox(), "Main St & Oak Ave{Enter}");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Search failed (REQUEST_DENIED). Try again in a moment.",
    );
    expect(props.onSelectResult).not.toHaveBeenCalled();
  });

  it("says so when the top suggestion's place cannot be fetched", async () => {
    fetchSuggestions.mockResolvedValue({
      suggestions: [prediction("620 Main Street", "Los Angeles, CA, USA", "p1", { lat: 34.05, lng: -118.24 })],
    });
    fetchFields.mockRejectedValue(new Error("network"));
    const user = userEvent.setup();
    const { props } = renderPanel();

    await user.type(searchBox(), "620");
    await screen.findByRole("option");
    await user.keyboard("{Enter}");

    expect(await screen.findByRole("alert")).toHaveTextContent(/^Search failed/);
    expect(props.onSelectResult).not.toHaveBeenCalled();
  });

  it("lets the message go as soon as the search is changed", async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.type(searchBox(), "qqqzzz{Enter}");
    await screen.findByRole("alert");
    await user.type(searchBox(), "y");

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("one search, one marker", () => {
  it("sends nothing more for Enter pressed again while the search is out", async () => {
    let finish: () => void = () => {};
    geocode.mockImplementation((_request, done) => {
      finish = () => done([RALEIGH_JUNCTION], "OK");
    });
    const user = userEvent.setup();
    const { props } = renderPanel();

    await user.type(searchBox(), "Main St & Oak Ave{Enter}");
    await waitFor(() => expect(geocode).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("status")).toHaveTextContent("Searching…");
    await user.keyboard("{Enter}{Enter}{Enter}");
    await act(async () => finish());

    await waitFor(() => expect(props.onSelectResult).toHaveBeenCalledTimes(1));
    expect(geocode).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    // And once it is on the map, Enter on it again adds nothing either.
    await user.keyboard("{Enter}{Enter}");
    await pause(50);
    expect(props.onSelectResult).toHaveBeenCalledTimes(1);
    expect(geocode).toHaveBeenCalledTimes(1);
  });

  it("adds nothing more for coordinates entered twice", async () => {
    const user = userEvent.setup();
    const { props } = renderPanel();

    await user.type(searchBox(), "35.7796, -78.6382{Enter}{Enter}");

    expect(props.onSelectResult).toHaveBeenCalledTimes(1);
  });

  it("lands nowhere once the box has been cleared", async () => {
    let finish: () => void = () => {};
    geocode.mockImplementation((_request, done) => {
      finish = () => done([RALEIGH_JUNCTION], "OK");
    });
    const user = userEvent.setup();
    const { props } = renderPanel();

    await user.type(searchBox(), "Main St & Oak Ave{Enter}");
    await waitFor(() => expect(geocode).toHaveBeenCalled());
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    await act(async () => finish());

    await pause(50);
    expect(props.onSelectResult).not.toHaveBeenCalled();
    expect(searchBox()).toHaveValue("");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("shows only the newer of two searches when the first answers late", async () => {
    const finishers: (() => void)[] = [];
    geocode.mockImplementation((request, done) => {
      const at = request.address?.includes("Springfield") ? SPRINGFIELD_JUNCTION : RALEIGH_JUNCTION;
      finishers.push(() => done([at], "OK"));
    });
    const user = userEvent.setup();
    const { props } = renderPanel();

    await user.type(searchBox(), "Main St & Oak Ave, Raleigh{Enter}");
    await user.clear(searchBox());
    await user.type(searchBox(), "Main St & Oak Ave, Springfield{Enter}");
    await waitFor(() => expect(finishers).toHaveLength(2));
    await act(async () => finishers[1]());
    await act(async () => finishers[0]());

    await waitFor(() => expect(props.onSelectResult).toHaveBeenCalledTimes(1));
    await pause(50);
    expect(props.onSelectResult).toHaveBeenCalledTimes(1);
    expect(props.onSelectResult).toHaveBeenCalledWith(
      expect.objectContaining({ lat: 39.8017, lon: -89.6436 }),
    );
  });
});
