/**
 * DWY, the driveway study type — DEV-358.
 *
 * A fourth study type, listed directly below ATR wherever a pin's study type
 * is chosen: a teal pin with a name and nothing else, numbered DWY-001,
 * DWY-002 in a run of its own, filed in a DWY folder after ATR and before
 * OTHER. It carries a teal square the way a TMC pin carries its yellow one,
 * and an area made under one is drawn teal too, border and fill. These are
 * the rules and the pieces that draw them; tests/dwyStudyTypeApp.test.tsx is
 * the same story told through the real App, and backend/tests what the file
 * says. The naming block mirrors the DWY block in backend/tests/test_naming.py.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { arrange } from "../src/arrangement";
import type { ArrangedRow } from "../src/arrangement";
import { generateKmz } from "../src/api";
import { authFetch } from "../src/auth";
import { PinCard } from "../src/components/PinCard";
import { PinDetails } from "../src/components/PinDetails";
import { SettingsPanel } from "../src/components/SettingsPanel";
import { withDwyAreaColor } from "../src/dwyArea";
import { EMPTY_DOC } from "../src/history";
import type { MapDoc } from "../src/history";
import { carriesStudyArea, newStudyArea, settleStudyAreas, studyAreaRing } from "../src/studyArea";
import {
  buildAppNames,
  buildNames,
  studyFolderName,
  studyFolderNames,
  visibleSeq,
  withStudyFolderName,
} from "../src/naming";
import {
  DWY_TEAL,
  TYPE_ACCENTS,
  TYPE_LABELS,
  newPin,
  newPolygon,
  pinAccentHex,
  pinIconTint,
  pinIconUrl,
  polygonColorHex,
  pushpinUrl,
  retypePin,
} from "../src/types";
import type { AppConfig, LatLon, MapPolygon, Pin, PinType } from "../src/types";

vi.mock("../src/auth", () => ({ authFetch: vi.fn() }));

const pin = (type: PinType, over: Partial<Pin> = {}): Pin => ({
  ...newPin(40.6, -73.9, "Mall entrance", "blue"),
  type,
  ...over,
});

/** A box round a point — what an area drawn round a pin looks like. */
const around = (at: LatLon, half = 0.001): LatLon[] => [
  { lat: at.lat + half, lon: at.lon + half },
  { lat: at.lat + half, lon: at.lon - half },
  { lat: at.lat - half, lon: at.lon - half },
  { lat: at.lat - half, lon: at.lon + half },
];

const optionValues = (select: HTMLElement) =>
  within(select)
    .getAllByRole("option")
    .map((option) => (option as HTMLOptionElement).value);

describe("the study-type dropdowns", () => {
  const presets = [{ key: "blue", label: "Blue", hex: "#4a7fe7" }];

  it("list DWY directly below ATR on a pin's card", async () => {
    const dwy = pin("DWY");
    render(
      <PinCard
        pin={dwy}
        name="DWY-001"
        appName="DWY-001"
        presets={presets}
        defaultOtherKey="blue"
        highlighted={false}
        dragging={false}
        reordering={false}
        selected={false}
        onToggleSelect={vi.fn()}
        measuring={false}
        onClearMeasure={vi.fn()}
        dragStyle={{}}
        onPatch={vi.fn()}
        onTypeChange={vi.fn()}
        onDelete={vi.fn()}
        onCommitName={vi.fn()}
        onDragPointerDown={vi.fn()}
        onHover={vi.fn()}
        onFocusMap={vi.fn()}
      />,
    );
    // In the card's details since DEV-367, as the four study types alone.
    await userEvent.click(screen.getByRole("button", { name: /^Show details for/ }));
    const select = screen.getByLabelText("Pin study type");
    expect(optionValues(select)).toEqual(["TMC", "ATR", "DWY", "OTHER"]);
    expect(select).toHaveValue("DWY");
  });

  it("list DWY directly below ATR in a route row's details, which carry their own", () => {
    render(
      <PinDetails
        pin={pin("ATR")}
        name="ATR-001"
        appName="ATR-001"
        presets={presets}
        defaultOtherKey="blue"
        onPatch={vi.fn()}
        onCommitName={vi.fn()}
        onTypeChange={vi.fn()}
      />,
    );
    expect(optionValues(screen.getByLabelText("Pin study type"))).toEqual([
      "TMC",
      "ATR",
      "DWY",
      "OTHER",
    ]);
  });

  it("list DWY directly below ATR in the bulk study control", () => {
    const config: AppConfig = {
      version: "test",
      googleMapsApiKey: "",
      defaultRegion: "",
      defaultFilenameTemplate: "MAP",
      defaultOtherKey: "blue",
      otherPinPresets: presets,
      studyAreaSideMeters: 30,
      iconShapes: [],
      defaultIconShape: "marker-dot",
      defaultIconColor: "blue",
      exportFormats: ["kmz", "kml"],
      defaultExportFormat: "kmz",
      regions: [],
    };
    render(
      <SettingsPanel
        config={config}
        region=""
        fileName="MAP"
        locked={false}
        selectedCount={1}
        generating={false}
        successMessage=""
        onRegionChange={vi.fn()}
        onFileNameChange={vi.fn()}
        onResetFileName={vi.fn()}
        onBulkApply={vi.fn()}
        onGenerate={vi.fn()}
        scopes={[]}
        scopeId=""
        onScopeChange={vi.fn()}
        exportFormat="kmz"
        onExportFormatChange={vi.fn()}
      />,
    );
    expect(optionValues(screen.getByLabelText("Set selected pins to one study"))).toEqual([
      "",
      "TMC",
      "ATR",
      "DWY",
      "OTHER",
      "SOURCE",
    ]);
  });
});

