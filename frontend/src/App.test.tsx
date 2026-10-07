import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App, {
  applyDrivenRoute,
  cameraFor,
  dragRouteDot,
  isTextEntry,
  markRoutePinMoved,
  nextIconName,
  withoutItems,
} from "./App";
import { EMPTY_DOC, type MapDoc } from "./history";
import type {
  AppConfig,
  CsvRow,
  MapCamera,
  MapIcon,
  MapRoute,
  MyPlacesDocument,
  Pin,
  ServerPin,
} from "./types";

vi.mock("./api", () => ({
  fetchConfig: vi.fn(),
  fetchCurrentUser: vi.fn(async () => null),
  fetchReferenceLayer: vi.fn(async () => null),
  parseFile: vi.fn(),
  parseCsvFile: vi.fn(),
  parseRouteFile: vi.fn(),
  generateKmz: vi.fn(),
  postUsage: vi.fn(),
  // My Places is read once on the way in and written back after edits. Answering
  // "nothing saved" keeps every test below starting on the empty map they were
  // written against; the tests that care about it override these.
  fetchMyPlaces: vi.fn(async () => ({ saved: false, document: null })),
  saveMyPlaces: vi.fn(async () => {}),
}));

// The map itself needs the live Google Maps API, which these tests do not have.
// Refusing to load leaves MapCanvas showing its "map unavailable" card, and the
// rest of the app — the pin drawer, the toolbar, the undo history — carries on.
vi.mock("./maps", () => ({
  loadGoogleMaps: vi.fn(async () => {
    throw new Error("no Google Maps in tests");
  }),
}));

import {
  fetchConfig,
  fetchMyPlaces,
  generateKmz,
  parseCsvFile,
  parseFile,
  parseRouteFile,
  saveMyPlaces,
} from "./api";
import { EMPTY_SHELF, loadTemporary, saveTemporary } from "./places";

