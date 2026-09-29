/**
 * The pricing map in the Layers panel, end to end through the real App —
 * DEV-369.
 *
 * The pricing map left the map toolbar for an entry of its own in the Layers
 * panel: a tree of the file's own folders, every one of them shut and every
 * row unticked when the app opens, fetched only once the entry is opened or
 * ticked. Its checkboxes decide what is drawn and nothing else — opening a
 * folder shows nothing, shutting one hides nothing — and a folder reads as
 * partly on when its rows disagree. What it draws stays a backdrop: pricing
 * points still take a drive, hiding one leaves a reading taken to it alone,
 * and nothing of it reaches the undo history, the analyst's work or the
 * export. Loading, a missing file and an unreadable one are all said inside
 * the entry, and none of them holds up anything else.
 *
 * No Google Maps here (the ./maps mock refuses to load one). The map is a
 * stand-in that lists which of the pricing map's features it was handed, with
 * a right-click button for each pricing point and each pin — the calls the
 * real map makes. The tree's rules on their own are tests/pricingMap.test.tsx's;
 * the overlays' are tests/referenceOverlays.test.ts's.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../src/App";
import type { LayerState } from "../src/layers";
import type {
  AppConfig,
  CsvRow,
  ExportRequest,
  ReferenceLayer,
  ServerPin,
} from "../src/types";

vi.mock("../src/api", () => ({
  fetchConfig: vi.fn(),
  fetchCurrentUser: vi.fn(async () => null),
  fetchReferenceLayer: vi.fn(),
  parseFile: vi.fn(),
  parseCsvFile: vi.fn(),
  parseRouteFile: vi.fn(),
  generateKmz: vi.fn(),
  postUsage: vi.fn(),
  fetchMyPlaces: vi.fn(async () => ({ saved: false, document: null })),
  saveMyPlaces: vi.fn(async () => {}),
}));

vi.mock("../src/maps", () => ({
  loadGoogleMaps: vi.fn(async () => {
    throw new Error("no Google Maps in tests");
  }),
}));

/** The map, as far as these tests need one: what of the pricing map it is
 *  drawing, a right-click for each pricing point and each pin, whether a
 *  measured drive is up, and the basemap switches it was handed. */
vi.mock("../src/components/MapCanvas", () => ({
  MapCanvas: (props: {
    pins: { id: string; origName: string }[];
    referenceLayer: ReferenceLayer | null;
    referenceShown: ReadonlySet<number>;
    layers: LayerState;
    measuredRoute: unknown;
    onReferencePointContextMenu: (
      point: { name: string; lat: number; lon: number },
      at: { x: number; y: number },
    ) => void;
    onMarkerContextMenu: (id: string, at: { x: number; y: number }) => void;
  }) => {
    const shown = (props.referenceLayer?.features ?? [])
      .map((feature, index) => ({ feature, index }))
      .filter(({ index }) => props.referenceShown.has(index));
    return (
      <div>
        <ul aria-label="Pricing map on the map">
          {shown.map(({ feature, index }) => (
            <li key={index} data-kind={feature.kind}>
              {feature.name}
            </li>
          ))}
        </ul>
        {shown.map(({ feature, index }) =>
          feature.kind === "point" ? (
            <button
              key={index}
              type="button"
              onClick={() =>
                props.onReferencePointContextMenu(
                  { name: feature.name ?? "", lat: feature.at[1], lon: feature.at[0] },
                  { x: 40, y: 40 },
                )
              }
            >
              Right-click {feature.name}
            </button>
          ) : null,
        )}
        {props.pins.map((pin) => (
          <button
            key={pin.id}
            type="button"
            onClick={() => props.onMarkerContextMenu(pin.id, { x: 60, y: 60 })}
          >
            Right-click pin {pin.origName}
          </button>
        ))}
        <p data-testid="measured-drive">{props.measuredRoute ? "drive drawn" : "no drive"}</p>
        <p data-testid="basemap-switches">{JSON.stringify(props.layers)}</p>
      </div>
    );
  },
}));

