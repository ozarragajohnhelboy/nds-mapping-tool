/**
 * One output filename convention, in every region — DEV-354.
 *
 * The app used to hand South Central one template and everywhere else another,
 * and swapped them under the analyst when the region changed. There is one now:
 * it is what the field opens on, what reset comes back to wherever you are
 * working, and what the download is actually called once the placeholders have
 * been typed over. No Google Maps here (the ./maps mock refuses to load one),
 * so the pins come in from a prepped location list — the one route into the app
 * that needs no map — which is all this needs to unlock the export step.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../src/App";
import { exportFileName, safeFileStem } from "../src/naming";
import type { AppConfig, CsvRow } from "../src/types";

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

import { fetchConfig, generateKmz, parseCsvFile } from "../src/api";
import { loadEveryLocation } from "./locationSelectionHelpers";
import { openProjectSetup } from "./projectSetupHelpers";

/** What the backend serves as defaultFilenameTemplate — constants.py's
 *  DEFAULT_FILENAME_TEMPLATE, spelled out here so a change to the convention
 *  has to be made on purpose in both places. */
const TEMPLATE = "MAP_(Firm)_(Client Name)_(City/State)_(Dates)_v#";

/** Two regions that used to disagree about this, so a switch between them is
 *  the switch worth testing. */
const CONFIG: AppConfig = {
  version: "4.0.0-test",
  googleMapsApiKey: "test-key",
  defaultRegion: "",
  defaultFilenameTemplate: TEMPLATE,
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
    {
      key: "sc",
      label: "South Central",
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

const filenameField = () =>
  screen.getByRole("textbox", { name: "Output filename" }) as HTMLInputElement;
const resetButton = () =>
  screen.getByRole("button", { name: "Reset filename to the standard template" });
const regionPicker = () => screen.getByLabelText("Region");

/** Every name the browser has been told to save a file under, newest last. */
const downloads: string[] = [];

async function importLocations(): Promise<void> {
  vi.mocked(parseCsvFile).mockResolvedValue({
    rows: [prepped("Main St & Broad St", 40.6, -73.9)],
  });
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(input, {
    target: { files: [new File(["Location,Coordinates"], "sites.csv", { type: "text/csv" })] },
  });
  await loadEveryLocation();
  await screen.findAllByText(/1 location added/);
  // The list rolled Project Setup up as it landed (DEV-375); everything here
  // happens in its Configure & Export step, so it is opened again.
  openProjectSetup();
}

/** A whole new output filename in the field, in one go. A real analyst types
 *  it, but a filename is 30-odd keystrokes and none of these tests is about
 *  the keyboard — the field is controlled, so one change event is the same
 *  edit and leaves the suite fast enough not to trip over its own timers. */
const typeFilename = (name: string) =>
  fireEvent.change(filenameField(), { target: { value: name } });

async function generate(
  user: ReturnType<typeof userEvent.setup>,
  format: "KMZ" | "KML" = "KMZ",
): Promise<void> {
  const before = downloads.length;
  vi.mocked(generateKmz).mockResolvedValue(new Blob(["kmz"]));
  await user.click(screen.getByRole("button", { name: format }));
  await user.click(screen.getByRole("button", { name: `Generate & Download ${format}` }));
  await waitFor(() => expect(downloads.length).toBeGreaterThan(before));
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
  // The download itself: the app names an <a download> and clicks it, so this
  // is the name the analyst's machine would save the file under.
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  };
});

beforeEach(async () => {
  cleanup();
  downloads.length = 0;
  vi.mocked(generateKmz).mockReset();
  vi.mocked(fetchConfig).mockResolvedValue(CONFIG);
  URL.createObjectURL = vi.fn(() => "blob:export");
  URL.revokeObjectURL = vi.fn();
  render(<App />);
  await screen.findByText("Build your KMZ");
});

describe("the shared output filename template", () => {
  it("is what the field opens on, before any region is picked", async () => {
    expect(filenameField()).toHaveValue(TEMPLATE);
  });

  it("is the same template in every region", async () => {
    const user = userEvent.setup({ delay: null });
    await importLocations();
    for (const region of ["ne", "sc"]) {
      await user.selectOptions(regionPicker(), region);
      await user.click(resetButton());
      expect(filenameField()).toHaveValue(TEMPLATE);
    }
  });

  it("gives an edited filename back untouched when the region changes", async () => {
    const user = userEvent.setup({ delay: null });
    await importLocations();
    await user.selectOptions(regionPicker(), "ne");
    typeFilename("MAP_Kimley_Acme_Austin-TX_2026-09-22_v2");

    await user.selectOptions(regionPicker(), "sc");
    expect(filenameField()).toHaveValue("MAP_Kimley_Acme_Austin-TX_2026-09-22_v2");
    await user.selectOptions(regionPicker(), "ne");
    expect(filenameField()).toHaveValue("MAP_Kimley_Acme_Austin-TX_2026-09-22_v2");
  });

  it("comes back on reset, over a name typed in any region", async () => {
    const user = userEvent.setup({ delay: null });
    await importLocations();
    await user.selectOptions(regionPicker(), "sc");
    typeFilename("whatever the analyst had");
    await user.click(resetButton());
    expect(filenameField()).toHaveValue(TEMPLATE);
  });
});

