/**
 * Study-specific street directions, end to end through the real App — DEV-385.
 *
 * What an analyst sets on an ATR pin's streets — the main street's direction,
 * where the count stands against the secondary street, a tertiary street —
 * goes wherever the pin goes: this browser's Temporary Places, My Places on
 * the server, and the export request, whose KMZ carries the pin's fields back
 * in on a re-upload. Each choice is one undo step, like any other edit.
 *
 * The rules and the card alone are tests/streetDirections.test.tsx's.
 *
 * No Google Maps here (the ./maps mock refuses to load one), so the pins come
 * in from a prepped location list — the one route into the app that needs no
 * map to place a pin — or back from My Places.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../src/App";
import { NO_PLACE } from "../src/placeDetails";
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

const prepped = (street: string, lat: number, lon: number): CsvRow => ({
  street,
  city: "",
  state: "",
  address: street,
  customId: "",
  lat,
  lon,
});

const SITES = [prepped("Roa Rd count", 33.38, -84.8), prepped("Charlotte Rd count", 33.39, -84.81)];

const pinDrawer = () => screen.getByRole("complementary", { name: "Pin list" });
const card = (nth: number) =>
  pinDrawer().querySelector<HTMLElement>(`.pin-card:nth-of-type(${nth})`)!;
const cardFor = (pinId: string) =>
  pinDrawer().querySelector<HTMLElement>(`.pin-card[data-pin-id="${pinId}"]`)!;
const undoButton = () => screen.getByRole("button", { name: /^(Undo|Nothing to undo)/ });

const descriptionOf = (details: HTMLElement) =>
  within(details).getByTestId("street-description").textContent;
const pickedOf = (details: HTMLElement, street: "Main St" | "Tertiary St") =>
  within(within(details).getByRole("radiogroup", { name: `${street} direction` }))
    .getAllByRole("radio")
    .filter((radio) => radio.getAttribute("aria-checked") === "true")
    .map((radio) => radio.textContent);
const positionOf = (details: HTMLElement) =>
  within(details).getByLabelText<HTMLSelectElement>("Position relative to Secondary St");

async function start(): Promise<void> {
  render(<App />);
  await screen.findByText("Build your KMZ");
}

/** Locations from a prepped list — every one a TMC pin, as an import makes them. */
async function importSites(n = 1): Promise<void> {
  vi.mocked(parseCsvFile).mockResolvedValue({ rows: SITES.slice(0, n) });
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(input, {
    target: { files: [new File(["Location,Coordinates"], "sites.csv", { type: "text/csv" })] },
  });
  await loadEveryLocation();
  await screen.findAllByText(new RegExp(`${n} locations? added`));
}

/** An imported pin made ATR, its details open, set up as "Roa Rd (EW) between
 *  Alex Ave and Roxy Ave (NS)", with Just West of picked underneath. */