import { fetchConfig, fetchReferenceLayer, generateKmz, parseCsvFile, parseFile } from "../src/api";
import { loadEveryLocation } from "./locationSelectionHelpers";
import { openProjectSetup } from "./projectSetupHelpers";
import { PRICING_GROUPS, PRICING_LAYER } from "./pricingMapFixture";

const CONFIG: AppConfig = {
  version: "8.0-test",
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
  regions: [{ key: "se", label: "Southeast" }],
};

const serverPin = (origName: string, lat: number, lon: number): ServerPin => ({
  lat,
  lon,
  origName,
  type: "TMC",
  label: "",
  customId: "",
  nameOverride: "",
  persons: 1,
  cameraCount: null,
  locationNotes: "",
  tmcDuration: "",
  atrVolume: false,
  atrClass: false,
  atrSpeed: false,
  atrLarge: false,
  atrColorKey: "red",
  otherColorKey: "blue",
  otherSuffix: "",
  sourceName: "",
  sourceColorKey: "",
  sourceFolder: [],
  description: "",
});

const prepped = (street: string, lat: number, lon: number): CsvRow => ({
  street,
  city: "",
  state: "",
  address: street,
  customId: "",
  lat,
  lon,
});

// ── Reading the screen ───────────────────────────────────────────────────────

const pricingBox = () => screen.getByRole("checkbox", { name: "Pricing Map" }) as HTMLInputElement;
const box = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;
const boxes = (name: string) => screen.getAllByRole("checkbox", { name }) as HTMLInputElement[];
const expand = (label: string) =>
  fireEvent.click(screen.getByRole("button", { name: `Expand ${label}` }));
const collapse = (label: string) =>
  fireEvent.click(screen.getByRole("button", { name: `Collapse ${label}` }));

/** What of the pricing map the map is drawing, by name, in the file's order. */
const onTheMap = () =>
  within(screen.getByRole("list", { name: "Pricing map on the map" }))
    .queryAllByRole("listitem")
    .map((item) => item.textContent);

/** The Pricing Map entry's own branch of the Layers tree. */
const pricingItem = () => pricingBox().closest(".layer-item") as HTMLElement;
/** The rows directly under Pricing Map, by name. */
const pricingGroups = () =>
  Array.from(pricingItem().querySelectorAll(":scope > .layer-children > .layer-item > .layer-row"))
    .map((row) => row.querySelector(".layer-name")?.textContent);

const isPartly = (el: HTMLInputElement) => el.indeterminate && !el.checked;

const pinNames = () =>
  Array.from(document.getElementById("location-details")?.querySelectorAll(".pin-name") ?? []).map(
    (el) => el.textContent,
  );
const undoButton = () => screen.getByRole("button", { name: /^(Undo|Nothing to undo)/ });

// ── Driving the app ──────────────────────────────────────────────────────────

async function start(): Promise<void> {
  render(<App />);
  await screen.findByText("Build your KMZ");
}

/** Unroll the Layers section of the dock, which starts rolled up. */
function openLayers(): void {
  const toggle = document.getElementById("layers-panel-toggle")!;
  if (toggle.getAttribute("aria-expanded") === "false") fireEvent.click(toggle);
}

/** Open the Pricing Map entry, and wait for the file's groups under it. */
async function openPricingMap(): Promise<void> {
  openLayers();
  expand("Pricing Map");
  await screen.findByRole("checkbox", { name: PRICING_GROUPS[0] });
}

/** Two pins, opened from a KMZ — the one way onto the map that needs no map. */
async function openStudyFile(): Promise<void> {
  vi.mocked(parseFile).mockResolvedValue({
    pins: [serverPin("First Street", 35.9, -83.9), serverPin("Second Street", 35.95, -83.95)],
    polygons: [],
    paths: [],
    cameras: [],
    icons: [],
    fileName: "study.kmz",
    skipped: 0,
  });
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(input, {
    target: { files: [new File(["<kml/>"], "study.kmz", { type: "application/vnd.google-earth.kmz" })] },
  });
  await screen.findAllByText(/Opened study\.kmz/);
}

