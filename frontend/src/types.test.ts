import { describe, expect, it, vi } from "vitest";
import {
  CAMERA_ICON_URL,
  ICON_TINT_NONE,
  TYPE_ACCENTS,
  iconShapeUrl,
  iconTintHex,
  newCamera,
  newIcon,
  newPath,
  newPin,
  pathLineHex,
  pinAccentHex,
  pinIconUrl,
  preferAppNameForClassifiedImport,
  pushpinUrl,
  retypePin,
  withCameraClientId,
  withIconClientId,
  withClientId,
  withPathClientId,
} from "./types";
import type { OtherPreset, Pin, ServerPin } from "./types";

const base = (overrides: Partial<Pin> = {}): Pin => ({ ...newPin(1, 2, "orig", "blue"), ...overrides });

describe("newPin", () => {
  it("carries the coordinates, original name and default OTHER colour", () => {
    const pin = newPin(41.5, -81.7, "E 9th & Euclid", "grn");
    expect(pin).toMatchObject({
      lat: 41.5,
      lon: -81.7,
      origName: "E 9th & Euclid",
      otherColorKey: "grn",
    });
  });

  it("defaults to a TMC with no label, no study options and no location details", () => {
    expect(newPin(0, 0, "", "blue")).toMatchObject({
      type: "TMC",
      label: "",
      persons: null,
      cameraCount: null,
      locationNotes: "",
      tmcDuration: "",
      atrVolume: false,
      atrClass: false,
      atrSpeed: false,
      atrLarge: false,
      atrColorKey: "red",
      otherSuffix: "",
    });
  });

  it("gives every pin a distinct id", () => {
    const ids = new Set(Array.from({ length: 50 }, () => newPin(0, 0, "", "blue").id));
    expect(ids.size).toBe(50);
  });

  it("still produces distinct ids without crypto.randomUUID", () => {
    // Older browsers, and any page served over plain HTTP, have no randomUUID.
    vi.stubGlobal("crypto", {});
    try {
      const a = newPin(0, 0, "", "blue").id;
      const b = newPin(0, 0, "", "blue").id;
      expect(a).toMatch(/^pin-\d+-/);
      expect(a).not.toBe(b);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("withClientId", () => {
  const serverPin: ServerPin = {
    lat: 1,
    lon: 2,
    origName: "n",
    type: "ATR",
    label: "L",
    customId: "",
    nameOverride: "",
    persons: 1,
    cameraCount: 2,
    locationNotes: "Gate code 4471",
    tmcDuration: "",
    atrVolume: true,
    atrClass: false,
    atrSpeed: true,
    atrLarge: true,
    atrColorKey: "purple",
    otherColorKey: "red",
    otherSuffix: "",
    sourceName: "",
    sourceColorKey: "",
    sourceFolder: [],
    description: "",
  };

  it("adds an id and keeps every server field", () => {
    const pin = withClientId(serverPin);
    expect(pin.id).toBeTruthy();
    expect(pin).toMatchObject(serverPin);
  });

  it("defaults a missing otherSuffix to an empty string", () => {
    const { otherSuffix: _drop, ...withoutSuffix } = serverPin;
    expect(withClientId(withoutSuffix as ServerPin).otherSuffix).toBe("");
  });

  it("defaults a missing nameOverride to an empty string", () => {
    const { nameOverride: _drop, ...withoutOverride } = serverPin;
    expect(withClientId(withoutOverride as ServerPin).nameOverride).toBe("");
  });

  it("gives two pins parsed from the same row different ids", () => {
    expect(withClientId(serverPin).id).not.toBe(withClientId(serverPin).id);
  });

  it("settles the location details a server from before DEV-365 leaves out", () => {
    const { cameraCount: _cams, locationNotes: _notes, ...older } = serverPin;
    expect(withClientId(older as ServerPin)).toMatchObject({
      cameraCount: null,
      // An ATR pin never had a Persons field; the 1 it carried was a default.
      persons: null,
      locationNotes: "",
    });
  });
});

describe("retypePin", () => {
  it("clears the label so the name falls back to the new study", () => {
    const pin = base({ type: "ATR", label: "asd" });
    expect(retypePin(pin, "TMC", "blue").label).toBe("");
  });

  it("drops the settings that belonged to the old study", () => {
    const atr = base({
      type: "ATR",
      atrVolume: true,
      atrClass: true,
      atrSpeed: true,
      atrLarge: true,
      atrColorKey: "purple",
    });
    expect(retypePin(atr, "TMC", "blue")).toMatchObject({
      type: "TMC",
      atrVolume: false,
      atrClass: false,
      atrSpeed: false,
      atrLarge: false,
      atrColorKey: "red",
    });

    // The person count is a location detail every type shares (DEV-365), so
    // it stays; the duration was TMC's own.
    const tmc = base({ type: "TMC", tmcDuration: "6HR", persons: 4 });
    expect(retypePin(tmc, "OTHER", "blue")).toMatchObject({
      type: "OTHER",
      tmcDuration: "",
      persons: 4,
    });

    const other = base({ type: "OTHER", otherSuffix: "212-A" });
    expect(retypePin(other, "ATR", "blue").otherSuffix).toBe("");

    const named = base({ type: "TMC", nameOverride: "Custom-9" });
    expect(retypePin(named, "ATR", "blue").nameOverride).toBe("");
  });

  it("keeps the settings that still apply to the new study", () => {
    const pin = base({ type: "TMC", tmcDuration: "6HR", persons: 3 });
    expect(retypePin(pin, "TMC", "blue")).toMatchObject({ tmcDuration: "6HR", persons: 3 });

    const atr = base({
      type: "ATR",
      atrVolume: true,
      atrSpeed: true,
      atrLarge: true,
      atrColorKey: "purple",
    });
    expect(retypePin(atr, "ATR", "blue")).toMatchObject({
      atrVolume: true,
      atrClass: false,
      atrSpeed: true,
      atrLarge: true,
      atrColorKey: "purple",
    });
  });

  it("keeps the colour preference and fills in the default when unset", () => {
    expect(retypePin(base({ otherColorKey: "pink" }), "ATR", "blue").otherColorKey).toBe("pink");
    expect(retypePin(base({ otherColorKey: "" }), "OTHER", "blue").otherColorKey).toBe("blue");
  });

  it("leaves the identity and position untouched", () => {
    const pin = base({ type: "ATR", label: "asd" });
    expect(retypePin(pin, "OTHER", "blue")).toMatchObject({
      id: pin.id,
      lat: pin.lat,
      lon: pin.lon,
      origName: pin.origName,
    });
  });
});

describe("unclassified (SOURCE) pins", () => {
  const presets: OtherPreset[] = [
    { key: "red", label: "Red", hex: "#E74C3C" },
    { key: "wht", label: "White", hex: "#F2F2F2" },
  ];

  it("draw with the pushpin colour they were uploaded with", () => {
    const pin = base({ type: "SOURCE", sourceColorKey: "wht" });
    expect(pinIconUrl(pin, "blue")).toBe(pushpinUrl("wht"));
    expect(pinAccentHex(pin, presets, "blue")).toBe("#F2F2F2");
  });

  it("fall back to the stock pushpin when the file's icon was unrecognized", () => {
    const pin = base({ type: "SOURCE", sourceColorKey: "" });
    expect(pinIconUrl(pin, "blue")).toBe(pushpinUrl("ylw"));
    expect(pinAccentHex(pin, presets, "blue")).toBe(TYPE_ACCENTS.SOURCE);
  });

  it("keep their provenance when classified, and get it back when unassigned", () => {
    const uploaded = base({
      type: "SOURCE",
      origName: "W 9th St",
      sourceColorKey: "red",
      sourceFolder: ["North Points"],
      description: "Speed humps",
    });

    const classified = retypePin(uploaded, "TMC", "blue");
    expect(classified).toMatchObject({
      type: "TMC",
      origName: "W 9th St",
      sourceColorKey: "red",
      sourceFolder: ["North Points"],
      description: "Speed humps",
      nameOverride: "",
    });
    // The classified pin draws as a TMC, not as what it arrived as.
    expect(pinIconUrl(classified, "blue")).toBe(pushpinUrl("ylw"));

    expect(retypePin(classified, "SOURCE", "blue")).toMatchObject(uploaded);
  });

  it("defaults classified imports to the app name while keeping the source name available", () => {
    const classified = retypePin(
      base({ type: "SOURCE", sourceName: "N Brunnell Pkwy" }),
      "TMC",
      "blue",
    );

    expect(preferAppNameForClassifiedImport(classified, "TMC-004")).toMatchObject({
      sourceName: "N Brunnell Pkwy",
      nameOverride: "TMC-004",
    });
  });

  it("does not rename unassigned or app-created pins", () => {
    const unassigned = base({ type: "SOURCE", sourceName: "N Brunnell Pkwy" });
    const dropped = base({ type: "TMC", sourceName: "" });

    expect(preferAppNameForClassifiedImport(unassigned, "TMC-004")).toBe(unassigned);
    expect(preferAppNameForClassifiedImport(dropped, "TMC-004")).toBe(dropped);
  });
});

describe("pushpinUrl", () => {
  it("builds the Google Earth stock pushpin url", () => {
    expect(pushpinUrl("ylw")).toBe("https://maps.google.com/mapfiles/kml/pushpin/ylw-pushpin.png");
  });
});

describe("pinIconUrl", () => {
  it("uses the yellow pushpin for TMC", () => {
    expect(pinIconUrl(base({ type: "TMC" }), "blue")).toBe(pushpinUrl("ylw"));
  });

  it("uses the ATR pin's own red, green or purple", () => {
    expect(pinIconUrl(base({ type: "ATR", atrColorKey: "red" }), "blue")).toBe(pushpinUrl("red"));
    expect(pinIconUrl(base({ type: "ATR", atrColorKey: "grn" }), "blue")).toBe(pushpinUrl("grn"));
    expect(pinIconUrl(base({ type: "ATR", atrColorKey: "purple" }), "blue")).toBe(
      pushpinUrl("purple"),
    );
  });

  it("uses the pin's own colour for OTHER", () => {
    expect(pinIconUrl(base({ type: "OTHER", otherColorKey: "pink" }), "blue")).toBe(
      pushpinUrl("pink"),
    );
  });

  it("falls back to the configured default when an OTHER pin has no colour", () => {
    expect(pinIconUrl(base({ type: "OTHER", otherColorKey: "" }), "blue")).toBe(pushpinUrl("blue"));
  });
});

describe("pinAccentHex", () => {
  const presets: OtherPreset[] = [
    { key: "blue", label: "Blue", hex: "#3355ff" },
    { key: "pink", label: "Pink", hex: "#ff55aa" },
  ];

  it("uses the shared TMC accent", () => {
    expect(pinAccentHex(base({ type: "TMC" }), presets, "blue")).toBe(TYPE_ACCENTS.TMC);
  });

  it("draws an ATR pin's card in its own color", () => {
    expect(pinAccentHex(base({ type: "ATR", atrColorKey: "red" }), presets, "blue")).toBe("#e05555");
    expect(pinAccentHex(base({ type: "ATR", atrColorKey: "grn" }), presets, "blue")).toBe("#3db87a");
    expect(pinAccentHex(base({ type: "ATR", atrColorKey: "purple" }), presets, "blue")).toBe(
      "#8e44ad",
    );
  });

  it("looks an OTHER pin's colour up in the presets", () => {
    expect(pinAccentHex(base({ type: "OTHER", otherColorKey: "pink" }), presets, "blue")).toBe(
      "#ff55aa",
    );
  });

  it("falls back to the default key when the pin has no colour", () => {
    expect(pinAccentHex(base({ type: "OTHER", otherColorKey: "" }), presets, "blue")).toBe("#3355ff");
  });

  it("falls back to the generic OTHER accent for an unknown key", () => {
    expect(pinAccentHex(base({ type: "OTHER", otherColorKey: "chartreuse" }), presets, "blue")).toBe(
      TYPE_ACCENTS.OTHER,
    );
    expect(pinAccentHex(base({ type: "OTHER" }), [], "blue")).toBe(TYPE_ACCENTS.OTHER);
  });
});

describe("paths", () => {
  const points = [
    { lat: 41.5, lon: -81.7 },
    { lat: 41.6, lon: -81.6 },
  ];

  it("carries the traced points, in order, under the given name", () => {
    expect(newPath(points, "Path 2")).toMatchObject({ points, name: "Path 2" });
  });

  it("gives every path an id of its own and no folder to go back to", () => {
    const path = newPath(points, "Path 1");
    expect(path.sourceFolder).toEqual([]);
    expect(path.id).not.toBe(newPath(points, "Path 1").id);
  });

  it("is traced in the colour the tool was armed with, green unless told otherwise", () => {
    expect(newPath(points, "Path 3", "ltblu").color).toBe("ltblu");
    expect(newPath(points, "Path 3").color).toBe("grn");
  });

  it("keeps an uploaded path's folder and colour so the export can put them back", () => {
    const path = withPathClientId({
      name: "Untitled Path",
      points,
      color: "purple",
      sourceFolder: ["CAM"],
    });
    expect(path.id).toBeTruthy();
    expect(path).toMatchObject({ points, color: "purple", sourceFolder: ["CAM"] });
  });

  it("fills in a missing folder rather than carrying undefined into the export", () => {
    expect(withPathClientId({ name: "p", points } as never).sourceFolder).toEqual([]);
  });

  // A response from before paths had a colour, or from anything else that left
  // it out: green rather than an undefined the export would have to guess at.
  it("falls back to green when a parsed path arrives with no colour", () => {
    expect(withPathClientId({ name: "p", points } as never).color).toBe("grn");
  });

  it("draws in the palette's own hex, and in green for a key it has never heard of", () => {
    const presets = [
      { key: "grn", label: "Green", hex: "#2ECC71" },
      { key: "ltblu", label: "Light Blue", hex: "#5DC8E8" },
    ];
    expect(pathLineHex("ltblu", presets)).toBe("#5DC8E8");
    expect(pathLineHex("chartreuse", presets)).toBe("#2ecc71");
  });
});

describe("cameras", () => {
  it("carries the clicked point and the given name", () => {
    expect(newCamera(41.5, -81.7, "Camera 3")).toMatchObject({
      lat: 41.5,
      lon: -81.7,
      name: "Camera 3",
    });
  });

  it("gives every camera an id of its own", () => {
    expect(newCamera(1, 2, "Camera 1").id).not.toBe(newCamera(1, 2, "Camera 1").id);
  });

  it("starts with no folder — one placed here has nowhere to be put back", () => {
    expect(newCamera(1, 2, "Camera 1").sourceFolder).toEqual([]);
  });

  it("attaches a client id to a camera parsed from an upload", () => {
    const camera = withCameraClientId({
      name: "CAM-001",
      lat: 1,
      lon: 2,
      sourceFolder: ["CAM"],
    });
    expect(camera.id).toBeTruthy();
    expect(camera).toMatchObject({ name: "CAM-001", lat: 1, lon: 2, sourceFolder: ["CAM"] });
  });

  // The backend defaults the field, but an older response — or a hand-rolled
  // one — must not leave the export mapping reading undefined.
  it("fills in a missing folder rather than carrying undefined into the export", () => {
    const camera = withCameraClientId({ name: "CAM-001", lat: 1, lon: 2 } as never);
    expect(camera.sourceFolder).toEqual([]);
  });

  // The map draws the icon the export writes; a camera that looked like one
  // here but arrived in Google Earth as something else would be the whole
  // feature failing quietly.
  it("draws with Google Earth's own stock camera shape", () => {
    expect(CAMERA_ICON_URL).toBe("https://maps.google.com/mapfiles/kml/shapes/movies.png");
  });
});


/**
 * A placed icon is a Google Earth shape plus a colour, and the two only mean
 * anything together — these are about that pair surviving the trip.
 */
describe("icons", () => {
  const PRESETS: OtherPreset[] = [
    { key: "red", label: "Red", hex: "#E74C3C" },
    { key: "wht", label: "White", hex: "#F2F2F2" },
  ];

  it("places an icon in the shape and colour armed", () => {
    const icon = newIcon(40.5, -73.5, "Car 1", "car", "red");
    expect(icon.id).toBeTruthy();
    expect(icon).toMatchObject({
      name: "Car 1",
      lat: 40.5,
      lon: -73.5,
      shape: "car",
      color: "red",
      sourceFolder: [],
    });
  });

  it("attaches a client id to an icon parsed from an upload", () => {
    const icon = withIconClientId({
      name: "Flagger",
      lat: 1,
      lon: 2,
      shape: "man",
      color: "grn",
      sourceFolder: ["Field notes"],
    });
    expect(icon.id).toBeTruthy();
    expect(icon).toMatchObject({ name: "Flagger", shape: "man", sourceFolder: ["Field notes"] });
  });

  it("fills in a missing folder rather than carrying undefined into the export", () => {
    const icon = withIconClientId({ name: "X", lat: 1, lon: 2, shape: "man", color: "red" } as never);
    expect(icon.sourceFolder).toEqual([]);
  });

  // The browser has to fetch over https or the image is refused as mixed
  // content; the export writes the http form of the same file, which is what
  // Google Earth writes for its own stock styles.
  it("loads the artwork over https, whatever the export writes", () => {
    expect(iconShapeUrl("shapes/man.png")).toBe(
      "https://maps.google.com/mapfiles/kml/shapes/man.png",
    );
  });

  it("tints an icon with the palette's own hex, as everything else in the app is", () => {
    expect(iconTintHex("red", PRESETS)).toBe("#E74C3C");
  });

  // Google Earth multiplies the colour into the artwork, so a colour that is
  // none of ours has to come back as the one value that changes nothing —
  // anything else would hide the icon rather than fail to colour it.
  it("falls back to a tint that leaves the artwork alone", () => {
    expect(iconTintHex("chartreuse", PRESETS)).toBe(ICON_TINT_NONE);
  });
});
