/**
 * The ATR study options, end to end through the real App — DEV-355.
 *
 * Four checkboxes in place of the Duration field and the region's count-type
 * list: Volume, Class and Speed as one group, and "More than 2 lanes" on its
 * own. Everything here is about what an analyst sees and what the export is
 * sent, so it goes through App rather than through PinDetails alone: the point
 * of the change is that the name shown on the card, the name in the Places
 * panel and the name the file carries are one name.
 *
 * The composition rule itself is enumerated combination by combination in
 * src/naming.test.ts, and the same table again in backend/tests/test_naming.py
 * — which is what makes the exported name and the shown one the same name.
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

import { fetchConfig, generateKmz, parseCsvFile } from "../src/api";
import { loadEveryLocation } from "./locationSelectionHelpers";
import { openProjectSetup } from "./projectSetupHelpers";
import { showDetails, studyTypeSelect } from "./pinCardHelpers";

/** Two regions that used to disagree about ATR naming: one that offered a
 *  count-type list and a duration, one that offered neither. The checkboxes
 *  have to be the same four in both. */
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
    { key: "fl", label: "FL & SE" },
    { key: "sc", label: "South Central" },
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

const pinDrawer = () => screen.getByRole("complementary", { name: "Pin list" });
const card = (nth: number) =>
  pinDrawer().querySelector<HTMLElement>(`.pin-card:nth-of-type(${nth})`)!;
const pinNames = () =>
  Array.from(document.getElementById("location-details")!.querySelectorAll(".pin-name")).map(
    (el) => el.textContent,
  );

/**
 * Place two pins from a prepped location list and turn the first into an ATR,
 * with its details open. The one route into the app that needs no map.
 *
 * `withCompany` makes the second pin an ATR too, with nothing ticked. The two
 * counters then share no study option, so the ATR folder has nothing to say
 * for them (DEV-356) and the first pin's name carries every word its own boxes
 * ask for — which is what the naming tests below are about. What the folder
 * takes on when the counters *do* agree is tests/studyFolders.test.ts's.
 */
async function anAtrPinWithItsDetailsOpen(withCompany = false): Promise<HTMLElement> {
  const user = userEvent.setup();
  vi.mocked(parseCsvFile).mockResolvedValue({
    rows: [prepped("Main St & Broad St", 40.6, -73.9), prepped("Elm St & Oak Ave", 40.61, -73.91)],
  });
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(input, {
    target: { files: [new File(["Location,Coordinates"], "sites.csv", { type: "text/csv" })] },
  });
  await loadEveryLocation();
  await screen.findAllByText(/2 locations added/);

  await user.selectOptions(await studyTypeSelect(card(1)), "ATR");
  if (withCompany) {
    await user.selectOptions(await studyTypeSelect(card(2)), "ATR");
  }
  await showDetails(card(1));
  return card(1);
}

const box = (details: HTMLElement, name: string) =>
  within(details).getByRole("checkbox", { name });

/** Type a name of one's own over the pin's, and settle it the way a blur does. */
async function rename(details: HTMLElement, name: string): Promise<void> {
  const user = userEvent.setup();
  const field = within(details).getByLabelText(/^Name for/);
  await user.clear(field);
  await user.type(field, name);
  fireEvent.blur(field);
}

const tick = (details: HTMLElement, ...names: string[]) =>
  names.reduce(
    (chain, name) => chain.then(() => userEvent.click(box(details, name))),
    Promise.resolve(),
  );

const exportRequest = (): ExportRequest => vi.mocked(generateKmz).mock.calls.at(-1)![0];

