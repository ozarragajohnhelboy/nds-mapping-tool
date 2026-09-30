/**
 * Renaming a study folder, end to end through the real App — DEV-356.
 *
 * The rules themselves are in tests/studyFolders.test.ts and again in
 * backend/tests/test_naming.py. What this is about is the analyst: the ATR
 * folder in Places keeping up with what its counters collect, the rename they
 * type going straight into the row and into the file, one undo taking it back,
 * and a second ATR pin landing in the folder that is already there rather than
 * in a new one called "ATR".
 *
 * No Google Maps here (the ./maps mock refuses to load one), so the pins come
 * in from a prepped location list — the one route into the app that needs no
 * map to place a pin.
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

import { fetchConfig, generateKmz, parseCsvFile, saveMyPlaces } from "../src/api";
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

const prepped = (street: string, lat: number, lon: number): CsvRow => ({
  street,
  city: "",
  state: "",
  address: street,
  customId: "",
  lat,
  lon,
});

const pinDrawer = () => screen.getByRole("complementary", { name: "Pin list" });
const card = (nth: number) =>
  pinDrawer().querySelector<HTMLElement>(`.pin-card:nth-of-type(${nth})`)!;
const pinNames = () =>
  Array.from(document.getElementById("location-details")!.querySelectorAll(".pin-name")).map(
    (el) => el.textContent,
  );

/** A Places row's checkbox by the name the row reads — a folder's carries its
 *  count on the end ("ATR (Volume Class) (2)"), which is the document's
 *  business rather than this test's. */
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

/** Rename a row the way Google Earth does: its menu, then the field. */
async function renameRow(label: string, typed: string): Promise<void> {
  const user = userEvent.setup();
  fireEvent.contextMenu(placesRow(label), { clientX: 40, clientY: 40 });
  await user.click(screen.getByRole("menuitem", { name: "Rename" }));
  const field = screen.getByRole("textbox", { name: `Rename ${label}` });
  await user.clear(field);
  await user.type(field, typed);
  await user.keyboard("{Enter}");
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

const tick = (details: HTMLElement, ...names: string[]) =>
  names.reduce(
    (chain, name) =>
      chain.then(() =>
        userEvent.click(within(details).getByRole("checkbox", { name })),
      ),
    Promise.resolve(),
  );

/**
 * Four counters from a location list, all ATR, all doing Volume and Class,
 * and the last one doing Speed as well — the example from the client's own
 * naming convention. Leaves the Places panel open.
 */
async function fourCounters(): Promise<void> {
  const user = userEvent.setup();
  vi.mocked(parseCsvFile).mockResolvedValue({
    rows: [
      prepped("Main St & Broad St", 40.6, -73.9),
      prepped("Elm St & Oak Ave", 40.61, -73.91),
      prepped("Creek Rd & 5th", 40.62, -73.92),
      prepped("Bon Air St & 1st", 40.63, -73.93),
    ],
  });
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(input, {
    target: { files: [new File(["Location,Coordinates"], "sites.csv", { type: "text/csv" })] },
  });
  await loadEveryLocation();
  await screen.findAllByText(/4 locations added/);

  for (const nth of [1, 2, 3, 4]) {
    // Opened once, retyped and ticked, then closed (DEV-367: the type lives in
    // the details). Held by its id, since retyping can reorder the cards.
    const pinId = card(nth).dataset.pinId!;
    const byId = () => pinDrawer().querySelector<HTMLElement>(`.pin-card[data-pin-id="${pinId}"]`)!;
    await user.selectOptions(await studyTypeSelect(byId()), "ATR");
    await tick(byId(), "Volume", "Class");
    await user.click(within(byId()).getByRole("button", { name: /^Hide details/ }));
  }
  await showDetails(card(4));
  await tick(card(4), "Speed");
  await user.click(within(card(4)).getByRole("button", { name: /^Hide details/ }));
  openPlacesPanel();
}

/** Open a pin card's details again, whatever the pin is now called. */
async function openDetails(nth: number): Promise<HTMLElement> {
  await showDetails(card(nth));
  return card(nth);
}

// Four counters set up through the whole App, each opened, retyped and ticked
// in its details (DEV-367), are among the slowest tests in the suite. They run
// under the shared limit in vite.config.ts, which allows for a busy runner —
// a limit of their own here had capped them at 15 s, and coverage on a busy
// runner went past it (DEV-376).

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
  vi.mocked(saveMyPlaces).mockClear();
  vi.mocked(fetchConfig).mockResolvedValue(CONFIG);
  render(<App />);
  await screen.findByText("Build your KMZ");
});

describe("the ATR folder keeps up with its counters", () => {
  it("takes on what all four share, and leaves the odd one out saying Speed", async () => {
    await fourCounters();
    expect(pinNames()).toEqual(["ATR-001", "ATR-002", "ATR-003", "ATR-004 Speed"]);
    expect(placesBox("ATR (Volume Class)")).toBeInTheDocument();
  });

  it("carries the name it has worked out into the export", async () => {
    await fourCounters();
    await generate();
    expect(exportRequest().studyFolders.ATR).toBe("ATR (Volume Class)");
    // And the pins go with the names the panel is showing.
    expect(exportRequest().pins.map((pin) => pin.nameOverride)).toEqual([
      "ATR-001",
      "ATR-002",
      "ATR-003",
      "ATR-004 Speed",
    ]);
  });
});

