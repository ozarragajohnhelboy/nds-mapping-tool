/**
 * Camera, Person and Location Notes, end to end through the real App — DEV-365.
 *
 * Every study type's card has the three; each pin keeps its own; a change of
 * study type keeps them; and they go wherever the pin goes — this browser's
 * Temporary Places, My Places on the server, and the export request, which is
 * what the CSV export will read them from. A TMC pin's count of people is the
 * one it had in its old Persons field, and still reaches its name.
 *
 * The rules and the card alone are tests/locationDetails.test.tsx's.
 *
 * No Google Maps here (the ./maps mock refuses to load one), so the pins come
 * in from a prepped location list — the one route into the app that needs no
 * map to place a pin — or back from My Places.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../src/App";
import { loadTemporary } from "../src/places";
import { newPin } from "../src/types";
import type { AppConfig, CsvRow, ExportRequest, MyPlacesDocument, Pin } from "../src/types";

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

import { fetchConfig, fetchMyPlaces, generateKmz, parseCsvFile, saveMyPlaces } from "../src/api";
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

const NOTES = 'Gate code 4471.\nAsk for "Sam" — park on the east side & walk in.';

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
const pinNames = () =>
  Array.from(document.getElementById("location-details")!.querySelectorAll(".pin-name")).map(
    (el) => el.textContent,
  );
const undoButton = () => screen.getByRole("button", { name: /^(Undo|Nothing to undo)/ });

/** A card's three location details, as the boxes read. */
const detailsOf = (details: HTMLElement) => ({
  camera: within(details).getByLabelText<HTMLInputElement>("Camera").value,
  person: within(details).getByLabelText<HTMLInputElement>("Person").value,
  notes: within(details).getByLabelText<HTMLTextAreaElement>("Location Notes").value,
});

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

/** Show a card's details, unless they are showing already. */
async function openDetails(details: HTMLElement): Promise<void> {
  await showDetails(details);
}

async function setType(details: HTMLElement, type: string): Promise<void> {
  await userEvent.selectOptions(await studyTypeSelect(details), type);
}

/** Type into one of a card's location details, over whatever it held. */
async function fill(details: HTMLElement, label: string, text: string): Promise<void> {
  const box = within(details).getByLabelText(label);
  await userEvent.clear(box);
  if (text) await userEvent.type(box, text);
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

const savedDoc = (pins: Pin[]): MyPlacesDocument => ({
  pins,
  polygons: [],
  paths: [],
  cameras: [],
  icons: [],
  routes: [],
  files: [],
  folders: [],
  region: "",
});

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
  vi.mocked(generateKmz).mockReset();
  vi.mocked(saveMyPlaces).mockClear();
  vi.mocked(fetchConfig).mockResolvedValue(CONFIG);
});

describe("every pin's card", () => {
  it("has Camera, Person and Location Notes, whatever the study type", async () => {
    await start();
    await importSites(4);
    await setType(card(2), "ATR");
    await setType(card(3), "DWY");
    await setType(card(4), "OTHER");

    for (const nth of [1, 2, 3, 4]) {
      await openDetails(card(nth));
      expect(detailsOf(card(nth))).toEqual({ camera: "", person: "", notes: "" });
    }
    // Each type's own settings are still there beside them.
    expect(within(card(1)).getByPlaceholderText("e.g. 6HR, 48HR")).toBeInTheDocument();
    expect(within(card(2)).getByRole("group", { name: "Study options" })).toBeInTheDocument();
    expect(within(card(4)).getByRole("radiogroup", { name: "Pin color" })).toBeInTheDocument();
  });
});

