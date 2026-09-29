/**
 * The standard import template, end to end through the real App — DEV-359.
 *
 * A location list in the template opens with a header block (Region, Study
 * Type, Date, Client Name, Firm Name, Email Subject, City-State) above its
 * table. The backend reads the block, keeps it out of the rows and matches the
 * Region by the client's field mapping (see backend/tests/test_parse.py); what
 * is tested here is what the browser does with it: Region and Output filename
 * in Configure & Export are filled in from it — a Region the mapping leaves
 * blank puts the picker back on "— choose —", and a blank Date is today — the
 * analyst is told so, and both stay theirs to change before exporting.
 *
 * No Google Maps here (the ./maps mock refuses to load one), so the rows come
 * in prepped — carrying their coordinates — which is the one way into the app
 * that needs no geocoder. The real template's rows are addresses, and are
 * geocoded exactly as any other list's are.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../src/App";
import type { AppConfig, CsvRow, ImportMetadata } from "../src/types";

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

/** constants.py's DEFAULT_FILENAME_TEMPLATE, as /api/config serves it. */
const TEMPLATE = "MAP_(Firm)_(Client Name)_(City/State)_(Dates)_v#";

/** The regions /api/config serves, so "Florida" has the FL & SE to land on. */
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
    { key: "NOCAL", label: "NoCal" },
    { key: "SOCAL", label: "SoCal" },
    { key: "FL_SE", label: "FL & SE" },
    { key: "NE_MIDATL", label: "NE & Mid Atlantic" },
    { key: "SOUTH_CENTRAL", label: "South Central" },
  ],
};

const prepped = (street: string, lat: number, lon: number): CsvRow => ({
  street,
  city: "Newnan",
  state: "GA",
  address: `${street}, Newnan, GA`,
  customId: "",
  lat,
  lon,
});

const LOCATIONS = [
  prepped("US Alt 27 & Bridge St", 33.3807, -84.7997),
  prepped("Airport Rd & W Broad St", 33.3924, -84.7773),
];

/** The screenshot's header block, as the backend reads it. */
const NEWNAN: ImportMetadata = {
  region: "Florida",
  regionKey: "FL_SE",
  studyType: "TMC",
  date: "09.21.2026",
  clientName: "Client",
  firmName: "Firm",
  emailSubject: "FW: 23-072 - April Court, Newnan - turning movement counts",
  cityState: "Newnan, GA",
};

/** A Region the client's field mapping gives no region: blank, "— choose —". */
const MIDWEST: ImportMetadata = { ...NEWNAN, region: "Midwest", regionKey: "" };

const regionPicker = () => screen.getByLabelText("Region") as HTMLSelectElement;
const filenameField = () =>
  screen.getByRole("textbox", { name: "Output filename" }) as HTMLInputElement;
const undoButton = () => screen.getByRole("button", { name: /^(Undo|Nothing to undo)/ });
const generateButton = () => screen.getByRole("button", { name: "Generate & Download KMZ" });
/** What the region picker is showing, the way the analyst reads it. */
const shownRegion = () => regionPicker().selectedOptions[0]?.textContent;
/** Whether the import said this, in the sidebar or a toast. */
const said = (text: RegExp) => screen.queryAllByText(text).length > 0;

/** Every name the browser has been told to save a file under, newest last. */
const downloads: string[] = [];

/** Drop a location list in, as the backend would read it, and wait until the
 *  sidebar reports on *this* file — a toast left by an earlier import in the
 *  same test says "added" too. */
async function dropList(
  response: Awaited<ReturnType<typeof parseCsvFile>>,
  fileName: string,
): Promise<void> {
  vi.mocked(parseCsvFile).mockResolvedValue(response);
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(input, {
    target: { files: [new File(["Region,Florida"], fileName, { type: "text/csv" })] },
  });
  await loadEveryLocation();
  const count = response.rows.length;
  const file = fileName.replace(/\./g, "\\.");
  await screen.findByText(new RegExp(`${count} locations? added.*Drag ${file} onto My Places`));
  // The list rolled Project Setup up as it landed (DEV-375); what the header
  // fills in is in its Configure & Export step, so it is opened again.
  openProjectSetup();
}