describe("renaming a study folder", () => {
  it("shows the typed name in Places at once, and writes it to the file", async () => {
    await fourCounters();
    await renameRow("ATR (Volume Class)", "ATR (48 Hr Volume Class)");

    expect(placesBox("ATR (48 Hr Volume Class)")).toBeInTheDocument();
    await generate();
    expect(exportRequest().studyFolders.ATR).toBe("ATR (48 Hr Volume Class)");
  });

  it("leaves the pins inside it exactly as they were", async () => {
    // A new label, not a new study: no pin is renumbered, reprefixed, or has a
    // box ticked or unticked for it.
    await fourCounters();
    await renameRow("ATR (Volume Class)", "Tube counts");

    expect(pinNames()).toEqual(["ATR-001", "ATR-002", "ATR-003", "ATR-004 Speed"]);
    expect(within(await openDetails(4)).getByRole("checkbox", { name: "Speed" })).toBeChecked();
  });

  it("takes spaces and brackets, and keeps them", async () => {
    await fourCounters();
    await renameRow("ATR (Volume Class)", "ATR (48 Hr Volume Class Speed)");
    expect(placesBox("ATR (48 Hr Volume Class Speed)")).toBeInTheDocument();
  });

  it("is one undo press, and redo puts it back", async () => {
    const user = userEvent.setup();
    await fourCounters();
    await renameRow("ATR (Volume Class)", "Tube counts");

    await user.click(screen.getByRole("button", { name: /^Undo/ }));
    await waitFor(() => expect(placesBox("ATR (Volume Class)")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: /^Redo/ }));
    await waitFor(() => expect(placesBox("Tube counts")).toBeInTheDocument());
  });

  it("gives the folder back to the app when the bare type name is typed", async () => {
    await fourCounters();
    await renameRow("ATR (Volume Class)", "Tube counts");
    await renameRow("Tube counts", "ATR");

    // Back to keeping up: the folder is named from the checkboxes again.
    expect(placesBox("ATR (Volume Class)")).toBeInTheDocument();
  });

  it("keeps the previous name when the field is cancelled or left empty", async () => {
    const user = userEvent.setup();
    await fourCounters();
    fireEvent.contextMenu(placesRow("ATR (Volume Class)"), { clientX: 40, clientY: 40 });
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    const field = screen.getByRole("textbox", { name: "Rename ATR (Volume Class)" });
    await user.clear(field);
    await user.type(field, "   ");
    await user.keyboard("{Enter}");

    expect(placesBox("ATR (Volume Class)")).toBeInTheDocument();
  });

  it("keeps it against the analyst's login, so it is there next session", async () => {
    await fourCounters();
    vi.mocked(saveMyPlaces).mockClear();
    await renameRow("ATR (Volume Class)", "Tube counts");

    await waitFor(
      () =>
        expect(vi.mocked(saveMyPlaces).mock.calls.at(-1)![0].studyFolders).toEqual({
          ATR: "Tube counts",
        }),
      // The write is debounced — a name typed a letter at a time is one save.
      { timeout: 5000 },
    );
  });
});

describe("a renamed folder is still the ATR folder", () => {
  it("takes a pin reclassified back to ATR rather than growing a second one", async () => {
    const user = userEvent.setup();
    await fourCounters();
    await renameRow("ATR (Volume Class)", "Tube counts");
    const type = await studyTypeSelect(card(4));

    await user.selectOptions(type, "OTHER");
    await user.selectOptions(type, "ATR");

    // One folder, under the analyst's name, holding all four again — never a
    // second one called ATR beside it. Folder names only: the pins' own rows
    // (ATR-001…) are on show, since opening card 4 made it the active pin and
    // that unrolls its folder in Places (DEV-377).
    expect(placesLabels().filter((label) => /^ATR(?: \(|$)/.test(label))).toEqual([]);
    expect(placesBox("Tube counts")).toHaveAccessibleName("Tube counts (4)");
  });

  it("names every ATR folder in the document, wherever the pins are filed", async () => {
    // A second location list is a second row in Places, with an ATR folder of
    // its own — and the analyst named the ATR folder, not one of them.
    const user = userEvent.setup();
    await fourCounters();
    await renameRow("ATR (Volume Class)", "Tube counts");

    vi.mocked(parseCsvFile).mockResolvedValue({
      rows: [prepped("Depot Rd & 9th", 40.64, -73.94)],
    });
    fireEvent.change(document.querySelector<HTMLInputElement>('input[type="file"]')!, {
      target: { files: [new File(["Location,Coordinates"], "more.csv", { type: "text/csv" })] },
    });
    await loadEveryLocation();
    await screen.findAllByText(/1 location added/);
    await user.selectOptions(await studyTypeSelect(card(5)), "ATR");

    openPlacesPanel();
    expect(placesLabels().filter((label) => label.startsWith("ATR"))).toEqual([]);
    expect(placesLabels().filter((label) => label === "Tube counts")).toHaveLength(2);
  });
});