async function generate(): Promise<void> {
  const user = userEvent.setup();
  vi.mocked(generateKmz).mockResolvedValue(new Blob(["kmz"]));
  URL.createObjectURL = vi.fn(() => "blob:export");
  URL.revokeObjectURL = vi.fn();
  // A region has to be chosen before anything can be exported at all.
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

beforeEach(async () => {
  cleanup();
  vi.mocked(generateKmz).mockReset();
  vi.mocked(fetchConfig).mockResolvedValue(CONFIG);
  render(<App />);
  await screen.findByText("Build your KMZ");
});

describe("the ATR panel's controls", () => {
  it("offers the four checkboxes and neither retired field", async () => {
    const details = await anAtrPinWithItsDetailsOpen();

    for (const name of ["Volume", "Class", "Speed", "More than 2 lanes"]) {
      expect(box(details, name)).toBeInTheDocument();
    }
    expect(within(details).queryByText("Duration")).not.toBeInTheDocument();
    expect(within(details).queryByText("Count type")).not.toBeInTheDocument();
    expect(within(details).queryByPlaceholderText(/HR/)).not.toBeInTheDocument();
  });

  it("offers the same four in a region that used to offer none", async () => {
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText("Region"), "sc");
    const details = await anAtrPinWithItsDetailsOpen();

    for (const name of ["Volume", "Class", "Speed", "More than 2 lanes"]) {
      expect(box(details, name)).toBeInTheDocument();
    }
  });

  it("groups Volume, Class and Speed, and leaves the lane count outside", async () => {
    const details = await anAtrPinWithItsDetailsOpen();
    const group = within(details).getByRole("group", { name: "Study options" });

    expect(
      within(group)
        .getAllByRole("checkbox")
        .map((el) => el.closest("label")!.textContent),
    ).toEqual(["Volume", "Class", "Speed"]);
    // Its own question — the road, not the count — so it stands apart.
    expect(within(group).queryByRole("checkbox", { name: "More than 2 lanes" })).toBeNull();
    expect(box(details, "More than 2 lanes")).toBeInTheDocument();
  });

  it("starts every box unticked, leaving the pin named ATR-001", async () => {
    const details = await anAtrPinWithItsDetailsOpen();

    for (const name of ["Volume", "Class", "Speed", "More than 2 lanes"]) {
      expect(box(details, name)).not.toBeChecked();
    }
    expect(pinNames()).toEqual(["ATR-001", "TMC-002"]);
  });
});