async function setUpAtr(details: HTMLElement): Promise<void> {
  await userEvent.selectOptions(await studyTypeSelect(details), "ATR");
  await showDetails(details);
  await userEvent.type(within(details).getByLabelText("Main St"), "Roa Rd");
  await userEvent.type(within(details).getByLabelText("Secondary St"), "Alex Ave");
  await userEvent.click(
    within(within(details).getByRole("radiogroup", { name: "Main St direction" })).getByRole(
      "radio",
      { name: "EW" },
    ),
  );
  await userEvent.selectOptions(positionOf(details), "Just West of");
  await userEvent.click(within(details).getByRole("button", { name: "Add Tertiary St" }));
  await userEvent.type(within(details).getByLabelText("Tertiary St"), "Roxy Ave");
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

/** What a pin says about its streets, in the fields the server keeps. */
const streetFields = (pin: Pin) => ({
  mainStreetDirection: pin.mainStreetDirection,
  secondaryStreetPosition: pin.secondaryStreetPosition,
  tertiaryStreetAdded: pin.tertiaryStreetAdded,
  mainStreet: pin.place?.mainStreet,
  secondaryStreet: pin.place?.secondaryStreet,
  tertiaryStreet: pin.place?.tertiaryStreet,
});

const SET_UP = {
  mainStreetDirection: "EW",
  secondaryStreetPosition: "west",
  tertiaryStreetAdded: true,
  mainStreet: "Roa Rd",
  secondaryStreet: "Alex Ave",
  tertiaryStreet: "Roxy Ave",
};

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

describe("an ATR pin's streets in the app", () => {
  it("describe it on its card as they are set", async () => {
    await start();
    await importSites(1);
    await setUpAtr(card(1));

    expect(descriptionOf(card(1))).toBe("Roa Rd (EW) between Alex Ave and Roxy Ave (NS)");
    expect(pickedOf(card(1), "Tertiary St")).toEqual(["NS"]);
  });

  it("are kept in this browser's Temporary Places", async () => {
    await start();
    await importSites(1);
    await setUpAtr(card(1));

    await waitFor(() => expect(loadTemporary().contents.pins.map(streetFields)).toEqual([SET_UP]));
  });

  it("go to the export with the pin, for the KMZ to carry them back", async () => {
    await start();
    await importSites(2);
    await setUpAtr(card(1));

    await generate();

    const pins = exportRequest().pins;
    expect(pins.map((pin) => pin.type).sort()).toEqual(["ATR", "TMC"]);
    expect(streetFields(pins.find((pin) => pin.type === "ATR")!)).toEqual(SET_UP);
  });

  it("take one undo step each", async () => {
    await start();
    await importSites(1);
    await setUpAtr(card(1));
    expect(undoButton()).toHaveAccessibleName(/^Undo editing ATR-001/);

    // The tertiary street went in last, so it comes out first; the box it was
    // typed into stays, and the count stays between the two.
    await userEvent.click(undoButton());
    await waitFor(() => expect(descriptionOf(card(1))).toBe("Roa Rd (EW) & Alex Ave (NS)"));
    expect(within(card(1)).getByLabelText("Tertiary St")).toHaveValue("");
    expect(positionOf(card(1))).toHaveDisplayValue("between");

    // Then the press of +, which brings the position back from underneath.
    await userEvent.click(undoButton());
    await waitFor(() =>
      expect(descriptionOf(card(1))).toBe("Roa Rd (EW) Just West of Alex Ave (NS)"),
    );
    expect(within(card(1)).queryByLabelText("Tertiary St")).toBeNull();
    expect(positionOf(card(1))).toHaveValue("west");

    await userEvent.click(undoButton());
    await waitFor(() => expect(descriptionOf(card(1))).toBe("Roa Rd (EW) & Alex Ave (NS)"));

    await userEvent.click(undoButton());
    await waitFor(() => expect(descriptionOf(card(1))).toBe("Roa Rd (NS) & Alex Ave (EW)"));
    expect(pickedOf(card(1), "Main St")).toEqual(["NS"]);
  });

  it("stay with the pin through a change to TMC and back", async () => {
    await start();
    await importSites(1);
    const pinId = card(1).dataset.pinId!;
    await setUpAtr(cardFor(pinId));

    await userEvent.selectOptions(await studyTypeSelect(cardFor(pinId)), "TMC");
    await showDetails(cardFor(pinId));
    expect(descriptionOf(cardFor(pinId))).toBe("Roa Rd (NS) & Alex Ave (EW)");

    await userEvent.selectOptions(await studyTypeSelect(cardFor(pinId)), "ATR");
    await showDetails(cardFor(pinId));
    expect(descriptionOf(cardFor(pinId))).toBe("Roa Rd (EW) between Alex Ave and Roxy Ave (NS)");
  });
});

describe("My Places", () => {
  const kept = (over: Partial<Pin>): Pin => ({
    ...newPin(33.38, -84.8, "Kept", "blue"),
    seq: 1,
    ...over,
  });

  it("brings the choices back at sign-in, and saves the next one", async () => {
    vi.mocked(fetchMyPlaces).mockResolvedValueOnce({
      saved: true,
      document: savedDoc([
        kept({
          id: "atr",
          origName: "Kept ATR",
          type: "ATR",
          mainStreetDirection: "EW",
          secondaryStreetPosition: "west",
          place: { ...NO_PLACE, mainStreet: "Charlotte Rd", secondaryStreet: "Shirley Ave" },
        }),
        kept({
          id: "added",
          origName: "Added ATR",
          type: "ATR",
          seq: 2,
          lat: 33.39,
          secondaryStreetPosition: "north",
          tertiaryStreetAdded: true,
          place: { ...NO_PLACE, mainStreet: "Roa Rd", secondaryStreet: "Alex Ave" },
        }),
      ]),
    });
    await start();
    await waitFor(() => expect(cardFor("atr")).not.toBeNull());

    await showDetails(cardFor("atr"));
    expect(pickedOf(cardFor("atr"), "Main St")).toEqual(["EW"]);
    expect(positionOf(cardFor("atr"))).toHaveValue("west");
    expect(descriptionOf(cardFor("atr"))).toBe("Charlotte Rd (EW) Just West of Shirley Ave (NS)");
    // Added and left empty: still between, and the box still there.
    await showDetails(cardFor("added"));
    expect(positionOf(cardFor("added"))).toHaveDisplayValue("between");
    expect(within(cardFor("added")).getByLabelText("Tertiary St")).toHaveValue("");

    vi.mocked(saveMyPlaces).mockClear();
    await userEvent.selectOptions(positionOf(cardFor("atr")), "Just East of");

    await waitFor(
      () => {
        const sent = vi.mocked(saveMyPlaces).mock.calls.at(-1)?.[0];
        expect(sent?.pins.map(streetFields)).toEqual([
          {
            mainStreetDirection: "EW",
            secondaryStreetPosition: "east",
            tertiaryStreetAdded: undefined,
            mainStreet: "Charlotte Rd",
            secondaryStreet: "Shirley Ave",
            tertiaryStreet: "",
          },
          {
            mainStreetDirection: undefined,
            secondaryStreetPosition: "north",
            tertiaryStreetAdded: true,
            mainStreet: "Roa Rd",
            secondaryStreet: "Alex Ave",
            tertiaryStreet: "",
          },
        ]);
      },
      { timeout: 4000 },
    );
  });

  it("reads a pin saved before the choices existed as NS, with no position", async () => {
    vi.mocked(fetchMyPlaces).mockResolvedValueOnce({
      saved: true,
      document: savedDoc([
        kept({
          id: "older",
          origName: "Older ATR",
          type: "ATR",
          place: { ...NO_PLACE, mainStreet: "Charlotte Rd", secondaryStreet: "Shirley Ave" },
        }),
      ]),
    });
    await start();
    await waitFor(() => expect(cardFor("older")).not.toBeNull());

    await showDetails(cardFor("older"));
    expect(pickedOf(cardFor("older"), "Main St")).toEqual(["NS"]);
    expect(positionOf(cardFor("older"))).toHaveValue("");
    expect(descriptionOf(cardFor("older"))).toBe("Charlotte Rd (NS) & Shirley Ave (EW)");
  });
});
