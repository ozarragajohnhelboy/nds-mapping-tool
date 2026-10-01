/**
 * ATR pin colors — DEV-357.
 *
 * Every ATR pin wears its own pushpin: red, green or purple. Ticking a study
 * option picks it — Speed green, Volume red, Class purple, with Speed winning
 * over the other two and Volume over Class — and the Pin color swatches choose
 * another by hand. These are the rule and the pieces that draw, retype and
 * restore a pin by it; tests/atrPinColorsApp.test.tsx is the same story told
 * through the real App, and backend/tests the pushpin each color exports as.
 */
import { describe, expect, it, vi } from "vitest";
import { render, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinPanel } from "../src/components/PinPanel";
import { loadTemporary } from "../src/places";
import {
  ATR_COLORS,
  DEFAULT_ATR_COLOR,
  atrColorForStudy,
  atrPinColor,
  newPin,
  newRoute,
  pinAccentHex,
  pinIconUrl,
  pushpinUrl,
  retypePin,
  withAtrColor,
  withClientId,
} from "../src/types";
import type { AppConfig, AtrColorKey, Pin, ServerPin } from "../src/types";

const atr = (over: Partial<Pin> = {}): Pin => ({
  ...newPin(40.6, -73.9, "Main St & Broad St", "blue"),
  type: "ATR",
  ...over,
});

/** A pin as a build from before DEV-357 kept it: no color of its own, only
 *  South Central's "speed requested" flag. */
const legacy = (speedRequest: boolean, over: Partial<Pin> = {}): Pin => {
  const { atrColorKey: _dropped, ...rest } = atr(over);
  return { ...rest, speedRequest } as unknown as Pin;
};

/** The three study checkboxes, as ticked by name. */
const study = (...ticked: readonly string[]) => ({
  atrVolume: ticked.includes("Volume"),
  atrClass: ticked.includes("Class"),
  atrSpeed: ticked.includes("Speed"),
});

describe("the color the study options call for", () => {
  // The table from the ticket, row for row: Speed takes priority, then Volume.
  it.each([
    [["Volume", "Class", "Speed"], "grn"],
    [["Volume", "Speed"], "grn"],
    [["Class", "Speed"], "grn"],
    [["Volume", "Class"], "red"],
    [["Speed"], "grn"],
    [["Volume"], "red"],
    [["Class"], "purple"],
    [[], "red"],
  ] as const)("%j is %s", (ticked, color) => {
    expect(atrColorForStudy(study(...ticked))).toBe(color);
  });

  it("gives the lane count no say — it describes the road, not the count", () => {
    expect(atrColorForStudy(atr({ atrLarge: true }))).toBe("red");
    expect(atrColorForStudy(atr({ atrClass: true, atrLarge: true }))).toBe("purple");
  });
});

describe("the ATR colors", () => {
  it("are offered green, red, purple", () => {
    expect(ATR_COLORS.map(({ label }) => label)).toEqual(["Green", "Red", "Purple"]);
    expect(ATR_COLORS.map(({ key }) => key)).toEqual(["grn", "red", "purple"]);
  });

  it("each stand for one study: Speed green, Volume red, Class purple", () => {
    expect(Object.fromEntries(ATR_COLORS.map(({ study: field, label }) => [field, label]))).toEqual({
      atrSpeed: "Green",
      atrVolume: "Red",
      atrClass: "Purple",
    });
  });

  it("start every new pin red", () => {
    expect(DEFAULT_ATR_COLOR).toBe("red");
    expect(newPin(0, 0, "", "blue").atrColorKey).toBe("red");
  });
});

describe("drawing an ATR pin", () => {
  it.each([
    ["red", "#e05555"],
    ["grn", "#3db87a"],
    ["purple", "#8e44ad"],
  ] as const)("wears the %s pushpin on the map and %s on its card", (key, hex) => {
    const pin = atr({ atrColorKey: key });
    expect(pinIconUrl(pin, "blue")).toBe(pushpinUrl(key));
    expect(pinAccentHex(pin, [], "blue")).toBe(hex);
  });

  it("draws the color it was given, whatever it happens to be ticked for", () => {
    // The checkboxes set the color when they are clicked; between clicks the
    // pin wears what it was last given, a hand-picked color included.
    const pin = atr({ ...study("Speed"), atrColorKey: "purple" });
    expect(atrPinColor(pin)).toBe("purple");
    expect(pinIconUrl(pin, "blue")).toBe(pushpinUrl("purple"));
  });
});

