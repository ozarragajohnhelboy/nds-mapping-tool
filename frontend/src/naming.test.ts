import { describe, expect, it } from "vitest";
import { buildNames, countByType, normalizeAtrDuration } from "./naming";
import { newPin } from "./types";
import type { Pin, PinType } from "./types";

/** A pin with everything at its default, then whatever the test cares about. */
function pin(overrides: Partial<Pin> & { type: PinType }): Pin {
  return { ...newPin(0, 0, "orig", "blue"), ...overrides };
}

const nameOf = (p: Pin) => buildNames([p])[0];

describe("normalizeAtrDuration", () => {
  it("normalizes every spelling of a duration to '<n>-HR'", () => {
    for (const raw of ["48", "48-", "48HR", "48 HR", "48-HR", "48hr", "48 hrs", "  48  "]) {
      expect(normalizeAtrDuration(raw)).toBe("48-HR");
    }
  });

  it("leaves empty input empty", () => {
    expect(normalizeAtrDuration("")).toBe("");
    expect(normalizeAtrDuration("   ")).toBe("");
    expect(normalizeAtrDuration("HR")).toBe("");
  });

  it("strips several trailing dashes", () => {
    expect(normalizeAtrDuration("72---")).toBe("72-HR");
  });
});

describe("buildNames — numbering", () => {
  it("zero-pads the counter to three digits", () => {
    expect(nameOf(pin({ type: "TMC" }))).toBe("TMC-001");
  });

  it("numbers within each type group, in list order", () => {
    const pins = [
      pin({ type: "TMC" }),
      pin({ type: "ATR" }),
      pin({ type: "TMC" }),
      pin({ type: "OTHER" }),
      pin({ type: "ATR" }),
    ];
    expect(buildNames(pins)).toEqual(["TMC-001", "ATR-001", "TMC-002", "OTHER-001", "ATR-002"]);
  });

  it("uses the custom label as prefix when one is set", () => {
    expect(nameOf(pin({ type: "TMC", label: "  MAIN ST  " }))).toBe("MAIN ST-001");
  });

  it("falls back to the type when the label is only whitespace", () => {
    expect(nameOf(pin({ type: "ATR", label: "   " }))).toBe("ATR-001");
  });

  it("returns an empty list for no pins", () => {
    expect(buildNames([])).toEqual([]);
  });
});

describe("buildNames — TMC", () => {
  it("appends a free-text duration", () => {
    expect(nameOf(pin({ type: "TMC", tmcDuration: "  6HR  " }))).toBe("TMC-001 6HR");
  });

  it("appends the person count only above one", () => {
    expect(nameOf(pin({ type: "TMC", persons: 1 }))).toBe("TMC-001");
    expect(nameOf(pin({ type: "TMC", persons: 2 }))).toBe("TMC-001 (2 PERSON)");
  });

  it("combines duration and person count", () => {
    expect(nameOf(pin({ type: "TMC", tmcDuration: "6HR", persons: 3 }))).toBe(
      "TMC-001 6HR (3 PERSON)",
    );
  });

  it("ignores the ATR fields entirely", () => {
    expect(
      nameOf(pin({ type: "TMC", atrDurationCustom: "48", atrSubtypeSelect: "24-HR VOLUME" })),
    ).toBe("TMC-001");
  });
});

describe("buildNames — OTHER", () => {
  it("uses the counter when no suffix override is given", () => {
    expect(nameOf(pin({ type: "OTHER" }))).toBe("OTHER-001");
  });

  it("uses the suffix override when given", () => {
    expect(nameOf(pin({ type: "OTHER", otherSuffix: "GATE" }))).toBe("OTHER-GATE");
  });

  it("strips leading dashes from the override so the name never doubles up", () => {
    expect(nameOf(pin({ type: "OTHER", otherSuffix: "  --GATE " }))).toBe("OTHER-GATE");
  });

  it("falls back to the counter when the override is only dashes or spaces", () => {
    expect(nameOf(pin({ type: "OTHER", otherSuffix: "---" }))).toBe("OTHER-001");
    expect(nameOf(pin({ type: "OTHER", otherSuffix: "   " }))).toBe("OTHER-001");
  });

  it("keeps the custom label as prefix", () => {
    expect(nameOf(pin({ type: "OTHER", label: "DRIVEWAY", otherSuffix: "A" }))).toBe("DRIVEWAY-A");
  });
});