describe("what the export is saved as", () => {
  it("is the filename in the field, with the chosen extension once", async () => {
    const user = userEvent.setup({ delay: null });
    await importLocations();
    await user.selectOptions(regionPicker(), "ne");
    typeFilename("MAP_Kimley_Acme_Austin-TX_2026-09-22_v2");

    await generate(user, "KMZ");
    expect(downloads.at(-1)).toBe("MAP_Kimley_Acme_Austin-TX_2026-09-22_v2.kmz");
    await generate(user, "KML");
    expect(downloads.at(-1)).toBe("MAP_Kimley_Acme_Austin-TX_2026-09-22_v2.kml");
  });

  it("does not put the extension on twice when the field already carries one", async () => {
    const user = userEvent.setup({ delay: null });
    await importLocations();
    await user.selectOptions(regionPicker(), "ne");
    typeFilename("MAP_Kimley_Acme_Austin-TX_2026-09-22_v2.kmz");

    await generate(user, "KMZ");
    expect(downloads.at(-1)).toBe("MAP_Kimley_Acme_Austin-TX_2026-09-22_v2.kmz");
  });

  it("separates the city and state with something a filesystem will take", async () => {
    const user = userEvent.setup({ delay: null });
    await importLocations();
    await user.selectOptions(regionPicker(), "ne");
    typeFilename("MAP_Kimley_Acme_Austin/TX_2026-09-22_v2");

    await generate(user, "KMZ");
    expect(downloads.at(-1)).toBe("MAP_Kimley_Acme_Austin-TX_2026-09-22_v2.kmz");
    // And the toast promises the name the file actually has, not the typed one.
    expect(
      await screen.findByText(/Saved as MAP_Kimley_Acme_Austin-TX_2026-09-22_v2\.kmz/),
    ).toBeInTheDocument();
  });
});

/**
 * The rules themselves, which backend/app/naming.py mirrors — same cases as
 * its test_a_typed_name_becomes_a_filename, so a change made on one side and
 * not the other shows up as a failing pair rather than a file that downloads
 * under one name and is recorded under another.
 */
describe("a typed name as a filename", () => {
  it.each([
    ["MAP_Kimley_Acme_Austin-TX_2026-09-22_v1", "MAP_Kimley_Acme_Austin-TX_2026-09-22_v1"],
    ["MAP_Kimley_Acme_Austin/TX_2026-09-22_v1", "MAP_Kimley_Acme_Austin-TX_2026-09-22_v1"],
    ['MAP_A:B*C?D"E<F>G|H', "MAP_A-B-C-D-E-F-G-H"],
    ["C:\\Users\\me\\MAP_Acme_v1", "C-Users-me-MAP_Acme_v1"],
    ["MAP_Acme_v1. ", "MAP_Acme_v1"],
    ["", "Output"],
    ["   ", "Output"],
  ])("makes %j safe to save as", (typed, expected) => {
    expect(safeFileStem(typed)).toBe(expected);
  });

  it("leaves the shared template readable, moving only the slash", () => {
    expect(safeFileStem(TEMPLATE)).toBe("MAP_(Firm)_(Client Name)_(City-State)_(Dates)_v#");
  });

  it.each([
    ["MAP_Acme_v1", "kmz", "MAP_Acme_v1.kmz"],
    ["MAP_Acme_v1", "kml", "MAP_Acme_v1.kml"],
    ["MAP_Acme_v1.kmz", "kmz", "MAP_Acme_v1.kmz"],
    ["MAP_Acme_v1.KMZ", "kmz", "MAP_Acme_v1.kmz"],
    // Typed for one format, exported as the other: the extension is the format
    // actually being written, and there is still only one of it.
    ["MAP_Acme_v1.kmz", "kml", "MAP_Acme_v1.kml"],
    // A version is the end of the name, not an extension — ".v2" stays.
    ["MAP_Acme.v2", "kmz", "MAP_Acme.v2.kmz"],
  ])("puts the extension on %j exactly once", (typed, format, expected) => {
    expect(exportFileName(typed, format)).toBe(expected);
  });
});
