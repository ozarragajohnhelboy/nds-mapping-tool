/**
 * The TMC study area, end to end through the real App — see src/studyArea.ts.
 *
 * A TMC pin's square is made with the pin, goes with a change of type, comes
 * back with a change back, follows a delete of the pin, survives a delete of
 * its own, and reaches the export linked to its pin — each as one undo step.
 * No Google Maps here (the ./maps mock refuses to load one), so the pins come
 * in from a prepped location list, the one route into the app that needs no
 * map to place a pin — and which the ticket names alongside dropping and
 * searching as a way a TMC pin is made.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../src/App";
import type { AppConfig, CsvRow, ExportRequest, ServerPin, ServerPolygon } from "../src/types";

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

vi.mock("../src/maps", () => ({
  loadGoogleMaps: vi.fn(async () => {
    throw new Error("no Google Maps in tests");
  }),
}));

import { fetchConfig, generateKmz, parseCsvFile, parseFile } from "../src/api";
import { loadEveryLocation } from "./locationSelectionHelpers";
import { openProjectSetup } from "./projectSetupHelpers";
import { studyTypeSelect } from "./pinCardHelpers";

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
  regions: [
    {
      key: "ne",
      label: "Northeast",
    },
  ],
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

const undoButton = () => screen.getByRole("button", { name: /^(Undo|Nothing to undo)/ });
const pinDrawer = () => screen.getByRole("complementary", { name: "Pin list" });
const pinNames = () =>
  Array.from(document.getElementById("location-details")!.querySelectorAll(".pin-name")).map(
    (el) => el.textContent,
  );
const card = (nth: number) => pinDrawer().querySelector<HTMLElement>(`.pin-card:nth-of-type(${nth})`)!;
const typeSelect = (nth: number) => studyTypeSelect(card(nth));

/** A Places row's checkbox by the name the row reads — a group's carries its
 *  count on the end ("TMC (2)"), which is the document's business. */
const placesBox = (label: string) =>
  screen.getByRole("checkbox", {
    name: (name) => name === label || name.startsWith(`${label} (`),
  });
const placesBoxes = (label: string) =>
  screen.queryAllByRole("checkbox", {
    name: (name) => name === label || name.startsWith(`${label} (`),
  });

function openPlacesPanel(): void {
  const toggle = screen.getByRole("button", { name: /^Places(?: \d+ hidden)?$/ });
  if (toggle.getAttribute("aria-expanded") === "false") fireEvent.click(toggle);
}

const expand = (label: string) => {
  const button = screen.queryByRole("button", { name: `Expand ${label}` });
  if (button) fireEvent.click(button);
};

/** The rows under TMC, unrolled as far as the pins' own children. */
function unrollTmc(): void {
  openPlacesPanel();
  expand("TMC");
  for (const name of pinNames()) expand(name!);
}

/** How many study-area rows the Places panel is showing. */
const squareRows = () => placesBoxes("Untitled Polygon").length;

async function importLocations(n: 1 | 2 = 2): Promise<void> {
  const rows = [
    prepped("Main St & Broad St", 40.6, -73.9),
    prepped("Elm St & Oak Ave", 40.61, -73.91),
  ].slice(0, n);
  vi.mocked(parseCsvFile).mockResolvedValue({ rows });
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(input, {
    target: { files: [new File(["Location,Coordinates"], "sites.csv", { type: "text/csv" })] },
  });
  await loadEveryLocation();
  await screen.findAllByText(new RegExp(`${n} location${n === 1 ? "" : "s"} added`));
}

const exportRequest = (): ExportRequest => vi.mocked(generateKmz).mock.calls.at(-1)![0];