const CONFIG: AppConfig = {
  version: "4.0.0-test",
  googleMapsApiKey: "test-key",
  defaultRegion: "",
  defaultFilenameTemplate: "Project_Locations",
  defaultOtherKey: "blue",
  otherPinPresets: [{ key: "blue", label: "Blue", hex: "#4a7fe7" }],
  studyAreaSideMeters: 30,
  iconShapes: [
    { key: "marker-dot", label: "Marker dot", group: "Markers", path: "paddle/wht-circle.png" },
    { key: "car", label: "Car", group: "People & traffic", path: "shapes/cabs.png" },
  ],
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

const serverPin = (origName: string): ServerPin => ({
  lat: 40,
  lon: -74,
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
const redoButton = () => screen.getByRole("button", { name: /^(Redo|Nothing to redo)/ });
const pinDrawer = () => screen.getByRole("complementary", { name: "Pin list" });
// By id rather than by role: the drawer shuts itself once the last pin has
// gone, and shut it is aria-hidden — exactly what a role query leaves out,
// and exactly when a test wants to read an empty list.
const pinNames = () =>
  Array.from(document.getElementById("location-details")!.querySelectorAll(".pin-name")).map(
    (el) => el.textContent,
  );

/** A dataTransfer good enough for the Places panel's drag handlers. */
function dragData() {
  const store = new Map<string, string>();
  return {
    types: [] as string[],
    effectAllowed: "",
    dropEffect: "",
    setData(type: string, value: string) {
      store.set(type, value);
      this.types = [...store.keys()];
    },
    getData: (type: string) => store.get(type) ?? "",
  };
}

/**
 * A Places row's checkbox by the name the row reads — "study.kmz", "My Places".
 * A group's checkbox is named with its count on the end ("study.kmz (2)"), and
 * the count is the document's business, not the test's, so it is matched
 * loosely.
 */
const placesBox = (label: string) =>
  screen.getByRole("checkbox", {
    name: (name) => name === label || name.startsWith(`${label} (`),
  });

const placesRow = (label: string) => placesBox(label).closest(".layer-row") as HTMLElement;

/**
 * Upload a KMZ, which opens it into Temporary Places.
 *
 * Its contents are on the map at once. Temporary Places is not a reference
 * layer — in Google Earth its contents are as editable and exportable as My
 * Places', and the two headings differ only in what is *kept*. Dragging the row
 * into My Places is what keeps it; that is `keepInMyPlaces` below.
 */
async function openStudyFile(): Promise<void> {
  vi.mocked(parseFile).mockResolvedValue({
    pins: [serverPin("First Street"), serverPin("Second Street")],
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
  // The upload panel's status line and the toast both say so.
  await screen.findAllByText(/Opened study\.kmz/);
}

/** Reveal Places without disturbing the independently open location list. */
function openPlacesPanel(): void {
  const toggle = screen.getByRole("button", { name: /^Places(?: \d+ hidden)?$/ });
  if (toggle.getAttribute("aria-expanded") === "false") fireEvent.click(toggle);
}

/**
 * Unroll Project Setup, which a file that lands rolls up (DEV-375) — the way
 * back to Configure & Export after an import.
 */
function openProjectSetup(): void {
  const toggle = screen.getByRole("button", { name: "Project setup" });
  if (toggle.getAttribute("aria-expanded") === "false") fireEvent.click(toggle);
}

/** Drag a file's row onto a heading. */
async function dragFileTo(fileName: string, heading: string, settled: RegExp): Promise<void> {
  openPlacesPanel();
  const data = dragData();
  fireEvent.dragStart(placesRow(fileName), { dataTransfer: data });
  fireEvent.drop(placesRow(heading), { dataTransfer: data });
  await screen.findAllByText(settled);
}

const escaped = (name: string) => name.replace(/\./g, "\\.");

/** Keep a file: drag its row onto My Places. */
const keepInMyPlaces = (fileName: string) =>
  dragFileTo(fileName, "My Places", new RegExp(`${escaped(fileName)} kept`));

/** Let go of one again: drag it back onto Temporary Places. */
const returnToTemporary = (fileName: string) =>
  dragFileTo(fileName, "Temporary Places", new RegExp(`${escaped(fileName)} moved to Temporary`));

/**
 * Two pins on the map. Uploading is enough — the file lands in Temporary Places
 * and its contents are on the map at once. The one route into the app that
 * works without a live map.
 */
async function importTwoPins(): Promise<void> {
  await openStudyFile();
}

/**
 * Load every location of the list just uploaded. A location list stops to ask
 * which of its locations to load before anything goes on the map (DEV-368);
 * these tests want them all, which is what the picker opens on.
 */
async function loadEveryLocation(): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name: /^Load \(\d+\)$/ }));
}

beforeAll(() => {
  // jsdom implements neither usefully, and App reads both on mount.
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

async function renderApp(): Promise<void> {
  vi.mocked(fetchConfig).mockResolvedValue(CONFIG);
  render(<App />);
  await screen.findByText("Build your KMZ");
}

/**
 * Undo is the map's single way back — a pin deleted, an import that landed on
 * top of existing work, a bulk retype — so it is wired to the whole document
 * rather than to any one action. These drive the real App to check that the
 * wiring holds end to end: an edit, the step it records, and the state it goes
 * back to.
 */
describe("undo and redo", () => {
  beforeEach(renderApp);

  it("has nothing to walk back on a fresh map", () => {
    expect(undoButton()).toBeDisabled();
    expect(redoButton()).toBeDisabled();
  });

  it("names the step it would reverse", async () => {
    await importTwoPins();
    expect(undoButton()).toHaveAccessibleName("Undo opening study.kmz");
  });

  it("brings back a deleted pin", async () => {
    const user = userEvent.setup();
    await importTwoPins();
    expect(pinNames()).toEqual(["TMC-001", "TMC-002"]);

    await user.click(within(pinDrawer()).getByRole("button", { name: "Remove pin TMC-001" }));
    // The run closes up behind the deleted pin, so the survivor is TMC-001 now
    // — and undo puts back both the pin and the number it displaced.
    expect(pinNames()).toEqual(["TMC-001"]);
    expect(undoButton()).toHaveAccessibleName("Undo deleting TMC-001");

    await user.click(undoButton());
    await waitFor(() => expect(pinNames()).toEqual(["TMC-001", "TMC-002"]));
    expect(screen.getByText("Undid deleting TMC-001.")).toBeInTheDocument();
  });

  it("walks back and forward again on Ctrl+Z and Ctrl+Shift+Z", async () => {
    const user = userEvent.setup();
    await importTwoPins();
    await user.click(within(pinDrawer()).getByRole("button", { name: "Remove pin TMC-002" }));
    expect(pinNames()).toEqual(["TMC-001"]);

    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() => expect(pinNames()).toEqual(["TMC-001", "TMC-002"]));

    fireEvent.keyDown(window, { key: "Z", ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(pinNames()).toEqual(["TMC-001"]));
  });

  // The whole import is one step, so replacing a project by mistake costs one
  // press to put back — not one per pin it brought in.
  it("takes an import back in a single step", async () => {
    const user = userEvent.setup();
    await importTwoPins();

    await user.click(undoButton());
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Pin list" })).toBeNull());
    expect(undoButton()).toBeDisabled();
    expect(redoButton()).toHaveAccessibleName("Redo opening study.kmz");
  });

  // A name field has an undo stack of its own; taking Ctrl+Z away from it to
  // remove a pin somewhere else in the app would be startling.
  it("leaves Ctrl+Z alone while a field has the focus", async () => {
    const user = userEvent.setup();
    await importTwoPins();
    await user.click(within(pinDrawer()).getByRole("button", { name: "Remove pin TMC-001" }));
    expect(pinNames()).toEqual(["TMC-001"]);

    const field = screen.getByLabelText("Output filename");
    field.focus();
    fireEvent.keyDown(field, { key: "z", ctrlKey: true });
    expect(pinNames()).toEqual(["TMC-001"]);
  });
});

/**
 * A client's KMZ routinely carries more than pins: areas, paths and cameras
 * they drew in Google Earth. All of it has to arrive, and the map has to say
 * so — an import that quietly drops the paths, or reports "nothing found" over
 * a file full of them, is the failure worth guarding.
 */
describe("importing a file's shapes", () => {
  beforeEach(renderApp);

  const legend = () => screen.getByLabelText("What's on the map").textContent;

  const upload = (name: string) => {
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, {
      target: { files: [new File(["<kml/>"], name, { type: "application/vnd.google-earth.kmz" })] },
    });
  };

  /** Upload it, then drag it onto My Places — the two steps that now stand
   *  where a single replacing import used to. */
  const uploadAndSee = async (name: string, opened: RegExp) => {
    upload(name);
    await screen.findAllByText(opened);
  };

  it("brings a client's paths and cameras in alongside the pins", async () => {
    vi.mocked(parseFile).mockResolvedValue({
      pins: [serverPin("First Street")],
      polygons: [],
      paths: [
        {
          name: "Untitled Path",
          points: [
            { lat: 40.6, lon: -73.9 },
            { lat: 40.61, lon: -73.91 },
          ],
          color: "grn",
          sourceFolder: ["CAM"],
        },
      ],
      cameras: [{ name: "CAM-001", lat: 40.6, lon: -73.9, sourceFolder: ["CAM"] }],
      icons: [],
      fileName: "client.kmz",
      skipped: 0,
    });
    await uploadAndSee("client.kmz", /Opened client\.kmz — 1 pin, 1 path, 1 camera/);

    expect(legend()).toContain("Paths");
    expect(legend()).toContain("Cameras");
  });

  // The paths are on the map either way; what this pins down is that the panel
  // does not call a file it read perfectly well a file it could not read.
  it("does not call a file of nothing but paths an unreadable one", async () => {
    vi.mocked(parseFile).mockResolvedValue({
      pins: [],
      polygons: [],
      paths: [
        {
          name: "Untitled Path",
          points: [
            { lat: 40.6, lon: -73.9 },
            { lat: 40.61, lon: -73.91 },
          ],
          color: "ylw",
          sourceFolder: [],
        },
      ],
      cameras: [],
      icons: [],
      fileName: "routes.kmz",
      skipped: 0,
    });
    await uploadAndSee("routes.kmz", /Opened routes\.kmz — 1 path/);

    expect(screen.queryByText(/Nothing we can map/)).toBeNull();
    expect(legend()).toContain("Paths");
  });

  it("still says so when a file really has nothing in it", async () => {
    vi.mocked(parseFile).mockResolvedValue({
      pins: [],
      polygons: [],
      paths: [],
      cameras: [],
      icons: [],
      fileName: "empty.kmz",
      skipped: 0,
    });
    upload("empty.kmz");

    await screen.findByText(/Nothing we can map found in empty.kmz/);
  });
});

/**
 * A prepped location list — Location, Coordinates, and the client's own id —
 * has already been through the geocoding on somebody's desk. Every row says
 * where it is, so the import places them at their word.
 *
 * Which is why these tests are worth having with no Google Maps at all (the
 * ./maps mock above refuses to load one): an import that needs no geocoder must
 * not be turned away for want of one.
 */
describe("importing a prepped location list", () => {
  beforeEach(renderApp);

  const prepped = (street: string, lat: number, lon: number, customId = ""): CsvRow => ({
    street,
    city: "",
    state: "",
    address: street,
    customId,
    lat,
    lon,
  });

  const uploadCsv = (name = "prepped.csv") => {
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, {
      target: { files: [new File(["Location,Coordinates"], name, { type: "text/csv" })] },
    });
  };

  /** Upload it, and load every location in it once the picker asks. */
  const importList = async (name?: string) => {
    uploadCsv(name);
    await loadEveryLocation();
  };

  it("places every row and tags it with the Custom ID the file gave", async () => {
    vi.mocked(parseCsvFile).mockResolvedValue({
      rows: [
        prepped("W. Belleview Ave and S. Hawthorn", 39.624046, -105.027586, "ABC-12345"),
        prepped("3600 W Berry Ave", 39.61685, -105.036116, "ABC-12346"),
        // No id of the client's: the run carries straight on through it.
        prepped("5300 S Irving St", 39.618748, -105.030289),
      ],
    });
    await importList();

    await screen.findAllByText(/3 locations added/);
    expect(pinNames()).toEqual([
      "TMC-001 ABC-12345",
      "TMC-002 ABC-12346",
      "TMC-003",
    ]);
  });

  /**
   * A list is an upload like a KMZ, and lands where a KMZ lands: a row of its
   * own in Temporary Places with its pins grouped beneath, not a handful of
   * loose pins under My Places indistinguishable from ones dropped by hand.
   */
  it("files the list under its own name in Temporary Places", async () => {
    vi.mocked(parseCsvFile).mockResolvedValue({
      rows: [
        prepped("W. Belleview Ave and S. Hawthorn", 39.624046, -105.027586),
        prepped("3600 W Berry Ave", 39.61685, -105.036116),
      ],
    });
    await importList("test coordinates.csv");
    await screen.findAllByText(/2 locations added/);
    // And the sidebar says what to do with it next.
    await screen.findByText(/Drag test coordinates\.csv onto My Places to keep it/);
    openPlacesPanel();

    const temporary = placesBox("Temporary Places").closest(".layer-item") as HTMLElement;
    // Four rows: two TMC pins, each with the study-area square it was made
    // with filed beside it (see studyArea.ts).
    expect(within(temporary).getByRole("checkbox", { name: "test coordinates.csv (4)" })).toBeChecked();
    expect(within(temporary).getByRole("checkbox", { name: "TMC (4)" })).toBeInTheDocument();
    // Nothing of it is loose under My Places.
    const mine = placesBox("My Places").closest(".layer-item") as HTMLElement;
    expect(within(mine).queryByRole("checkbox", { name: /^TMC \(/ })).toBeNull();
  });

  // What the numbering is for: the card that moves takes the number of the slot
  // it lands in, and the client's id goes with the card rather than the slot.
  it("renumbers a moved card and leaves its Custom ID on it", async () => {
    const user = userEvent.setup();
    vi.mocked(parseCsvFile).mockResolvedValue({
      rows: [
        prepped("W. Belleview Ave and S. Hawthorn", 39.624046, -105.027586, "ABC-12345"),
        prepped("3600 W Berry Ave", 39.61685, -105.036116, "ABC-12346"),
      ],
    });
    await importList();
    await screen.findAllByText(/2 locations added/);
    expect(pinNames()).toEqual(["TMC-001 ABC-12345", "TMC-002 ABC-12346"]);

    // Typing a number into the export name is the same gesture as dragging the
    // card there, and is the one a test can drive.
    await user.click(
      within(pinDrawer()).getByRole("button", {
        name: "Show details for TMC-001 ABC-12345",
      }),
    );
    const nameBox = within(pinDrawer()).getByLabelText(
      "Name for W. Belleview Ave and S. Hawthorn",
    );
    fireEvent.change(nameBox, { target: { value: "TMC-002 ABC-12345" } });
    fireEvent.blur(nameBox);

    await waitFor(() =>
      expect(pinNames()).toEqual(["TMC-001 ABC-12346", "TMC-002 ABC-12345"]),
    );
  });

  /**
   * The reported bug, end to end: an ATR renamed to carry the client's own
   * reference instead of its position — "ATR-821007" out of a run of three —
   * used to be read as "move to slot 821007", clamped to the last slot. The
   * edited card dropped to the bottom, the one below it was promoted to 001,
   * and the Custom ID was discarded along the way.
   */
  it("does not reorder the list when a name is typed carrying the client's id", async () => {
    const user = userEvent.setup();
    vi.mocked(parseCsvFile).mockResolvedValue({
      rows: [
        prepped("Creek Rd", 41.79, -73.93, "821007"),
        prepped("Lime Kiln Rd", 41.57, -73.79, "821014"),
        prepped("Degarmo Rd", 41.71, -73.79, "821017"),
      ],
    });
    await importList();
    await screen.findAllByText(/3 locations added/);
    expect(pinNames()).toEqual([
      "TMC-001 821007",
      "TMC-002 821014",
      "TMC-003 821017",
    ]);

    await user.click(
      within(pinDrawer()).getByRole("button", { name: "Show details for TMC-001 821007" }),
    );
    const nameBox = within(pinDrawer()).getByLabelText("Name for Creek Rd");
    fireEvent.change(nameBox, { target: { value: "TMC-821007" } });
    fireEvent.blur(nameBox);

    await waitFor(() =>
      expect(pinNames()).toEqual([
        // Renamed in place. Nothing moved, nothing was promoted to 001, and the
        // typed name already carries the id so it is not tagged on twice.
        "TMC-821007",
        "TMC-002 821014",
        "TMC-003 821017",
      ]),
    );
  });

  it("puts the client's id back on a name typed without it", async () => {
    const user = userEvent.setup();
    vi.mocked(parseCsvFile).mockResolvedValue({
      rows: [prepped("Creek Rd", 41.79, -73.93, "821007")],
    });
    await importList();
    await screen.findAllByText(/1 location added/);

    await user.click(
      within(pinDrawer()).getByRole("button", { name: "Show details for TMC-001 821007" }),
    );
    const nameBox = within(pinDrawer()).getByLabelText("Name for Creek Rd");
    fireEvent.change(nameBox, { target: { value: "Creek Rd count" } });
    fireEvent.blur(nameBox);

    // The id is the client's reference for the junction, so a rename cannot
    // lose it — and the field settles on the name the pin actually exports as.
    await waitFor(() => expect(pinNames()).toEqual(["Creek Rd count 821007"]));
    expect(nameBox).toHaveValue("Creek Rd count 821007");
  });

  it("keeps the Location cell as what the pin came in as", async () => {
    vi.mocked(parseCsvFile).mockResolvedValue({
      rows: [prepped("E. Mineral Ave / E. Kettle", 39.576794, -104.980516, "ABC-12352")],
    });
    await importList();

    await screen.findAllByText(/1 location added/);
    // On the card as its address, without the old "Source:" (DEV-367).
    expect(pinDrawer().querySelector(".pin-address")?.textContent).toBe(
      "E. Mineral Ave / E. Kettle",
    );
  });

  it("puts each pin exactly where the file said, to the digit", async () => {
    vi.mocked(parseCsvFile).mockResolvedValue({
      rows: [prepped("7900 S Broadway", 39.572946, -105.988335, "ABC-12351")],
    });
    await importList();

    await screen.findAllByText(/1 location added/);
    expect(pinDrawer().querySelector(".coord-text")?.textContent).toBe(
      "39.572946, -105.988335",
    );
  });

  it("says how many the Coordinates and Custom ID columns accounted for", async () => {
    vi.mocked(parseCsvFile).mockResolvedValue({
      rows: [prepped("2200 W Ridge Road", 39.599578, -105.014023, "ABC-12348")],
    });
    await importList();

    await screen.findAllByText(
      /1 location added\. 1 placed from the Coordinates column\. 1 tagged with their Custom ID\./,
    );
  });

  it("still needs a map for a list of addresses", async () => {
    vi.mocked(parseCsvFile).mockResolvedValue({
      rows: [
        {
          street: "Main St",
          city: "Austin",
          state: "TX",
          address: "Main St, Austin, TX",
          customId: "",
          lat: null,
          lon: null,
        },
      ],
    });
    uploadCsv("addresses.csv");

    await screen.findByText(/Google Maps isn't available yet/);
  });
});

/**
 * The map's Delete/Backspace shortcut is bound on the window, so it sees every
 * keystroke in the app — including the ones meant for the pin drawer's name and
 * label fields. This is the guard that keeps Backspace editing text there
 * instead of deleting the pin behind it.
 */
describe("isTextEntry", () => {
  const el = (html: string): HTMLElement => {
    const host = document.createElement("div");
    host.innerHTML = html;
    return host.firstElementChild as HTMLElement;
  };

  it("claims the key for the fields the pin drawer is built from", () => {
    expect(isTextEntry(el('<input type="text" />'))).toBe(true);
    expect(isTextEntry(el("<textarea></textarea>"))).toBe(true);
    expect(isTextEntry(el("<select><option>a</option></select>"))).toBe(true);
  });

  it("claims the key inside a contenteditable region", () => {
    const editable = el('<div contenteditable="true"></div>');
    // jsdom does not implement isContentEditable off the attribute.
    Object.defineProperty(editable, "isContentEditable", { value: true });
    expect(isTextEntry(editable)).toBe(true);
  });

  it("leaves the key alone everywhere else", () => {
    expect(isTextEntry(el("<div></div>"))).toBe(false);
    expect(isTextEntry(el("<button></button>"))).toBe(false);
    expect(isTextEntry(el("<span></span>"))).toBe(false);
    expect(isTextEntry(document.body)).toBe(false);
  });

  // Keystrokes that reach the window with nothing focused report a null target,
  // and window itself is what listens — neither is a field.
  it("treats a missing or non-element target as fair game", () => {
    expect(isTextEntry(null)).toBe(false);
    expect(isTextEntry(window)).toBe(false);
    expect(isTextEntry(document)).toBe(false);
  });
});

/**
 * Which basemap a session opens on. The work is placing points against what is
 * on the ground, so every session starts on the imagery — a switch to the
 * roadmap is a look taken mid-session, not a preference about how to open.
 */
describe("the map view", () => {
  const viewToggle = () => screen.getByRole("group", { name: "Map view" });
  const viewButton = (name: string) => within(viewToggle()).getByRole("button", { name });

  it("opens on satellite", async () => {
    await renderApp();

    expect(viewButton("Satellite")).toHaveAttribute("aria-pressed", "true");
    expect(viewButton("Map")).toHaveAttribute("aria-pressed", "false");
  });

  it("switches to the roadmap and stays there for the rest of the session", async () => {
    const user = userEvent.setup();
    await renderApp();

    await user.click(viewButton("Map"));
    expect(viewButton("Map")).toHaveAttribute("aria-pressed", "true");
    expect(viewButton("Satellite")).toHaveAttribute("aria-pressed", "false");
  });

  // The reload is what the switch does not survive: cleanup() then a fresh
  // render is the same app coming up again with whatever it stored last time.
  it("comes back on satellite after a reload, however it was left", async () => {
    const user = userEvent.setup();
    await renderApp();
    await user.click(viewButton("Map"));

    cleanup();
    await renderApp();

    expect(viewButton("Satellite")).toHaveAttribute("aria-pressed", "true");
  });
});

// The national pricing map lives in the Layers panel now, with a folder tree of
// its own (DEV-369). Its tests — costs nothing until asked for, comes back off
// after a reload, never becomes content — are in
// tests/pricingMapLayersApp.test.tsx, beside the rest of that ticket's.

/**
 * A route is a set of things that have to stay together: two dots, the line
 * driven between them, and the ATR pins standing along it. Dragging a dot moves
 * all of them; a fresh drive moves the line and re-spaces the pins; adding or
 * deleting a pin re-spaces the rest. A pin dragged by hand is the one thing
 * that leaves the route's hands for good.
 *
 * The straight line below runs due north over even spans, so where its stops
 * fall is arithmetic: whatever the metre-counting does with the segments, one
 * stop on a straight even run lands on the middle vertex.
 */
describe("route reshaping", () => {
  const MOVED = { lat: 41.5, lon: -73.5 };
  // A driven line: three vertices, evenly spaced, running north.
  const LINE = [
    { lat: 40, lon: -74 },
    { lat: 40.1, lon: -74 },
    { lat: 40.2, lon: -74 },
  ];

  const route = (id: string, ...pinIds: string[]): MapRoute => ({
    id,
    name: `Route ${id}`,
    beginning: { at: LINE[0], label: "First St", address: "First St, Poughkeepsie, NY" },
    ending: { at: LINE[2], label: "Second St", address: "Second St, Poughkeepsie, NY" },
    points: LINE,
    stops: pinIds.map((pinId) => ({ pinId, moved: false })),
  });

  const midPin = (id: string): Pin => ({
    ...serverPin("Route 001"),
    id,
    type: "ATR",
    lat: LINE[1].lat,
    lon: LINE[1].lon,
  });

  const docWith = (routes: MapRoute[], pins: Pin[] = []): MapDoc => ({
    ...EMPTY_DOC,
    pins,
    routes,
  });

  const pinAt = (doc: MapDoc, id: string) => {
    const pin = doc.pins.find((p) => p.id === id)!;
    return { lat: pin.lat, lon: pin.lon };
  };

  it("moves the line's first vertex when the beginning dot moves", () => {
    const doc = dragRouteDot(docWith([route("r")]), "r", "beginning", MOVED);
    expect(doc.routes[0].beginning.at).toEqual(MOVED);
    expect(doc.routes[0].points).toEqual([
      MOVED,
      // The road between the junctions is untouched: only the end that moved
      // moved, so the line still runs where it was driven.
      LINE[1],
      LINE[2],
    ]);
  });

  it("moves the last vertex when the ending dot moves", () => {
    const doc = dragRouteDot(docWith([route("r")]), "r", "ending", MOVED);
    expect(doc.routes[0].ending.at).toEqual(MOVED);
    expect(doc.routes[0].points).toEqual([LINE[0], LINE[1], MOVED]);
  });

  it("keeps the end's label and address through the move", () => {
    const doc = dragRouteDot(docWith([route("r")]), "r", "beginning", MOVED);
    expect(doc.routes[0].beginning.label).toBe("First St");
    expect(doc.routes[0].beginning.address).toBe("First St, Poughkeepsie, NY");
  });

  it("brings the ATR pin to the middle of the stretched line", () => {
    const doc = dragRouteDot(docWith([route("r", "pin")], [midPin("pin")]), "r", "ending", MOVED);
    // Halfway along [LINE[0], LINE[1], MOVED], not the pin's old spot.
    expect(pinAt(doc, "pin")).not.toEqual(LINE[1]);
    expect(doc.routes[0].stops[0].moved).toBe(false);
  });

  it("re-centres the ATR pin on a freshly driven line", () => {
    const driven = [
      { lat: 41, lon: -73 },
      { lat: 41.2, lon: -73 },
      { lat: 41.4, lon: -73 },
    ];
    const doc = applyDrivenRoute(docWith([route("r", "pin")], [midPin("pin")]), "r", driven);
    expect(doc.routes[0].points).toEqual(driven);
    expect(pinAt(doc, "pin")).toEqual(driven[1]);
  });

  /* Two counters divide the run into thirds, three into quarters — the pins
   * share the route out between them rather than crowding its middle. */
  it("spreads several pins evenly along the line", () => {
    const doc = applyDrivenRoute(
      docWith([route("r", "a", "b", "c")], [midPin("a"), midPin("b"), midPin("c")]),
      "r",
      // 0.4 degrees of latitude, so the quarters are arithmetic.
      [
        { lat: 40, lon: -74 },
        { lat: 40.4, lon: -74 },
      ],
    );
    expect(pinAt(doc, "a").lat).toBeCloseTo(40.1, 9);
    expect(pinAt(doc, "b").lat).toBeCloseTo(40.2, 9);
    expect(pinAt(doc, "c").lat).toBeCloseTo(40.3, 9);
  });

  /* Moving a pin is a judgement about where the counter belongs. Nothing the
   * route does afterwards is allowed to overrule it. */
  it("leaves a hand-moved ATR pin where it was put", () => {
    const held: MapRoute = { ...route("r", "pin"), stops: [{ pinId: "pin", moved: true }] };
    const doc = applyDrivenRoute(docWith([held], [midPin("pin")]), "r", [
      { lat: 41, lon: -73 },
      { lat: 41.4, lon: -73 },
    ]);
    expect(pinAt(doc, "pin")).toEqual(LINE[1]);
    // The line still moved — only the pin stayed behind.
    expect(doc.routes[0].points).toHaveLength(2);
  });

  /* A held pin still takes up a slot: the other two divide the line into
   * quarters around it, rather than closing up into thirds as if it were gone. */
  it("counts a held pin's slot when re-spacing the rest", () => {
    const partly: MapRoute = {
      ...route("r", "a", "b", "c"),
      stops: [
        { pinId: "a", moved: false },
        { pinId: "b", moved: true },
        { pinId: "c", moved: false },
      ],
    };
    const doc = applyDrivenRoute(
      docWith([partly], [midPin("a"), midPin("b"), midPin("c")]),
      "r",
      [
        { lat: 40, lon: -74 },
        { lat: 40.4, lon: -74 },
      ],
    );
    expect(pinAt(doc, "a").lat).toBeCloseTo(40.1, 9);
    expect(pinAt(doc, "b")).toEqual(LINE[1]);
    expect(pinAt(doc, "c").lat).toBeCloseTo(40.3, 9);
  });

  it("marks the stop whose pin is dragged, and no other", () => {
    const routes = [route("r1", "pin-1"), route("r2", "pin-2", "pin-3")];
    const marked = markRoutePinMoved(routes, "pin-3");
    expect(marked[1].stops.map((s) => s.moved)).toEqual([false, true]);
    // The same object, not merely an equal one — r1 was not rebuilt.
    expect(marked[0]).toBe(routes[0]);
  });

  /* A no-op has to hand the document straight back: a new object would read to
   * `commit` as an edit and cost an undo press for nothing. */
  it("hands the document straight back for a route that is not there", () => {
    const doc = docWith([route("r", "pin")], [midPin("pin")]);
    expect(dragRouteDot(doc, "gone", "beginning", MOVED)).toBe(doc);
    expect(applyDrivenRoute(doc, "gone", LINE)).toBe(doc);
    // And the routes array itself, for a pin that stands on no route.
    expect(markRoutePinMoved(doc.routes, "some-other-pin")).toBe(doc.routes);
    // A pin already known to have moved is not marked a second time.
    const held: MapRoute = { ...route("r", "pin"), stops: [{ pinId: "pin", moved: true }] };
    expect(markRoutePinMoved([held], "pin")[0]).toBe(held);
  });

  it("leaves a route whose ATR pins have all been deleted with a line to move", () => {
    const doc = applyDrivenRoute(docWith([route("r")]), "r", [
      { lat: 41, lon: -73 },
      { lat: 41.4, lon: -73 },
    ]);
    expect(doc.routes[0].points).toHaveLength(2);
    expect(doc.pins).toHaveLength(0);
  });

  /**
   * Deleting a folder of things from the Places panel, or closing a file, is
   * one edit over everything that goes — and it keeps the single deletes'
   * promises: a route takes its pins, the numbering closes up, a route left
   * standing loses the stop that went.
   */
  describe("withoutItems", () => {
    const numbered = (id: string, seq: number): Pin => ({ ...midPin(id), seq });

    it("takes a route's ATR pins with the route, and closes the run behind them", () => {
      const doc = docWith(
        [route("r1", "a"), route("r2", "b")],
        [numbered("a", 1), numbered("b", 2), numbered("c", 3)],
      );
      const next = withoutItems(doc, new Set(["r1"]));
      expect(next.routes.map((r) => r.id)).toEqual(["r2"]);
      expect(next.pins.map((p) => [p.id, p.seq])).toEqual([
        ["b", 1],
        ["c", 2],
      ]);
    });

    it("drops a deleted pin's stop from the route it stood on", () => {
      const doc = docWith([route("r", "a", "b")], [numbered("a", 1), numbered("b", 2)]);
      const next = withoutItems(doc, new Set(["a"]));
      expect(next.routes[0].stops.map((s) => s.pinId)).toEqual(["b"]);
      expect(next.pins.map((p) => [p.id, p.seq])).toEqual([["b", 1]]);
    });

    it("closes the numbering once, over everything that went, one type at a time", () => {
      const tmc = (id: string, seq: number): Pin => ({ ...serverPin(id), id, type: "TMC", seq });
      const doc = docWith([], [tmc("t1", 1), numbered("a", 1), tmc("t2", 2), tmc("t3", 3), numbered("b", 2)]);
      const next = withoutItems(doc, new Set(["t1", "t2", "a"]));
      expect(next.pins.map((p) => [p.id, p.seq])).toEqual([
        ["t3", 1],
        ["b", 1],
      ]);
    });

    it("hands the document straight back when none of the ids is in it", () => {
      const doc = docWith([route("r", "a")], [numbered("a", 1)]);
      expect(withoutItems(doc, new Set(["nowhere"]))).toBe(doc);
      expect(withoutItems(doc, new Set())).toBe(doc);
    });

    it("leaves the files alone — a folder of items is not a file", () => {
      const opened = { id: "f", name: "a.kmz", openedAt: 1, home: "temporary" as const, items: ["a"] };
      const doc: MapDoc = { ...docWith([], [numbered("a", 1)]), files: [opened] };
      expect(withoutItems(doc, new Set(["a"])).files).toBe(doc.files);
    });
  });
});

/**
 * A camera is named for the pin it was placed at, because that number is what
 * files it under that pin in the exported document. Where there is no pin to
 * take one from, it falls back to counting — above the highest already placed
 * rather than off the list, since a camera's name is read in Google Earth and
 * two wearing the same one would be a real ambiguity for whoever opens the file.
 */
describe("cameraFor", () => {
  const cam = (name: string): MapCamera => ({
    id: name,
    name,
    pinId: "",
    lat: 0,
    lon: 0,
    sourceFolder: [],
  });

  const pin = (lat: number, lon: number, sourceFolder: string[] = []): Pin => ({
    ...serverPin("Pin"),
    id: `${lat},${lon}`,
    lat,
    lon,
    sourceFolder,
  });

  // Two blocks apart, so "nearest" is never in doubt.
  const HERE = { lat: 40.6, lon: -73.9 };
  const AWAY = { lat: 40.62, lon: -73.92 };

  it("takes the number of the pin it was dropped beside, and remembers it", () => {
    const pins = [pin(AWAY.lat, AWAY.lon), pin(HERE.lat, HERE.lon)];
    expect(cameraFor(HERE, pins, ["ATR-001", "ATR-002"], [])).toEqual({
      name: "CAM-002",
      // The pin itself, not just its number: that is what lets the label follow
      // the pin when the list renumbers it.
      pinId: pins[1].id,
    });
    expect(cameraFor(AWAY, pins, ["ATR-001", "ATR-002"], [])).toEqual({
      name: "CAM-001",
      pinId: pins[0].id,
    });
  });

  it("reads the number through the study settings trailing a name", () => {
    const pins = [pin(HERE.lat, HERE.lon)];
    expect(cameraFor(HERE, pins, ["ATR-012 48-HR VOLUME"], []).name).toBe("CAM-012");
  });

  it("starts at one on an empty map, belonging to nothing", () => {
    expect(cameraFor(HERE, [], [], [])).toEqual({ name: "CAM-001", pinId: "" });
  });

  it("counts on from the highest placed when no pin offers a number", () => {
    const pins = [pin(HERE.lat, HERE.lon)];
    // A pin still wearing a client's name is not offering to be pin 1.
    expect(cameraFor(HERE, pins, ["Bon Air St"], [cam("CAM-001")])).toEqual({
      name: "CAM-002",
      pinId: "",
    });
  });

  it("does not hand a number out twice after one in the middle is deleted", () => {
    expect(cameraFor(HERE, [], [], [cam("CAM-001"), cam("CAM-003")]).name).toBe("CAM-004");
  });

  it("passes over camera names that carry no number of ours", () => {
    expect(cameraFor(HERE, [], [], [cam("SE corner cam"), cam("CAM-002")]).name).toBe("CAM-003");
    expect(cameraFor(HERE, [], [], [cam("Route-66 cam")]).name).toBe("CAM-001");
  });

  /* The pin a route stands at its middle is an ordinary ATR study location, so
   * a camera dropped beside it belongs to it like any other. Only the route's
   * own dots are not pins, and those never reach here at all. */
  it("takes the number of a route's ATR pin like any other", () => {
    const pins = [pin(HERE.lat, HERE.lon)];
    expect(cameraFor(HERE, pins, ["ATR-007"], [])).toEqual({
      name: "CAM-007",
      pinId: pins[0].id,
    });
  });
});

/**
 * The label is the one thing about a camera that has to be typed rather than
 * placed — its number is what files the camera under a pin in the exported
 * document — so it is editable in the location list beside the pins.
 */
describe("camera labels", () => {
  beforeEach(renderApp);

  async function importFile(cameras: number, pins: number): Promise<void> {
    vi.mocked(parseFile).mockResolvedValue({
      pins: Array.from({ length: pins }, (_, i) => serverPin(`Street ${i + 1}`)),
      polygons: [],
      paths: [],
      cameras: Array.from({ length: cameras }, (_, i) => ({
        name: `CAM-00${i + 1}`,
        lat: 40.6,
        lon: -73.9,
        sourceFolder: [],
      })),
      icons: [],
      fileName: "study.kmz",
      skipped: 0,
    });
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, {
      target: {
        files: [new File(["<kml/>"], "study.kmz", { type: "application/vnd.google-earth.kmz" })],
      },
    });
    // Uploading is enough: the file lands in Temporary Places and its contents
    // are on the map at once.
    await screen.findAllByText(/Opened study.kmz/);
  }

  const label = (name: string) => within(pinDrawer()).getByLabelText(`Label for ${name}`);

  it("shows a camera as an editable label over where it stands", async () => {
    await importFile(1, 1);
    expect(label("CAM-001")).toHaveValue("CAM-001");
    expect(within(pinDrawer()).getByText("40.600000, -73.900000")).toBeInTheDocument();
  });

  it("keeps a typed label as one undoable step", async () => {
    const user = userEvent.setup();
    await importFile(1, 1);

    // Held onto across the edit: the field's own accessible name follows what
    // is typed into it, so there is nothing stable to look it up by mid-word.
    const field = label("CAM-001");
    await user.clear(field);
    await user.type(field, "CAM-004");
    expect(field).toHaveValue("CAM-004");
    // One step for the whole edit, not one per keystroke — so a single undo
    // press puts back the name the file arrived with.
    expect(undoButton()).toHaveAccessibleName(/^Undo renaming/);

    await user.click(undoButton());
    await waitFor(() => expect(label("CAM-001")).toHaveValue("CAM-001"));
  });

  it("removes a camera from the list on request", async () => {
    const user = userEvent.setup();
    await importFile(1, 1);
    await user.click(within(pinDrawer()).getByRole("button", { name: "Remove CAM-001" }));
    expect(within(pinDrawer()).queryByLabelText("Label for CAM-001")).not.toBeInTheDocument();
    expect(screen.getByText("Deleted CAM-001.")).toBeInTheDocument();
  });

  it("carries a camera's number with the pin it belongs to", async () => {
    const user = userEvent.setup();
    await importFile(1, 2); // TMC-001, TMC-002 and one camera

    // Naming the camera for TMC-002 is what ties the two together — the pairing
    // the export will make, made explicit.
    const field = label("CAM-001");
    await user.clear(field);
    await user.type(field, "CAM-002");

    // Retyping that pin sends it to the front of the (empty) ATR run, so it is
    // ATR-001 now — and the camera has to be CAM-001 or it files under TMC-001.
    const card = pinDrawer().querySelector<HTMLElement>(".pin-card:nth-of-type(2)")!;
    // The type is in the card's details since DEV-367.
    await user.click(within(card).getByRole("button", { name: /^Show details for/ }));
    await user.selectOptions(within(card).getByLabelText("Pin study type"), "ATR");
    expect(pinNames()).toEqual(["TMC-001", "ATR-001"]);
    await waitFor(() => expect(field).toHaveValue("CAM-001"));

    // One step, not two: undoing the retype puts the camera back as well.
    await user.click(undoButton());
    await waitFor(() => expect(pinNames()).toEqual(["TMC-001", "TMC-002"]));
    expect(field).toHaveValue("CAM-002");
  });

  it("offers the list even when the file brought nothing but cameras", async () => {
    // Nothing goes in the pin list, so the drawer stays shut — but the labels in
    // it are still the only way to edit what those cameras are called.
    await importFile(2, 0);
    expect(screen.getByRole("button", { name: /Show cameras \(2\)/ })).toBeInTheDocument();
  });
});

/**
 * The routes workflow takes one file now, not two.
 *
 * A route list holds both ends of every route on one line — the road, both
 * cross streets, and the id, city and state they share — so there is nothing
 * left to pair a second upload against. These drive the real sidebar: the
 * button that is there, and what the app says when the list it is handed is not
 * one it can drive.
 */
describe("route list upload", () => {
  beforeEach(renderApp);

  const end = (street: string): CsvRow => ({
    street,
    city: "Hyde Park",
    state: "NY",
    address: `${street}, Hyde Park, NY`,
    customId: "821007",
    lat: null,
    lon: null,
  });
  const onePair = {
    beginning: end("Creek Rd & East Dorsey Ln"),
    ending: end("Creek Rd & NY 9G"),
  };

  /** The route panel is behind the Routes tab; the pins upload owns the sidebar
   *  until somebody switches. */
  async function openRoutes(): Promise<void> {
    await userEvent.setup().click(screen.getByRole("tab", { name: "Routes" }));
    await screen.findByText("Route list");
  }

  const routeInput = () => document.querySelector<HTMLInputElement>('input[accept=".csv,.xlsx"]')!;

  it("offers a single upload, not a beginning and an ending", async () => {
    await openRoutes();
    expect(screen.getByText("Upload route list")).toBeInTheDocument();
    expect(screen.queryByText("Beginning")).not.toBeInTheDocument();
    expect(screen.queryByText("Ending")).not.toBeInTheDocument();
    expect(document.querySelectorAll('input[accept=".csv,.xlsx"]')).toHaveLength(1);
  });

  it("says which columns it wants before anything is uploaded", async () => {
    await openRoutes();
    expect(
      screen.getByText(/Main Road, Beginning, Ending, Custom ID, City, State/),
    ).toBeInTheDocument();
  });

  /** The input's `accept` keeps most of these out of the dialog in the first
   *  place. Set on the input directly — as a drop, or a browser that does not
   *  enforce accept, would — to reach the guard that is actually load-bearing. */
  it("turns away a file that is not a spreadsheet without asking the server", async () => {
    await openRoutes();
    fireEvent.change(routeInput(), { target: { files: [new File(["<kml/>"], "study.kml")] } });

    expect(await screen.findByText(/please use .csv or .xlsx/)).toBeInTheDocument();
    expect(parseRouteFile).not.toHaveBeenCalled();
  });

  /** A list whose rows never carry both cross streets parses to no routes at
   *  all — which is a thing to go and fix in the file, so it is said plainly. */
  it("reports a list that holds no drivable rows", async () => {
    vi.mocked(parseRouteFile).mockResolvedValue({ pairs: [] });
    await openRoutes();
    await userEvent.setup().upload(routeInput(), new File(["Main Road"], "routes.csv"));

    expect(await screen.findByText(/No routes found/)).toBeInTheDocument();
  });

  /** Every end of a route list is an address, so the import cannot start
   *  without the geocoder — and says so rather than failing row by row. */
  it("holds off when Google Maps has not loaded", async () => {
    vi.mocked(parseRouteFile).mockResolvedValue({ pairs: [onePair] });
    await openRoutes();
    await userEvent.setup().upload(routeInput(), new File(["Main Road"], "routes.csv"));

    expect(await screen.findByText(/Google Maps isn't available yet/)).toBeInTheDocument();
    expect(vi.mocked(parseRouteFile).mock.calls[0][0].name).toBe("routes.csv");
  });

  it("names the file it is working from", async () => {
    vi.mocked(parseRouteFile).mockResolvedValue({ pairs: [onePair] });
    await openRoutes();
    await userEvent.setup().upload(routeInput(), new File(["Main Road"], "routes.csv"));

    expect(await screen.findByText("routes.csv")).toBeInTheDocument();
  });
});

/**
 * The Layers tab — Google Earth's lower tree, over Google's own map data.
 *
 * The translation into style rules and map types is basemap.ts's, and is tested
 * there against a table. What is left for here is that the tree is Earth's: the
 * folders it opens with, the rows inside them, and the two rows that are about
 * the basemap rather than the analyst's work and must not be confused with the
 * ones above them.
 */
describe("the docked Layers panel", () => {
  const layersToggle = () => screen.getByRole("button", { name: /^Layers(?: \d+ hidden)?$/ });
  const tree = () => screen.getByRole("list", { name: "Layers" });
  const layerBox = (name: string) => within(tree()).getByRole("checkbox", { name });

  const openLayers = async (): Promise<void> => {
    if (layersToggle().getAttribute("aria-expanded") === "false") {
      await userEvent.click(layersToggle());
    }
  };

  it("offers Layers on an empty map independently of location details", async () => {
    await renderApp();
    expect(screen.queryByRole("list", { name: "Layers" })).not.toBeInTheDocument();
    expect(layersToggle()).toHaveAttribute("aria-expanded", "false");
    await openLayers();
    expect(tree()).toBeVisible();
    expect(screen.queryByRole("complementary", { name: "Pin list" })).not.toBeInTheDocument();
  });

  it("opens onto Earth's folders, closed, under Earth's names for them", async () => {
    await renderApp();
    await openLayers();

    for (const name of ["Primary Database", "Borders and Labels", "Places", "Roads", "More"]) {
      expect(layerBox(name)).toBeInTheDocument();
    }
    // Closed, the way Earth's own panel opens — five folders, not forty rows.
    expect(within(tree()).queryByRole("checkbox", { name: "Highways" })).not.toBeInTheDocument();
    expect(
      within(tree()).getByRole("button", { name: "Expand Borders and Labels" }),
    ).toBeInTheDocument();
  });

  it("collapses its own tree without closing Places", async () => {
    await renderApp();
    await openLayers();
    expect(layerBox("Primary Database")).toBeInTheDocument();

    await userEvent.click(layersToggle());
    expect(screen.queryByRole("list", { name: "Layers" })).not.toBeInTheDocument();
  });

  it("opens a folder onto the rows it holds", async () => {
    await renderApp();
    await openLayers();
    await userEvent.click(within(tree()).getByRole("button", { name: "Expand Roads" }));

    for (const name of ["Highways", "Arterial roads", "Local roads", "Road names"]) {
      expect(layerBox(name)).toBeChecked();
    }
  });

  /** Earth keeps traffic, transit and cycle routes in More, switched off, and
   *  so does this: a panel that restyled the map on arrival would be a panel
   *  nobody trusted. */
  it("keeps Google's own overlays in More, and off", async () => {
    await renderApp();
    await openLayers();
    await userEvent.click(within(tree()).getByRole("button", { name: "Expand More" }));

    for (const name of ["Traffic", "Transit", "Bicycle routes"]) {
      expect(layerBox(name)).not.toBeChecked();
    }
    expect(layerBox("More")).not.toBeChecked();
  });

  /** Shaded relief is a different tile set, not a feature of this one — over
   *  satellite imagery, which the app opens on, there is nothing for it to do. */
  it("greys Terrain while the map is showing satellite imagery", async () => {
    await renderApp();
    await openLayers();
    expect(layerBox("Terrain")).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "Map" }));
    expect(layerBox("Terrain")).toBeEnabled();
  });

  /**
   * The panel switches Google's map and only Google's map.
   *
   * "Places" here means Google's own shops and parks, not the analyst's pins —
   * a name this panel keeps because it is Earth's, and the one row most likely
   * to be misread. Switching it must leave the pins where they are, in the list
   * and in the export alike.
   */
  it("leaves the analyst's own work alone", async () => {
    await renderApp();
    await importTwoPins();
    await openLayers();
    const before = pinNames();
    expect(pinDrawer()).toBeVisible();
    expect(screen.getByRole("list", { name: "Places" })).toBeVisible();
    await userEvent.click(layerBox("Places"));

    expect(layerBox("Places")).not.toBeChecked();
    // The location list stays visible beside Layers.
    expect(pinNames()).toEqual(before);
    expect(before).toHaveLength(2);
    expect(screen.getByText("Export preview")).toBeInTheDocument();
  });

  /** Switching a basemap layer is not an edit, so there is nothing for undo to
   *  walk back — and a step it *could* walk back would be one about a map that
   *  was never ours. */
  it("is not a step in the undo history", async () => {
    await renderApp();
    await importTwoPins();
    await openLayers();
    await userEvent.click(layerBox("Roads"));

    expect(undoButton()).toHaveAccessibleName(/Undo opening study.kmz/);
  });

  it("says in its header how much of the basemap is switched off", async () => {
    await renderApp();
    await openLayers();
    await userEvent.click(layerBox("Roads"));

    // The four rows in that folder, and nothing else.
    expect(within(layersToggle()).getByText("4 hidden")).toBeInTheDocument();
  });

  /** The reason a tab costs nothing: the strip is still carrying the warning
   *  while the tree it belongs to is off screen. */
  it("keeps selections and export fields while setup collapses beside both trees", async () => {
    await renderApp();
    await importTwoPins();
    openProjectSetup();
    await userEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    const filename = screen.getByRole("textbox", { name: "Output filename" });
    await userEvent.clear(filename);
    await userEvent.type(filename, "My field survey");
    await userEvent.click(screen.getByRole("button", { name: "Project setup" }));
    await openLayers();
    expect(pinDrawer()).toBeVisible();
    expect(screen.getByRole("list", { name: "Places" })).toBeVisible();
    expect(tree()).toBeVisible();
    expect(screen.getByRole("checkbox", { name: "Select all" })).toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Project setup" }));
    expect(screen.getByRole("textbox", { name: "Output filename" })).toBe(filename);
    expect(filename).toHaveValue("My field survey");
  });

  it("keeps the hidden count visible when collapsed", async () => {
    await renderApp();
    await openLayers();
    await userEvent.click(layerBox("Roads"));
    await userEvent.click(layersToggle());

    expect(screen.queryByRole("list", { name: "Layers" })).not.toBeInTheDocument();
    expect(within(layersToggle()).getByText("4 hidden")).toBeInTheDocument();
  });
});


/**
 * Naming a placed icon.
 *
 * The number is per shape, and counted above the highest already worn rather
 * than off the length of the list: two icons sharing a name would be a real
 * ambiguity for whoever opens the file in Google Earth, and counting would
 * produce one the moment an icon in the middle of a run is deleted.
 */
describe("nextIconName", () => {
  const placed = (name: string, shape = "car"): MapIcon => ({
    id: name,
    name,
    lat: 40,
    lon: -73,
    shape,
    color: "red",
    sourceFolder: [],
  });

  it("starts at one on an empty map", () => {
    expect(nextIconName("Car", [])).toBe("Car 1");
  });

  it("counts per shape, not across the lot", () => {
    expect(nextIconName("Person", [placed("Car 1"), placed("Car 2")])).toBe("Person 1");
  });

  it("counts above the highest rather than off the length", () => {
    expect(nextIconName("Car", [placed("Car 1"), placed("Car 2")])).toBe("Car 3");
    // "Car 1" deleted: counting would hand out "Car 2" a second time.
    expect(nextIconName("Car", [placed("Car 2")])).toBe("Car 3");
  });

  it("is not thrown by a label somebody has typed over", () => {
    expect(nextIconName("Car", [placed("The blue one"), placed("Car 4")])).toBe("Car 5");
  });

  // Labels come from the catalogue, but a "Person (2)" in it would otherwise
  // make a regular expression out of its own parentheses.
  it("treats a label with regex punctuation in it as text", () => {
    expect(nextIconName("Person (2)", [placed("Person (2) 3")])).toBe("Person (2) 4");
  });
});

/**
 * Icons through the app: in from a file, listed beside the cameras, and back
 * out into the export.
 */
describe("placed icons", () => {
  beforeEach(renderApp);

  async function importIcons(icons: number): Promise<void> {
    vi.mocked(parseFile).mockResolvedValue({
      pins: [serverPin("First Street")],
      polygons: [],
      paths: [],
      cameras: [],
      icons: Array.from({ length: icons }, (_, i) => ({
        name: `Car ${i + 1}`,
        lat: 40.6,
        lon: -73.9,
        shape: "car",
        color: "red",
        sourceFolder: [],
      })),
      fileName: "study.kmz",
      skipped: 0,
    });
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, {
      target: {
        files: [new File(["<kml/>"], "study.kmz", { type: "application/vnd.google-earth.kmz" })],
      },
    });
    // Uploading is enough: the file lands in Temporary Places and its contents
    // are on the map at once.
    await screen.findAllByText(/Opened study.kmz/);
  }

  it("reports the icons a file brought in alongside everything else", async () => {
    await importIcons(2);
    expect(screen.getAllByText(/2 icons/).length).toBeGreaterThan(0);
  });

  it("lists an icon as an editable label over where it stands", async () => {
    await importIcons(1);
    expect(within(pinDrawer()).getByLabelText("Label for Car 1")).toHaveValue("Car 1");
    expect(within(pinDrawer()).getByText("40.600000, -73.900000")).toBeInTheDocument();
  });

  it("keeps a typed label as one undoable step", async () => {
    const user = userEvent.setup();
    await importIcons(1);
    const field = within(pinDrawer()).getByLabelText("Label for Car 1");
    await user.clear(field);
    await user.type(field, "Loading bay");
    expect(field).toHaveValue("Loading bay");
    expect(undoButton()).toHaveAccessibleName(/^Undo renaming/);

    await user.click(undoButton());
    await waitFor(() =>
      expect(within(pinDrawer()).getByLabelText("Label for Car 1")).toHaveValue("Car 1"),
    );
  });

  it("removes an icon from the list on request", async () => {
    const user = userEvent.setup();
    await importIcons(1);
    await user.click(within(pinDrawer()).getByRole("button", { name: "Remove Car 1" }));
    expect(within(pinDrawer()).queryByLabelText("Label for Car 1")).not.toBeInTheDocument();
  });

  it("carries the icons into the export, shape and colour and all", async () => {
    const user = userEvent.setup();
    vi.mocked(generateKmz).mockResolvedValue(new Blob(["kmz"]));
    await importIcons(1);
    openProjectSetup();

    // A region has to be chosen before anything can be exported at all.
    await user.selectOptions(screen.getByLabelText("Region"), "ne");
    await user.click(screen.getByRole("button", { name: /Generate & Download KMZ/ }));
    await waitFor(() => expect(generateKmz).toHaveBeenCalled());
    const request = vi.mocked(generateKmz).mock.calls[0][0];
    expect(request.icons).toEqual([
      expect.objectContaining({ name: "Car 1", shape: "car", color: "red" }),
    ]);
    // Nothing was said about the format, so it is the KMZ the app has always
    // written.
    expect(request.format).toBe("kmz");
  });

  it("exports a plain KML once that is the format chosen", async () => {
    const user = userEvent.setup();
    vi.mocked(generateKmz).mockResolvedValue(new Blob(["kml"]));
    // jsdom has no object URLs at all, and handing the blob to the browser is
    // the last thing the export does before it reports what it wrote.
    URL.createObjectURL = vi.fn(() => "blob:export");
    URL.revokeObjectURL = vi.fn();
    await importIcons(1);
    openProjectSetup();
    await user.selectOptions(screen.getByLabelText("Region"), "ne");

    const formats =screen.getByRole("group", { name: "Export format" });
    expect(within(formats).getByRole("button", { name: "KMZ" })).toHaveAttribute("aria-pressed", "true");
    await user.click(within(formats).getByRole("button", { name: "KML" }));
    expect(within(formats).getByRole("button", { name: "KML" })).toHaveAttribute("aria-pressed", "true");
    expect(within(formats).getByRole("button", { name: "KMZ" })).toHaveAttribute("aria-pressed", "false");
    // The button says what it is about to write, so the choice is readable
    // without opening anything.
    await user.click(screen.getByRole("button", { name: /Generate & Download KML/ }));

    await waitFor(() => expect(generateKmz).toHaveBeenCalled());
    // The last call — this suite's mock keeps the earlier tests' calls too.
    expect(vi.mocked(generateKmz).mock.calls.at(-1)?.[0].format).toBe("kml");
    // And what it reports having written is named for what it is, not for what
    // the app used to write.
    await screen.findByText(/Saved as .*\.kml/);
  });
});

