/**
 * ATR pin colors, end to end through the real App — DEV-357.
 *
 * Every ATR pin carries its own pushpin color, red, green or purple, in every
 * region. Ticking a study option picks it — Speed green, Volume red, Class
 * purple, with Speed winning over the other two and Volume over Class — and the
 * Pin color swatches choose another by hand. What is checked here is what the
 * analyst sees: the swatches, the card and the export saying the same thing,
 * one pin's color never moving another's, and undo taking a color back like
 * any other edit.
 *
 * The rule on its own is tests/atrPinColors.test.tsx's; the pushpin each color
 * is written as in the file is backend/tests'.
 *
 * No Google Maps here (the ./maps mock refuses to load one), so the pins come
 * in from a prepped location list — the one route into the app that needs no
 * map to place a pin.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../src/App";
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

import { fetchConfig, fetchMyPlaces, generateKmz, parseCsvFile } from "../src/api";
import { loadEveryLocation } from "./locationSelectionHelpers";
import { openProjectSetup } from "./projectSetupHelpers";
import { showDetails, studyTypeSelect } from "./pinCardHelpers";

/** South Central was the one region with a red/green toggle; the swatches have
 *  to be the same three in it and everywhere else. */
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

/** What each swatch, and the card of a pin wearing it, is drawn in. */
const HEX: Record<string, string> = { Green: "#3db87a", Red: "#e05555", Purple: "#8e44ad" };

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
const cardFor = (pinId: string) =>
  pinDrawer().querySelector<HTMLElement>(`.pin-card[data-pin-id="${pinId}"]`)!;
const pinNames = () =>
  Array.from(document.getElementById("location-details")!.querySelectorAll(".pin-name")).map(
    (el) => el.textContent,
  );
const undoButton = () => screen.getByRole("button", { name: /^(Undo|Nothing to undo)/ });
const redoButton = () => screen.getByRole("button", { name: /^(Redo|Nothing to redo)/ });

const colorGroup = (details: HTMLElement) =>
  within(details).getByRole("radiogroup", { name: "Pin color" });
const swatch = (details: HTMLElement, label: string) =>
  within(colorGroup(details)).getByRole("radio", { name: label });
/** The swatches that read as picked — exactly one, for a pin wearing a color. */
const picked = (details: HTMLElement) =>
  within(colorGroup(details))
    .getAllByRole("radio")
    .filter((el) => el.getAttribute("aria-checked") === "true")
    .map((el) => el.getAttribute("aria-label"));
const box = (details: HTMLElement, name: string) =>
  within(details).getByRole("checkbox", { name });

const tick = (details: HTMLElement, ...names: string[]) =>
  names.reduce(
    (chain, name) => chain.then(() => userEvent.click(box(details, name))),
    Promise.resolve(),
  );

/** Show a card's details, whatever it is called by now. */
async function openDetails(details: HTMLElement): Promise<void> {
  await showDetails(details);
}

/** The pin wears `label` everywhere the panel shows it: its swatch is the one
 *  picked, and its card's edge is drawn in it. */
function expectWearing(details: HTMLElement, label: string): void {
  expect(picked(details)).toEqual([label]);
  expect(details).toHaveStyle({ borderLeftColor: HEX[label] });
}

async function start(): Promise<void> {
  render(<App />);
  await screen.findByText("Build your KMZ");
}

/**
 * Two pins from a prepped location list, both made ATR, with the first one's
 * details open. Two, so a color can be shown to stay on the pin it was given
 * to — and so the ATR folder, which speaks for what every counter shares
 * (DEV-356), leaves each pin's own name to carry its own options.
 */
async function twoAtrPins(): Promise<HTMLElement> {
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
  await user.selectOptions(await studyTypeSelect(card(2)), "ATR");
  expect(pinNames()).toEqual(["ATR-001", "ATR-002"]);
  await openDetails(card(1));
  return card(1);
}

const exportRequest = (): ExportRequest => vi.mocked(generateKmz).mock.calls.at(-1)![0];
/** Each exported pin's color, by the place it was uploaded as. */
const exportedColors = () =>
  Object.fromEntries(exportRequest().pins.map((pin) => [pin.origName, pin.atrColorKey]));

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

