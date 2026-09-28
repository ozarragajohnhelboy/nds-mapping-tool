/**
 * DWY, end to end through the real App — DEV-358.
 *
 * Picking DWY for a pin: the dropdown offers it below ATR, the pin turns teal
 * and DWY-001 at once, its details are the Name field alone, it is renamed and
 * retyped like any other pin, and each of those is one undo step. It gains a
 * teal square of its own in the same step, exactly as a pin made TMC gains its
 * yellow one — made with the pin's change of type, gone with the next one or
 * with the pin. An area drawn under it is teal too, and nothing else turns
 * teal. Places files it in a DWY folder after ATR and before OTHER, and the
 * export is handed the same: the pin, its teal square and areas, the folder's
 * name.
 *
 * The rules on their own are tests/dwyStudyType.test.tsx's; what the file
 * says is backend/tests'.
 *
 * No Google Maps here (the ./maps mock refuses to load one), so the pins come
 * in from a prepped location list — the one route into the app that needs no
 * map to place a pin — and the map itself is a stand-in that draws an area
 * round a pin through the App's own onPolygonAdd, the call the draw tool makes
 * when a trace is finished, and lists the areas it is handed with their color.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../src/App";
import type { AppConfig, CsvRow, ExportRequest } from "../src/types";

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

/** The map, as far as these tests need one: a button per pin that finishes a
 *  trace round it, and the areas it is drawing, each with its color. */
vi.mock("../src/components/MapCanvas", () => ({
  MapCanvas: (props: {
    pins: { id: string; origName: string; lat: number; lon: number }[];
    polygons: { id: string; name: string; color?: string }[];
    onPolygonAdd: (ring: { lat: number; lon: number }[]) => void;
  }) => (
    <div>
      {props.pins.map((pin) => (
        <button
          key={pin.id}
          type="button"
          onClick={() =>
            props.onPolygonAdd([
              { lat: pin.lat + 0.0005, lon: pin.lon + 0.0005 },
              { lat: pin.lat + 0.0005, lon: pin.lon - 0.0005 },
              { lat: pin.lat - 0.0005, lon: pin.lon - 0.0005 },
              { lat: pin.lat - 0.0005, lon: pin.lon + 0.0005 },
            ])
          }
        >
          Draw an area round {pin.origName}
        </button>
      ))}
      <ul aria-label="Areas on the map">
        {props.polygons.map((polygon) => (
          <li key={polygon.id} data-color={polygon.color || "yellow"}>
            {polygon.name}
          </li>
        ))}
      </ul>
    </div>
  ),
}));

import { fetchConfig, generateKmz, parseCsvFile } from "../src/api";
import { loadEveryLocation } from "./locationSelectionHelpers";
import { openProjectSetup } from "./projectSetupHelpers";
import { showDetails, studyTypeSelect } from "./pinCardHelpers";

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

const TEAL = "#008080";

const prepped = (street: string, lat: number, lon: number): CsvRow => ({
  street,
  city: "",
  state: "",
  address: street,
  customId: "",
  lat,
  lon,
});

const SITES = [
  prepped("Mall entrance", 40.6, -73.9),
  prepped("Elm St & Oak Ave", 40.61, -73.91),
  prepped("Creek Rd & 5th", 40.62, -73.92),
  prepped("Bon Air St & 1st", 40.63, -73.93),
];

const pinDrawer = () => screen.getByRole("complementary", { name: "Pin list" });
const card = (nth: number) =>
  pinDrawer().querySelector<HTMLElement>(`.pin-card:nth-of-type(${nth})`)!;
const cardFor = (pinId: string) =>
  pinDrawer().querySelector<HTMLElement>(`.pin-card[data-pin-id="${pinId}"]`)!;
const typeSelect = (details: HTMLElement) => studyTypeSelect(details);
const pinNames = () =>
  Array.from(document.getElementById("location-details")!.querySelectorAll(".pin-name")).map(
    (el) => el.textContent,
  );
const undoButton = () => screen.getByRole("button", { name: /^(Undo|Nothing to undo)/ });
const redoButton = () => screen.getByRole("button", { name: /^(Redo|Nothing to redo)/ });

/** The areas the map is drawing, as [name, color]. */
const areas = () =>
  within(screen.getByRole("list", { name: "Areas on the map" }))
    .queryAllByRole("listitem")
    .map((item) => [item.textContent, item.dataset.color]);

/** A Places row's checkbox by the name the row reads — a folder's carries its
 *  count on the end ("DWY (2)"), which is the document's business. */