async function generate(): Promise<void> {
  const user = userEvent.setup();
  vi.mocked(generateKmz).mockResolvedValue(new Blob(["kmz"]));
  URL.createObjectURL = vi.fn(() => "blob:export");
  URL.revokeObjectURL = vi.fn();
  openProjectSetup();
  await user.selectOptions(screen.getByLabelText("Region"), "ne");
  await user.click(screen.getByRole("button", { name: /Generate & Download/ }));
  await waitFor(() => expect(generateKmz).toHaveBeenCalled());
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

beforeEach(async () => {
  cleanup();
  vi.mocked(generateKmz).mockReset();
  vi.mocked(fetchConfig).mockResolvedValue(CONFIG);
  render(<App />);
  await screen.findByText("Build your KMZ");
});

describe("a TMC pin's study area", () => {
  it("is made with every pin an imported location list places, under the pin's row", async () => {
    await importLocations();
    expect(pinNames()).toEqual(["TMC-001", "TMC-002"]);
    unrollTmc();
    // One square per pin, drawn one level under the pin it belongs to.
    expect(squareRows()).toBe(2);
    const row = placesBox("TMC-001").closest(".layer-item") as HTMLElement;
    expect(within(row).getByRole("checkbox", { name: "Untitled Polygon" })).toBeInTheDocument();
    // Filed in the list's row with its pins — the file holds four rows.
    expect(placesBox("sites.csv")).toHaveAccessibleName("sites.csv (4)");
    // And the whole import is still one step.
    expect(undoButton()).toHaveAccessibleName("Undo adding 2 locations");
  });

  it("hides with its pin", async () => {
    await importLocations(1);
    unrollTmc();
    fireEvent.click(placesBox("TMC-001"));
    expect(placesBox("TMC-001")).not.toBeChecked();
    expect(placesBox("Untitled Polygon")).not.toBeChecked();
    // And the export writes it unticked, the way it writes the pin.
    await generate();
    const sent = exportRequest();
    expect(sent.pins.map((pin) => pin.visible)).toEqual([false]);
    expect(sent.polygons.map((polygon) => polygon.visible)).toEqual([false]);
  });

  it("goes when the pin is retyped from its card, and comes back with one undo", async () => {
    const user = userEvent.setup();
    await importLocations();
    unrollTmc();
    expect(squareRows()).toBe(2);

    await user.selectOptions(await typeSelect(1), "ATR");
    // The pin keeps its place in the list; only its run changes.
    expect(pinNames()).toEqual(["ATR-001", "TMC-002"]);
    unrollTmc();
    expect(squareRows()).toBe(1);
    expect(undoButton()).toHaveAccessibleName("Undo retyping TMC-001 to ATR");

    await user.click(undoButton());
    await waitFor(() => expect(pinNames()).toEqual(["TMC-001", "TMC-002"]));
    unrollTmc();
    expect(squareRows()).toBe(2);
  });

  it("is made afresh when a pin's type is changed back to TMC", async () => {
    const user = userEvent.setup();
    await importLocations(1);
    await user.selectOptions(await typeSelect(1), "OTHER");
    unrollTmc();
    expect(squareRows()).toBe(0);

    await user.selectOptions(await typeSelect(1), "TMC");
    expect(pinNames()).toEqual(["TMC-001"]);
    unrollTmc();
    expect(squareRows()).toBe(1);
    expect(undoButton()).toHaveAccessibleName("Undo retyping OTHER-001 to TMC");
  });

  it("goes with a bulk study change and comes back with one undo", async () => {
    const user = userEvent.setup();
    await importLocations();
    openProjectSetup();
    await user.selectOptions(screen.getByLabelText("Region"), "ne");
    await user.click(screen.getByRole("checkbox", { name: "Select all" }));
    await user.selectOptions(screen.getByLabelText("Set selected pins to one study"), "ATR");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Set to ATR" }));

    await waitFor(() => expect(pinNames()).toEqual(["ATR-001", "ATR-002"]));
    unrollTmc();
    expect(squareRows()).toBe(0);

    await user.click(undoButton());
    await waitFor(() => expect(pinNames()).toEqual(["TMC-001", "TMC-002"]));
    unrollTmc();
    expect(squareRows()).toBe(2);
  });

  it("goes when its pin is deleted, and only that pin's", async () => {
    const user = userEvent.setup();
    await importLocations();
    await user.click(within(pinDrawer()).getByRole("button", { name: "Remove pin TMC-001" }));
    expect(pinNames()).toEqual(["TMC-001"]);
    unrollTmc();
    expect(squareRows()).toBe(1);
    expect(undoButton()).toHaveAccessibleName("Undo deleting TMC-001");

    await user.click(undoButton());
    await waitFor(() => expect(pinNames()).toEqual(["TMC-001", "TMC-002"]));
    unrollTmc();
    expect(squareRows()).toBe(2);
  });

  it("can be deleted on its own, leaving the pin as it was and making no new square", async () => {
    const user = userEvent.setup();
    await importLocations(1);
    unrollTmc();

    fireEvent.contextMenu(screen.getByRole("button", { name: "Untitled Polygon" }), { clientX: 30, clientY: 30 });
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(screen.getByText("Deleted Untitled Polygon.")).toBeInTheDocument();
    unrollTmc();
    expect(squareRows()).toBe(0);
    // The pin is exactly as it was: still TMC, same name.
    expect(pinNames()).toEqual(["TMC-001"]);
    expect(await typeSelect(1)).toHaveValue("TMC");
    expect(undoButton()).toHaveAccessibleName("Undo deleting Untitled Polygon");

    // Nothing else makes a square until the type is next changed to TMC —
    // not a rename, not a move of the list.
    await user.selectOptions(await typeSelect(1), "ATR");
    await user.selectOptions(await typeSelect(1), "TMC");
    unrollTmc();
    expect(squareRows()).toBe(1);
  });

  it("reaches the export linked to its pin", async () => {
    await importLocations();
    await generate();
    const sent = exportRequest();
    expect(sent.pins).toHaveLength(2);
    expect(sent.polygons).toHaveLength(2);
    // Each square names the pin it belongs to by the pin's own id, which is
    // what the file is paired by — not by which pin stands inside it.
    expect(sent.polygons.map((polygon) => polygon.pinId)).toEqual(sent.pins.map((pin) => pin.id));
    expect(sent.polygons.every((polygon) => polygon.name === "Untitled Polygon")).toBe(true);
    // Four corners, 15 m out from the pin each way — 30 m a side — which is
    // about 0.000135° of latitude.
    const [square] = sent.polygons;
    expect(square.ring).toHaveLength(4);
    expect(Math.max(...square.ring.map((c) => c.lat)) - 40.6).toBeCloseTo(0.0001349, 6);
  });

  it("is not made for a pin that arrives from a KMZ, whose own squares come in as polygons", async () => {
    const uploaded: ServerPolygon = {
      name: "Untitled Polygon",
      ring: [
        { lat: 40.6003, lon: -73.9004 },
        { lat: 40.6003, lon: -73.8996 },
        { lat: 40.5997, lon: -73.8996 },
        { lat: 40.5997, lon: -73.9004 },
      ],
    };
    vi.mocked(parseFile).mockResolvedValue({
      pins: [serverPin("TMC-001", 40.6, -73.9), serverPin("TMC-002", 40.61, -73.91)],
      polygons: [uploaded],
      paths: [],
      cameras: [],
      icons: [],
      fileName: "older-export.kmz",
      skipped: 0,
    });
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, {
      target: {
        files: [new File(["<kml/>"], "older-export.kmz", { type: "application/vnd.google-earth.kmz" })],
      },
    });
    await screen.findAllByText(/Opened older-export\.kmz/);
    expect(pinNames()).toEqual(["TMC-001", "TMC-002"]);
    unrollTmc();
    // The file's one polygon, and no square added for either TMC pin.
    expect(squareRows()).toBe(1);
    expect(placesBox("older-export.kmz")).toHaveAccessibleName("older-export.kmz (3)");

    // Retyping an uploaded pin follows the same rules as any other: away from
    // TMC takes nothing (it has no linked square), back to TMC makes one.
    const user = userEvent.setup();
    await user.selectOptions(await typeSelect(2), "ATR");
    unrollTmc();
    expect(squareRows()).toBe(1);
    await user.selectOptions(await typeSelect(2), "TMC");
    unrollTmc();
    expect(squareRows()).toBe(2);
  });
});
