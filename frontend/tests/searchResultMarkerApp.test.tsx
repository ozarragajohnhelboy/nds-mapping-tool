/**
 * Search results as temporary map markers, through the real App — DEV-379.
 *
 * Picking a search result flies the map there and marks it, and adds nothing:
 * no pin, no study area, no folder, no Location details card, no undo step.
 * Another pick replaces the marker. Anything placed on the map — a pin, an
 * area, a path, a camera, a list import — takes it away; arming a tool and
 * putting it away again, or abandoning a trace, does not. It never reaches the
 * pins already there, the counts or the export.
 *
 * The map is a stand-in that shows the search marker it is handed, counts what
 * it is drawing, and has one "Click the map" button that does what a click
 * does in whichever placing mode is armed (a finished trace, for the drawing
 * tools). Google Maps counts as loaded, with a Places stand-in behind the
 * search box.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import type { AppConfig, CsvRow, ExportRequest, PendingPlace } from "../src/types";

vi.mock("../src/api", () => ({
  fetchConfig: vi.fn(),
  fetchCurrentUser: vi.fn(async () => null),
  fetchReferenceLayer: vi.fn(async () => null),
  parseFile: vi.fn(),
  parseCsvFile: vi.fn(),
  parseRouteFile: vi.fn(),
  generateKmz: vi.fn(),
  postUsage: vi.fn(),
  fetchMyPlaces: vi.fn(async () => ({ saved: false, document: null })),
  saveMyPlaces: vi.fn(async () => {}),
}));

vi.mock("../src/maps", () => ({ loadGoogleMaps: vi.fn(async () => {}) }));

type Point = { lat: number; lon: number };

vi.mock("../src/components/MapCanvas", () => ({
  MapCanvas: (props: {
    searchResult: PendingPlace | null;
    pins: { id: string; lat: number; lon: number; origName: string }[];
    polygons: unknown[];
    paths: unknown[];
    cameras: unknown[];
    dropMode: boolean;
    drawMode: boolean;
    pathMode: boolean;
    cameraMode: boolean;
    onMapClick: (lat: number, lon: number) => void;
    onPolygonAdd: (ring: Point[]) => void;
    onPathAdd: (points: Point[]) => void;
    onCameraAdd: (lat: number, lon: number) => void;
    onDrawFinish: () => void;
  }) => {
    const click = () => {
      const at = { lat: 34.0501, lon: -118.2401 };
      if (props.dropMode) props.onMapClick(at.lat, at.lon);
      else if (props.cameraMode) props.onCameraAdd(at.lat, at.lon);
      else if (props.drawMode) {
        props.onPolygonAdd([at, { lat: 34.051, lon: -118.24 }, { lat: 34.051, lon: -118.241 }]);
        props.onDrawFinish();
      } else if (props.pathMode) {
        props.onPathAdd([at, { lat: 34.052, lon: -118.242 }]);
        props.onDrawFinish();
      }
    };
    return (
      <div>
        {props.searchResult && (
          <p
            aria-label="Search marker"
            data-lat={props.searchResult.lat}
            data-lon={props.searchResult.lon}
          >
            {props.searchResult.name}
          </p>
        )}
        <p aria-label="Map counts">
          {`pins ${props.pins.length} · areas ${props.polygons.length} · paths ${props.paths.length} · cameras ${props.cameras.length}`}
        </p>
        <ul aria-label="Pins on the map">
          {props.pins.map((pin) => (
            <li key={pin.id}>{`${pin.origName} @ ${pin.lat},${pin.lon}`}</li>
          ))}
        </ul>
        <button type="button" onClick={click}>
          Click the map
        </button>
      </div>
    );
  },
}));

import { fetchConfig, generateKmz, parseCsvFile } from "../src/api";
import { loadGoogleMaps } from "../src/maps";
import { loadEveryLocation } from "./locationSelectionHelpers";
import { openProjectSetup } from "./projectSetupHelpers";

const CONFIG: AppConfig = {
  version: "4.0.0-test",
  googleMapsApiKey: "test-key",
  defaultRegion: "",
  defaultFilenameTemplate: "Project_Locations",
  defaultOtherKey: "blue",
  otherPinPresets: [{ key: "blue", label: "Blue", hex: "#4a7fe7" }],
  studyAreaSideMeters: 30,
  iconShapes: [],
  defaultIconShape: "marker-dot",
  defaultIconColor: "blue",
  exportFormats: ["kmz", "kml"],
  defaultExportFormat: "kmz",
  regions: [{ key: "fl", label: "FL & SE" }],
};

const prepped = (street: string, lat: number, lon: number): CsvRow => ({
  street,
  city: "",
  state: "",
  address: street,
  customId: "",
  lat,
  lon,
});

const SITES = [prepped("Main St & Broad St", 40.6, -73.9), prepped("Elm St & Oak Ave", 40.61, -73.91)];

/** What the Places stand-in answers, whatever is typed. */
function prediction(main: string, secondary: string, placeId: string, at: { lat: number; lng: number }) {
  return {
    placePrediction: {
      placeId,
      mainText: { text: main },
      secondaryText: { text: secondary },
      text: { text: `${main}, ${secondary}` },
      toPlace: () => ({
        displayName: main,
        formattedAddress: `${main}, ${secondary}`,
        location: { lat: () => at.lat, lng: () => at.lng },
        fetchFields: async () => ({}),
      }),
    },
  };
}