const placesBox = (label: string) =>
  screen.getByRole("checkbox", {
    name: (name) => name === label || name.startsWith(`${label} (`),
  });
const placesRow = (label: string) => placesBox(label).closest(".layer-row") as HTMLElement;
/** Every row the Places panel is showing, by the name it reads. */
const placesLabels = () =>
  Array.from(document.querySelectorAll(".layer-name")).map((el) => el.textContent ?? "");

function openPlacesPanel(): void {
  const toggle = screen.getByRole("button", { name: /^Places(?: \d+ hidden)?$/ });
  if (toggle.getAttribute("aria-expanded") === "false") fireEvent.click(toggle);
}

const expand = (label: string) => {
  const button = screen.queryByRole("button", { name: `Expand ${label}` });
  if (button) fireEvent.click(button);
};

async function start(): Promise<void> {
  render(<App />);
  await screen.findByText("Build your KMZ");
}

/** Locations from a prepped list — every one a TMC pin, as an import makes them. */
async function importSites(n = 2): Promise<void> {
  vi.mocked(parseCsvFile).mockResolvedValue({ rows: SITES.slice(0, n) });
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(input, {
    target: { files: [new File(["Location,Coordinates"], "sites.csv", { type: "text/csv" })] },
  });
  await loadEveryLocation();
  await screen.findAllByText(new RegExp(`${n} locations? added`));
}

async function setType(details: HTMLElement, type: string): Promise<void> {
  await userEvent.selectOptions(await typeSelect(details), type);
}

/** Show a card's details, whatever it is called by now. */
async function openDetails(details: HTMLElement): Promise<void> {
  await showDetails(details);
}

const exportRequest = (): ExportRequest => vi.mocked(generateKmz).mock.calls.at(-1)![0];