describe("what the ATR checkboxes name a pin", () => {
  it("adds each option as it is ticked, and takes it away again", async () => {
    const details = await anAtrPinWithItsDetailsOpen(true);

    await tick(details, "Class");
    expect(pinNames()[0]).toBe("ATR-001 Class");

    await tick(details, "Speed");
    expect(pinNames()[0]).toBe("ATR-001 Class Speed");

    await tick(details, "Class");
    expect(pinNames()[0]).toBe("ATR-001 Speed");

    // Nothing left ticked: back to the bare number it started as.
    await tick(details, "Speed");
    expect(pinNames()[0]).toBe("ATR-001");
  });

  it("writes them in order however they were ticked", async () => {
    const details = await anAtrPinWithItsDetailsOpen(true);
    await tick(details, "Speed", "Volume", "Class");
    expect(pinNames()[0]).toBe("ATR-001 Volume Class Speed");
  });

  it("puts (Large) last, and alone when nothing else is ticked", async () => {
    const details = await anAtrPinWithItsDetailsOpen(true);

    await tick(details, "More than 2 lanes");
    expect(pinNames()[0]).toBe("ATR-001 (Large)");

    await tick(details, "Volume", "Class", "Speed");
    expect(pinNames()[0]).toBe("ATR-001 Volume Class Speed (Large)");
  });

  it("renames the pin everywhere the app shows it", async () => {
    const details = await anAtrPinWithItsDetailsOpen(true);
    await tick(details, "Volume", "More than 2 lanes");

    // The card's own header, the details' Name field, and the Places row.
    expect(pinNames()[0]).toBe("ATR-001 Volume (Large)");
    expect(within(card(1)).getByLabelText(/^Name for/)).toHaveValue("ATR-001 Volume (Large)");
    expect(
      screen.getByRole("button", { name: "Hide details for ATR-001 Volume (Large)" }),
    ).toBeInTheDocument();
  });

  it("keeps a typed name and still shows the options ticked after it", async () => {
    // The name an analyst typed is theirs and stays; the option words in it are
    // the app's and move with the boxes. Renaming a counter must not be the
    // thing that stops you correcting the study you named it for.
    const details = await anAtrPinWithItsDetailsOpen();
    await rename(details, "Creek Rd count");

    await tick(details, "Volume");
    expect(pinNames()[0]).toBe("Creek Rd count Volume");

    await tick(details, "Speed");
    expect(pinNames()[0]).toBe("Creek Rd count Volume Speed");

    // Ticked by mistake: unticking takes the word away again, name intact.
    await tick(details, "Volume");
    expect(pinNames()[0]).toBe("Creek Rd count Speed");

    await tick(details, "More than 2 lanes");
    expect(pinNames()[0]).toBe("Creek Rd count Speed (Large)");

    // And with every box clear, the typed name is exactly what was typed.
    await tick(details, "Speed", "More than 2 lanes");
    expect(pinNames()[0]).toBe("Creek Rd count");
  });

  it("does not write a word the typed name already has", async () => {
    // Rename a pin while Volume is ticked and the name no longer ends in the
    // app's own " Volume" — ticking anything used to bolt a second Volume on,
    // and a box clicked twice left the name growing each time.
    const details = await anAtrPinWithItsDetailsOpen();
    await tick(details, "Volume");
    await rename(details, "Volume Rd at 5th");

    await tick(details, "Class");
    expect(pinNames()[0]).toBe("Volume Rd at 5th Class");

    // Ticked and unticked again: the name is exactly where it was.
    await tick(details, "Volume", "Volume");
    expect(pinNames()[0]).toBe("Volume Rd at 5th Class");

    await tick(details, "Class");
    expect(pinNames()[0]).toBe("Volume Rd at 5th");
  });

  it("rewrites a typed name in one undo step, not two", async () => {
    const details = await anAtrPinWithItsDetailsOpen();
    await rename(details, "Creek Rd count");
    await tick(details, "Class");

    expect(pinNames()[0]).toBe("Creek Rd count Class");
    await userEvent.click(screen.getByRole("button", { name: /^Undo/ }));
    await waitFor(() => expect(pinNames()[0]).toBe("Creek Rd count"));
    expect(box(card(1), "Class")).not.toBeChecked();
  });

  it("sends the export the typed name the card is showing", async () => {
    const details = await anAtrPinWithItsDetailsOpen();
    await rename(details, "Creek Rd count");
    await tick(details, "Volume", "More than 2 lanes");
    expect(pinNames()[0]).toBe("Creek Rd count Volume (Large)");

    await generate();
    expect(exportRequest().pins[0]).toMatchObject({
      nameOverride: "Creek Rd count Volume (Large)",
      atrVolume: true,
      atrLarge: true,
    });
  });

  it("sends the export exactly what was ticked", async () => {
    // The backend composes the exported name from these four fields with the
    // same rule the panel just previewed (backend/app/naming.py), so what
    // reaches the file is what the card is showing.
    const details = await anAtrPinWithItsDetailsOpen(true);
    await tick(details, "Volume", "Speed", "More than 2 lanes");
    expect(pinNames()[0]).toBe("ATR-001 Volume Speed (Large)");

    await generate();
    expect(exportRequest().pins[0]).toMatchObject({
      type: "ATR",
      atrVolume: true,
      atrClass: false,
      atrSpeed: true,
      atrLarge: true,
    });
  });

  it("keeps what was ticked when the region changes", async () => {
    const user = userEvent.setup();
    const details = await anAtrPinWithItsDetailsOpen(true);
    await tick(details, "Volume", "Class");

    await user.selectOptions(screen.getByLabelText("Region"), "sc");
    expect(pinNames()[0]).toBe("ATR-001 Volume Class");
    expect(box(card(1), "Volume")).toBeChecked();
    expect(box(card(1), "Class")).toBeChecked();
  });
});
