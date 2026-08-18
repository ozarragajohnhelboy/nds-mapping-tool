import { describe, expect, it } from "vitest";
import {
  buildAppNames,
  buildNames,
  countByType,
  normalizeAtrDuration,
  visibleSeq,
} from "./naming";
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

describe("pins uploaded from a client's file", () => {
  const client = (overrides: Partial<Pin> & { type: PinType }): Pin =>
    pin({ origName: "W 9th St", sourceName: "W 9th St", ...overrides });

  it("keep the name they were uploaded with — no prefix, no number", () => {
    expect(nameOf(client({ type: "SOURCE" }))).toBe("W 9th St");
  });

  it("keep it when they are classified, whatever the study type", () => {
    for (const type of ["TMC", "ATR", "OTHER"] as PinType[]) {
      expect(nameOf(client({ type }))).toBe("W 9th St");
    }
  });

  it("still take the study settings onto the kept name", () => {
    expect(nameOf(client({ type: "TMC", tmcDuration: "6HR", persons: 2 }))).toBe(
      "W 9th St 6HR (2 PERSON)",
    );
    expect(nameOf(client({ type: "ATR", atrDurationCustom: "48" }))).toBe(
      "W 9th St 48-HR VOLUME",
    );
    expect(nameOf(client({ type: "OTHER", otherSuffix: "212" }))).toBe("W 9th St-212");
  });

  it("takes a typed name over the client's", () => {
    expect(nameOf(client({ type: "TMC", nameOverride: "TMC-001" }))).toBe("TMC-001");
  });

  it("offers the app's own name as the alternative", () => {
    const pins = [
      client({ type: "TMC", tmcDuration: "6HR" }),
      client({ type: "TMC", sourceName: "Bon Air St" }),
      pin({ type: "TMC" }),
    ];
    expect(buildNames(pins)).toEqual(["W 9th St 6HR", "Bon Air St", "TMC-003"]);
    expect(buildAppNames(pins)).toEqual(["TMC-001 6HR", "TMC-002", "TMC-003"]);
  });

  it("ignore the study fields while still unassigned", () => {
    const p = client({
      type: "SOURCE",
      sourceName: "Bon Air St",
      label: "RED",
      tmcDuration: "6HR",
      persons: 4,
    });
    expect(nameOf(p)).toBe("Bon Air St");
  });

  it("number independently of the app's own pins", () => {
    const pins = [
      client({ type: "SOURCE", sourceName: "A" }),
      pin({ type: "TMC" }),
      client({ type: "SOURCE", sourceName: "B" }),
      pin({ type: "TMC" }),
    ];
    expect(buildNames(pins)).toEqual(["A", "TMC-001", "B", "TMC-002"]);
  });
});

describe("visibleSeq", () => {
  it("reads no number out of a client's street name", () => {
    for (const type of ["SOURCE", "TMC"] as PinType[]) {
      const p = pin({ type, sourceName: "Route-66" });
      expect(visibleSeq(p, nameOf(p))).toBeNull();
    }
  });

  it("reads the number an analyst typed over it", () => {
    const p = pin({ type: "SOURCE", sourceName: "Route-66", nameOverride: "TMC-007" });
    expect(visibleSeq(p, nameOf(p))).toBe(7);
  });

  it("reads a classified pin's own number", () => {
    const p = pin({ type: "TMC" });
    expect(visibleSeq(p, nameOf(p))).toBe(1);
  });
});

describe("countByType", () => {
  it("counts each type", () => {
    const pins = [
      pin({ type: "TMC" }),
      pin({ type: "TMC" }),
      pin({ type: "OTHER" }),
      pin({ type: "SOURCE" }),
    ];
    expect(countByType(pins)).toEqual({ TMC: 2, ATR: 0, OTHER: 1, SOURCE: 1 });
  });

  it("returns all zeroes for an empty list", () => {
    expect(countByType([])).toEqual({ TMC: 0, ATR: 0, OTHER: 0, SOURCE: 0 });
  });
});

// ── The client's own Custom ID ──────────────────────────────────────────────
// A route list can carry the client's reference for each location. When it does,
// that id is the pin's number: "ATR-821007", not "ATR-001". Mirrors the
// custom-id tests in backend/tests/test_naming.py.

describe("buildNames — a client's Custom ID", () => {
  it("stands in for the counter", () => {
    expect(nameOf(pin({ type: "ATR", customId: "821007" }))).toBe("ATR-821007");
  });

  it("is kept verbatim — an id is a label, not a number", () => {
    expect(nameOf(pin({ type: "ATR", customId: "0042-B" }))).toBe("ATR-0042-B");
  });

  it("takes no place in the run, so the app's own numbering still starts at 001", () => {
    const pins = [
      pin({ type: "ATR", customId: "821007" }),
      pin({ type: "ATR" }),
      pin({ type: "ATR", customId: "821014" }),
      pin({ type: "ATR" }),
    ];
    expect(buildNames(pins)).toEqual(["ATR-821007", "ATR-001", "ATR-821014", "ATR-002"]);
  });

  it("still carries the study settings", () => {
    const p = pin({
      type: "ATR",
      customId: "821007",
      atrDurationCustom: "48",
      atrSubtypeSelect: "24-HR VOLUME CLASS",
    });
    expect(nameOf(p)).toBe("ATR-821007 48-HR VOLUME CLASS");
  });

  it("follows a label", () => {
    expect(nameOf(pin({ type: "ATR", label: "ASBW", customId: "821007" }))).toBe(
      "ASBW-821007",
    );
  });

  it("falls back to the counter when blank", () => {
    expect(nameOf(pin({ type: "ATR", customId: "   " }))).toBe("ATR-001");
  });

  it("is outranked by a name override", () => {
    const p = pin({ type: "ATR", customId: "821007", nameOverride: "Count 7" });
    expect(nameOf(p)).toBe("Count 7");
  });

  it("is outranked by a client's own name for the placemark", () => {
    const p = pin({ type: "ATR", customId: "821007", sourceName: "Bon Air St" });
    expect(nameOf(p)).toBe("Bon Air St");
  });

  it("is outranked by a suffix typed onto an OTHER pin", () => {
    const pins = [
      pin({ type: "OTHER", customId: "821007", otherSuffix: "ABC" }),
      pin({ type: "OTHER", customId: "821014" }),
    ];
    expect(buildNames(pins)).toEqual(["OTHER-ABC", "OTHER-821014"]);
  });
});

describe("visibleSeq — a pin numbered by a Custom ID offers none", () => {
  it("does not read the id as a position", () => {
    const p = pin({ type: "ATR", customId: "821007" });
    expect(visibleSeq(p, nameOf(p))).toBeNull();
  });

  it("still offers none once a name has been typed over it", () => {
    // Adding a duration in the name box must not read as "move me to 821007".
    const p = pin({
      type: "ATR",
      customId: "821007",
      nameOverride: "ATR-821007 48-HR VOLUME",
    });
    expect(visibleSeq(p, nameOf(p))).toBeNull();
  });
});