const importList = (
  metadata: ImportMetadata | null,
  rows: CsvRow[] = LOCATIONS,
  fileName = "newnan.csv",
) => dropList({ rows, metadata }, fileName);

/** A plain list first, to unlock Configure & Export, and a region picked in it. */
async function earlierListWithRegion(
  user: ReturnType<typeof userEvent.setup>,
  region: string,
): Promise<void> {
  await importList(null, [LOCATIONS[0]], "earlier.csv");
  await user.selectOptions(regionPicker(), region);
}

async function generate(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  const before = downloads.length;
  vi.mocked(generateKmz).mockResolvedValue(new Blob(["kmz"]));
  await user.click(generateButton());
  await waitFor(() => expect(downloads.length).toBeGreaterThan(before));
}

/** What the last export asked the backend for. */
const lastExport = () => vi.mocked(generateKmz).mock.calls.at(-1)![0];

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
  // The download itself: the app names an <a download> and clicks it.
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

afterEach(() => {
  // Only Date was mocked (see "today"), never the timers the app runs on.
  vi.useRealTimers();
});

describe("a file in the standard import template", () => {
  it("fills in Region from the header's Region", async () => {
    await importList(NEWNAN);
    expect(regionPicker()).toHaveValue("FL_SE");
    expect(shownRegion()).toBe("FL & SE");
  });

  it("fills in the output filename from the header", async () => {
    await importList(NEWNAN);
    expect(filenameField()).toHaveValue("MAP_Firm_Client_Newnan-GA_09.21.2026_v#");
  });

  it("makes a pin of every location in the table, and of nothing else", async () => {
    await importList(NEWNAN);
    const names = Array.from(
      document.getElementById("location-details")!.querySelectorAll(".pin-name"),
    ).map((el) => el.textContent);
    expect(names).toEqual(["TMC-001", "TMC-002"]);
  });

  it("says what it filled in, in the file's own word for the region", async () => {
    await importList(NEWNAN);
    expect(
      said(
        /From the file header: Region set to FL & SE \(“Florida”\) and output filename filled in — check both in Configure & Export\./,
      ),
    ).toBe(true);
  });

  it("exports under what it filled in when the analyst changes nothing", async () => {
    const user = userEvent.setup({ delay: null });
    await importList(NEWNAN);
    await generate(user);
    expect(lastExport()).toMatchObject({
      region: "FL_SE",
      fileName: "MAP_Firm_Client_Newnan-GA_09.21.2026_v#",
    });
    expect(downloads.at(-1)).toBe("MAP_Firm_Client_Newnan-GA_09.21.2026_v#.kmz");
  });

  it("leaves both for the analyst to change before exporting", async () => {
    const user = userEvent.setup({ delay: null });
    await importList(NEWNAN);
    await user.selectOptions(regionPicker(), "NE_MIDATL");
    fireEvent.change(filenameField(), {
      target: { value: "MAP_Firm_Client_Newnan-GA_09.21.2026_v2" },
    });

    await generate(user);
    expect(lastExport()).toMatchObject({
      region: "NE_MIDATL",
      fileName: "MAP_Firm_Client_Newnan-GA_09.21.2026_v2",
    });
    expect(downloads.at(-1)).toBe("MAP_Firm_Client_Newnan-GA_09.21.2026_v2.kmz");
  });

  it("writes over a filename typed before the file came in", async () => {
    await importList(null, [LOCATIONS[0]], "earlier.csv");
    fireEvent.change(filenameField(), { target: { value: "whatever was there" } });
    await importList(NEWNAN, [LOCATIONS[1]]);
    expect(filenameField()).toHaveValue("MAP_Firm_Client_Newnan-GA_09.21.2026_v#");
  });

  it("sets the region in the import's own undo step", async () => {
    const user = userEvent.setup({ delay: null });
    await earlierListWithRegion(user, "SOCAL");

    await importList(NEWNAN, [LOCATIONS[1]]);
    expect(regionPicker()).toHaveValue("FL_SE");
    await user.click(undoButton());
    expect(regionPicker()).toHaveValue("SOCAL");
  });

  it("keeps a placeholder, not a null, for a value the header left out", async () => {
    await importList({ ...NEWNAN, clientName: "", firmName: "" });
    expect(filenameField()).toHaveValue("MAP_(Firm)_(Client Name)_Newnan-GA_09.21.2026_v#");
    expect(filenameField().value).not.toMatch(/null|undefined/);
  });
});