describe("a DWY pin's details", () => {
  it("have no study settings: only the location details every pin has, and the name", () => {
    const { container } = render(
      <PinDetails
        pin={pin("DWY", { tmcDuration: "6HR", atrVolume: true, atrLarge: true })}
        name="DWY-001"
        appName="DWY-001"
        presets={[]}
        defaultOtherKey="blue"
        onPatch={vi.fn()}
        onCommitName={vi.fn()}
        onTypeChange={vi.fn()}
      />,
    );
    const name = screen.getByRole("textbox", { name: "Name for Mall entrance" });
    expect(name).toHaveValue("DWY-001");
    // No Duration, study options, lane count, count type, color or suffix for
    // a driveway count — just the study type, name, streets and the location
    // details every pin has (DEV-365, DEV-367).
    expect(
      Array.from(container.querySelectorAll("input, select, textarea"), (field) => field.id),
    ).toEqual([
      expect.stringMatching(/^pin-type-/),
      expect.stringMatching(/^export-name-/),
      expect.stringMatching(/^main-street-/),
      expect.stringMatching(/^secondary-street-/),
      expect.stringMatching(/^person-count-/),
      expect.stringMatching(/^camera-count-/),
      expect.stringMatching(/^location-notes-/),
    ]);
    for (const label of ["Duration", "Study options", "More than 2 lanes", "Pin color"]) {
      expect(screen.queryByText(label)).toBeNull();
    }
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("radiogroup")).toBeNull();
  });

  it("still say where a client's pin came from, which is not a setting", () => {
    render(
      <PinDetails
        pin={pin("DWY", { sourceName: "Bon Air St", sourceFolder: ["North Points"] })}
        name="Bon Air St"
        appName="DWY-001"
        presets={[]}
        defaultOtherKey="blue"
        onPatch={vi.fn()}
        onCommitName={vi.fn()}
        onTypeChange={vi.fn()}
      />,
    );
    expect(screen.getByText("From the uploaded file")).toBeInTheDocument();
    // Name, both streets, Person, Camera and Location Notes — the uploaded note
    // is read-only.
    expect(screen.getAllByRole("textbox")).toHaveLength(6);
  });
});