const RESULTS = [
  prediction("620 Main Street", "Los Angeles, CA, USA", "p1", { lat: 34.05, lng: -118.24 }),
  prediction("620 Broadway", "New York, NY, USA", "p2", { lat: 40.72, lng: -73.99 }),
];

const searchBox = () => screen.getByRole("combobox", { name: /Search an address/i });
const searchMarker = () => screen.queryByLabelText("Search marker");
const mapCounts = () => screen.getByLabelText("Map counts").textContent;
const pinsOnMap = () =>
  within(screen.getByRole("list", { name: "Pins on the map" }))
    .queryAllByRole("listitem")
    .map((item) => item.textContent);
const undoButton = () => screen.getByRole("button", { name: /^(Undo|Nothing to undo)/ });

async function search(typed: string, pick: RegExp): Promise<void> {
  const user = userEvent.setup();
  await user.clear(searchBox());
  await user.type(searchBox(), typed);
  await user.click(await screen.findByRole("option", { name: pick }));
}

/** Arm a tool from the toolbar's Map tools menu (or put the armed one away). */
async function toggleTool(name: RegExp): Promise<void> {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { expanded: false, name: /Map tools|Click map/ }));
  await user.click(screen.getByRole("menuitemradio", { name }));
}

async function importSites(): Promise<void> {
  vi.mocked(parseCsvFile).mockResolvedValue({ rows: SITES });
  fireEvent.change(document.querySelector<HTMLInputElement>('input[type="file"]')!, {
    target: { files: [new File(["Location,Coordinates"], "sites.csv", { type: "text/csv" })] },
  });
  await loadEveryLocation();
  await screen.findAllByText(/2 locations added/);
}

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView ??= () => {};
  // Knows one junction, for a search Enter sends past the suggestions; every
  // other question — a dropped pin's address included — finds nothing.
  class Geocoder {
    geocode(request: { address?: string }, done: (results: unknown[], status: string) => void): void {
      if (request.address === "Main St & Oak Ave, Raleigh, NC") {
        done(
          [
            {
              formatted_address: "Main St & Oak Ave, Raleigh, NC 27601, USA",
              geometry: { location: { lat: () => 35.7801, lng: () => -78.6391 } },
              types: ["intersection"],
            },
          ],
          "OK",
        );
      } else {
        done([], "ZERO_RESULTS");
      }
    }
  }
  (globalThis as unknown as { google: unknown }).google = {
    maps: {
      Geocoder,
      places: {
        AutocompleteSessionToken: class {},
        AutocompleteSuggestion: {
          fetchAutocompleteSuggestions: async ({ input }: { input: string }) => ({
            suggestions: RESULTS.filter((r) =>
              `${r.placePrediction.mainText.text}`.toLowerCase().startsWith(input.toLowerCase()),
            ),
          }),
        },
      },
    },
  };
});

afterAll(() => {
  delete (globalThis as unknown as { google?: unknown }).google;
});

beforeEach(async () => {
  cleanup();
  vi.mocked(fetchConfig).mockResolvedValue(CONFIG);
  render(<App />);
  await screen.findByText("Build your KMZ");
  await waitFor(() => expect(loadGoogleMaps).toHaveBeenCalled());
  await act(async () => {});
  await waitFor(() => expect(searchBox()).toBeEnabled());
});