describe("a header with no Date", () => {
  it("dates the output filename today", async () => {
    vi.setSystemTime(new Date(2026, 8, 23, 10, 30));
    await importList({ ...NEWNAN, date: "" });
    expect(filenameField()).toHaveValue("MAP_Firm_Client_Newnan-GA_09.23.2026_v#");
    expect(said(/output filename filled in, dated today \(the file gives no Date\)/)).toBe(true);
  });

  it("still fills the filename in when today's date is all it has to give", async () => {
    vi.setSystemTime(new Date(2027, 0, 5, 9, 0));
    await importList({ ...NEWNAN, date: "", clientName: "", firmName: "", cityState: "" });
    expect(filenameField()).toHaveValue("MAP_(Firm)_(Client Name)_(City/State)_01.05.2027_v#");
  });
});

describe("a Region the client's mapping leaves blank", () => {
  it("leaves the Region on “— choose —” and export waiting for one", async () => {
    await importList(MIDWEST);
    expect(regionPicker()).toHaveValue("");
    expect(shownRegion()).toBe("— choose —");
    expect(generateButton()).toBeDisabled();
    // The filename is still filled in: the two are independent.
    expect(filenameField()).toHaveValue("MAP_Firm_Client_Newnan-GA_09.21.2026_v#");
  });

  it("says why, in the file's own word", async () => {
    await importList(MIDWEST);
    expect(
      said(
        /Region left on “— choose —” \(“Midwest” is not a region the app maps\) — pick one in Configure & Export\./,
      ),
    ).toBe(true);
  });

  it("puts the picker back on “— choose —” over a region an earlier file set", async () => {
    const user = userEvent.setup({ delay: null });
    await earlierListWithRegion(user, "SOCAL");
    await importList(MIDWEST, [LOCATIONS[1]]);
    expect(regionPicker()).toHaveValue("");
    // One undo step, as for a region that was matched.
    await user.click(undoButton());
    expect(regionPicker()).toHaveValue("SOCAL");
  });

  it("does the same for a header that gives no Region at all", async () => {
    const user = userEvent.setup({ delay: null });
    await earlierListWithRegion(user, "SOCAL");
    await importList({ ...NEWNAN, region: "", regionKey: "" }, [LOCATIONS[1]]);
    expect(regionPicker()).toHaveValue("");
    expect(said(/Region left on “— choose —” \(the file gives none\)/)).toBe(true);
  });

  it("does not repeat the region's name when the file already used the app's", async () => {
    await importList({ ...NEWNAN, region: "FL & SE" });
    expect(said(/Region set to FL & SE and output filename/)).toBe(true);
  });
});

describe("a plain location list", () => {
  it("fills in neither setting", async () => {
    await importList(null);
    expect(regionPicker()).toHaveValue("");
    expect(filenameField()).toHaveValue(TEMPLATE);
    expect(said(/From the file header/)).toBe(false);
  });

  it("leaves a region the analyst already chose where it is", async () => {
    const user = userEvent.setup({ delay: null });
    await earlierListWithRegion(user, "SOCAL");
    await importList(null, [LOCATIONS[1]], "later.csv");
    expect(regionPicker()).toHaveValue("SOCAL");
  });

  it("behaves the same from an older backend that sends no metadata at all", async () => {
    await dropList({ rows: LOCATIONS }, "plain.csv");
    expect(regionPicker()).toHaveValue("");
    expect(filenameField()).toHaveValue(TEMPLATE);
  });
});