async function generate(): Promise<void> {
  const user = userEvent.setup();
  vi.mocked(generateKmz).mockResolvedValue(new Blob(["kmz"]));
  URL.createObjectURL = vi.fn(() => "blob:export");
  URL.revokeObjectURL = vi.fn();
  openProjectSetup();
  await user.selectOptions(screen.getByLabelText("Region"), "fl");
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

beforeEach(() => {
  cleanup();
  vi.mocked(generateKmz).mockReset();
  vi.mocked(fetchConfig).mockResolvedValue(CONFIG);
});

describe("picking DWY for a pin", () => {
  it("is offered directly below ATR", async () => {
    await start();
    await importSites(1);
    const options = within(await typeSelect(card(1)))
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(options).toEqual(["TMC", "ATR", "DWY", "OTHER"]);
  });

  it("makes it DWY-001 in teal at once, with no study settings to set", async () => {
    await start();
    await importSites();
    const pinId = card(1).dataset.pinId!;

    await setType(card(1), "DWY");

    // No reload: the card is renamed and repainted by the same click.
    expect(pinNames()).toEqual(["DWY-001", "TMC-002"]);
    expect(cardFor(pinId)).toHaveStyle({ borderLeftColor: TEAL });
    await openDetails(cardFor(pinId));
    const details = cardFor(pinId);
    expect(within(details).getByRole("textbox", { name: "Name for Mall entrance" })).toHaveValue(
      "DWY-001",
    );
    // No duration, study options, lane count or color for a driveway count:
    // only the location details every pin has (DEV-365), and the name.
    expect(within(details).queryByText("Duration")).toBeNull();
    expect(within(details).queryByText("Study options")).toBeNull();
    expect(within(details).queryByText("More than 2 lanes")).toBeNull();
    expect(within(details).queryByRole("radiogroup", { name: "Pin color" })).toBeNull();
    // Name, both streets, Person, Camera and Location Notes.
    expect(within(details).getAllByRole("textbox")).toHaveLength(6);
    for (const label of ["Camera", "Person", "Location Notes"]) {
      expect(within(details).getByLabelText(label)).toBeInTheDocument();
    }
    // The legend below the map counts it in its own teal chip.
    const chip = screen.getByText("DWY", { selector: ".chip" });
    expect(chip).toHaveTextContent("DWY 1");
    expect(chip.querySelector(".dot-dwy")).not.toBeNull();
  });

  it("takes the TMC settings off a pin that had them", async () => {
    await start();
    await importSites(1);
    await openDetails(card(1));
    await userEvent.type(within(card(1)).getByPlaceholderText("e.g. 6HR, 48HR"), "6HR");
    expect(pinNames()).toEqual(["TMC-001 6HR"]);

    await setType(card(1), "DWY");

    expect(pinNames()).toEqual(["DWY-001"]);
  });

  it("numbers DWY pins in a run of their own", async () => {
    await start();
    await importSites(4);
    await setType(card(2), "DWY");
    await setType(card(4), "DWY");
    expect(pinNames()).toEqual(["TMC-001", "DWY-001", "TMC-003", "DWY-002"]);
    await setType(card(1), "ATR");
    expect(pinNames()).toEqual(["ATR-001", "DWY-001", "TMC-003", "DWY-002"]);
  });

  it("is one step to undo, and one to redo", async () => {
    await start();
    await importSites();
    await setType(card(1), "DWY");
    expect(undoButton()).toHaveAccessibleName("Undo retyping TMC-001 to DWY");

    await userEvent.click(undoButton());
    await waitFor(() => expect(pinNames()).toEqual(["TMC-001", "TMC-002"]));
    expect(card(1)).not.toHaveStyle({ borderLeftColor: TEAL });

    await userEvent.click(redoButton());
    await waitFor(() => expect(pinNames()).toEqual(["DWY-001", "TMC-002"]));
    expect(card(1)).toHaveStyle({ borderLeftColor: TEAL });
  });

  it("changes nothing about any other pin", async () => {
    await start();
    await importSites();
    const other = card(2).dataset.pinId!;
    const before = cardFor(other).style.borderLeftColor;

    await setType(card(1), "DWY");

    expect(await typeSelect(cardFor(other))).toHaveValue("TMC");
    expect(cardFor(other).style.borderLeftColor).toBe(before);
  });

  it("can be done to several pins at once", async () => {
    const user = userEvent.setup();
    await start();
    await importSites();
    openProjectSetup();
    await user.selectOptions(screen.getByLabelText("Region"), "fl");
    await user.click(screen.getByRole("checkbox", { name: "Select all" }));
    await user.selectOptions(screen.getByLabelText("Set selected pins to one study"), "DWY");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Set to DWY" }));

    await waitFor(() => expect(pinNames()).toEqual(["DWY-001", "DWY-002"]));
    expect(undoButton()).toHaveAccessibleName("Undo setting 2 pins to DWY");
    await user.click(undoButton());
    await waitFor(() => expect(pinNames()).toEqual(["TMC-001", "TMC-002"]));
  });
});

describe("renaming a DWY pin", () => {
  it("works as it does for any pin, and undoes and redoes as one step", async () => {
    const user = userEvent.setup();
    await start();
    await importSites();
    const pinId = card(1).dataset.pinId!;
    await setType(card(1), "DWY");
    await openDetails(cardFor(pinId));
    const field = within(cardFor(pinId)).getByRole("textbox", { name: "Name for Mall entrance" });

    await user.clear(field);
    await user.type(field, "Mall exit");
    await user.keyboard("{Enter}");

    expect(pinNames()).toEqual(["Mall exit", "TMC-002"]);
    // The whole edit is one step, however many keystrokes went into it.
    expect(undoButton()).toHaveAccessibleName(/^Undo editing /);
    await user.click(undoButton());
    await waitFor(() => expect(pinNames()).toEqual(["DWY-001", "TMC-002"]));
    await user.click(redoButton());
    await waitFor(() => expect(pinNames()).toEqual(["Mall exit", "TMC-002"]));
  });
});

describe("a DWY pin's own square", () => {
  it("is made the moment a pin becomes DWY, teal, under the pin in Places", async () => {
    await start();
    await importSites(1);
    // Every imported location is TMC, and carries its yellow square.
    expect(areas()).toEqual([["Untitled Polygon", "yellow"]]);

    await setType(card(1), "DWY");

    // The yellow square went with the TMC type and a teal one came with DWY,
    // in the one step.
    expect(areas()).toEqual([["Untitled Polygon", "teal"]]);
    expect(undoButton()).toHaveAccessibleName("Undo retyping TMC-001 to DWY");
    openPlacesPanel();
    expand("DWY");
    expand("DWY-001");
    const pinRow = placesBox("DWY-001").closest(".layer-item") as HTMLElement;
    expect(within(pinRow).getByRole("checkbox", { name: "Untitled Polygon" })).toBeInTheDocument();
    // Filed in the list's row with its pin, as the TMC square was.
    expect(placesBox("sites.csv")).toHaveAccessibleName("sites.csv (2)");
  });

  it("gives the yellow square back with one undo, and comes back teal on redo", async () => {
    await start();
    await importSites(1);
    await setType(card(1), "DWY");

    await userEvent.click(undoButton());
    await waitFor(() => expect(areas()).toEqual([["Untitled Polygon", "yellow"]]));
    expect(pinNames()).toEqual(["TMC-001"]);

    await userEvent.click(redoButton());
    await waitFor(() => expect(areas()).toEqual([["Untitled Polygon", "teal"]]));
    expect(pinNames()).toEqual(["DWY-001"]);
  });

  it("goes when the pin is retyped away from DWY, and comes back when it is made DWY again", async () => {
    await start();
    await importSites(1);
    const pinId = card(1).dataset.pinId!;
    await setType(card(1), "DWY");

    await setType(cardFor(pinId), "ATR");
    expect(areas()).toEqual([]);

    await setType(cardFor(pinId), "DWY");
    expect(areas()).toEqual([["Untitled Polygon", "teal"]]);

    // And back to TMC: the teal square goes, and a yellow one comes.
    await setType(cardFor(pinId), "TMC");
    expect(areas()).toEqual([["Untitled Polygon", "yellow"]]);
  });

  it("goes when its pin is deleted, and only that pin's", async () => {
    const user = userEvent.setup();
    await start();
    await importSites();
    await setType(card(1), "DWY");
    await setType(card(2), "DWY");
    expect(areas()).toEqual([
      ["Untitled Polygon", "teal"],
      ["Untitled Polygon", "teal"],
    ]);

    await user.click(within(pinDrawer()).getByRole("button", { name: "Remove pin DWY-001" }));

    expect(pinNames()).toEqual(["DWY-001"]);
    expect(areas()).toEqual([["Untitled Polygon", "teal"]]);
    expect(undoButton()).toHaveAccessibleName("Undo deleting DWY-001");
    await user.click(undoButton());
    await waitFor(() => expect(areas()).toHaveLength(2));
  });

  it("can be deleted on its own, leaving the pin as it was", async () => {
    const user = userEvent.setup();
    await start();
    await importSites(1);
    await setType(card(1), "DWY");
    openPlacesPanel();
    expand("DWY");
    expand("DWY-001");

    fireEvent.contextMenu(screen.getByRole("button", { name: "Untitled Polygon" }), {
      clientX: 30,
      clientY: 30,
    });
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));

    expect(areas()).toEqual([]);
    expect(pinNames()).toEqual(["DWY-001"]);
    expect(await typeSelect(card(1))).toHaveValue("DWY");
  });

  it("is made for every pin a bulk change makes DWY, and not again for one already DWY", async () => {
    const user = userEvent.setup();
    await start();
    await importSites();
    await setType(card(1), "DWY");
    expect(areas()).toEqual([
      ["Untitled Polygon", "yellow"],
      ["Untitled Polygon", "teal"],
    ]);

    openProjectSetup();
    await user.click(screen.getByRole("checkbox", { name: "Select all" }));
    await user.selectOptions(screen.getByLabelText("Set selected pins to one study"), "DWY");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Set to DWY" }));

    await waitFor(() => expect(pinNames()).toEqual(["DWY-001", "DWY-002"]));
    // One teal square each: the pin that was DWY already kept the one it had.
    expect(areas()).toEqual([
      ["Untitled Polygon", "teal"],
      ["Untitled Polygon", "teal"],
    ]);
    await user.click(undoButton());
    await waitFor(() =>
      expect(areas()).toEqual([
        ["Untitled Polygon", "yellow"],
        ["Untitled Polygon", "teal"],
      ]),
    );
  });

  it("reaches the export linked to its pin, in teal", async () => {
    await start();
    await importSites(1);
    await setType(card(1), "DWY");

    await generate();

    const sent = exportRequest();
    expect(sent.polygons).toHaveLength(1);
    expect(sent.polygons[0]).toMatchObject({
      name: "Untitled Polygon",
      pinId: sent.pins[0].id,
      color: "teal",
    });
  });
});