describe("picking a search result", () => {
  it("marks it on the map and adds nothing", async () => {
    await search("620 m", /620 Main Street/);

    const marker = await screen.findByLabelText("Search marker");
    expect(marker).toHaveTextContent("620 Main Street");
    expect(marker).toHaveAttribute("data-lat", "34.05");
    expect(marker).toHaveAttribute("data-lon", "-118.24");
    expect(mapCounts()).toBe("pins 0 · areas 0 · paths 0 · cameras 0");
    expect(screen.queryByRole("complementary", { name: "Pin list" })).not.toBeInTheDocument();
    expect(undoButton()).toHaveAccessibleName("Nothing to undo");
  });

  it("replaces the marker with the next result picked — only ever one", async () => {
    await search("620 m", /620 Main Street/);
    await screen.findByLabelText("Search marker");

    await search("620 b", /620 Broadway/);

    await waitFor(() => expect(searchMarker()).toHaveTextContent("620 Broadway"));
    expect(screen.getAllByLabelText("Search marker")).toHaveLength(1);
    expect(searchMarker()).toHaveAttribute("data-lat", "40.72");
    expect(mapCounts()).toBe("pins 0 · areas 0 · paths 0 · cameras 0");
  });

  it("leaves the pins already on the map, their cards and their count as they were", async () => {
    await importSites();
    const before = pinsOnMap();
    const counts = mapCounts();

    await search("620 m", /620 Main Street/);
    await screen.findByLabelText("Search marker");

    expect(pinsOnMap()).toEqual(before);
    expect(mapCounts()).toBe(counts);
    const drawer = screen.getByRole("complementary", { name: "Pin list" });
    expect(drawer.querySelectorAll(".pin-card")).toHaveLength(2);
    expect(undoButton()).toHaveAccessibleName(/^Undo adding 2 locations/);
  });

  it("can be cleared from the search box, marker and all", async () => {
    await search("620 m", /620 Main Street/);
    await screen.findByLabelText("Search marker");

    await userEvent.setup().click(screen.getByRole("button", { name: "Clear search and its marker" }));

    expect(searchMarker()).not.toBeInTheDocument();
    expect(searchBox()).toHaveValue("");
  });
});

/** Type into the search box and press Enter, with no suggestion picked. */
async function searchWithEnter(typed: string): Promise<void> {
  const user = userEvent.setup();
  await user.clear(searchBox());
  await user.type(searchBox(), `${typed}{Enter}`);
}

describe("searching with Enter (DEV-394) — the same marker as a picked result", () => {
  it("takes the top suggestion when none is highlighted", async () => {
    await searchWithEnter("620 b");

    const marker = await screen.findByLabelText("Search marker");
    expect(marker).toHaveTextContent("620 Broadway");
    expect(marker).toHaveAttribute("data-lat", "40.72");
    expect(mapCounts()).toBe("pins 0 · areas 0 · paths 0 · cameras 0");
    expect(undoButton()).toHaveAccessibleName("Nothing to undo");
  });

  it("marks typed coordinates exactly where they are", async () => {
    await searchWithEnter("35.7796 -78.6382");

    const marker = await screen.findByLabelText("Search marker");
    expect(marker).toHaveTextContent("35.7796, -78.6382");
    expect(marker).toHaveAttribute("data-lat", "35.7796");
    expect(marker).toHaveAttribute("data-lon", "-78.6382");
    expect(searchBox()).toHaveValue("35.7796, -78.6382");
    expect(mapCounts()).toBe("pins 0 · areas 0 · paths 0 · cameras 0");
    expect(undoButton()).toHaveAccessibleName("Nothing to undo");
  });

  it("marks the closest match for an intersection Places does not suggest", async () => {
    await searchWithEnter("Main St & Oak Ave, Raleigh, NC");

    const marker = await screen.findByLabelText("Search marker");
    expect(marker).toHaveTextContent("Main St & Oak Ave");
    expect(marker).toHaveAttribute("data-lat", "35.7801");
    expect(marker).toHaveAttribute("data-lon", "-78.6391");
    expect(mapCounts()).toBe("pins 0 · areas 0 · paths 0 · cameras 0");
  });

  it("replaces a picked result's marker — still only ever one", async () => {
    await search("620 m", /620 Main Street/);
    await screen.findByLabelText("Search marker");

    await searchWithEnter("35.7796, -78.6382");

    await waitFor(() => expect(searchMarker()).toHaveAttribute("data-lat", "35.7796"));
    expect(screen.getAllByLabelText("Search marker")).toHaveLength(1);
  });

  it("goes like a picked result's once a pin is dropped, and the box empties", async () => {
    await searchWithEnter("35.7796, -78.6382");
    await screen.findByLabelText("Search marker");
    await toggleTool(/Drop pin/);

    fireEvent.click(screen.getByRole("button", { name: "Click the map" }));

    await waitFor(() => expect(searchMarker()).not.toBeInTheDocument());
    expect(mapCounts()).toMatch(/^pins 1 /);
    expect(searchBox()).toHaveValue("");
  });

  it("says when nothing is found, and marks nothing", async () => {
    await searchWithEnter("qqqzzz");

    expect(await screen.findByText("No match for 'qqqzzz'")).toBeInTheDocument();
    expect(searchMarker()).not.toBeInTheDocument();
  });
});