/** A promise the test settles by hand — a file still on its way. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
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
});

beforeEach(() => {
  cleanup();
  localStorage.clear();
  vi.mocked(fetchConfig).mockResolvedValue(CONFIG);
  vi.mocked(fetchReferenceLayer).mockReset().mockResolvedValue(PRICING_LAYER);
  vi.mocked(generateKmz).mockReset();
  // The routing service, for a drive measured to a pricing point: unavailable,
  // so the reading is the straight line and nothing leaves the test.
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("", { status: 503 })),
  );
});

// ─────────────────────────────────────────────────────────────────────────────

describe("where the pricing map is switched", () => {
  it("is an entry of the Layers panel, and no longer a button on the map toolbar", async () => {
    await start();
    expect(screen.queryByRole("button", { name: "Pricing map" })).toBeNull();
    expect(document.querySelector(".map-pricing-toggle")).toBeNull();

    openLayers();
    const layers = document.getElementById("layers-panel-body")!;
    expect(within(layers).getByRole("checkbox", { name: "Pricing Map" })).toBeInTheDocument();
    // Above Google's own map, as a database of its own.
    const tops = Array.from(
      layers.querySelectorAll(".layers-tree > .layer-item > .layer-row .layer-name"),
    ).map((name) => name.textContent);
    expect(tops).toEqual(["Pricing Map", "Primary Database"]);
  });

  it("starts unticked and shut, fetches nothing, and draws nothing", async () => {
    await start();
    openLayers();

    expect(pricingBox()).not.toBeChecked();
    expect(pricingBox().indeterminate).toBe(false);
    expect(screen.getByRole("button", { name: "Expand Pricing Map" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(fetchReferenceLayer).not.toHaveBeenCalled();
    expect(onTheMap()).toEqual([]);
  });
});

describe("the pricing map's folders", () => {
  it("are the file's own, in its order, each shut and unticked, once the entry is opened", async () => {
    await start();
    await openPricingMap();

    expect(fetchReferenceLayer).toHaveBeenCalledTimes(1);
    expect(pricingGroups()).toEqual(PRICING_GROUPS);
    for (const group of PRICING_GROUPS) {
      expect(box(group)).not.toBeChecked();
      expect(screen.getByRole("button", { name: `Expand ${group}` })).toBeInTheDocument();
    }
    // Nothing under them is drawn until it is asked for.
    expect(screen.queryByRole("checkbox", { name: "Southeast Region Boundaries" })).toBeNull();
    expect(onTheMap()).toEqual([]);
  });

  it("keep their nesting, and two folders of one name stay two", async () => {
    await start();
    await openPricingMap();
    expand("SOUTHEAST");
    expect(box("Southeast Region Boundaries")).toBeInTheDocument();
    expect(box("Southeast Pricing Tiers")).toBeInTheDocument();

    expand("NORTHEAST");
    expect(boxes("Northeast Private Tier Map")).toHaveLength(2);
  });

  it("open and shut without showing or hiding anything", async () => {
    await start();
    await openPricingMap();

    expand("SOUTHEAST");
    expect(onTheMap()).toEqual([]);

    fireEvent.click(box("Southeast Region Boundaries"));
    expect(onTheMap()).toEqual(["Atlanta, GA Region - 18", "Atlanta, GA - 18"]);

    collapse("SOUTHEAST");
    expect(onTheMap()).toEqual(["Atlanta, GA Region - 18", "Atlanta, GA - 18"]);
    collapse("Pricing Map");
    expect(onTheMap()).toEqual(["Atlanta, GA Region - 18", "Atlanta, GA - 18"]);
  });
});

describe("ticking the pricing map", () => {
  it("shows a region's boundaries and leaves its pricing tiers hidden", async () => {
    await start();
    await openPricingMap();
    expand("SOUTHEAST");

    fireEvent.click(box("Southeast Region Boundaries"));

    expect(onTheMap()).toEqual(["Atlanta, GA Region - 18", "Atlanta, GA - 18"]);
    expect(box("Southeast Pricing Tiers")).not.toBeChecked();
    // Some of SOUTHEAST is on, and so some of the pricing map.
    expect(isPartly(box("SOUTHEAST"))).toBe(true);
    expect(isPartly(pricingBox())).toBe(true);
  });

  it("shows everything in a folder, nested folders and all, and ticks it when all of it is on", async () => {
    await start();
    await openPricingMap();
    expand("SOUTHEAST");

    fireEvent.click(box("Southeast Region Boundaries"));
    fireEvent.click(box("Southeast Pricing Tiers"));

    expect(onTheMap()).toEqual([
      "Atlanta, GA Region - 18",
      "Atlanta, GA - 18",
      "19-SOUTHEAST - Tennessee (Knoxville)",
      "SOUTHEAST - Knoxville - Tier 1 (<40 Miles)",
      "SOUTHEAST - Knoxville - Tier 1 (<40 Miles)",
    ]);
    expect(box("SOUTHEAST")).toBeChecked();
    expect(box("SOUTHEAST").indeterminate).toBe(false);
  });

  it("hides a folder without touching the other branches", async () => {
    await start();
    await openPricingMap();
    fireEvent.click(box("Local Office Address"));
    fireEvent.click(box("SOCAL"));
    expect(onTheMap()).toEqual(["Knoxville, TN", "Adelanto", "Adelanto", "SoCal - LA Homebase"]);

    fireEvent.click(box("SOCAL"));

    expect(onTheMap()).toEqual(["Knoxville, TN"]);
    expect(box("Local Office Address")).toBeChecked();
  });

  it("switches a single item — a tier's polygon without the outline drawn round it", async () => {
    await start();
    await openPricingMap();
    expand("SOUTHEAST");
    expand("Southeast Pricing Tiers");
    expand("SOUTHEAST - Tennessee (Knoxville)");

    // The file lists the outline first and the polygon after it, under one name.
    const [, polygon] = boxes("SOUTHEAST - Knoxville - Tier 1 (<40 Miles)");
    fireEvent.click(polygon);

    expect(
      within(screen.getByRole("list", { name: "Pricing map on the map" }))
        .getAllByRole("listitem")
        .map((item) => item.dataset.kind),
    ).toEqual(["polygon"]);
    expect(isPartly(box("SOUTHEAST - Tennessee (Knoxville)"))).toBe(true);
  });

  it("shows and hides the whole map from the Pricing Map checkbox", async () => {
    await start();
    await openPricingMap();
    fireEvent.click(box("SOCAL"));

    // Partly on, so the click shows the rest of it.
    fireEvent.click(pricingBox());
    expect(onTheMap()).toHaveLength(PRICING_LAYER.features.length);
    expect(pricingBox()).toBeChecked();
    for (const group of PRICING_GROUPS) expect(box(group)).toBeChecked();

    fireEvent.click(pricingBox());
    expect(onTheMap()).toEqual([]);
    expect(pricingBox()).not.toBeChecked();
  });

  it("shows all of it once it lands, when it was ticked while still on its way", async () => {
    const arriving = deferred<ReferenceLayer | null>();
    vi.mocked(fetchReferenceLayer).mockReturnValue(arriving.promise);
    await start();
    openLayers();

    fireEvent.click(pricingBox());

    expect(fetchReferenceLayer).toHaveBeenCalledTimes(1);
    expect(within(pricingItem()).getByRole("status")).toHaveTextContent("Loading the pricing map…");
    expect(pricingBox()).toBeChecked();
    expect(onTheMap()).toEqual([]);

    arriving.resolve(PRICING_LAYER);

    await waitFor(() => expect(onTheMap()).toHaveLength(PRICING_LAYER.features.length));
    expect(pricingBox()).toBeChecked();
    expect(within(pricingItem()).queryByRole("status")).toBeNull();
  });

  it("fetches the file once, however often it is switched", async () => {
    await start();
    await openPricingMap();
    fireEvent.click(pricingBox());
    fireEvent.click(pricingBox());
    collapse("Pricing Map");
    expand("Pricing Map");
    fireEvent.click(pricingBox());

    expect(fetchReferenceLayer).toHaveBeenCalledTimes(1);
  });
});

describe("when the pricing map cannot be shown", () => {
  it("says so under the entry when no file is installed, and checks again when asked", async () => {
    vi.mocked(fetchReferenceLayer).mockResolvedValue(null);
    await start();
    openLayers();
    expand("Pricing Map");

    const status = await within(pricingItem()).findByRole("status");
    expect(status).toHaveTextContent("No pricing map file found in national_pricing_map/.");
    // Nothing to switch, and nothing to open.
    expect(pricingBox()).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Pricing Map$/ })).toBeNull();

    // The file is put in place; the entry is asked to look again.
    vi.mocked(fetchReferenceLayer).mockResolvedValue(PRICING_LAYER);
    fireEvent.click(within(pricingItem()).getByRole("button", { name: "Check again" }));

    await screen.findByRole("checkbox", { name: PRICING_GROUPS[0] });
    expect(fetchReferenceLayer).toHaveBeenCalledTimes(2);
    expect(pricingBox()).toBeEnabled();
    expect(pricingGroups()).toEqual(PRICING_GROUPS);
  });

  it("reports a file it cannot read inside the entry, and holds up nothing else", async () => {
    vi.mocked(fetchReferenceLayer).mockRejectedValue(new Error("not a readable KMZ"));
    await start();
    await openStudyFile();
    openLayers();

    fireEvent.click(pricingBox());

    const alert = await within(pricingItem()).findByRole("alert");
    expect(alert).toHaveTextContent("The pricing map could not be loaded: not a readable KMZ");
    // A ticked box over nothing would say the map is showing something.
    expect(pricingBox()).not.toBeChecked();
    expect(onTheMap()).toEqual([]);

    // Everything else carries on: Google's basemap switches, the work, undo.
    expand("More");
    fireEvent.click(box("Traffic"));
    expect(box("Traffic")).toBeChecked();
    expect(JSON.parse(screen.getByTestId("basemap-switches").textContent!)).toMatchObject({
      "base.traffic": true,
    });
    expect(pinNames()).toEqual(["TMC-001", "TMC-002"]);
    expect(undoButton()).toHaveAccessibleName("Undo opening study.kmz");

    // And the entry tries again when asked.
    vi.mocked(fetchReferenceLayer).mockResolvedValue(PRICING_LAYER);
    fireEvent.click(within(pricingItem()).getByRole("button", { name: "Retry" }));
    expand("Pricing Map");
    await screen.findByRole("checkbox", { name: PRICING_GROUPS[0] });
    expect(within(pricingItem()).queryByRole("alert")).toBeNull();
  });
});

describe("a reload", () => {
  it("brings the pricing map back unticked and shut, however it was left", async () => {
    await start();
    await openPricingMap();
    expand("SOUTHEAST");
    fireEvent.click(box("SOUTHEAST"));
    expect(onTheMap()).not.toEqual([]);

    cleanup(); // a refresh: the app is rebuilt, browser storage is not cleared
    await start();
    openLayers();

    expect(pricingBox()).not.toBeChecked();
    expect(pricingBox().indeterminate).toBe(false);
    expect(screen.getByRole("button", { name: "Expand Pricing Map" })).toBeInTheDocument();
    expect(onTheMap()).toEqual([]);
    // And nothing was fetched to put it back up.
    expect(fetchReferenceLayer).toHaveBeenCalledTimes(1);
  });
});

describe("switching the pricing map", () => {
  it("is visibility only — never an edit, a step to undo, or a basemap change", async () => {
    await start();
    await openStudyFile();
    openLayers();
    const basemapBefore = screen.getByTestId("basemap-switches").textContent;
    // Partly on as every session starts: the traffic-style overlays are off.
    const primaryBefore = box("Primary Database").indeterminate;
    await openPricingMap();

    fireEvent.click(pricingBox());
    expand("SOCAL");
    fireEvent.click(box("Adelanto"));
    fireEvent.click(pricingBox());

    expect(pinNames()).toEqual(["TMC-001", "TMC-002"]);
    // Still the import — no step of the pricing map's on top of it.
    expect(undoButton()).toHaveAccessibleName("Undo opening study.kmz");
    expect(screen.getByTestId("basemap-switches").textContent).toBe(basemapBefore);
    expect(box("Primary Database").indeterminate).toBe(primaryBefore);
  });

  it("leaves the pricing map out of the export, whatever of it is showing", async () => {
    const user = userEvent.setup();
    await start();
    vi.mocked(parseCsvFile).mockResolvedValue({
      rows: [prepped("Mall entrance", 35.9, -83.9), prepped("Elm St & Oak Ave", 35.91, -83.91)],
    });
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, {
      target: { files: [new File(["Location,Coordinates"], "sites.csv", { type: "text/csv" })] },
    });
    await loadEveryLocation();
    await screen.findAllByText(/2 locations added/);
    await openPricingMap();
    fireEvent.click(pricingBox());
    expect(onTheMap()).toHaveLength(PRICING_LAYER.features.length);

    vi.mocked(generateKmz).mockResolvedValue(new Blob(["kmz"]));
    URL.createObjectURL = vi.fn(() => "blob:export");
    URL.revokeObjectURL = vi.fn();
    // The download is an <a download> the app clicks; jsdom cannot follow it.
    HTMLAnchorElement.prototype.click = () => {};
    openProjectSetup();
    await user.selectOptions(screen.getByLabelText("Region"), "se");
    await user.click(screen.getByRole("button", { name: /Generate & Download/ }));
    await waitFor(() => expect(generateKmz).toHaveBeenCalled());

    const request: ExportRequest = vi.mocked(generateKmz).mock.calls.at(-1)![0];
    expect(request.pins.map((pin) => pin.origName)).toEqual(["Mall entrance", "Elm St & Oak Ave"]);
    // Their two study areas, and nothing of the pricing map's.
    expect(request.polygons).toHaveLength(2);
    expect(request.paths).toEqual([]);
    const written = JSON.stringify(request);
    for (const name of ["Adelanto", "Knoxville - Tier", "Atlanta, GA Region", "SOUTHEAST", "Local Office"]) {
      expect(written).not.toContain(name);
    }
  });
});

describe("drives to the pricing map's points", () => {
  it("start at a showing pricing point, and survive the point being hidden and shown again", async () => {
    await start();
    await openStudyFile();
    await openPricingMap();
    fireEvent.click(box("Local Office Address"));

    fireEvent.click(screen.getByRole("button", { name: "Right-click Knoxville, TN" }));
    fireEvent.click(await screen.findByRole("button", { name: "Directions from here" }));
    fireEvent.click(screen.getByRole("button", { name: "Right-click pin First Street" }));
    fireEvent.click(await screen.findByRole("button", { name: "Directions to here" }));

    await waitFor(() =>
      expect(document.querySelector(".pin-measure-ref")?.textContent).toBe("from Knoxville, TN"),
    );
    const reading = document.querySelector(".pin-measure-value")!.textContent;
    expect(screen.getByTestId("measured-drive")).toHaveTextContent("drive drawn");

    // Hidden: gone from the map, and the reading and its drive stay put.
    fireEvent.click(box("Local Office Address"));
    expect(onTheMap()).toEqual([]);
    expect(document.querySelector(".pin-measure-ref")?.textContent).toBe("from Knoxville, TN");
    expect(document.querySelector(".pin-measure-value")!.textContent).toBe(reading);
    expect(screen.getByTestId("measured-drive")).toHaveTextContent("drive drawn");

    // Shown again: the same point, once.
    fireEvent.click(box("Local Office Address"));
    expect(onTheMap()).toEqual(["Knoxville, TN"]);
    expect(screen.getAllByRole("button", { name: "Right-click Knoxville, TN" })).toHaveLength(1);
  });

  it("still have to start or end at one of the analyst's pins", async () => {
    await start();
    await openPricingMap();
    fireEvent.click(box("Local Office Address"));
    fireEvent.click(box("SOCAL"));

    fireEvent.click(screen.getByRole("button", { name: "Right-click Knoxville, TN" }));
    fireEvent.click(await screen.findByRole("button", { name: "Directions from here" }));
    fireEvent.click(screen.getByRole("button", { name: "Right-click SoCal - LA Homebase" }));
    fireEvent.click(await screen.findByRole("button", { name: "Directions to here" }));

    await screen.findByText(/A measurement has to start or end at one of your pins/);
  });
});