describe("an area drawn under a DWY pin", () => {
  it("is teal the moment it is made, and nothing else changes color", async () => {
    await start();
    await importSites();
    await setType(card(1), "DWY");
    // The DWY pin traded its yellow square for a teal one; the TMC pin keeps
    // its own.
    expect(areas()).toEqual([
      ["Untitled Polygon", "yellow"],
      ["Untitled Polygon", "teal"],
    ]);

    await userEvent.click(screen.getByRole("button", { name: "Draw an area round Mall entrance" }));

    expect(areas()).toEqual([
      ["Untitled Polygon", "yellow"],
      ["Untitled Polygon", "teal"],
      ["Untitled Polygon", "teal"],
    ]);
    expect(card(1)).toHaveStyle({ borderLeftColor: TEAL });
  });

  it("is one step to undo, and comes back teal on redo", async () => {
    await start();
    await importSites(1);
    await setType(card(1), "DWY");
    await userEvent.click(screen.getByRole("button", { name: "Draw an area round Mall entrance" }));
    expect(undoButton()).toHaveAccessibleName("Undo drawing Untitled Polygon");

    await userEvent.click(undoButton());
    // The undo took the drawn area and nothing more: the pin is still DWY and
    // still has its own square.
    await waitFor(() => expect(areas()).toEqual([["Untitled Polygon", "teal"]]));
    expect(pinNames()).toEqual(["DWY-001"]);

    await userEvent.click(redoButton());
    await waitFor(() =>
      expect(areas()).toEqual([
        ["Untitled Polygon", "teal"],
        ["Untitled Polygon", "teal"],
      ]),
    );
  });

  it("stays yellow under a pin that is not DWY", async () => {
    await start();
    await importSites();
    await setType(card(2), "ATR");
    await userEvent.click(screen.getByRole("button", { name: "Draw an area round Elm St & Oak Ave" }));
    expect(areas().map(([, color]) => color)).toEqual(["yellow", "yellow"]);
  });

  it("keeps its teal when the pin is later retyped, where the pin's own square goes", async () => {
    await start();
    await importSites(1);
    const pinId = card(1).dataset.pinId!;
    await setType(card(1), "DWY");
    await userEvent.click(screen.getByRole("button", { name: "Draw an area round Mall entrance" }));

    await setType(cardFor(pinId), "OTHER");

    expect(cardFor(pinId)).not.toHaveStyle({ borderLeftColor: TEAL });
    // The pin's square went with the DWY type; the area drawn is the
    // analyst's, and keeps the color it was made in.
    expect(areas()).toEqual([["Untitled Polygon", "teal"]]);
  });

  it("sits under its pin in the DWY folder in Places, after the pin's own square", async () => {
    await start();
    await importSites(1);
    await setType(card(1), "DWY");
    await userEvent.click(screen.getByRole("button", { name: "Draw an area round Mall entrance" }));

    openPlacesPanel();
    expand("DWY");
    expand("DWY-001");
    const pinRow = placesBox("DWY-001").closest(".layer-item") as HTMLElement;
    expect(within(pinRow).getAllByRole("checkbox", { name: "Untitled Polygon" })).toHaveLength(2);
  });
});