describe("naming a DWY pin", () => {
  it("numbers DWY pins in a run of their own", () => {
    const pins = [pin("TMC"), pin("DWY"), pin("ATR"), pin("DWY"), pin("OTHER"), pin("DWY")];
    expect(buildNames(pins)).toEqual([
      "TMC-001",
      "DWY-001",
      "ATR-001",
      "DWY-002",
      "OTHER-001",
      "DWY-003",
    ]);
  });

  it("is the name and nothing else, whatever the pin carried before", () => {
    const carried = pin("DWY", {
      tmcDuration: "6HR",
      persons: 3,
      atrVolume: true,
      atrClass: true,
      atrSpeed: true,
      atrLarge: true,
      otherSuffix: "ABC",
    });
    expect(buildNames([carried])).toEqual(["DWY-001"]);
  });

  it("is renamed like any other pin", () => {
    expect(buildNames([pin("DWY", { nameOverride: "Mall entrance" })])).toEqual(["Mall entrance"]);
    expect(buildNames([pin("DWY", { nameOverride: "DWY-007" }), pin("DWY")])).toEqual([
      "DWY-007",
      "DWY-002",
    ]);
  });

  it("wears the client's id, and their name when it came from their file", () => {
    expect(buildNames([pin("DWY", { customId: "821007" })])).toEqual(["DWY-001 821007"]);
    expect(buildNames([pin("DWY", { sourceName: "Bon Air St" })])).toEqual(["Bon Air St"]);
    expect(buildAppNames([pin("DWY", { sourceName: "Bon Air St" })])).toEqual(["DWY-001"]);
  });

  it("offers its number to a camera like any other", () => {
    expect(visibleSeq(pin("DWY"), "DWY-004")).toBe(4);
  });
});

describe("retyping a pin to DWY", () => {
  it("drops every setting the old type had, and the typed name with them", () => {
    const atr = pin("ATR", {
      atrVolume: true,
      atrClass: true,
      atrLarge: true,
      atrColorKey: "purple",
      label: "X",
      nameOverride: "Count 7",
      persons: 2,
    });
    const dwy = retypePin(atr, "DWY", "blue");
    expect(dwy.type).toBe("DWY");
    expect([dwy.atrVolume, dwy.atrClass, dwy.atrSpeed, dwy.atrLarge]).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect([dwy.label, dwy.nameOverride, dwy.tmcDuration, dwy.otherSuffix]).toEqual([
      "",
      "",
      "",
      "",
    ]);
    // Not a setting of the old type: a location detail every type shares.
    expect(dwy.persons).toBe(2);
  });
});

describe("the DWY teal", () => {
  it("is CSS teal", () => {
    expect(DWY_TEAL).toBe("#008080");
    expect(TYPE_ACCENTS.DWY).toBe(DWY_TEAL);
    expect(TYPE_LABELS.DWY).toBe("DWY");
  });

  it("is a DWY pin's card, and its marker's: the white pushpin with teal multiplied in", () => {
    const dwy = pin("DWY");
    expect(pinAccentHex(dwy, [], "blue")).toBe(DWY_TEAL);
    expect(pinIconUrl(dwy, "blue")).toBe(pushpinUrl("wht"));
    expect(pinIconTint(dwy)).toBe(DWY_TEAL);
  });

  it("is nobody else's", () => {
    for (const type of ["TMC", "ATR", "OTHER", "SOURCE"] as const) {
      expect(pinIconTint(pin(type))).toBeNull();
      expect(pinAccentHex(pin(type), [], "blue")).not.toBe(DWY_TEAL);
    }
  });

  it("is what a teal area draws in, and the usual yellow is no color of its own", () => {
    expect(polygonColorHex("teal")).toBe(DWY_TEAL);
    expect(polygonColorHex("")).toBeNull();
    expect(polygonColorHex(undefined)).toBeNull();
  });
});

describe("the DWY folder", () => {
  it("is called DWY until the analyst names it, and never gathers anything", () => {
    const pins = [pin("DWY"), pin("DWY")];
    expect(studyFolderName(pins, "DWY")).toBe("DWY");
    expect(studyFolderNames(pins)).toEqual({ TMC: "TMC", ATR: "ATR", DWY: "DWY", OTHER: "OTHER" });
    expect(studyFolderName(pins, "DWY", { DWY: "Driveways" })).toBe("Driveways");
  });

  it("goes back to its own name when DWY is typed over it", () => {
    const named = withStudyFolderName([pin("DWY")], {}, "DWY", "Driveways");
    expect(named).toEqual({ DWY: "Driveways" });
    expect(withStudyFolderName([pin("DWY")], named, "DWY", "DWY")).toEqual({});
  });

  it("sits after ATR and before OTHER, wherever its pins are in the list", () => {
    const pins = [pin("OTHER"), pin("DWY"), pin("ATR"), pin("TMC")];
    const { rows } = arrange({
      pins,
      names: buildNames(pins),
      polygons: [],
      cameras: [],
      paths: [],
      icons: [],
      containerOf: () => "",
    });
    const folders = (rows.get("") ?? []).flatMap((row: ArrangedRow) =>
      row.type === "folder" ? [row.name] : [],
    );
    expect(folders).toEqual(["TMC", "ATR", "DWY", "OTHER"]);
  });
});