describe("the marker goes once something is added to the map", () => {
  it("on a pin dropped by hand", async () => {
    await search("620 m", /620 Main Street/);
    await screen.findByLabelText("Search marker");
    await toggleTool(/Drop pin/);

    fireEvent.click(screen.getByRole("button", { name: "Click the map" }));

    await waitFor(() => expect(searchMarker()).not.toBeInTheDocument());
    expect(mapCounts()).toMatch(/^pins 1 /);
    // The box lets go of the result it was naming, ready for the next search.
    expect(searchBox()).toHaveValue("");
  });

  it("on an area drawn", async () => {
    await search("620 m", /620 Main Street/);
    await screen.findByLabelText("Search marker");
    await toggleTool(/Draw polygon/);

    fireEvent.click(screen.getByRole("button", { name: "Click the map" }));

    await waitFor(() => expect(searchMarker()).not.toBeInTheDocument());
    expect(mapCounts()).toMatch(/areas 1/);
  });

  it("on a path drawn", async () => {
    await search("620 m", /620 Main Street/);
    await screen.findByLabelText("Search marker");
    await toggleTool(/Add path/);

    fireEvent.click(screen.getByRole("button", { name: "Click the map" }));

    await waitFor(() => expect(searchMarker()).not.toBeInTheDocument());
    expect(mapCounts()).toMatch(/paths 1/);
  });

  it("on a camera placed", async () => {
    await search("620 m", /620 Main Street/);
    await screen.findByLabelText("Search marker");
    await toggleTool(/Add camera/);

    fireEvent.click(screen.getByRole("button", { name: "Click the map" }));

    await waitFor(() => expect(searchMarker()).not.toBeInTheDocument());
    expect(mapCounts()).toMatch(/cameras 1/);
  });

  it("on a location list imported", async () => {
    await search("620 m", /620 Main Street/);
    await screen.findByLabelText("Search marker");

    await importSites();

    expect(searchMarker()).not.toBeInTheDocument();
  });
});

describe("the marker stays", () => {
  it("while a tool is only armed, and after it is put away again", async () => {
    await search("620 m", /620 Main Street/);
    await screen.findByLabelText("Search marker");

    await toggleTool(/Drop pin/);
    expect(searchMarker()).toBeInTheDocument();

    await toggleTool(/Drop pin/);
    expect(searchMarker()).toBeInTheDocument();
    expect(mapCounts()).toBe("pins 0 · areas 0 · paths 0 · cameras 0");
  });

  it("when a placement is cancelled with Esc", async () => {
    await search("620 m", /620 Main Street/);
    await screen.findByLabelText("Search marker");
    await toggleTool(/Draw polygon/);

    fireEvent.keyDown(window, { key: "Escape" });

    expect(screen.getByRole("button", { name: /Map tools/ })).toBeInTheDocument();
    expect(searchMarker()).toBeInTheDocument();
    expect(mapCounts()).toBe("pins 0 · areas 0 · paths 0 · cameras 0");
  });
});

describe("the marker is reference only", () => {
  it("is not written to the export", async () => {
    await importSites();
    await search("620 m", /620 Main Street/);
    await screen.findByLabelText("Search marker");
    vi.mocked(generateKmz).mockResolvedValue(new Blob(["kmz"]));
    URL.createObjectURL = vi.fn(() => "blob:export");
    URL.revokeObjectURL = vi.fn();
    const user = userEvent.setup();
    openProjectSetup();
    await user.selectOptions(screen.getByLabelText("Region"), "fl");
    vi.mocked(generateKmz).mockClear();

    await user.click(screen.getByRole("button", { name: /Generate & Download/ }));

    await waitFor(() => expect(generateKmz).toHaveBeenCalled());
    const request: ExportRequest = vi.mocked(generateKmz).mock.calls.at(-1)![0];
    expect(request.pins).toHaveLength(2);
    expect(JSON.stringify(request)).not.toContain("620 Main Street");
    // Exporting adds nothing to the map, so the marker is still up after it.
    expect(searchMarker()).toBeInTheDocument();
  });
});