describe("the DWY folder in Places", () => {
  it("sits after ATR and before OTHER, whatever order the pins are in", async () => {
    await start();
    await importSites(4);
    await setType(card(1), "OTHER");
    await setType(card(2), "DWY");
    await setType(card(3), "ATR");

    openPlacesPanel();
    const folders = placesLabels().filter((label) => ["TMC", "ATR", "DWY", "OTHER"].includes(label));
    expect(folders).toEqual(["TMC", "ATR", "DWY", "OTHER"]);
    // The DWY pin and its square.
    expect(placesBox("DWY")).toHaveAccessibleName("DWY (2)");
  });

  it("can be renamed like the other study folders, and the export carries the name", async () => {
    const user = userEvent.setup();
    await start();
    await importSites();
    await setType(card(1), "DWY");
    openPlacesPanel();

    fireEvent.contextMenu(placesRow("DWY"), { clientX: 40, clientY: 40 });
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    const field = screen.getByRole("textbox", { name: "Rename DWY" });
    await user.clear(field);
    await user.type(field, "Driveways");
    await user.keyboard("{Enter}");

    expect(placesLabels()).toContain("Driveways");
    expect(placesLabels()).not.toContain("DWY");
    await generate();
    expect(exportRequest().studyFolders.DWY).toBe("Driveways");
  });
});

describe("the export", () => {
  it("is handed the DWY pin under its name, and its square and area in teal", async () => {
    await start();
    await importSites();
    await setType(card(1), "DWY");
    await userEvent.click(screen.getByRole("button", { name: "Draw an area round Mall entrance" }));

    await generate();

    const sent = exportRequest();
    expect(sent.pins.map((pin) => [pin.type, pin.nameOverride])).toEqual([
      ["DWY", "DWY-001"],
      ["TMC", "TMC-002"],
    ]);
    const [dwy, tmc] = sent.pins;
    // The TMC pin's yellow square, the DWY pin's teal one, the teal area drawn.
    expect(sent.polygons.map((polygon) => [polygon.pinId ?? "", polygon.color ?? ""])).toEqual([
      [tmc.id, ""],
      [dwy.id, "teal"],
      ["", "teal"],
    ]);
    expect(sent.studyFolders.DWY).toBe("DWY");
  });
});