describe("a pin from before ATR colors", () => {
  it("draws green where the old speed toggle was on, red where it was off", () => {
    expect(atrPinColor(legacy(true))).toBe("grn");
    expect(atrPinColor(legacy(false))).toBe("red");
    expect(pinIconUrl(legacy(true), "blue")).toBe(pushpinUrl("grn"));
    expect(pinAccentHex(legacy(true), [], "blue")).toBe("#3db87a");
  });

  it("draws red when it says nothing, or names a color this build does not know", () => {
    const { atrColorKey: _dropped, ...bare } = atr();
    expect(atrPinColor(bare as Pin)).toBe("red");
    expect(atrPinColor(atr({ atrColorKey: "teal" as AtrColorKey }))).toBe("red");
  });

  it("is settled on the way in: the color it showed, and the old flag gone", () => {
    const settled = withAtrColor(legacy(true));
    expect(settled.atrColorKey).toBe("grn");
    expect(settled).not.toHaveProperty("speedRequest");
    expect(withAtrColor(legacy(false)).atrColorKey).toBe("red");
  });

  it("leaves a pin that already has a color exactly as it is", () => {
    const pin = atr({ atrColorKey: "purple" });
    expect(withAtrColor(pin)).toBe(pin);
  });

  it("is settled when a server that has not caught up parses one", () => {
    const { id: _id, ...server } = legacy(true);
    expect(withClientId(server as ServerPin).atrColorKey).toBe("grn");
  });

  it("comes back from this browser's Temporary Places the color it was showing", () => {
    const green = legacy(true, { id: "green", origName: "Speed site" });
    const red = legacy(false, { id: "red", origName: "Volume site" });
    localStorage.setItem(
      "mappingTool_places",
      JSON.stringify({
        version: 2,
        files: [{ id: "f1", name: "client.kmz", openedAt: 1, items: ["green", "red"] }],
        contents: { pins: [green, red], polygons: [], paths: [], cameras: [], icons: [], routes: [] },
        visibility: {},
        folders: [],
      }),
    );

    const pins = loadTemporary().contents.pins;
    expect(pins.map((pin) => [pin.origName, pin.atrColorKey])).toEqual([
      ["Speed site", "grn"],
      ["Volume site", "red"],
    ]);
    expect(pins.some((pin) => "speedRequest" in pin)).toBe(false);
  });
});

describe("retyping", () => {
  it("starts a pin that becomes ATR red", () => {
    expect(retypePin(newPin(0, 0, "", "blue"), "ATR", "blue").atrColorKey).toBe("red");
  });

  it("keeps the color of a pin that stays ATR — the bulk 'set to ATR' over ATR pins", () => {
    expect(retypePin(atr({ atrColorKey: "purple" }), "ATR", "blue").atrColorKey).toBe("purple");
    expect(retypePin(legacy(true), "ATR", "blue").atrColorKey).toBe("grn");
  });

  it("drops the color with the study options when the pin leaves ATR", () => {
    const leaving = retypePin(atr({ atrClass: true, atrColorKey: "purple" }), "TMC", "blue");
    expect(leaving).toMatchObject({ atrClass: false, atrColorKey: "red" });
    expect(retypePin(leaving, "ATR", "blue").atrColorKey).toBe("red");
  });
});