/**
 * Places, as Google Earth arranges them: a file you upload lands in Temporary
 * Places to be looked at, and becomes your own work only when you drag it onto
 * My Places — which is also what saves it against your login.
 *
 * The distinction is the whole point. Uploading used to replace the map and ask
 * "Replace what's on the map?" first; now it takes nothing away, so opening a
 * second file is a second row rather than a decision about the first.
 */
describe("places", () => {
  const savedDoc = (over: Partial<MyPlacesDocument> = {}): MyPlacesDocument => ({
    pins: [],
    polygons: [],
    paths: [],
    cameras: [],
    icons: [],
    routes: [],
    files: [],
    folders: [],
    region: "",
    ...over,
  });

  it("draws an uploaded file at once — Temporary Places is not a waiting room", async () => {
    await renderApp();
    await openStudyFile();

    expect(pinNames()).toEqual(["TMC-001", "TMC-002"]);
    // And the sidebar says what the file still needs if it is to be kept.
    await screen.findByText(/Drag it onto My Places to keep it/);
  });

  it("lists the opened file under Temporary Places, counted", async () => {
    await renderApp();
    await openStudyFile();
    openPlacesPanel();

    expect(screen.getByRole("checkbox", { name: "study.kmz (2)" })).toBeInTheDocument();
  });

  /**
   * The rows under a file: one per pin, reading the name its card reads, and
   * wired to the map the way a click on the marker is — the pin is picked, the
   * drawer opens on its card, and the row lights up.
   */
  it("lists each of the file's pins as a row of its own, named as its card is", async () => {
    await renderApp();
    await openStudyFile();
    openPlacesPanel();

    // Shut to start — a file of a few hundred pins is a row saying so, not a
    // wall — and opened from its triangle.
    expect(screen.queryByRole("button", { name: "TMC-001" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Expand TMC" }));
    expect(screen.getByRole("button", { name: "TMC-001" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "TMC-002" })).toBeInTheDocument();
    expect(placesBox("TMC-002")).toBeChecked();
  });

  it("picks a pin from its row — the drawer opens on its card and the row lights up", async () => {
    await renderApp();
    await openStudyFile();
    openPlacesPanel();
    fireEvent.click(screen.getByRole("button", { name: "Expand TMC" }));
    // The drawer is open after an upload; shut it so the click has to open it.
    // By id rather than by role: a shut drawer is aria-hidden, and hidden is
    // exactly what the role query leaves out.
    const drawer = () => document.getElementById("location-details")!;
    fireEvent.click(within(pinDrawer()).getByRole("button", { name: "Close pin list" }));
    expect(drawer()).toHaveAttribute("aria-hidden", "true");

    fireEvent.click(screen.getByRole("button", { name: "TMC-002" }));

    expect(drawer()).toHaveAttribute("aria-hidden", "false");
    expect(screen.getByRole("button", { name: "TMC-002" })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("button", { name: "TMC-001" })).not.toHaveAttribute("aria-current");
    // And its card is the one flashed — the same path a marker click takes.
    expect(drawer().querySelector(".pin-card.flash .pin-name")?.textContent).toBe("TMC-002");
  });

  it("hides one pin from its row without touching the pin beside it", async () => {
    await renderApp();
    await openStudyFile();
    openPlacesPanel();
    fireEvent.click(screen.getByRole("button", { name: "Expand TMC" }));

    fireEvent.click(placesBox("TMC-001"));

    expect(placesBox("TMC-001")).not.toBeChecked();
    expect(placesBox("TMC-002")).toBeChecked();
    // The group above says so, and so does the panel's header.
    expect(placesBox("TMC")).toBePartiallyChecked();
    expect(screen.getByRole("button", { name: "Places 1 hidden" })).toBeInTheDocument();
    // Hiding is a way of looking, never of editing: the card is still there.
    expect(pinNames()).toEqual(["TMC-001", "TMC-002"]);
  });

  /**
   * Deleting from the panel — every row but the two headings, from its menu
   * or with Delete over a picked row. An item goes the way its card's remove
   * button takes it; a folder asks first and then takes everything in it; a
   * file is closed, in the ×'s own words. Every one is a single undo step
   * that puts the row back where it was.
   */
  /**
   * The panel is the file: what the export is handed is the tree the panel
   * shows — every item saying which folder or file it is filed in, whether
   * its row is ticked, and the folders themselves — and what an upload said
   * about its own rows is what the panel opens with.
   */
  describe("the tree the file will have", () => {
    const exportRequest = () => vi.mocked(generateKmz).mock.calls.at(-1)![0];
    const generate = async () => {
      const user = userEvent.setup();
      vi.mocked(generateKmz).mockResolvedValue(new Blob(["kmz"]));
      URL.createObjectURL = vi.fn(() => "blob:export");
      URL.revokeObjectURL = vi.fn();
      openProjectSetup();
      await user.selectOptions(screen.getByLabelText("Region"), "ne");
      await user.click(screen.getByRole("button", { name: /Generate & Download/ }));
      await waitFor(() => expect(generateKmz).toHaveBeenCalled());
    };

    it("sends the export the folders and files of the scope, and where each item is filed", async () => {
      await renderApp();
      await openStudyFile();
      openPlacesPanel();
      await keepInMyPlaces("study.kmz");
      // A folder of the analyst's own beside the file, holding one of the
      // file's pins.
      fireEvent.click(screen.getByRole("button", { name: "My Places" }));
      fireEvent.click(screen.getByRole("button", { name: "New folder" }));
      const field = screen.getByRole("textbox", { name: "Rename Untitled Folder" });
      fireEvent.change(field, { target: { value: "Site A" } });
      fireEvent.keyDown(field, { key: "Enter" });
      fireEvent.click(screen.getByRole("button", { name: "Expand TMC" }));
      const data = dragData();
      const from = screen.getByRole("button", { name: "TMC-002" }).closest(".layer-row") as HTMLElement;
      fireEvent.dragStart(from, { dataTransfer: data });
      fireEvent.dragOver(placesRow("Site A"), { dataTransfer: data });
      fireEvent.drop(placesRow("Site A"), { dataTransfer: data });
      fireEvent.dragEnd(from, { dataTransfer: data });

      await generate();

      const sent = exportRequest();
      // The scope is My Places, so its file and folder are the nodes, in the
      // order the panel lists them, each filed in the document itself.
      expect(sent.nodes.map((node) => [node.name, node.parent])).toEqual([
        ["study.kmz", ""],
        ["Site A", ""],
      ]);
      const [fileNode, folderNode] = sent.nodes;
      expect(sent.pins.map((pin) => [pin.nameOverride, pin.container])).toEqual([
        ["TMC-001", fileNode.key],
        ["TMC-002", folderNode.key],
      ]);
      expect(sent.pins.every((pin) => pin.visible)).toBe(true);
    });

    it("tells the export which of a file's folders a folder was made inside", async () => {
      await renderApp();
      await openStudyFile();
      openPlacesPanel();
      fireEvent.contextMenu(placesRow("TMC"), { clientX: 30, clientY: 30 });
      fireEvent.click(screen.getByRole("menuitem", { name: "New folder" }));
      const field = screen.getByRole("textbox", { name: "Rename Untitled Folder" });
      fireEvent.change(field, { target: { value: "Inside TMC" } });
      fireEvent.keyDown(field, { key: "Enter" });

      // Temporary Places is the scope with content, so it is what is written.
      await generate();

      const sent = exportRequest();
      const [fileNode, folderNode] = sent.nodes;
      expect(fileNode).toEqual({ key: fileNode.key, name: "study.kmz", parent: "" });
      expect(folderNode).toEqual({
        key: folderNode.key,
        name: "Inside TMC",
        parent: fileNode.key,
        within: { role: "type", path: ["TMC"] },
      });
    });

    it("writes an unticked row as unticked — still in the file, just not showing", async () => {
      await renderApp();
      await openStudyFile();
      openPlacesPanel();
      fireEvent.click(screen.getByRole("button", { name: "Expand TMC" }));
      fireEvent.click(placesBox("TMC-002"));
      expect(placesBox("TMC-002")).not.toBeChecked();

      // Temporary Places is the scope with content, so it is what is written.
      await generate();

      const sent = exportRequest();
      expect(sent.pins.map((pin) => [pin.nameOverride, pin.visible])).toEqual([
        ["TMC-001", true],
        ["TMC-002", false],
      ]);
    });

    it("opens an upload's unticked rows unticked, as Google Earth would", async () => {
      await renderApp();
      vi.mocked(parseFile).mockResolvedValue({
        pins: [serverPin("First Street"), { ...serverPin("Second Street"), visible: false }],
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
      openPlacesPanel();
      fireEvent.click(screen.getByRole("button", { name: "Expand TMC" }));

      expect(placesBox("TMC-001")).toBeChecked();
      expect(placesBox("TMC-002")).not.toBeChecked();
      expect(placesBox("TMC")).toBePartiallyChecked();
    });

    it("saves one row as a file of its own from its menu, named after the row", async () => {
      const user = userEvent.setup();
      vi.mocked(generateKmz).mockResolvedValue(new Blob(["kmz"]));
      URL.createObjectURL = vi.fn(() => "blob:export");
      URL.revokeObjectURL = vi.fn();
      await renderApp();
      await openStudyFile();
      openPlacesPanel();
      await user.selectOptions(screen.getByLabelText("Region"), "ne");
      fireEvent.click(screen.getByRole("button", { name: "Expand TMC" }));

      fireEvent.contextMenu(screen.getByRole("button", { name: "TMC-002" }), { clientX: 30, clientY: 30 });
      await user.click(screen.getByRole("menuitem", { name: "Save place as…" }));

      await waitFor(() => expect(generateKmz).toHaveBeenCalled());
      const sent = exportRequest();
      // The one pin, at the top of a document of its own.
      expect(sent.pins.map((pin) => [pin.nameOverride, pin.container])).toEqual([["TMC-002", ""]]);
      expect(sent.nodes).toEqual([]);
      expect(sent.fileName).toBe("TMC-002");
      await screen.findByText(/Saved as TMC-002\.kmz/);
    });

    it("saves a file's row with its whole tree, and says what it wrote", async () => {
      const user = userEvent.setup();
      vi.mocked(generateKmz).mockResolvedValue(new Blob(["kmz"]));
      URL.createObjectURL = vi.fn(() => "blob:export");
      URL.revokeObjectURL = vi.fn();
      await renderApp();
      await openStudyFile();
      openPlacesPanel();
      await user.selectOptions(screen.getByLabelText("Region"), "ne");

      fireEvent.contextMenu(placesRow("study.kmz"), { clientX: 30, clientY: 30 });
      await user.click(screen.getByRole("menuitem", { name: "Save place as…" }));

      await waitFor(() => expect(generateKmz).toHaveBeenCalled());
      const sent = exportRequest();
      // The file is the document, so its pins sit at the top of it.
      expect(sent.pins.map((pin) => pin.container)).toEqual(["", ""]);
      // Named after the row, and the row is a .kmz — so the extension the
      // export puts on is the only one it ends up with (DEV-354).
      expect(sent.fileName).toBe("study");
      await screen.findByText(/Saved as study\.kmz — 2 TMC, 0 ATR/);
    });

    it("asks for a region before a row can be saved on its own", async () => {
      const user = userEvent.setup();
      vi.mocked(generateKmz).mockClear();
      await renderApp();
      await openStudyFile();
      openPlacesPanel();

      fireEvent.contextMenu(placesRow("study.kmz"), { clientX: 30, clientY: 30 });
      await user.click(screen.getByRole("menuitem", { name: "Save place as…" }));

      await screen.findByText(/Pick a region in the export step first/);
      expect(generateKmz).not.toHaveBeenCalled();
    });
  });

  describe("deleting from the panel", () => {
    const dialog = () => screen.getByRole("alertdialog");
    const menuItem = (name: string) => screen.getByRole("menuitem", { name });

    it("deletes a pin from the × on its row, the way its card does", async () => {
      await renderApp();
      await openStudyFile();
      openPlacesPanel();
      fireEvent.click(screen.getByRole("button", { name: "Expand TMC" }));

      fireEvent.click(screen.getByRole("button", { name: "Delete TMC-002" }));

      expect(pinNames()).toEqual(["TMC-001"]);
      expect(undoButton()).toHaveAccessibleName("Undo deleting TMC-002");
    });

    it("asks before deleting a folder from its ×", async () => {
      await renderApp();
      await openStudyFile();
      openPlacesPanel();

      fireEvent.click(screen.getByRole("button", { name: "Delete TMC (2)" }));

      expect(dialog()).toHaveAccessibleName("Delete 2 pins?");
      fireEvent.click(within(dialog()).getByRole("button", { name: "Delete" }));
      expect(pinNames()).toEqual([]);
    });

    it("deletes a pin from its row's menu, the way its card does", async () => {
      await renderApp();
      await openStudyFile();
      openPlacesPanel();
      fireEvent.click(screen.getByRole("button", { name: "Expand TMC" }));

      fireEvent.contextMenu(screen.getByRole("button", { name: "TMC-001" }), { clientX: 30, clientY: 30 });
      fireEvent.click(menuItem("Delete"));

      // The run closes up behind it, exactly as the card's remove does.
      expect(pinNames()).toEqual(["TMC-001"]);
      expect(undoButton()).toHaveAccessibleName("Undo deleting TMC-001");
      await userEvent.setup().click(undoButton());
      await waitFor(() => expect(pinNames()).toEqual(["TMC-001", "TMC-002"]));
    });

    it("asks before deleting a folder, naming what goes, and takes it all in one step", async () => {
      await renderApp();
      await openStudyFile();
      openPlacesPanel();

      fireEvent.contextMenu(placesRow("TMC"), { clientX: 30, clientY: 30 });
      fireEvent.click(menuItem("Delete"));

      expect(dialog()).toHaveAccessibleName("Delete 2 pins?");
      expect(dialog().textContent).toContain("Delete “TMC” and the 2 pins under “study.kmz”?");
      expect(dialog().textContent).toContain("Undo will bring them back.");
      fireEvent.click(within(dialog()).getByRole("button", { name: "Delete" }));

      expect(pinNames()).toEqual([]);
      // The file stays, as an empty folder; the pins are what went.
      expect(placesBox("study.kmz")).toHaveAccessibleName("study.kmz (0)");
      expect(screen.queryByRole("checkbox", { name: /^TMC \(/ })).toBeNull();

      // One step back puts the folder back where it was, with everything in it.
      expect(undoButton()).toHaveAccessibleName("Undo deleting 2 pins from study.kmz");
      await userEvent.setup().click(undoButton());
      await waitFor(() => expect(pinNames()).toEqual(["TMC-001", "TMC-002"]));
      const temporary = placesBox("Temporary Places").closest(".layer-item") as HTMLElement;
      expect(within(temporary).getByRole("checkbox", { name: "TMC (2)" })).toBeInTheDocument();
    });

    it("deletes a picked folder with the Delete key", async () => {
      await renderApp();
      await openStudyFile();
      openPlacesPanel();

      fireEvent.click(screen.getByRole("button", { name: "TMC (2)" }));
      expect(screen.getByRole("button", { name: "TMC (2)" })).toHaveAttribute("aria-current", "true");
      fireEvent.keyDown(window, { key: "Delete" });

      expect(dialog()).toHaveAccessibleName("Delete 2 pins?");
      fireEvent.click(within(dialog()).getByRole("button", { name: "Delete" }));
      expect(pinNames()).toEqual([]);
      // Nothing is picked once the picked row has gone.
      expect(screen.queryByRole("button", { current: true })).toBeNull();
    });

    it("leaves a picked folder alone while a name is being typed", async () => {
      await renderApp();
      await openStudyFile();
      openPlacesPanel();
      fireEvent.click(screen.getByRole("button", { name: "TMC (2)" }));

      fireEvent.click(within(pinDrawer()).getByRole("button", { name: "Show details for TMC-001" }));
      const nameBox = within(pinDrawer()).getByLabelText("Name for First Street");
      fireEvent.keyDown(nameBox, { key: "Backspace" });

      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(pinNames()).toEqual(["TMC-001", "TMC-002"]);
    });

    it("offers Close on a file's row, and undo puts the row back with its contents", async () => {
      await renderApp();
      await openStudyFile();
      openPlacesPanel();

      fireEvent.contextMenu(placesRow("study.kmz"), { clientX: 30, clientY: 30 });
      expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
      fireEvent.click(menuItem("Close"));

      expect(dialog()).toHaveAccessibleName("Close this file?");
      fireEvent.click(within(dialog()).getByRole("button", { name: "Close file" }));
      expect(screen.queryByRole("checkbox", { name: /^study\.kmz/ })).toBeNull();
      expect(pinNames()).toEqual([]);

      // The row and its pins come back together, under the heading they left —
      // not as loose work under My Places.
      expect(undoButton()).toHaveAccessibleName("Undo closing study.kmz");
      await userEvent.setup().click(undoButton());
      await waitFor(() => expect(pinNames()).toEqual(["TMC-001", "TMC-002"]));
      const temporary = placesBox("Temporary Places").closest(".layer-item") as HTMLElement;
      expect(within(temporary).getByRole("checkbox", { name: "study.kmz (2)" })).toBeInTheDocument();
      const mine = placesBox("My Places").closest(".layer-item") as HTMLElement;
      expect(within(mine).queryByRole("checkbox", { name: /^TMC \(/ })).toBeNull();
    });

    it("gives the two headings nothing to close or delete, and no ×", async () => {
      await renderApp();
      await openStudyFile();
      openPlacesPanel();
      for (const heading of ["My Places", "Temporary Places"]) {
        fireEvent.contextMenu(placesRow(heading), { clientX: 30, clientY: 30 });
        expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
        expect(screen.queryByRole("menuitem", { name: "Close" })).toBeNull();
        fireEvent.keyDown(window, { key: "Escape" });
        await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
        // Delete over a picked heading is a key with nothing to do.
        fireEvent.click(screen.getByRole("button", { name: heading }));
        fireEvent.keyDown(window, { key: "Delete" });
        expect(screen.queryByRole("alertdialog")).toBeNull();
      }
      expect(screen.queryByRole("button", { name: /^(Delete|Close) (My|Temporary) Places/ })).toBeNull();
      expect(pinNames()).toEqual(["TMC-001", "TMC-002"]);
    });
  });

  /**
   * Renaming from the panel — Google Earth's gesture, over every row but the
   * two headings. The field and its keys are the panel's, tested with it; what
   * these drive is what a name typed there does to the rest of the app: a
   * pin's card, marker and export all reading the one name, a folder's or a
   * file's new name landing where that folder or file is saved, and every
   * rename being one step back.
   */
  describe("renaming from the panel", () => {
    /** Open a row's menu, pick Rename, and type the name over the old one. */
    function renameRow(target: HTMLElement, was: string, to: string): void {
      fireEvent.contextMenu(target, { clientX: 30, clientY: 30 });
      fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
      const field = screen.getByRole("textbox", { name: `Rename ${was}` });
      fireEvent.change(field, { target: { value: to } });
      fireEvent.keyDown(field, { key: "Enter" });
    }

    it("renames a pin from its row — the card, the row and the undo control all say so", async () => {
      await renderApp();
      await openStudyFile();
      openPlacesPanel();
      fireEvent.click(screen.getByRole("button", { name: "Expand TMC" }));

      renameRow(screen.getByRole("button", { name: "TMC-001" }), "TMC-001", "Creek Rd");

      // The same pin everywhere: its card in Location details, the row that
      // named it, and the name field the card would have renamed it from.
      expect(pinNames()).toEqual(["Creek Rd", "TMC-002"]);
      expect(screen.getByRole("button", { name: "Creek Rd" })).toBeInTheDocument();
      fireEvent.click(within(pinDrawer()).getByRole("button", { name: "Show details for Creek Rd" }));
      expect(within(pinDrawer()).getByLabelText("Name for First Street")).toHaveValue("Creek Rd");

      // One step, named for what it did.
      expect(undoButton()).toHaveAccessibleName("Undo renaming TMC-001");
      await userEvent.setup().click(undoButton());
      await waitFor(() => expect(pinNames()).toEqual(["TMC-001", "TMC-002"]));
      expect(screen.getByRole("button", { name: "TMC-001" })).toBeInTheDocument();
    });

    it("renames a pin from a double-click on its row", async () => {
      const user = userEvent.setup();
      await renderApp();
      await openStudyFile();
      openPlacesPanel();
      fireEvent.click(screen.getByRole("button", { name: "Expand TMC" }));

      await user.dblClick(screen.getByRole("button", { name: "TMC-002" }));
      await user.keyboard("Creek Rd{Enter}");

      expect(pinNames()).toEqual(["TMC-001", "Creek Rd"]);
      expect(screen.getByRole("button", { name: "Creek Rd" })).toBeInTheDocument();
      expect(undoButton()).toHaveAccessibleName("Undo renaming TMC-002");
    });

    it("goes to a row from its menu — the gesture the double-click used to carry", async () => {
      await renderApp();
      await openStudyFile();
      openPlacesPanel();
      fireEvent.click(screen.getByRole("button", { name: "Expand TMC" }));

      fireEvent.contextMenu(screen.getByRole("button", { name: "TMC-002" }), { clientX: 30, clientY: 30 });
      fireEvent.click(screen.getByRole("menuitem", { name: "Go to" }));

      // No map in these tests to fly, so what can be seen is that nothing was
      // renamed and the row stays picked — the go-to took the pick, not a name.
      expect(screen.queryByRole("textbox", { name: /^Rename / })).toBeNull();
      expect(pinNames()).toEqual(["TMC-001", "TMC-002"]);
      expect(screen.getByRole("button", { name: "TMC-002" })).toHaveAttribute("aria-current", "true");
    });

    it("exports a pin under the name its row was given", async () => {
      const user = userEvent.setup();
      vi.mocked(generateKmz).mockResolvedValue(new Blob(["kmz"]));
      URL.createObjectURL = vi.fn(() => "blob:export");
      URL.revokeObjectURL = vi.fn();
      await renderApp();
      await openStudyFile();
      openPlacesPanel();
      fireEvent.click(screen.getByRole("button", { name: "Expand TMC" }));
      renameRow(screen.getByRole("button", { name: "TMC-002" }), "TMC-002", "Creek Rd");

      openProjectSetup();
      await user.selectOptions(screen.getByLabelText("Region"), "ne");
      await user.click(screen.getByRole("button", { name: /Generate & Download/ }));

      await waitFor(() => expect(generateKmz).toHaveBeenCalled());
      const sent = vi.mocked(generateKmz).mock.calls.at(-1)![0];
      expect(sent.pins.map((pin) => pin.nameOverride)).toEqual(["TMC-001", "Creek Rd"]);
    });

    it("keeps the client's Custom ID on a pin renamed from its row, as the card would", async () => {
      await renderApp();
      vi.mocked(parseCsvFile).mockResolvedValue({
        rows: [
          {
            street: "Creek Rd",
            city: "",
            state: "",
            address: "Creek Rd",
            customId: "821007",
            lat: 41.79,
            lon: -73.93,
          },
        ],
      });
      const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
      fireEvent.change(input, {
        target: { files: [new File(["Location,Coordinates"], "prepped.csv", { type: "text/csv" })] },
      });
      await loadEveryLocation();
      await screen.findAllByText(/1 location added/);
      expect(pinNames()).toEqual(["TMC-001 821007"]);
      openPlacesPanel();
      fireEvent.click(screen.getByRole("button", { name: "Expand TMC" }));

      renameRow(
        screen.getByRole("button", { name: "TMC-001 821007" }),
        "TMC-001 821007",
        "Creek Rd count",
      );

      // The id is the client's reference for the junction, so a rename cannot
      // lose it — the row, like the card, settles on the name the pin exports as.
      expect(pinNames()).toEqual(["Creek Rd count 821007"]);
      expect(screen.getByRole("button", { name: "Creek Rd count 821007" })).toBeInTheDocument();
    });

    it("shows a name typed on the card in the row at once — one name, never two", async () => {
      await renderApp();
      await openStudyFile();
      openPlacesPanel();
      fireEvent.click(screen.getByRole("button", { name: "Expand TMC" }));
      fireEvent.click(within(pinDrawer()).getByRole("button", { name: "Show details for TMC-001" }));

      const nameBox = within(pinDrawer()).getByLabelText("Name for First Street");
      fireEvent.change(nameBox, { target: { value: "Creek Rd" } });

      // Before the field is even left: the row follows the keystrokes.
      expect(screen.getByRole("button", { name: "Creek Rd" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "TMC-001" })).toBeNull();
    });

    it("renames a camera from its row, the way its card does", async () => {
      await renderApp();
      vi.mocked(parseFile).mockResolvedValue({
        pins: [serverPin("First Street")],
        polygons: [],
        paths: [],
        cameras: [{ name: "CAM-001", lat: 40.6, lon: -73.9, sourceFolder: [] }],
        icons: [],
        fileName: "study.kmz",
        skipped: 0,
      });
      const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
      fireEvent.change(input, {
        target: { files: [new File(["<kml/>"], "study.kmz", { type: "application/vnd.google-earth.kmz" })] },
      });
      await screen.findAllByText(/Opened study\.kmz/);
      openPlacesPanel();
      // CAM-001 carries pin 001's number, so the panel files it under that
      // pin, as the file will: the row is one level under TMC-001.
      fireEvent.click(screen.getByRole("button", { name: "Expand TMC" }));
      fireEvent.click(screen.getByRole("button", { name: "Expand TMC-001" }));

      renameRow(screen.getByRole("button", { name: "CAM-001" }), "CAM-001", "Pole cam");

      expect(within(pinDrawer()).getByLabelText("Label for Pole cam")).toHaveValue("Pole cam");
      // Named for no pin now, the camera is re-filed as the file would file
      // it — in the trailing Cameras folder — the moment the name lands.
      expect(screen.queryByRole("button", { name: "Pole cam" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Expand Cameras" }));
      expect(screen.getByRole("button", { name: "Pole cam" })).toBeInTheDocument();
      expect(undoButton()).toHaveAccessibleName("Undo renaming CAM-001");
    });

    it("renames a path from its row — it has no card to be renamed on", async () => {
      await renderApp();
      vi.mocked(parseFile).mockResolvedValue({
        pins: [],
        polygons: [],
        paths: [
          {
            name: "Untitled Path",
            points: [
              { lat: 40.6, lon: -73.9 },
              { lat: 40.61, lon: -73.91 },
            ],
            color: "ylw",
            sourceFolder: [],
          },
        ],
        cameras: [],
        icons: [],
        fileName: "lines.kmz",
        skipped: 0,
      });
      const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
      fireEvent.change(input, {
        target: { files: [new File(["<kml/>"], "lines.kmz", { type: "application/vnd.google-earth.kmz" })] },
      });
      await screen.findAllByText(/Opened lines\.kmz/);
      openPlacesPanel();
      // No camera to be drawn beside, so the path is in the trailing Paths folder.
      fireEvent.click(screen.getByRole("button", { name: "Expand Paths" }));

      renameRow(screen.getByRole("button", { name: "Untitled Path" }), "Untitled Path", "Fence line");

      expect(screen.getByRole("button", { name: "Fence line" })).toBeInTheDocument();
      expect(undoButton()).toHaveAccessibleName("Undo renaming Untitled Path");
    });

    it("renames a route from its row, and the counters named after it follow", async () => {
      const line = [
        { lat: 40, lon: -74 },
        { lat: 40.1, lon: -74 },
        { lat: 40.2, lon: -74 },
      ];
      vi.mocked(fetchMyPlaces).mockResolvedValueOnce({
        saved: true,
        document: savedDoc({
          pins: [
            {
              ...serverPin("Route 001"),
              id: "atr-1",
              type: "ATR",
              seq: 1,
              lat: line[1].lat,
              lon: line[1].lon,
            } as Pin,
          ],
          routes: [
            {
              id: "r-1",
              name: "Route 001",
              beginning: { at: line[0], label: "First St", address: "First St, Poughkeepsie, NY" },
              ending: { at: line[2], label: "Second St", address: "Second St, Poughkeepsie, NY" },
              points: line,
              stops: [{ pinId: "atr-1", moved: false }],
            },
          ],
        }),
      });
      await renderApp();
      // The route's counter is a row inside the route's card rather than a
      // card of its own, so it is the card that says the restore has landed.
      await waitFor(() => expect(within(pinDrawer()).getByText("Route 001")).toBeInTheDocument());
      openPlacesPanel();
      fireEvent.click(screen.getByRole("button", { name: "Expand Route" }));

      renameRow(screen.getByRole("button", { name: "Route 001" }), "Route 001", "Creek Rd run");

      // The route's card, and the row: one name.
      expect(within(pinDrawer()).getByText("Creek Rd run")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Creek Rd run" })).toBeInTheDocument();
      // The ATR pin it placed was named after it, and still is — an ordinary
      // pin in the ATR folder, while the route itself is only listed.
      fireEvent.click(screen.getByRole("button", { name: "Expand ATR" }));
      expect(screen.getByRole("button", { name: "ATR-001" })).toHaveAttribute("title", "Source: Creek Rd run");
      expect(undoButton()).toHaveAccessibleName("Undo renaming Route 001");
    });

    it("offers no rename on a folder of the arrangement — the file names it, and the row says what it is", async () => {
      await renderApp();
      await openStudyFile();
      openPlacesPanel();

      // The uploaded pins are unclassified, so they sit at the top of their
      // file the way the export writes them; a TMC folder appears once one
      // is classified. Either way the folder's name is the file's to give.
      expect(placesBox("study.kmz")).toHaveAccessibleName("study.kmz (2)");
      fireEvent.contextMenu(placesRow("study.kmz"), { clientX: 30, clientY: 30 });
      expect(screen.getByRole("menuitem", { name: "Rename" })).toBeInTheDocument();
      fireEvent.keyDown(window, { key: "Escape" });
    });

    it("renames a file — its row and the export scope follow, and its contents are untouched", async () => {
      await renderApp();
      await openStudyFile();
      openPlacesPanel();

      renameRow(placesRow("study.kmz"), "study.kmz", "site.kmz");

      expect(placesBox("site.kmz")).toHaveAccessibleName("site.kmz (2)");
      expect(screen.queryByRole("checkbox", { name: /^study\.kmz/ })).toBeNull();
      expect(pinNames()).toEqual(["TMC-001", "TMC-002"]);
      const scopes = Array.from(screen.getByLabelText<HTMLSelectElement>("What to export").options).map(
        (option) => option.textContent,
      );
      expect(scopes).toContain("site.kmz — 2 pins");
      expect(loadTemporary().files[0].name).toBe("site.kmz");

      expect(undoButton()).toHaveAccessibleName("Undo renaming study.kmz");
      await userEvent.setup().click(undoButton());
      await waitFor(() => expect(placesBox("study.kmz")).toBeInTheDocument());
    });

    it("leaves a picked row alone while its name is being typed", async () => {
      await renderApp();
      await openStudyFile();
      openPlacesPanel();
      fireEvent.click(screen.getByRole("button", { name: "Expand TMC" }));

      fireEvent.contextMenu(screen.getByRole("button", { name: "TMC-001" }), { clientX: 30, clientY: 30 });
      fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
      const field = screen.getByRole("textbox", { name: "Rename TMC-001" });
      // Delete belongs to the field while it has the focus, not to the row
      // behind it; Esc puts the old name back and leaves the row picked.
      fireEvent.keyDown(field, { key: "Delete" });
      fireEvent.keyDown(field, { key: "Escape" });

      expect(pinNames()).toEqual(["TMC-001", "TMC-002"]);
      expect(screen.getByRole("button", { name: "TMC-001" })).toHaveAttribute("aria-current", "true");
    });
  });

  /**
   * Folders of the analyst's own — Earth's Add ▸ Folder, from the header's
   * button, the empty space's menu or a row's. A new one is "Untitled Folder"
   * with its name open for typing, made inside the picked folder, file or
   * heading (else at the top of Temporary Places), picked, and one step back for
   * undo, name and all. It persists with its heading like a file does.
   */
  describe("folders", () => {
    const newFolderButton = () => screen.getByRole("button", { name: "New folder" });
    const nameField = () =>
      screen.getByRole("textbox", { name: "Rename Untitled Folder" }) as HTMLInputElement;
    /** Type a name into the field a new folder opens with, and press Enter. */
    const nameIt = (name: string) => {
      fireEvent.change(nameField(), { target: { value: name } });
      fireEvent.keyDown(nameField(), { key: "Enter" });
    };
    const branchOf = (label: string) => placesBox(label).closest(".layer-item") as HTMLElement;
    const depthOf = (label: string) => placesRow(label).style.getPropertyValue("--layer-depth");

    it("makes a folder from the header's button — Untitled Folder, name open for typing, one step back", async () => {
      await renderApp();
      openPlacesPanel();

      fireEvent.click(newFolderButton());

      // Under Temporary Places, since nothing was picked; picked itself, and
      // its name selected whole for typing over.
      const temporary = branchOf("Temporary Places");
      expect(within(temporary).getByRole("checkbox", { name: "Untitled Folder" })).toBeChecked();
      expect(nameField()).toHaveFocus();
      expect([nameField().selectionStart, nameField().selectionEnd]).toEqual([0, "Untitled Folder".length]);

      nameIt("Site A");
      expect(within(temporary).getByRole("checkbox", { name: "Site A" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Site A" })).toHaveAttribute("aria-current", "true");

      // Made and named is one thing done: one undo takes the named folder away.
      expect(undoButton()).toHaveAccessibleName("Undo adding a folder");
      await userEvent.setup().click(undoButton());
      await waitFor(() => expect(screen.queryByRole("checkbox", { name: "Site A" })).toBeNull());
      expect(screen.queryByRole("checkbox", { name: "Untitled Folder" })).toBeNull();
    });

    it("keeps the default name when Esc is pressed on the new folder's name", async () => {
      await renderApp();
      openPlacesPanel();
      fireEvent.click(newFolderButton());

      fireEvent.keyDown(nameField(), { key: "Escape" });

      expect(screen.queryByRole("textbox", { name: /^Rename / })).toBeNull();
      expect(placesBox("Untitled Folder")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Untitled Folder" })).toHaveAttribute("aria-current", "true");
      expect(undoButton()).toHaveAccessibleName("Undo adding a folder");
    });

    it("makes the next folder inside the picked one, unrolled, picked and one level further in", async () => {
      await renderApp();
      openPlacesPanel();
      fireEvent.click(newFolderButton());
      nameIt("Site A");

      // Site A is the picked row now, so the next folder goes inside it.
      fireEvent.click(newFolderButton());
      nameIt("North");

      const site = branchOf("Site A");
      expect(within(site).getByRole("checkbox", { name: "North" })).toBeInTheDocument();
      expect(depthOf("Site A")).toBe("2");
      expect(depthOf("North")).toBe("3");
      expect(screen.getByRole("button", { name: "North" })).toHaveAttribute("aria-current", "true");
      expect(screen.getByRole("button", { name: "Collapse Site A" })).toBeInTheDocument();

      // And a third inside North: as deep as it goes.
      fireEvent.click(newFolderButton());
      nameIt("Corner");
      expect(within(branchOf("North")).getByRole("checkbox", { name: "Corner" })).toBeInTheDocument();
      expect(depthOf("Corner")).toBe("4");
    });

    it("unrolls a rolled-up folder to show the folder made inside it", async () => {
      await renderApp();
      openPlacesPanel();
      fireEvent.click(newFolderButton());
      nameIt("Site A");
      fireEvent.click(newFolderButton());
      nameIt("North");
      fireEvent.click(screen.getByRole("button", { name: "Collapse Site A" }));
      expect(screen.queryByRole("checkbox", { name: "North" })).toBeNull();

      // Site A rolled up and picked: a folder made in it must not be made out of sight.
      fireEvent.click(screen.getByRole("button", { name: "Site A" }));
      fireEvent.click(newFolderButton());
      nameIt("South");

      expect(screen.getByRole("checkbox", { name: "North" })).toBeInTheDocument();
      expect(screen.getByRole("checkbox", { name: "South" })).toBeInTheDocument();
    });

    it("makes a folder inside a picked heading, and keeps My Places' on the server", async () => {
      vi.mocked(saveMyPlaces).mockClear();
      await renderApp();
      openPlacesPanel();

      fireEvent.click(screen.getByRole("button", { name: "My Places" }));
      fireEvent.click(newFolderButton());
      nameIt("Kept");

      expect(within(branchOf("My Places")).getByRole("checkbox", { name: "Kept" })).toBeInTheDocument();
      expect(within(branchOf("Temporary Places")).queryByRole("checkbox", { name: "Kept" })).toBeNull();
      await waitFor(
        () =>
          expect(vi.mocked(saveMyPlaces).mock.calls.at(-1)?.[0].folders).toEqual([
            expect.objectContaining({ name: "Kept", parentId: null }),
          ]),
        { timeout: 4000 },
      );
    });

    it("makes a folder from a row's menu, inside that row", async () => {
      await renderApp();
      openPlacesPanel();
      fireEvent.click(newFolderButton());
      nameIt("Site A");
      // Pick something else, so it is the right-click that decides.
      fireEvent.click(screen.getByRole("button", { name: "Temporary Places" }));

      fireEvent.contextMenu(placesRow("Site A"), { clientX: 30, clientY: 30 });
      fireEvent.click(screen.getByRole("menuitem", { name: "New folder" }));
      nameIt("North");

      expect(within(branchOf("Site A")).getByRole("checkbox", { name: "North" })).toBeInTheDocument();
    });

    it("makes a folder from the panel's empty space, and from a heading's menu", async () => {
      await renderApp();
      openPlacesPanel();

      fireEvent.contextMenu(document.querySelector(".layers-tree-shell")!, { clientX: 30, clientY: 300 });
      fireEvent.click(screen.getByRole("menuitem", { name: "New folder" }));
      nameIt("Loose");
      expect(within(branchOf("Temporary Places")).getByRole("checkbox", { name: "Loose" })).toBeInTheDocument();

      fireEvent.contextMenu(placesRow("My Places"), { clientX: 30, clientY: 30 });
      fireEvent.click(screen.getByRole("menuitem", { name: "New folder" }));
      nameIt("Kept");
      expect(within(branchOf("My Places")).getByRole("checkbox", { name: "Kept" })).toBeInTheDocument();
    });

    it("puts a folder made with a pin picked beside that pin — in the pin's TMC folder", async () => {
      await renderApp();
      await openStudyFile();
      openPlacesPanel();
      fireEvent.click(screen.getByRole("button", { name: "Expand TMC" }));
      fireEvent.click(screen.getByRole("button", { name: "TMC-001" }));

      fireEvent.click(newFolderButton());
      nameIt("Beside");

      // In the folder the pin is in, the way Earth puts it in the
      // placemark's folder — not loose at the top of the heading.
      expect(within(branchOf("TMC")).getByRole("checkbox", { name: "Beside" })).toBeInTheDocument();
      expect(depthOf("Beside")).toBe("4");
      // The map's pick was let go of: the folder is the one picked thing.
      expect(screen.getByRole("button", { name: "TMC-001" })).not.toHaveAttribute("aria-current");
    });

    it("makes a folder from the menu of a file's TMC inside that TMC, unrolled — and Delete on TMC takes it too", async () => {
      await renderApp();
      await openStudyFile();
      openPlacesPanel();
      // TMC starts rolled up; the folder made in it must not be made out of sight.
      expect(screen.getByRole("button", { name: "Expand TMC" })).toBeInTheDocument();

      fireEvent.contextMenu(placesRow("TMC"), { clientX: 30, clientY: 30 });
      fireEvent.click(screen.getByRole("menuitem", { name: "New folder" }));
      nameIt("Inside TMC");

      expect(within(branchOf("TMC")).getByRole("checkbox", { name: "Inside TMC" })).toBeInTheDocument();
      expect(depthOf("TMC")).toBe("3");
      expect(depthOf("Inside TMC")).toBe("4");
      const study = loadTemporary().files[0];
      expect(loadTemporary().folders).toEqual([
        expect.objectContaining({ name: "Inside TMC", parentId: study.id, within: { role: "type", path: ["TMC"] } }),
      ]);

      // Fresh session in this browser: still inside TMC.
      cleanup();
      await renderApp();
      openPlacesPanel();
      const expand = screen.queryByRole("button", { name: "Expand TMC" });
      if (expand) fireEvent.click(expand);
      expect(within(branchOf("TMC")).getByRole("checkbox", { name: "Inside TMC" })).toBeInTheDocument();

      // Deleting TMC deletes what is under it, the folder included.
      fireEvent.contextMenu(placesRow("TMC"), { clientX: 30, clientY: 30 });
      fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
      const dialog = screen.getByRole("alertdialog");
      expect(dialog.textContent).toContain("2 pins, 1 folder");
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
      expect(screen.queryByRole("checkbox", { name: "Inside TMC" })).toBeNull();
      expect(loadTemporary().folders).toEqual([]);
    });

    it("makes a folder from a file's menu inside that file, not under the heading below it — and closing the file takes it", async () => {
      await renderApp();
      await openStudyFile();
      // A second file under the first, as in Temporary Places with several
      // files open: the folder must land in the one that was right-clicked.
      vi.mocked(parseFile).mockResolvedValue({
        pins: [serverPin("Third Street")],
        polygons: [],
        paths: [],
        cameras: [],
        icons: [],
        fileName: "other.kmz",
        skipped: 0,
      });
      fireEvent.change(document.querySelector<HTMLInputElement>('input[type="file"]')!, {
        target: { files: [new File(["<kml/>"], "other.kmz")] },
      });
      await screen.findAllByText(/Opened other\.kmz/);
      openPlacesPanel();

      fireEvent.contextMenu(placesRow("study.kmz"), { clientX: 30, clientY: 30 });
      fireEvent.click(screen.getByRole("menuitem", { name: "New folder" }));
      nameIt("Inside");

      expect(within(branchOf("study.kmz")).getByRole("checkbox", { name: "Inside" })).toBeInTheDocument();
      expect(within(branchOf("other.kmz")).queryByRole("checkbox", { name: "Inside" })).toBeNull();
      expect(depthOf("study.kmz")).toBe("2");
      expect(depthOf("Inside")).toBe("3");
      const study = loadTemporary().files.find((entry) => entry.name === "study.kmz")!;
      expect(loadTemporary().folders).toEqual([expect.objectContaining({ name: "Inside", parentId: study.id })]);

      // Closing the file closes what was made inside it, and says so first.
      fireEvent.contextMenu(placesRow("study.kmz"), { clientX: 30, clientY: 30 });
      fireEvent.click(screen.getByRole("menuitem", { name: "Close" }));
      const dialog = screen.getByRole("alertdialog");
      expect(dialog.textContent).toContain("Its 2 pins and 1 folder come off the map");
      fireEvent.click(within(dialog).getByRole("button", { name: "Close file" }));
      expect(screen.queryByRole("checkbox", { name: "Inside" })).toBeNull();
      expect(loadTemporary().folders).toEqual([]);

      // And undo puts it back where it was, inside the file.
      await userEvent.setup().click(undoButton());
      await waitFor(() => expect(placesBox("study.kmz")).toBeInTheDocument());
      expect(within(branchOf("study.kmz")).getByRole("checkbox", { name: "Inside" })).toBeInTheDocument();
    });

    it("remembers Temporary Places' folders in this browser, and brings them back", async () => {
      await renderApp();
      openPlacesPanel();
      fireEvent.click(newFolderButton());
      nameIt("Site A");
      fireEvent.click(newFolderButton());
      nameIt("North");

      expect(loadTemporary().folders).toEqual([
        expect.objectContaining({ name: "Site A", parentId: null, home: "temporary" }),
        expect.objectContaining({ name: "North", home: "temporary" }),
      ]);
      expect(loadTemporary().folders[1].parentId).toBe(loadTemporary().folders[0].id);

      // A fresh session in this browser: the folders are there, nested.
      cleanup();
      await renderApp();
      openPlacesPanel();
      expect(within(branchOf("Site A")).getByRole("checkbox", { name: "North" })).toBeInTheDocument();
    });

    it("brings kept folders back at sign-in, nested as they were left", async () => {
      vi.mocked(fetchMyPlaces).mockResolvedValueOnce({
        saved: true,
        document: savedDoc({
          folders: [
            { id: "a", name: "Site A", parentId: null, createdAt: 1 },
            { id: "n", name: "North", parentId: "a", createdAt: 2 },
          ],
        }),
      });
      await renderApp();
      openPlacesPanel();

      await waitFor(() => expect(placesBox("Site A")).toBeInTheDocument());
      expect(within(branchOf("My Places")).getByRole("checkbox", { name: "Site A" })).toBeInTheDocument();
      expect(within(branchOf("Site A")).getByRole("checkbox", { name: "North" })).toBeInTheDocument();
    });

    it("hides a folder's folders from its box, without touching the map", async () => {
      await renderApp();
      await openStudyFile();
      openPlacesPanel();
      fireEvent.click(newFolderButton());
      nameIt("Site A");
      fireEvent.click(newFolderButton());
      nameIt("North");

      fireEvent.click(placesBox("Site A"));
      expect(placesBox("North")).not.toBeChecked();
      expect(placesBox("Temporary Places")).toBePartiallyChecked();
      // Picking and hiding a folder is the panel's business alone.
      expect(pinNames()).toEqual(["TMC-001", "TMC-002"]);
      expect(placesBox("study.kmz")).toBeChecked();
    });

    it("lets go of a picked folder on Esc", async () => {
      await renderApp();
      openPlacesPanel();
      fireEvent.click(newFolderButton());
      nameIt("Site A");
      expect(screen.getByRole("button", { name: "Site A" })).toHaveAttribute("aria-current", "true");

      fireEvent.keyDown(window, { key: "Escape" });

      expect(screen.getByRole("button", { name: "Site A" })).not.toHaveAttribute("aria-current");
      // Let go of, the next folder goes to the top of Temporary Places again.
      fireEvent.click(newFolderButton());
      nameIt("Another");
      expect(depthOf("Another")).toBe("2");
    });

    it("deletes a folder from its menu — asking first when it holds folders — and undo puts them back", async () => {
      await renderApp();
      openPlacesPanel();
      fireEvent.click(newFolderButton());
      nameIt("Site A");
      fireEvent.click(newFolderButton());
      nameIt("North");

      fireEvent.contextMenu(placesRow("Site A"), { clientX: 30, clientY: 30 });
      fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));

      const dialog = screen.getByRole("alertdialog");
      expect(dialog).toHaveAccessibleName("Delete Site A?");
      expect(dialog.textContent).toContain("everything in it — 1 folder?");
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
      expect(screen.queryByRole("checkbox", { name: "Site A" })).toBeNull();
      expect(screen.queryByRole("checkbox", { name: "North" })).toBeNull();

      expect(undoButton()).toHaveAccessibleName("Undo deleting Site A");
      await userEvent.setup().click(undoButton());
      await waitFor(() => expect(placesBox("Site A")).toBeInTheDocument());
      expect(within(branchOf("Site A")).getByRole("checkbox", { name: "North" })).toBeInTheDocument();
    });

    it("deletes an empty picked folder with the Delete key, without asking", async () => {
      await renderApp();
      openPlacesPanel();
      fireEvent.click(newFolderButton());
      nameIt("Site A");

      fireEvent.keyDown(window, { key: "Delete" });

      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(screen.queryByRole("checkbox", { name: "Site A" })).toBeNull();
    });

    it("opens the panel when a folder is made from its header while it is shut", async () => {
      await renderApp();
      const toggle = screen.getByRole("button", { name: /^Places(?: \d+ hidden)?$/ });
      if (toggle.getAttribute("aria-expanded") === "true") fireEvent.click(toggle);
      expect(toggle).toHaveAttribute("aria-expanded", "false");

      fireEvent.click(newFolderButton());

      expect(toggle).toHaveAttribute("aria-expanded", "true");
      expect(nameField()).toHaveFocus();
    });
  });

  /**
   * Earth's rule for new work: what you make goes into the folder you have
   * picked — and with nothing picked, into Temporary Places, where it is not
   * kept until it is dragged onto My Places. The map tools cannot be worked
   * here (no Google Maps in tests), so the rule is exercised through uploads;
   * a pin, an area, a camera and an icon go through the same door (see
   * App.commitNew), and where that door leads is places.test.ts's.
   */
  describe("where new work lands", () => {
    const newFolderButton = () => screen.getByRole("button", { name: "New folder" });
    const nameIt = (name: string) => {
      const field = screen.getByRole("textbox", { name: "Rename Untitled Folder" });
      fireEvent.change(field, { target: { value: name } });
      fireEvent.keyDown(field, { key: "Enter" });
    };
    const branchOf = (label: string) => placesBox(label).closest(".layer-item") as HTMLElement;
    const pickRow = (label: string) => fireEvent.click(screen.getByRole("button", { name: label }));
    const prepped = (street: string, lat: number, lon: number): CsvRow => ({
      street,
      city: "",
      state: "",
      address: street,
      customId: "",
      lat,
      lon,
    });
    /** Upload a two-row location list under this name, and wait for it to land. */
    async function uploadList(name: string): Promise<void> {
      vi.mocked(parseCsvFile).mockResolvedValue({
        rows: [
          prepped("W. Belleview Ave and S. Hawthorn", 39.624046, -105.027586),
          prepped("3600 W Berry Ave", 39.61685, -105.036116),
        ],
      });
      const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
      fireEvent.change(input, {
        target: { files: [new File(["Location,Coordinates"], name, { type: "text/csv" })] },
      });
      await loadEveryLocation();
      await screen.findAllByText(/2 locations added/);
    }

    it("lets go of the picked folder when it is clicked again", async () => {
      await renderApp();
      openPlacesPanel();

      fireEvent.click(newFolderButton());
      nameIt("Site A");

      // Clicked again, the folder is let go of — as Esc lets go of it — and
      // new work goes back to Temporary Places.
      pickRow("Site A");
      expect(screen.getByRole("button", { name: "Site A" })).not.toHaveAttribute("aria-current");

      // The next click picks it again; a picked heading is a destination too.
      pickRow("Site A");
      expect(screen.getByRole("button", { name: "Site A" })).toHaveAttribute("aria-current", "true");
      pickRow("My Places");
    });

    it("files an uploaded list into the picked folder, says so, and undo leaves the folder standing", async () => {
      await renderApp();
      openPlacesPanel();
      fireEvent.click(newFolderButton());
      nameIt("Site A");

      await uploadList("counts.csv");

      expect(within(branchOf("Site A")).getByRole("checkbox", { name: "counts.csv (4)" })).toBeInTheDocument();
      // Still Temporary Places' folder, so the list is not kept yet — and the
      // sidebar says where it went, since the row landed inside a folder.
      expect(within(branchOf("Temporary Places")).getByRole("checkbox", { name: "Site A" })).toBeInTheDocument();
      await screen.findByText(/Filed under Site A\. Drag counts\.csv onto My Places to keep it/);

      // One step: the list and its filing go together, and the folder stays.
      expect(undoButton()).toHaveAccessibleName("Undo adding 2 locations");
      await userEvent.setup().click(undoButton());
      await waitFor(() => expect(screen.queryByRole("checkbox", { name: "counts.csv (4)" })).toBeNull());
      expect(placesBox("Site A")).toBeInTheDocument();
    });

    it("keeps an uploaded list the moment it lands in a folder under My Places — the analyst's explicit choice", async () => {
      vi.mocked(saveMyPlaces).mockClear();
      await renderApp();
      openPlacesPanel();
      pickRow("My Places");
      fireEvent.click(newFolderButton());
      nameIt("Kept");

      await uploadList("counts.csv");

      expect(within(branchOf("Kept")).getByRole("checkbox", { name: "counts.csv (4)" })).toBeInTheDocument();
      await screen.findByText(/Filed under Kept and kept — it will be here when you sign in again/);
      await waitFor(
        () => {
          const sent = vi.mocked(saveMyPlaces).mock.calls.at(-1)?.[0];
          const kept = sent?.folders.find((folder) => folder.name === "Kept");
          expect(kept).toBeDefined();
          expect(sent?.files).toEqual([expect.objectContaining({ name: "counts.csv", parentId: kept!.id })]);
          expect(sent?.pins).toHaveLength(2);
        },
        { timeout: 4000 },
      );
    });

    it("files an uploaded list at the top of a picked heading", async () => {
      await renderApp();
      openPlacesPanel();
      pickRow("My Places");

      await uploadList("counts.csv");

      expect(within(branchOf("My Places")).getByRole("checkbox", { name: "counts.csv (4)" })).toBeInTheDocument();
      expect(within(branchOf("Temporary Places")).queryByRole("checkbox", { name: "counts.csv (4)" })).toBeNull();
      await screen.findByText(/Kept in My Places — it will be here when you sign in again/);
    });

    it("files an uploaded list into a picked file — the file takes new items, as a folder does", async () => {
      await renderApp();
      await openStudyFile();
      openPlacesPanel();
      pickRow("study.kmz (2)");

      await uploadList("counts.csv");

      // A file cannot hold another, so the list's row lands beside the
      // picked file, under the same heading, with its own pins in it (and
      // their study areas, which an uploaded KMZ's pins do not get); the
      // picked file is untouched.
      expect(within(branchOf("study.kmz")).getByRole("checkbox", { name: "TMC (2)" })).toBeInTheDocument();
      const list = branchOf("counts.csv");
      expect(within(list).getByRole("checkbox", { name: "TMC (4)" })).toBeInTheDocument();
      expect(within(branchOf("Temporary Places")).getByRole("checkbox", { name: "counts.csv (4)" })).toBeInTheDocument();
    });

    it("opens a study file into the picked folder, and the folder stays picked for the next one", async () => {
      await renderApp();
      openPlacesPanel();
      fireEvent.click(newFolderButton());
      nameIt("Site A");

      await openStudyFile();

      expect(within(branchOf("Site A")).getByRole("checkbox", { name: "study.kmz (2)" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Site A" })).toHaveAttribute("aria-current", "true");
      await screen.findByText(/Opened study\.kmz — 2 pins\. Filed under Site A\. Drag it onto My Places to keep it/);
    });
  });

  /**
   * Dragging any row into any folder — Earth's gesture for filing, extended
   * from the one drag the panel had (a file onto a heading) to every item,
   * file and folder, onto every folder, file and heading. A move changes
   * where a row is in the tree and what keeps it, and nothing on the map; it
   * is one step back; and the same move is offered from the row's menu for
   * whoever cannot drag.
   */
  describe("dragging rows into folders", () => {
    const newFolderButton = () => screen.getByRole("button", { name: "New folder" });
    const nameIt = (name: string) => {
      const field = screen.getByRole("textbox", { name: "Rename Untitled Folder" });
      fireEvent.change(field, { target: { value: name } });
      fireEvent.keyDown(field, { key: "Enter" });
    };
    const branchOf = (label: string) => placesBox(label).closest(".layer-item") as HTMLElement;
    const rowOfPin = (name: string) =>
      screen.getByRole("button", { name }).closest(".layer-row") as HTMLElement;
    /** Pick a row up and drop it on another, the way the panel's drag does. */
    const drag = (from: HTMLElement, to: HTMLElement) => {
      const data = dragData();
      fireEvent.dragStart(from, { dataTransfer: data });
      fireEvent.dragOver(to, { dataTransfer: data });
      fireEvent.drop(to, { dataTransfer: data });
      fireEvent.dragEnd(from, { dataTransfer: data });
    };
    /** A study file open in Temporary Places, and a folder "Site A" beside it. */
    async function studyAndFolder(): Promise<void> {
      await renderApp();
      await openStudyFile();
      openPlacesPanel();
      // Made from the heading's menu rather than the button, so the picked
      // row is not what decides where it goes.
      fireEvent.contextMenu(placesRow("Temporary Places"), { clientX: 30, clientY: 30 });
      fireEvent.click(screen.getByRole("menuitem", { name: "New folder" }));
      nameIt("Site A");
      fireEvent.click(screen.getByRole("button", { name: "Expand TMC" }));
    }

    it.each(["CAM-001", "Untitled Path", "Area"])("moves %s out of its pin into the same file and supports undo", async (name) => {
      await renderApp();
      vi.mocked(parseFile).mockResolvedValue({
        pins: [serverPin("First Street")],
        polygons: [{ name: "Area", ring: [
          { lat: 39, lon: -75 }, { lat: 39, lon: -73 },
          { lat: 41, lon: -73 }, { lat: 41, lon: -75 },
        ] }],
        paths: [{ name: "Untitled Path", points: [{ lat: 40, lon: -74 }, { lat: 40.01, lon: -74 }], color: "blue", sourceFolder: [] }],
        cameras: [{ name: "CAM-001", lat: 40.0001, lon: -74.0001, sourceFolder: [] }],
        icons: [], fileName: "study.kmz", skipped: 0,
      });
      fireEvent.change(document.querySelector<HTMLInputElement>('input[type="file"]')!, {
        target: { files: [new File(["<kml/>"], "study.kmz")] },
      });
      await screen.findAllByText(/Opened study\.kmz/);
      openPlacesPanel();
      fireEvent.click(screen.getByRole("button", { name: "Expand TMC" }));
      fireEvent.click(screen.getByRole("button", { name: "Expand TMC-001" }));
      drag(rowOfPin(name), placesRow("study.kmz"));
      expect(rowOfPin(name).closest(".layer-item")?.parentElement?.closest(".layer-item")).toBe(branchOf("study.kmz"));
      if (name === "CAM-001") {
        expect(rowOfPin("Untitled Path").closest(".layer-item")?.parentElement?.closest(".layer-item")).toBe(branchOf("TMC-001"));
      }
      expect(undoButton()).toHaveAccessibleName(`Undo moving ${name} to study.kmz`);
      await userEvent.setup().click(undoButton());
      expect(rowOfPin(name).closest(".layer-item")?.parentElement?.closest(".layer-item")).toBe(branchOf("TMC-001"));
    });

    it("drops a camera on a different pin without taking its sibling path, and undoes both parent changes", async () => {
      await renderApp();
      vi.mocked(parseFile).mockResolvedValue({
        pins: [{ ...serverPin("Original"), type: "ATR" }, { ...serverPin("Target"), lat: 41 }],
        polygons: [],
        paths: [{ name: "Untitled Path", points: [{ lat: 40, lon: -74 }, { lat: 40.01, lon: -74 }], color: "blue", sourceFolder: [] }],
        cameras: [{ name: "CAM-001", lat: 40, lon: -74, sourceFolder: [] }],
        icons: [], fileName: "study.kmz", skipped: 0,
      });
      fireEvent.change(document.querySelector<HTMLInputElement>('input[type="file"]')!, {
        target: { files: [new File(["<kml/>"], "study.kmz")] },
      });
      await screen.findAllByText(/Opened study\.kmz/);
      // Reproduce a path physically stored outside the file but shown under
      // its ATR pin. Freezing that parent also changes the path's checkbox id.
      // The record is written by an effect a moment after the "Opened" line
      // shows, so wait for it rather than read it before it lands.
      await waitFor(() => expect(loadTemporary().contents.paths).toHaveLength(1));
      const opened = loadTemporary();
      const pathId = opened.contents.paths[0].id;
      cleanup();
      saveTemporary({
        ...opened,
        files: opened.files.map((file) => ({ ...file, items: file.items.filter((id) => id !== pathId) })),
        looseTemporary: [pathId],
      }, opened.contents, opened.visibility);
      await renderApp();
      openPlacesPanel();
      fireEvent.click(screen.getByRole("button", { name: "Expand ATR" }));
      fireEvent.click(screen.getByRole("button", { name: "Expand TMC" }));
      fireEvent.click(screen.getByRole("button", { name: "Expand ATR-001" }));
      fireEvent.click(placesBox("Untitled Path"));
      drag(rowOfPin("CAM-001"), rowOfPin("TMC-001"));
      expect(rowOfPin("CAM-001").closest(".layer-item")?.parentElement?.closest(".layer-item")).toBe(branchOf("TMC-001"));
      expect(rowOfPin("Untitled Path").closest(".layer-item")?.parentElement?.closest(".layer-item")).toBe(branchOf("ATR-001"));
      expect(placesBox("Untitled Path")).not.toBeChecked();
      expect(undoButton()).toHaveAccessibleName("Undo moving CAM-001 to TMC-001");
      const saved = loadTemporary();
      expect(saved.contents.cameras[0].manualParentPinId).toBe(saved.contents.pins[1].id);
      expect(saved.contents.paths[0].manualParentPinId).toBe(saved.contents.pins[0].id);
      await userEvent.setup().click(undoButton());
      expect(rowOfPin("CAM-001").closest(".layer-item")?.parentElement?.closest(".layer-item")).toBe(branchOf("ATR-001"));
      expect(loadTemporary().contents.paths[0].manualParentPinId).toBeUndefined();
    });

    it("moves a collapsed generated folder and all its rows, then undoes the move", async () => {
      await studyAndFolder();
      fireEvent.click(screen.getByRole("button", { name: "Collapse TMC" }));
      drag(placesRow("TMC (2)"), placesRow("Site A"));
      expect(within(branchOf("Site A")).getByRole("checkbox", { name: "TMC (2)" })).toBeInTheDocument();
      expect(within(branchOf("study.kmz")).queryByRole("checkbox", { name: "TMC (2)" })).toBeNull();
      expect(loadTemporary().folders[0].items).toHaveLength(2);
      await userEvent.setup().click(undoButton());
      expect(within(branchOf("study.kmz")).getByRole("checkbox", { name: "TMC (2)" })).toBeInTheDocument();
      expect(loadTemporary().folders[0].items).toEqual([]);
    });

    it("keeps a camera dragged into a folder there — a drag is not overruled by the arrangement", async () => {
      await renderApp();
      // A file bringing two pins and a camera numbered 001: the camera is
      // drawn under TMC-001, the pin it pairs with.
      vi.mocked(parseFile).mockResolvedValue({
        pins: [serverPin("First Street"), serverPin("Second Street")],
        polygons: [],
        paths: [],
        cameras: [{ name: "CAM-001", lat: 40.0001, lon: -74.0001, sourceFolder: [] }],
        icons: [],
        fileName: "study.kmz",
        skipped: 0,
      });
      const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
      fireEvent.change(input, {
        target: { files: [new File(["<kml/>"], "study.kmz", { type: "application/vnd.google-earth.kmz" })] },
      });
      await screen.findAllByText(/Opened study\.kmz/);
      openPlacesPanel();
      fireEvent.contextMenu(placesRow("Temporary Places"), { clientX: 30, clientY: 30 });
      fireEvent.click(screen.getByRole("menuitem", { name: "New folder" }));
      nameIt("Site A");
      fireEvent.click(screen.getByRole("button", { name: "Expand TMC" }));
      fireEvent.click(screen.getByRole("button", { name: "Expand TMC-001" }));
      expect(within(branchOf("study.kmz")).getByRole("button", { name: "CAM-001" })).toBeInTheDocument();

      drag(rowOfPin("CAM-001"), placesRow("Site A"));

      // Directly in Site A, overriding the default camera grouping.
      expect(within(branchOf("Site A")).getByRole("button", { name: "CAM-001" })).toBeInTheDocument();
      expect(within(branchOf("study.kmz")).queryByRole("button", { name: "CAM-001" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Collapse TMC-001" })).toBeNull();

      // Undo puts it back under its pin, unplaced.
      await userEvent.setup().click(undoButton());
      await waitFor(() =>
        expect(within(branchOf("study.kmz")).getByRole("button", { name: "CAM-001" })).toBeInTheDocument(),
      );
    });

    it("files a pin into a folder — the row moves, the map does not, and one step puts it back", async () => {
      await studyAndFolder();
      expect(pinNames()).toEqual(["TMC-001", "TMC-002"]);

      drag(rowOfPin("TMC-001"), placesRow("Site A"));

      // Under the folder now, opened up to it and picked; the file keeps the other.
      const site = branchOf("Site A");
      expect(within(site).getByRole("button", { name: "TMC-001" })).toHaveAttribute("aria-current", "true");
      expect(placesBox("study.kmz")).toHaveAccessibleName("study.kmz (1)");
      // The same pin: same name, same number, same place in the list.
      expect(pinNames()).toEqual(["TMC-001", "TMC-002"]);

      expect(undoButton()).toHaveAccessibleName("Undo moving TMC-001 to Site A");
      await userEvent.setup().click(undoButton());
      await waitFor(() => expect(placesBox("study.kmz")).toHaveAccessibleName("study.kmz (2)"));
      expect(within(branchOf("study.kmz")).getByRole("button", { name: "TMC-001" })).toBeInTheDocument();
    });

    it("lights a folder up under a pin, and never a pin under a pin", async () => {
      await studyAndFolder();
      const data = dragData();
      fireEvent.dragStart(rowOfPin("TMC-001"), { dataTransfer: data });

      fireEvent.dragOver(placesRow("Site A"), { dataTransfer: data });
      expect(placesRow("Site A")).toHaveClass("is-drop-over");
      fireEvent.dragOver(rowOfPin("TMC-002"), { dataTransfer: data });
      expect(rowOfPin("TMC-002")).not.toHaveClass("is-drop-over");
    });

    it("keeps a pin dragged onto My Places, and lets it go again", async () => {
      vi.mocked(saveMyPlaces).mockClear();
      await studyAndFolder();

      drag(rowOfPin("TMC-001"), placesRow("My Places"));

      expect(within(branchOf("My Places")).getByRole("button", { name: "TMC-001" })).toBeInTheDocument();
      await screen.findAllByText(/TMC-001 kept — it will be here when you sign in again/);
      // On the server with My Places, and no longer in this browser's cache.
      await waitFor(
        () =>
          expect(vi.mocked(saveMyPlaces).mock.calls.at(-1)?.[0].pins.map((p) => p.origName)).toEqual([
            "First Street",
          ]),
        { timeout: 4000 },
      );
      expect(loadTemporary().contents.pins.map((p) => p.origName)).toEqual(["Second Street"]);

      // And back: dropped on the file it came from, it is Temporary Places' again.
      drag(rowOfPin("TMC-001"), placesRow("study.kmz"));
      await screen.findAllByText(/TMC-001 moved to Temporary Places — it won't be kept/);
      expect(placesBox("study.kmz")).toHaveAccessibleName("study.kmz (2)");
    });

    it("drags a folder with everything in it onto My Places, and saves the lot", async () => {
      vi.mocked(saveMyPlaces).mockClear();
      await studyAndFolder();
      drag(rowOfPin("TMC-001"), placesRow("Site A"));

      drag(placesRow("Site A"), placesRow("My Places"));

      const mine = branchOf("My Places");
      expect(within(mine).getByRole("checkbox", { name: "Site A" })).toBeInTheDocument();
      expect(within(mine).getByRole("button", { name: "TMC-001" })).toBeInTheDocument();
      await waitFor(
        () => {
          const sent = vi.mocked(saveMyPlaces).mock.calls.at(-1)?.[0];
          expect(sent?.folders).toEqual([expect.objectContaining({ name: "Site A", items: [expect.any(String)] })]);
          expect(sent?.pins.map((p) => p.origName)).toEqual(["First Street"]);
        },
        { timeout: 4000 },
      );
    });

    it("drags a file into a folder, where the export scope still finds it", async () => {
      await studyAndFolder();

      drag(placesRow("study.kmz"), placesRow("Site A"));

      expect(within(branchOf("Site A")).getByRole("checkbox", { name: "study.kmz (2)" })).toBeInTheDocument();
      expect(pinNames()).toEqual(["TMC-001", "TMC-002"]);
      const scopes = Array.from(screen.getByLabelText<HTMLSelectElement>("What to export").options).map(
        (option) => option.textContent,
      );
      expect(scopes).toContain("study.kmz — 2 pins");
      expect(scopes).toContain("Site A — 2 pins");
      expect(loadTemporary().files[0].parentId).toBe(loadTemporary().folders[0].id);
    });

    it("refuses a folder into its own folder, and records nothing for a drop where the row already is", async () => {
      await studyAndFolder();
      // Site A is the picked row, having just been made, so the next folder
      // goes inside it. (Clicking it again would let go of it — see "where
      // new work lands".)
      fireEvent.click(newFolderButton());
      nameIt("North");
      const before = undoButton().getAttribute("aria-label") ?? undoButton().textContent;

      drag(placesRow("Site A"), placesRow("North"));
      drag(placesRow("North"), placesRow("Site A"));

      expect(within(branchOf("Site A")).getByRole("checkbox", { name: "North" })).toBeInTheDocument();
      expect(within(branchOf("study.kmz")).getByRole("button", { name: "TMC-002" })).toBeInTheDocument();
      expect(undoButton().getAttribute("aria-label") ?? undoButton().textContent).toBe(before);
    });

    it("keeps a hidden pin hidden when it is moved — and hidden where it was, once the move is undone", async () => {
      await studyAndFolder();
      fireEvent.click(placesBox("TMC-001"));
      expect(placesBox("TMC-001")).not.toBeChecked();

      drag(rowOfPin("TMC-001"), placesRow("Site A"));
      expect(within(branchOf("Site A")).getByRole("checkbox", { name: "TMC-001" })).not.toBeChecked();
      expect(screen.getByRole("button", { name: "Places 1 hidden" })).toBeInTheDocument();

      await userEvent.setup().click(undoButton());
      await waitFor(() =>
        expect(within(branchOf("study.kmz")).getByRole("checkbox", { name: "TMC-001" })).not.toBeChecked(),
      );
    });

    it("moves a row from its menu, for whoever cannot drag", async () => {
      await studyAndFolder();

      fireEvent.contextMenu(screen.getByRole("button", { name: "TMC-002" }), { clientX: 30, clientY: 30 });
      fireEvent.click(screen.getByRole("menuitem", { name: "Move to…" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Site A" }));

      expect(within(branchOf("Site A")).getByRole("button", { name: "TMC-002" })).toBeInTheDocument();
      expect(undoButton()).toHaveAccessibleName("Undo moving TMC-002 to Site A");
    });

    it("puts a pin dropped on Temporary Places at its top, and remembers it there", async () => {
      await studyAndFolder();

      drag(rowOfPin("TMC-001"), placesRow("Temporary Places"));

      // Explicit placement stays directly beneath the chosen heading.
      const looseGroup = () =>
        within(branchOf("Temporary Places"))
          .getAllByRole("checkbox", { name: "TMC-001" })
          .find((box) => box.closest(".layer-item")?.parentElement?.closest(".layer-item") === branchOf("Temporary Places"));
      expect(looseGroup()).toBeDefined();
      expect(within(branchOf("study.kmz")).queryByRole("button", { name: "TMC-001" })).toBeNull();
      expect(within(branchOf("My Places")).queryByRole("checkbox", { name: /^TMC \(/ })).toBeNull();
      expect(loadTemporary().looseTemporary).toHaveLength(1);

      // A fresh session in this browser finds it where it was left.
      cleanup();
      await renderApp();
      openPlacesPanel();
      expect(looseGroup()).toBeDefined();
      expect(pinNames()).toEqual(["TMC-001", "TMC-002"]);
    });

    it("deletes a folder with what is filed in it, saying so first", async () => {
      await studyAndFolder();
      drag(rowOfPin("TMC-001"), placesRow("Site A"));

      fireEvent.contextMenu(placesRow("Site A"), { clientX: 30, clientY: 30 });
      fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
      const dialog = screen.getByRole("alertdialog");
      expect(dialog.textContent).toContain("everything in it — 1 pin?");
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

      expect(pinNames()).toEqual(["TMC-001"]);
      expect(screen.queryByRole("checkbox", { name: "Site A" })).toBeNull();
      await userEvent.setup().click(undoButton());
      await waitFor(() => expect(pinNames()).toEqual(["TMC-001", "TMC-002"]));
      expect(within(branchOf("Site A")).getByRole("button", { name: "TMC-001" })).toBeInTheDocument();
    });
  });

  it("brings Temporary Places back with what it held, not as empty rows", async () => {
    // What the last session left in this browser: one file, one pin.
    const kept = { ...serverPin("Bon Air St"), id: "kept-pin", seq: 1 } as Pin;
    saveTemporary(
      {
        ...EMPTY_SHELF,
        files: [{ id: "cached", name: "cached.kmz", openedAt: 1, home: "temporary", items: [kept.id] }],
      },
      { pins: [kept], polygons: [], paths: [], cameras: [], icons: [], routes: [] },
      {},
    );
    await renderApp();
    openPlacesPanel();

    expect(placesBox("cached.kmz")).toHaveAccessibleName("cached.kmz (1)");
    expect(pinNames()).toEqual(["TMC-001"]);
  });

  it("keeps a second file alongside the first instead of replacing it", async () => {
    await renderApp();
    await openStudyFile();
    vi.mocked(parseFile).mockResolvedValue({
      pins: [serverPin("Third Street")],
      polygons: [],
      paths: [],
      cameras: [],
      icons: [],
      fileName: "second.kmz",
      skipped: 0,
    });
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, {
      target: { files: [new File(["<kml/>"], "second.kmz", { type: "application/vnd.google-earth.kmz" })] },
    });
    await screen.findAllByText(/Opened second\.kmz/);
    openPlacesPanel();

    expect(placesBox("study.kmz")).toBeInTheDocument();
    expect(placesBox("second.kmz")).toBeInTheDocument();
  });

  it("never asks to replace what is on the map", async () => {
    await renderApp();
    await importTwoPins();
    await openStudyFile();

    expect(screen.queryByText(/Replace what's on the map/)).toBeNull();
  });

  it("keeps the file's name as its own row once it is dragged onto My Places", async () => {
    await renderApp();
    await openStudyFile();
    await keepInMyPlaces("study.kmz");

    // Still one row, still named after the file — it has moved headings, not
    // dissolved into a count.
    const mine = screen.getByRole("checkbox", { name: "My Places" }).closest(".layer-item")!;
    expect(mine.textContent).toContain("study.kmz");
    expect(pinNames()).toEqual(["TMC-001", "TMC-002"]);
  });

  it("sends a kept file back to Temporary Places when it is dragged back", async () => {
    await renderApp();
    await openStudyFile();
    await keepInMyPlaces("study.kmz");
    await returnToTemporary("study.kmz");

    const temporary = screen
      .getByRole("checkbox", { name: "Temporary Places" })
      .closest(".layer-item")!;
    expect(temporary.textContent).toContain("study.kmz");
    // Its pins never moved: a heading says what is kept, not what is drawn.
    expect(pinNames()).toEqual(["TMC-001", "TMC-002"]);
  });

  it("numbers a second file's pins onto the end of the run rather than over it", async () => {
    await renderApp();
    await importTwoPins();
    vi.mocked(parseFile).mockResolvedValue({
      pins: [serverPin("Third Street")],
      polygons: [],
      paths: [],
      cameras: [],
      icons: [],
      fileName: "second.kmz",
      skipped: 0,
    });
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, {
      target: { files: [new File(["<kml/>"], "second.kmz", { type: "application/vnd.google-earth.kmz" })] },
    });
    await screen.findAllByText(/Opened second\.kmz/);

    expect(pinNames()).toEqual(["TMC-001", "TMC-002", "TMC-003"]);
  });

  it("brings My Places back at sign-in", async () => {
    vi.mocked(fetchMyPlaces).mockResolvedValueOnce({
      saved: true,
      document: savedDoc({
        pins: [{ ...serverPin("Saved Street"), id: "kept-1", seq: 1 } as Pin],
      }),
    });
    await renderApp();

    await waitFor(() => expect(pinNames()).toEqual(["TMC-001"]));
  });

  it("leaves a map somebody cleared cleared", async () => {
    vi.mocked(fetchMyPlaces).mockResolvedValueOnce({ saved: true, document: savedDoc() });
    await renderApp();

    expect(screen.queryByText("TMC-001")).toBeNull();
  });

  it("saves a file once it has been kept", async () => {
    vi.mocked(saveMyPlaces).mockClear();
    await renderApp();
    await openStudyFile();
    await keepInMyPlaces("study.kmz");

    await waitFor(() => expect(vi.mocked(saveMyPlaces)).toHaveBeenCalled(), { timeout: 4000 });
    const sent = vi.mocked(saveMyPlaces).mock.calls.at(-1)![0];
    expect(sent.pins.map((pin) => pin.origName)).toEqual(["First Street", "Second Street"]);
    expect(sent.files.map((file) => file.name)).toEqual(["study.kmz"]);
  });

  it("does not save a file left in Temporary Places — that is the whole difference", async () => {
    vi.mocked(saveMyPlaces).mockClear();
    await renderApp();
    await openStudyFile();

    await waitFor(() => expect(vi.mocked(saveMyPlaces)).toHaveBeenCalled(), { timeout: 4000 });
    const sent = vi.mocked(saveMyPlaces).mock.calls.at(-1)![0];
    expect(sent.pins).toEqual([]);
    expect(sent.files).toEqual([]);
  });

  it("never writes over work it could not read", async () => {
    // A restore that failed leaves the map empty. Saving that empty map would
    // destroy the work the failed read could not reach.
    vi.mocked(saveMyPlaces).mockClear();
    vi.mocked(fetchMyPlaces).mockRejectedValueOnce(new Error("database is down"));
    await renderApp();
    await screen.findAllByText(/Your saved places could not be loaded/);
    await importTwoPins();

    await new Promise((resolve) => setTimeout(resolve, 2600));
    expect(vi.mocked(saveMyPlaces)).not.toHaveBeenCalled();
  });
});