beforeEach(() => {
  cleanup();
  vi.mocked(generateKmz).mockReset();
  vi.mocked(fetchConfig).mockResolvedValue(CONFIG);
});

describe("the Pin color control", () => {
  it.each(["fl", "sc"])("offers Green, Red and Purple on an ATR pin in region %s", async (key) => {
    await start();
    await userEvent.selectOptions(screen.getByLabelText("Region"), key);
    const details = await twoAtrPins();

    expect(within(colorGroup(details)).getAllByRole("radio").map((el) => el.getAttribute("aria-label"))).toEqual([
      "Green",
      "Red",
      "Purple",
    ]);
  });

  it("starts every new ATR pin red, on its swatches and its card", async () => {
    await start();
    const details = await twoAtrPins();
    expectWearing(details, "Red");
  });

  it("replaces South Central's old speed toggle rather than sitting beside it", async () => {
    await start();
    await userEvent.selectOptions(screen.getByLabelText("Region"), "sc");
    const details = await twoAtrPins();

    expect(within(details).queryByText(/speed requested/i)).toBeNull();
    expect(within(details).queryByText(/Red pin \(standard\)/)).toBeNull();
    // Four checkboxes and no fifth: the study options and the lane count.
    expect(within(details).getAllByRole("checkbox", { name: /^(?!Select )/ })).toHaveLength(4);
  });

  it("is an ATR pin's alone", async () => {
    await start();
    await twoAtrPins();
    const pinId = card(2).dataset.pinId!;
    await userEvent.selectOptions(await studyTypeSelect(cardFor(pinId)), "TMC");
    await openDetails(cardFor(pinId));

    expect(within(cardFor(pinId)).getByText("Duration")).toBeInTheDocument();
    expect(within(cardFor(pinId)).queryByRole("radiogroup", { name: "Pin color" })).toBeNull();
  });
});

describe("ticking a study option picks the color", () => {
  // The rule, row for row, ticked in the order written.
  it.each([
    [["Volume", "Class", "Speed"], "Green"],
    [["Volume", "Speed"], "Green"],
    [["Class", "Speed"], "Green"],
    [["Speed", "Class"], "Green"],
    [["Volume", "Class"], "Red"],
    [["Class", "Volume"], "Red"],
    [["Speed"], "Green"],
    [["Volume"], "Red"],
    [["Class"], "Purple"],
  ])("%j is %s", async (ticked, color) => {
    await start();
    const details = await twoAtrPins();
    await tick(details, ...ticked);
    expectWearing(details, color);
  });

  it("follows the boxes back down as they are unticked", async () => {
    await start();
    const details = await twoAtrPins();
    await tick(details, "Volume", "Class", "Speed");
    expectWearing(details, "Green");

    await tick(details, "Speed");
    expectWearing(details, "Red");

    await tick(details, "Volume");
    expectWearing(details, "Purple");

    // Nothing ticked: back to the red every ATR pin starts as.
    await tick(details, "Class");
    expectWearing(details, "Red");
  });

  it("leaves More than 2 lanes out of it", async () => {
    await start();
    const details = await twoAtrPins();
    await tick(details, "Class", "More than 2 lanes");
    expectWearing(details, "Purple");

    await tick(details, "More than 2 lanes");
    expectWearing(details, "Purple");
  });
});

describe("picking a color by hand", () => {
  it("repaints the pin and changes nothing else about it", async () => {
    await start();
    const details = await twoAtrPins();
    await tick(details, "Volume", "Class");
    const names = pinNames();
    expectWearing(details, "Red");

    await userEvent.click(swatch(details, "Purple"));

    expectWearing(details, "Purple");
    expect(pinNames()).toEqual(names);
    expect(box(details, "Volume")).toBeChecked();
    expect(box(details, "Class")).toBeChecked();
    expect(box(details, "Speed")).not.toBeChecked();
  });

  it("survives the lane checkbox being ticked", async () => {
    await start();
    const details = await twoAtrPins();
    await userEvent.click(swatch(details, "Green"));
    await tick(details, "More than 2 lanes");

    expectWearing(details, "Green");
  });

  it("gives way to the next study ticked, which picks by the rule again", async () => {
    await start();
    const details = await twoAtrPins();
    await tick(details, "Volume");
    await userEvent.click(swatch(details, "Purple"));
    expectWearing(details, "Purple");

    await tick(details, "Speed");
    expectWearing(details, "Green");
  });

  it("changes only the pin it was picked on", async () => {
    await start();
    const first = await twoAtrPins();
    await openDetails(card(2));
    const second = card(2);

    await userEvent.click(swatch(first, "Purple"));
    expectWearing(first, "Purple");
    expectWearing(second, "Red");

    await tick(second, "Speed");
    expectWearing(second, "Green");
    expectWearing(first, "Purple");
  });

  it("is not a step to undo when the pin already wears it", async () => {
    await start();
    const details = await twoAtrPins();
    const before = undoButton().getAttribute("aria-label");

    await userEvent.click(swatch(details, "Red"));

    expect(undoButton()).toHaveAccessibleName(before!);
  });
});

