import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App, { cameraFor, followRouteEndpoint, isTextEntry } from "./App";
import { EMPTY_DOC, type MapDoc } from "./history";
import type { AppConfig, MapCamera, MapPath, Pin, ServerPin } from "./types";

vi.mock("./api", () => ({
  fetchConfig: vi.fn(),
  fetchCurrentUser: vi.fn(async () => null),
  fetchReferenceLayer: vi.fn(async () => null),
  parseFile: vi.fn(),
  parseCsvFile: vi.fn(),
  generateKmz: vi.fn(),
  postUsage: vi.fn(),
}));

// The map itself needs the live Google Maps API, which these tests do not have.
// Refusing to load leaves MapCanvas showing its "map unavailable" card, and the
// rest of the app — the pin drawer, the toolbar, the undo history — carries on.
vi.mock("./maps", () => ({
  loadGoogleMaps: vi.fn(async () => {
    throw new Error("no Google Maps in tests");
  }),
}));

import { fetchConfig, fetchReferenceLayer, parseFile } from "./api";

const CONFIG: AppConfig = {
  version: "4.0.0-test",
  googleMapsApiKey: "test-key",
  defaultRegion: "",
  defaultFilenameTemplate: "Project_Locations",
  defaultOtherKey: "blue",
  otherPinPresets: [{ key: "blue", label: "Blue", hex: "#4a7fe7" }],
  regions: [
    {
      key: "ne",
      label: "Northeast",
      atrSubtypes: ["Class"],
      filenameTemplate: "NE_Locations",
      hideAtrDuration: false,
      allowSpeedToggle: true,
    },
  ],
};