describe("a pin's location details", () => {
  it("are its own: filling one card leaves the other's alone", async () => {
    await start();
    await importSites(2);
    await openDetails(card(1));
    await openDetails(card(2));

    await fill(card(1), "Camera", "2");
    await fill(card(1), "Location Notes", "North leg only");
    await fill(card(2), "Person", "0");

    expect(detailsOf(card(1))).toEqual({ camera: "2", person: "", notes: "North leg only" });
    expect(detailsOf(card(2))).toEqual({ camera: "", person: "0", notes: "" });
  });

  it("refuse anything but a whole number in a count", async () => {
    await start();
    await importSites(1);
    await openDetails(card(1));
    await fill(card(1), "Camera", "3");

    await userEvent.type(within(card(1)).getByLabelText("Camera"), "-.x");
    expect(detailsOf(card(1)).camera).toBe("3");
  });

  it("are one undo step per field, however many keys it took", async () => {
    await start();
    await importSites(1);
    await openDetails(card(1));
    await fill(card(1), "Camera", "12");

    expect(undoButton()).toHaveAccessibleName(/^Undo editing TMC-001/);
    await userEvent.click(undoButton());
    await waitFor(() => expect(detailsOf(card(1)).camera).toBe(""));
  });

  it("survive every change of study type, and the fields stay", async () => {
    await start();
    await importSites(1);
    const pinId = card(1).dataset.pinId!;
    await openDetails(cardFor(pinId));
    await fill(cardFor(pinId), "Camera", "1");
    await fill(cardFor(pinId), "Person", "2");
    await fill(cardFor(pinId), "Location Notes", "Busy at 8am");
    // The person count stays out of the name (DEV-367).
    expect(pinNames()).toEqual(["TMC-001"]);

    // Unassigned is not offered once a pin has a study type (DEV-367).
    for (const type of ["ATR", "DWY", "OTHER", "TMC"]) {
      await setType(cardFor(pinId), type);
      await openDetails(cardFor(pinId));
      expect(detailsOf(cardFor(pinId))).toEqual({ camera: "1", person: "2", notes: "Busy at 8am" });
    }
    // Back on TMC, still not in the name.
    expect(pinNames()).toEqual(["TMC-001"]);
  });

  it("are kept in this browser's Temporary Places", async () => {
    await start();
    await importSites(1);
    await openDetails(card(1));
    await fill(card(1), "Camera", "0");
    await fill(card(1), "Person", "4");
    await fill(card(1), "Location Notes", "Two lines{Enter}of notes");

    await waitFor(() =>
      expect(loadTemporary().contents.pins.map((p) => [p.cameraCount, p.persons, p.locationNotes])).toEqual([
        [0, 4, "Two lines\nof notes"],
      ]),
    );
  });

  it("go to the export with the pin, for the CSV export to read", async () => {
    await start();
    await importSites(2);
    await setType(card(2), "ATR");
    await openDetails(card(1));
    await openDetails(card(2));
    await fill(card(1), "Camera", "2");
    await fill(card(1), "Person", "3");
    await fill(card(2), "Location Notes", "Speed hump nearby");

    await generate();

    expect(
      exportRequest().pins.map((p) => [p.type, p.cameraCount, p.persons, p.locationNotes]),
    ).toEqual([
      ["TMC", 2, 3, ""],
      ["ATR", null, null, "Speed hump nearby"],
    ]);
  });
});

describe("My Places", () => {
  const kept = (over: Partial<Pin>): Pin => ({
    ...newPin(40.6, -73.9, "Kept", "blue"),
    seq: 1,
    ...over,
  });

  /** Written before DEV-365: no camera count, no notes, and the person count
   *  every pin was made with. */
  const olderAtr = (): Pin => {
    const { cameraCount: _cams, locationNotes: _notes, ...rest } = kept({
      id: "older-atr",
      origName: "Older ATR",
      type: "ATR",
      persons: 1,
      lat: 40.61,
    });
    return rest as Pin;
  };

  it("brings them back at sign-in, and saves the next edit", async () => {
    vi.mocked(fetchMyPlaces).mockResolvedValueOnce({
      saved: true,
      document: savedDoc([
        kept({ id: "tmc", origName: "Kept TMC", persons: 3, cameraCount: 1, locationNotes: NOTES }),
        olderAtr(),
      ]),
    });
    await start();
    await waitFor(() => expect(pinNames()).toEqual(["TMC-001", "ATR-001"]));

    await openDetails(cardFor("tmc"));
    expect(detailsOf(cardFor("tmc"))).toEqual({ camera: "1", person: "3", notes: NOTES });
    // An ATR pin never had a Persons field: the 1 it was saved with was only
    // ever a default, and shows as no count at all.
    await openDetails(cardFor("older-atr"));
    expect(detailsOf(cardFor("older-atr"))).toEqual({ camera: "", person: "", notes: "" });

    vi.mocked(saveMyPlaces).mockClear();
    await fill(cardFor("older-atr"), "Camera", "0");

    await waitFor(
      () => {
        const sent = vi.mocked(saveMyPlaces).mock.calls.at(-1)?.[0];
        expect(sent?.pins.map((p) => [p.id, p.cameraCount, p.persons, p.locationNotes])).toEqual([
          ["tmc", 1, 3, NOTES],
          ["older-atr", 0, null, ""],
        ]);
      },
      { timeout: 4000 },
    );
  });
});