describe("buildNames — ATR", () => {
  it("is bare when neither duration nor subtype is set", () => {
    expect(nameOf(pin({ type: "ATR" }))).toBe("ATR-001");
  });

  it("appends the subtype alone", () => {
    expect(nameOf(pin({ type: "ATR", atrSubtypeSelect: "24-HR VOLUME CLASS SPEED" }))).toBe(
      "ATR-001 24-HR VOLUME CLASS SPEED",
    );
  });

  it("builds '<duration> VOLUME' from a duration alone", () => {
    expect(nameOf(pin({ type: "ATR", atrDurationCustom: "48" }))).toBe("ATR-001 48-HR VOLUME");
  });

  it("replaces the subtype's leading duration with the custom one", () => {
    expect(
      nameOf(
        pin({
          type: "ATR",
          atrDurationCustom: "48",
          atrSubtypeSelect: "24-HR VOLUME CLASS SPEED",
        }),
      ),
    ).toBe("ATR-001 48-HR VOLUME CLASS SPEED");
  });

  it("does not produce '48-HR-HR' when the user types the duration with its unit", () => {
    // The v3 bug this normalization exists to fix.
    expect(
      nameOf(pin({ type: "ATR", atrDurationCustom: "48-HR", atrSubtypeSelect: "24-HR VOLUME" })),
    ).toBe("ATR-001 48-HR VOLUME");
  });

  it("replaces only the first leading duration in the subtype", () => {
    expect(
      nameOf(pin({ type: "ATR", atrDurationCustom: "72", atrSubtypeSelect: "24-HR vs 24-HR" })),
    ).toBe("ATR-001 72-HR vs 24-HR");
  });

  it("drops the duration when the subtype has no leading duration to replace", () => {
    // The duration only ever substitutes into the subtype — it is never also
    // prepended, so a subtype like this silently loses it. Backend
    // naming.py:_name_for behaves the same way; the two must not diverge.
    expect(
      nameOf(pin({ type: "ATR", atrDurationCustom: "48", atrSubtypeSelect: "VOLUME ONLY" })),
    ).toBe("ATR-001 VOLUME ONLY");
  });

  it("treats user input as literal text, not a regex replacement pattern", () => {
    // "$&" would re-insert the match if the replacement were a plain string.
    expect(
      nameOf(pin({ type: "ATR", atrDurationCustom: "$&", atrSubtypeSelect: "24-HR VOLUME" })),
    ).toBe("ATR-001 $&-HR VOLUME");
  });
});

describe("buildNames — name override", () => {
  it("uses the override verbatim as the whole name", () => {
    expect(nameOf(pin({ type: "TMC", nameOverride: "TMC-005" }))).toBe("TMC-005");
  });

  it("short-circuits the type-specific extras", () => {
    expect(
      nameOf(
        pin({
          type: "TMC",
          nameOverride: "Main & 5th",
          tmcDuration: "48HR",
          persons: 3,
        }),
      ),
    ).toBe("Main & 5th");
    expect(
      nameOf(pin({ type: "ATR", nameOverride: "Count point 7", atrDurationCustom: "72" })),
    ).toBe("Count point 7");
    expect(
      nameOf(pin({ type: "OTHER", nameOverride: "Gate B", otherSuffix: "Z", label: "X" })),
    ).toBe("Gate B");
  });

  it("is ignored when blank or whitespace, falling back to the auto name", () => {
    expect(nameOf(pin({ type: "TMC", nameOverride: "" }))).toBe("TMC-001");
    expect(nameOf(pin({ type: "TMC", nameOverride: "   " }))).toBe("TMC-001");
  });

  it("does not consume the type counter differently — numbering is unaffected", () => {
    const pins = [
      pin({ type: "TMC", nameOverride: "Custom" }),
      pin({ type: "TMC" }),
    ];
    expect(buildNames(pins)).toEqual(["Custom", "TMC-002"]);
  });
});

describe("countByType", () => {
  it("counts each type", () => {
    const pins = [
      pin({ type: "TMC" }),
      pin({ type: "TMC" }),
      pin({ type: "OTHER" }),
    ];
    expect(countByType(pins)).toEqual({ TMC: 2, ATR: 0, OTHER: 1 });
  });

  it("returns all zeroes for an empty list", () => {
    expect(countByType([])).toEqual({ TMC: 0, ATR: 0, OTHER: 0 });
  });
});