describe("a DWY pin's own square", () => {
  /** A document of these pins and polygons, filed nowhere in particular. */
  const doc = (pins: Pin[], polygons: MapPolygon[] = []): MapDoc => ({ ...EMPTY_DOC, pins, polygons });

  it("is carried by DWY and TMC pins, and by no other type", () => {
    expect(carriesStudyArea("DWY")).toBe(true);
    expect(carriesStudyArea("TMC")).toBe(true);
    for (const type of ["ATR", "OTHER", "SOURCE"] as const) {
      expect(carriesStudyArea(type)).toBe(false);
    }
  });

  it("is the TMC square in teal: the same size, linked to its pin the same way", () => {
    const dwy = pin("DWY");
    const square = newStudyArea(dwy, 30, "sq-1");
    expect(square).toMatchObject({ id: "sq-1", name: "Untitled Polygon", pinId: dwy.id, color: "teal" });
    expect(square.ring).toEqual(studyAreaRing(dwy, 30));
    // A TMC pin's is the usual yellow, which is no color of its own.
    expect(newStudyArea(pin("TMC"), 30).color).toBeUndefined();
  });

  it("follows its pin when the pin is dragged, shape and all", () => {
    const dwy = pin("DWY");
    const square = newStudyArea(dwy, 30);
    const before = doc([dwy], [square]);
    const moved = { ...dwy, lat: dwy.lat + 0.01, lon: dwy.lon - 0.02 };
    const after = settleStudyAreas(before, doc([moved], [square]));
    expect(after.polygons).toHaveLength(1);
    after.polygons[0].ring.forEach((corner, i) => {
      expect(corner.lat).toBeCloseTo(square.ring[i].lat + 0.01, 10);
      expect(corner.lon).toBeCloseTo(square.ring[i].lon - 0.02, 10);
    });
    expect(after.polygons[0].color).toBe("teal");
  });

  it.each(["TMC", "ATR", "OTHER", "SOURCE"] as const)(
    "goes when its pin is retyped to %s",
    (type) => {
      const dwy = pin("DWY");
      const before = doc([dwy], [newStudyArea(dwy, 30)]);
      const after = settleStudyAreas(before, doc([{ ...dwy, type }], before.polygons));
      expect(after.polygons).toEqual([]);
    },
  );

  it("takes a TMC pin's yellow square away when the pin becomes DWY", () => {
    const tmc = pin("TMC");
    const yellow = newStudyArea(tmc, 30);
    const dwy = { ...tmc, type: "DWY" as const };
    const teal = newStudyArea(dwy, 30);
    // The retype adds the teal square; the settling takes the yellow one.
    const after = settleStudyAreas(doc([tmc], [yellow]), doc([dwy], [yellow, teal]));
    expect(after.polygons).toEqual([teal]);
  });

  it("stays while its pin stays DWY, and goes when its pin is deleted", () => {
    const dwy = pin("DWY");
    const square = newStudyArea(dwy, 30);
    const before = doc([dwy], [square]);
    const renamed = doc([{ ...dwy, nameOverride: "Mall entrance" }], [square]);
    expect(settleStudyAreas(before, renamed)).toBe(renamed);
    expect(settleStudyAreas(before, doc([], [square])).polygons).toEqual([]);
  });
});