describe("a counter standing on a route", () => {
  // A route's ATR pins have no card of their own: they are rows inside the
  // route's card, which opens the same details — swatches and all.
  const config: AppConfig = {
    version: "test",
    googleMapsApiKey: "",
    defaultRegion: "FL_SE",
    defaultFilenameTemplate: "MAP",
    defaultOtherKey: "purple",
    otherPinPresets: [{ key: "purple", label: "Purple", hex: "#8E44AD" }],
    studyAreaSideMeters: 30,
    iconShapes: [],
    defaultIconShape: "marker-dot",
    defaultIconColor: "red",
    exportFormats: ["kmz", "kml"],
    defaultExportFormat: "kmz",
    regions: [],
  };

  function routeRow(pin: Pin) {
    const onPatchPin = vi.fn();
    const at = (lat: number) => ({ lat, lon: -81.9 });
    const route = newRoute(
      "Route 001",
      { at: at(28.0), label: "First St", address: "First St" },
      { at: at(28.1), label: "Last St", address: "Last St" },
      [at(28.0), at(28.1)],
      pin.id,
    );
    const noop = vi.fn();
    const { container } = render(
      <PinPanel
        open
        pins={[pin]}
        cameras={[]}
        icons={[]}
        iconShapes={[]}
        routes={[route]}
        config={config}
        highlightId={null}
        draggingId={null}
        selectedIds={new Set()}
        activePinId={null}
        measuringIds={new Set()}
        onClearMeasure={noop}
        onToggleSelect={noop}
        onToggleSelectAll={noop}
        onBulkApply={noop}
        onDeleteSelected={noop}
        onClose={noop}
        onClearAll={noop}
        onPatchPin={onPatchPin}
        onTypeChange={noop}
        onDeletePin={noop}
        onDeleteRoute={noop}
        onAddRoutePin={noop}
        onRouteDotFocus={noop}
        onRenameCamera={noop}
        onDeleteCamera={noop}
        onCameraFocus={noop}
        onRenameIcon={noop}
        onDeleteIcon={noop}
        onIconFocus={noop}
        onMoveEntry={noop}
        onMoveRoutePin={noop}
        onCommitNumbers={noop}
        onPinHover={noop}
        onPinFocus={noop}
        onPinActivate={noop}
        onHighlightDone={noop}
      />,
    );
    const row = container.querySelector<HTMLElement>(`[data-stop-id="${pin.id}"]`)!;
    return { row, onPatchPin };
  }

  const openRow = (row: HTMLElement) =>
    userEvent.click(within(row).getByRole("button", { name: /^Show details for/ }));

  it("wears its color down the row's edge", () => {
    const { row } = routeRow({ ...atr({ atrColorKey: "grn" }), id: "stop-1" });
    expect(row).toHaveStyle({ borderLeftColor: "#3db87a" });
  });

  it("offers the same swatches, and a pick patches the color alone", async () => {
    const { row, onPatchPin } = routeRow({ ...atr({ atrColorKey: "grn" }), id: "stop-1" });
    await openRow(row);

    const group = within(row).getByRole("radiogroup", { name: "Pin color" });
    expect(within(group).getByRole("radio", { name: "Green" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await userEvent.click(within(group).getByRole("radio", { name: "Purple" }));
    expect(onPatchPin).toHaveBeenCalledWith("stop-1", { atrColorKey: "purple" });
  });

  it("does not patch anything for the color it is already wearing", async () => {
    const { row, onPatchPin } = routeRow({ ...atr({ atrColorKey: "grn" }), id: "stop-1" });
    await openRow(row);

    await userEvent.click(within(row).getByRole("radio", { name: "Green" }));
    expect(onPatchPin).not.toHaveBeenCalled();
  });

  it("repaints with the study ticked, in the same patch as the tick", async () => {
    const { row, onPatchPin } = routeRow({ ...atr({ atrColorKey: "grn" }), id: "stop-1" });
    await openRow(row);

    await userEvent.click(within(row).getByRole("checkbox", { name: "Class" }));
    expect(onPatchPin).toHaveBeenCalledWith("stop-1", { atrClass: true, atrColorKey: "purple" });
  });

  it("keeps the color when only the lane count changes", async () => {
    const { row, onPatchPin } = routeRow({ ...atr({ atrColorKey: "grn" }), id: "stop-1" });
    await openRow(row);

    await userEvent.click(within(row).getByRole("checkbox", { name: "More than 2 lanes" }));
    expect(onPatchPin).toHaveBeenCalledWith("stop-1", { atrLarge: true });
  });
});