describe("undo and redo", () => {
  it("take a picked color back and put it back again", async () => {
    await start();
    const details = await twoAtrPins();
    await userEvent.click(swatch(details, "Purple"));
    expect(undoButton()).toHaveAccessibleName("Undo editing ATR-001");

    await userEvent.click(undoButton());
    await waitFor(() => expectWearing(card(1), "Red"));

    await userEvent.click(redoButton());
    await waitFor(() => expectWearing(card(1), "Purple"));
  });

  it("take a ticked study and the color it picked back as one step", async () => {
    await start();
    const details = await twoAtrPins();
    await userEvent.click(swatch(details, "Purple"));
    await tick(details, "Speed");
    expectWearing(details, "Green");

    await userEvent.click(undoButton());
    await waitFor(() => expect(box(card(1), "Speed")).not.toBeChecked());
    // Back to the color picked by hand before the box was ticked.
    expectWearing(card(1), "Purple");
  });
});

describe("the export", () => {
  it("is sent each pin's own color, the same one the app shows", async () => {
    await start();
    const first = await twoAtrPins();
    await openDetails(card(2));
    const second = card(2);
    await tick(first, "Class");
    await userEvent.click(swatch(second, "Green"));

    await generate();

    expect(exportedColors()).toEqual({ "Main St & Broad St": "purple", "Elm St & Oak Ave": "grn" });
    expect(exportRequest().pins.some((pin) => "speedRequest" in pin)).toBe(false);
  });
});

describe("retyping", () => {
  it("starts a pin retyped out of ATR and back again red", async () => {
    const user = userEvent.setup();
    await start();
    const details = await twoAtrPins();
    const pinId = details.dataset.pinId!;
    await tick(details, "Class");
    expectWearing(details, "Purple");

    await user.selectOptions(await studyTypeSelect(cardFor(pinId)), "TMC");
    await user.selectOptions(await studyTypeSelect(cardFor(pinId)), "ATR");
    const back = cardFor(pinId);
    if (!within(back).queryByRole("radiogroup", { name: "Pin color" })) await openDetails(back);

    expectWearing(back, "Red");
    expect(box(back, "Class")).not.toBeChecked();
  });
});

describe("a pin saved before ATR colors", () => {
  /** What a server from before DEV-357 hands back: no color, only the flag. */
  const saved = (origName: string, speedRequest: boolean): Pin => {
    const { atrColorKey: _dropped, ...rest } = {
      ...newPin(40.6, -73.9, origName, "blue"),
      type: "ATR" as const,
    };
    return { ...rest, speedRequest } as unknown as Pin;
  };

  const savedDocument = (pins: Pin[]): MyPlacesDocument => ({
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

  it("comes back the color it was showing, and is exported in it", async () => {
    vi.mocked(fetchMyPlaces).mockResolvedValueOnce({
      saved: true,
      document: savedDocument([saved("Speed site", true), saved("Volume site", false)]),
    });
    await start();
    await waitFor(() => expect(pinNames()).toEqual(["ATR-001", "ATR-002"]));

    await openDetails(card(1));
    await openDetails(card(2));
    expectWearing(card(1), "Green");
    expectWearing(card(2), "Red");

    await generate();
    expect(exportedColors()).toEqual({ "Speed site": "grn", "Volume site": "red" });
  });
});