describe("an area made under a DWY pin", () => {
  /** A document of these pins and one freshly made area, filed nowhere in
   *  particular — the top of My Places, where everything pairs with
   *  everything under it. */
  const docWith = (pins: Pin[], area: MapPolygon, over: Partial<MapDoc> = {}): MapDoc => ({
    ...EMPTY_DOC,
    pins,
    polygons: [area],
    ...over,
  });

  it("takes the pin's teal", () => {
    const dwy = pin("DWY");
    const area = newPolygon(around(dwy), "Untitled Polygon");
    const after = withDwyAreaColor(docWith([dwy], area), area.id);
    expect(after.polygons.map((p) => p.color)).toEqual(["teal"]);
  });

  it("leaves every other area as it was", () => {
    const dwy = pin("DWY");
    const tmc = pin("TMC", { lat: 41.6, lon: -72.9 });
    const made = newPolygon(around(dwy), "Driveway");
    const other = newPolygon(around(tmc), "Site");
    const doc = { ...docWith([dwy, tmc], made), polygons: [other, made] };
    const after = withDwyAreaColor(doc, made.id);
    expect(after.polygons.map((p) => [p.name, p.color])).toEqual([
      ["Site", undefined],
      ["Driveway", "teal"],
    ]);
    // The pins are not touched at all.
    expect(after.pins).toBe(doc.pins);
  });

  it.each(["TMC", "ATR", "OTHER", "SOURCE"] as const)(
    "stays the usual yellow under a %s pin",
    (type) => {
      const under = pin(type);
      const area = newPolygon(around(under), "Untitled Polygon");
      const doc = docWith([under], area);
      // The very same document: there is nothing to record on top of the
      // step that made the area.
      expect(withDwyAreaColor(doc, area.id)).toBe(doc);
    },
  );

  it("stays the usual yellow round no pin at all", () => {
    const dwy = pin("DWY");
    const area = newPolygon(around({ lat: 10, lon: 10 }), "Untitled Polygon");
    const doc = docWith([dwy], area);
    expect(withDwyAreaColor(doc, area.id)).toBe(doc);
  });

  it("goes by the pin the app files it under, which is the first pin inside it", () => {
    // Drawn round both: the arrangement files it under the TMC pin, which is
    // first in the list, so it is that pin's area and stays yellow.
    const tmc = pin("TMC");
    const dwy = pin("DWY", { lat: 40.6002, lon: -73.9002 });
    const area = newPolygon(around(tmc), "Untitled Polygon");
    const doc = docWith([tmc, dwy], area);
    expect(withDwyAreaColor(doc, area.id)).toBe(doc);
    const dwyFirst = docWith([dwy, tmc], area);
    expect(withDwyAreaColor(dwyFirst, area.id).polygons[0].color).toBe("teal");
  });

  it("pairs only within its own heading, as every area does", () => {
    // The pin is kept under My Places; the area was made under Temporary
    // Places. Nothing pairs across the two, so it is under no pin.
    const dwy = pin("DWY");
    const area = newPolygon(around(dwy), "Untitled Polygon");
    const doc = docWith([dwy], area, { looseTemporary: [area.id] });
    expect(withDwyAreaColor(doc, area.id)).toBe(doc);
  });

  it("follows the pin it was dropped on in Places, as every area does", () => {
    const dwy = pin("DWY");
    const area = {
      ...newPolygon(around({ lat: 10, lon: 10 }), "Untitled Polygon"),
      placed: true,
      manualPlacement: true,
      manualParentPinId: dwy.id,
    };
    expect(withDwyAreaColor(docWith([dwy], area), area.id).polygons[0].color).toBe("teal");
  });
});

describe("the export request", () => {
  it("carries a teal area's color and leaves the usual yellow unsaid", async () => {
    const authFetchMock = vi.mocked(authFetch);
    authFetchMock.mockResolvedValue({ ok: true, blob: async () => new Blob(["kml"]) } as Response);
    const dwy = pin("DWY");
    const teal = { ...newPolygon(around(dwy), "Driveway"), color: "teal" as const };
    const yellow = newPolygon(around({ lat: 10, lon: 10 }), "Site");
    const exported = <T,>(item: T) => ({ ...item, container: "", visible: true });
    await generateKmz({
      pins: [exported(dwy)],
      polygons: [exported(teal), exported(yellow)],
      paths: [],
      cameras: [],
      icons: [],
      nodes: [],
      studyFolders: { TMC: "TMC", ATR: "ATR", DWY: "Driveways", OTHER: "OTHER" },
      region: "NOCAL",
      fileName: "MAP",
      format: "kml",
    });
    const body = JSON.parse(authFetchMock.mock.calls.at(-1)![1]!.body as string);
    expect(body.pins[0].type).toBe("DWY");
    expect(body.polygons.map((p: { name: string; color?: string }) => [p.name, p.color])).toEqual([
      ["Driveway", "teal"],
      ["Site", undefined],
    ]);
    expect(body.studyFolders.DWY).toBe("Driveways");
  });
});