const serverPin = (origName: string): ServerPin => ({
  lat: 40,
  lon: -74,
  origName,
  type: "TMC",
  label: "",
  nameOverride: "",
  persons: 1,
  tmcDuration: "",
  atrSubtypeSelect: "",
  atrDurationCustom: "",
  speedRequest: false,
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
const pinNames = () =>
  Array.from(pinDrawer().querySelectorAll(".pin-name")).map((el) => el.textContent);

/** Load two pins in through the upload panel, the one route into the app that
 *  works without a live map. */
async function importTwoPins(): Promise<void> {
  vi.mocked(parseFile).mockResolvedValue({
    pins: [serverPin("First Street"), serverPin("Second Street")],
    polygons: [],
    paths: [],
    cameras: [],
    fileName: "study.kmz",
    skipped: 0,
  });
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(input, {
    target: { files: [new File(["<kml/>"], "study.kmz", { type: "application/vnd.google-earth.kmz" })] },
  });
  // The upload panel's status line and the toast both say so.
  await screen.findAllByText(/Loaded 2 pins from study.kmz/);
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
    expect(undoButton()).toHaveAccessibleName("Undo importing study.kmz");
  });

  it("brings back a deleted pin", async () => {
    const user = userEvent.setup();
    await importTwoPins();
    expect(pinNames()).toEqual(["TMC-001", "TMC-002"]);

    await user.click(within(pinDrawer()).getByRole("button", { name: "Remove pin TMC-001" }));
    expect(pinNames()).toEqual(["TMC-002"]);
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
    expect(redoButton()).toHaveAccessibleName("Redo importing study.kmz");
  });

  // A name field has an undo stack of its own; taking Ctrl+Z away from it to
  // remove a pin somewhere else in the app would be startling.
  it("leaves Ctrl+Z alone while a field has the focus", async () => {
    const user = userEvent.setup();
    await importTwoPins();
    await user.click(within(pinDrawer()).getByRole("button", { name: "Remove pin TMC-001" }));
    expect(pinNames()).toEqual(["TMC-002"]);

    const field = screen.getByLabelText("Output filename");
    field.focus();
    fireEvent.keyDown(field, { key: "z", ctrlKey: true });
    expect(pinNames()).toEqual(["TMC-002"]);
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
          sourceFolder: ["CAM"],
        },
      ],
      cameras: [{ name: "CAM-001", lat: 40.6, lon: -73.9, sourceFolder: ["CAM"] }],
      fileName: "client.kmz",
      skipped: 0,
    });
    upload("client.kmz");

    await screen.findAllByText(/Loaded 1 pin, 1 path, 1 camera from client.kmz/);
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
          sourceFolder: [],
        },
      ],
      cameras: [],
      fileName: "routes.kmz",
      skipped: 0,
    });
    upload("routes.kmz");

    await screen.findAllByText(/Loaded 1 path from routes.kmz/);
    expect(screen.queryByText(/Nothing we can map/)).toBeNull();
    expect(legend()).toContain("Paths");
  });

  it("still says so when a file really has nothing in it", async () => {
    vi.mocked(parseFile).mockResolvedValue({
      pins: [],
      polygons: [],
      paths: [],
      cameras: [],
      fileName: "empty.kmz",
      skipped: 0,
    });
    upload("empty.kmz");

    await screen.findByText(/Nothing we can map found in empty.kmz/);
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
 * The national pricing map is a backdrop, not part of the map being built. The
 * promises it has to keep are that it costs nothing until somebody asks for it,
 * that it survives a reload, and — above all — that it never becomes the user's
 * content. The last one is structural: the layer is held outside `doc`, so the
 * export and the undo history cannot see it. These check the visible half.
 */
describe("the national pricing map", () => {
  const pricingToggle = () => screen.getByRole("button", { name: /Pricing map/ });

  const LAYER = {
    name: "National Pricing Map updated 3.2.2026",
    fileName: "pricing.kmz",
    updatedAt: 1_700_000_000,
    features: [{ kind: "point" as const, at: [-83.9, 35.9] as [number, number] }],
  };

  beforeEach(() => {
    localStorage.clear();
    vi.mocked(fetchReferenceLayer).mockReset().mockResolvedValue(LAYER);
  });

  it("is off, and unfetched, until it is asked for", async () => {
    await renderApp();
    expect(pricingToggle()).toHaveAttribute("aria-pressed", "false");
    expect(fetchReferenceLayer).not.toHaveBeenCalled();
  });

  it("fetches the layer the first time it is switched on", async () => {
    await renderApp();
    await userEvent.click(pricingToggle());

    await waitFor(() => expect(fetchReferenceLayer).toHaveBeenCalledTimes(1));
    expect(pricingToggle()).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps the layer when it is switched off, rather than re-downloading it", async () => {
    await renderApp();
    await userEvent.click(pricingToggle());
    await waitFor(() => expect(fetchReferenceLayer).toHaveBeenCalledTimes(1));

    await userEvent.click(pricingToggle());
    await userEvent.click(pricingToggle());

    expect(pricingToggle()).toHaveAttribute("aria-pressed", "true");
    expect(fetchReferenceLayer).toHaveBeenCalledTimes(1);
  });

  // Every session starts on the map being built. The toggle is deliberately not
  // remembered: a backdrop switched on once used to come back up over the work
  // on every reload, until somebody found the button again and switched it off.
  it("comes back off after a reload, however it was left", async () => {
    await renderApp();
    await userEvent.click(pricingToggle());
    await waitFor(() => expect(pricingToggle()).toHaveAttribute("aria-pressed", "true"));

    cleanup(); // a refresh: the app is rebuilt, browser storage is not cleared
    await renderApp();

    expect(pricingToggle()).toHaveAttribute("aria-pressed", "false");
    // And nothing was fetched to put it back up.
    expect(fetchReferenceLayer).toHaveBeenCalledTimes(1);
  });

  it("says so when the folder holds no pricing map", async () => {
    vi.mocked(fetchReferenceLayer).mockResolvedValue(null);
    await renderApp();

    await userEvent.click(pricingToggle());

    await screen.findByText(/No pricing map file found/);
  });

  it("reports a file it cannot read without breaking the map", async () => {
    vi.mocked(fetchReferenceLayer).mockRejectedValue(new Error("not a readable KMZ"));
    await renderApp();

    await userEvent.click(pricingToggle());

    await screen.findByText(/Could not load the national pricing map: not a readable KMZ/);
    // The rest of the map is untouched — the layer was only ever a backdrop —
    // and the toggle stays live, so switching it off and on retries the fetch.
    expect(pricingToggle()).toBeEnabled();
    expect(undoButton()).toBeInTheDocument();
  });

  it("never becomes part of the map being built", async () => {
    await renderApp();
    await importTwoPins();
    const namesBefore = pinNames();

    await userEvent.click(pricingToggle());
    await waitFor(() => expect(fetchReferenceLayer).toHaveBeenCalledTimes(1));
    await userEvent.click(pricingToggle());

    // Switching a backdrop on and off is not an edit: it leaves no undo step
    // and adds nothing to the map. That is the same fact the export relies on —
    // the layer is held outside the document generateKmz is built from, so
    // there is no argument it could ride out on.
    expect(pinNames()).toEqual(namesBefore);
    // Still the import — the toggle added no step of its own on top of it.
    expect(undoButton()).toHaveAccessibleName("Undo importing study.kmz");
  });
});

/**
 * A route's line is tied to the two pins that end it, so dragging one of them
 * takes the line with it. The drag itself only re-anchors the end it moved —
 * the drop then re-drives the whole route along the roads — so what is checked
 * here is that the right end follows, that the rest of the driven line is left
 * alone, and that nothing outside that one route is touched.
 */
describe("followRouteEndpoint", () => {
  const MOVED = { lat: 41.5, lon: -73.5 };

  const endpoint = (id: string, role: "Beginning" | "Ending", folder: string): Pin => ({
    ...serverPin(id),
    id,
    type: "SOURCE",
    sourceName: id,
    sourceFolder: ["Routes", folder],
    description: `${role}: 100 Main St, Poughkeepsie, NY`,
  });

  // A driven line: two junctions with a bend in the road between them.
  const line = (folder: string): MapPath => ({
    id: `line-${folder}`,
    name: "First St to Second St",
    points: [
      { lat: 40, lon: -74 },
      { lat: 40.1, lon: -74.05 },
      { lat: 40.2, lon: -74.1 },
    ],
    sourceFolder: ["Routes", folder],
    locked: true,
  });

  const docWith = (pins: Pin[], paths: MapPath[]): MapDoc => ({
    ...EMPTY_DOC,
    pins,
    paths,
  });

  it("moves the line's first vertex when the beginning pin moves", () => {
    const doc = docWith(
      [endpoint("b", "Beginning", "Route 001"), endpoint("e", "Ending", "Route 001")],
      [line("Route 001")],
    );
    expect(followRouteEndpoint(doc, "b", MOVED)[0].points).toEqual([
      MOVED,
      // The road between the junctions is untouched: only the end that moved
      // moved, so the line still runs where it was driven.
      { lat: 40.1, lon: -74.05 },
      { lat: 40.2, lon: -74.1 },
    ]);
  });

  it("moves the last vertex when the ending pin moves", () => {
    const doc = docWith(
      [endpoint("b", "Beginning", "Route 001"), endpoint("e", "Ending", "Route 001")],
      [line("Route 001")],
    );
    expect(followRouteEndpoint(doc, "e", MOVED)[0].points).toEqual([
      { lat: 40, lon: -74 },
      { lat: 40.1, lon: -74.05 },
      MOVED,
    ]);
  });

  it("keeps everything else about the path, including its lock", () => {
    const doc = docWith([endpoint("b", "Beginning", "Route 001")], [line("Route 001")]);
    const moved = followRouteEndpoint(doc, "b", MOVED)[0];
    expect(moved.locked).toBe(true);
    expect(moved.name).toBe("First St to Second St");
    expect(moved.sourceFolder).toEqual(["Routes", "Route 001"]);
  });

  it("leaves the lines of every other route where they are", () => {
    const doc = docWith(
      [endpoint("b", "Beginning", "Route 001"), endpoint("b2", "Beginning", "Route 002")],
      [line("Route 001"), line("Route 002")],
    );
    const paths = followRouteEndpoint(doc, "b", MOVED);
    expect(paths[0].points[0]).toEqual(MOVED);
    // The same object, not merely an equal one — Route 002 was not rebuilt.
    expect(paths[1]).toBe(doc.paths[1]);
  });

  /* An ordinary pin owns no line, and neither does a route endpoint whose route
   * failed to draw one. Both have to hand the array straight back: a new array
   * would read to `commit` as an edit and cost an undo press for nothing. */
  it("hands the paths straight back for a pin that owns no line", () => {
    const plain: Pin = { ...serverPin("Main St"), id: "p" };
    const doc = docWith([plain, endpoint("b", "Beginning", "Route 001")], [line("Route 001")]);
    // An ordinary pin, and an id that is not on the map at all.
    expect(followRouteEndpoint(doc, "p", MOVED)).toBe(doc.paths);
    expect(followRouteEndpoint(doc, "gone", MOVED)).toBe(doc.paths);
    // And a route endpoint whose own route never drew a line.
    const lineless = docWith([endpoint("b", "Beginning", "Route 009")], [line("Route 001")]);
    expect(followRouteEndpoint(lineless, "b", MOVED)).toBe(lineless.paths);
  });

  it("passes over a route pin carrying no beginning/ending note", () => {
    const unmarked: Pin = {
      ...serverPin("Main St"),
      id: "u",
      sourceFolder: ["Routes", "Route 001"],
      description: "",
    };
    const doc = docWith([unmarked], [line("Route 001")]);
    expect(followRouteEndpoint(doc, "u", MOVED)).toBe(doc.paths);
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

  it("takes no number from a route's endpoints, which claim no equipment", () => {
    const pins = [pin(HERE.lat, HERE.lon, ["Routes", "Route 001"])];
    expect(cameraFor(HERE, pins, ["Main St-001"], [])).toEqual({ name: "CAM-001", pinId: "" });
    // …and the fallback counter is what answered, not the route's own number.
    expect(cameraFor(HERE, pins, ["Main St-007"], [cam("CAM-004")]).name).toBe("CAM-005");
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
      fileName: "study.kmz",
      skipped: 0,
    });
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, {
      target: {
        files: [new File(["<kml/>"], "study.kmz", { type: "application/vnd.google-earth.kmz" })],
      },
    });
    await screen.findAllByText(/Loaded .* from study.kmz/);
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
