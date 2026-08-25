import { describe, expect, it } from "vitest";
import {
  buildAppNames,
  buildNames,
  countByType,
  normalizeAtrDuration,
  visibleSeq,
  withCustomId,
  withSeqInName,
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
// A location list can carry the client's reference for each location. When it
// does, that id follows the name the app already built for the pin, after a
// single space: "TMC-001 ABC-12345". It tags the pin, it does not number it —
// the "-001" is still the app's, and still moves when the list is reordered.
// Mirrors the custom-id tests in backend/tests/test_naming.py.

describe("buildNames — a client's Custom ID", () => {
  it("follows the number after a space, with no brackets round it", () => {
    expect(nameOf(pin({ type: "TMC", customId: "ABC-12345" }))).toBe("TMC-001 ABC-12345");
  });

  it("is kept verbatim — an id is a label, not a number", () => {
    expect(nameOf(pin({ type: "ATR", customId: "0042-B" }))).toBe("ATR-001 0042-B");
  });

  it("takes its place in the run, so the numbering has no holes in it", () => {
    const pins = [
      pin({ type: "ATR", customId: "821007" }),
      pin({ type: "ATR" }),
      pin({ type: "ATR", customId: "821014" }),
      pin({ type: "ATR" }),
    ];
    expect(buildNames(pins)).toEqual([
      "ATR-001 821007",
      "ATR-002",
      "ATR-003 821014",
      "ATR-004",
    ]);
  });

  it("comes before the study settings — it names the place, not the study", () => {
    const p = pin({
      type: "ATR",
      customId: "821007",
      atrDurationCustom: "48",
      atrSubtypeSelect: "24-HR VOLUME CLASS",
    });
    expect(nameOf(p)).toBe("ATR-001 821007 48-HR VOLUME CLASS");
  });

  it("comes before a TMC's duration and person count", () => {
    const p = pin({ type: "TMC", customId: "ABC-12345", tmcDuration: "6HR", persons: 2 });
    expect(nameOf(p)).toBe("TMC-001 ABC-12345 6HR (2 PERSON)");
  });

  it("follows a label", () => {
    expect(nameOf(pin({ type: "ATR", label: "ASBW", customId: "821007" }))).toBe(
      "ASBW-001 821007",
    );
  });

  it("numbers a prepped list straight through", () => {
    const pins = [
      pin({ type: "TMC", customId: "ABC-12345" }),
      pin({ type: "TMC" }),
      pin({ type: "TMC", customId: "ABC-12347" }),
    ];
    expect(buildNames(pins)).toEqual([
      "TMC-001 ABC-12345",
      "TMC-002",
      "TMC-003 ABC-12347",
    ]);
  });

  it("moves its number, not its id, when the list is reordered", () => {
    const pins = [
      pin({ type: "TMC", customId: "ABC-12345" }),
      pin({ type: "TMC", customId: "ABC-12346" }),
    ];
    expect(buildNames(pins)).toEqual(["TMC-001 ABC-12345", "TMC-002 ABC-12346"]);
    expect(buildNames([...pins].reverse())).toEqual([
      "TMC-001 ABC-12346",
      "TMC-002 ABC-12345",
    ]);
  });

  it("leaves no trailing space behind when blank", () => {
    expect(nameOf(pin({ type: "ATR", customId: "   " }))).toBe("ATR-001");
  });

  it("rides along on a name override rather than being renamed away", () => {
    // The reported bug: renaming a pin discarded the client's id, so the
    // location could no longer be matched back to their records.
    const p = pin({ type: "ATR", customId: "821007", nameOverride: "Count 7" });
    expect(nameOf(p)).toBe("Count 7 821007");
  });

  it("is not tagged on twice when the typed name already carries it", () => {
    const already = pin({ type: "ATR", customId: "821007", nameOverride: "ATR-004 821007" });
    expect(nameOf(already)).toBe("ATR-004 821007");
    // Mid-name counts too — the app's own composition puts it on the stem.
    const mid = pin({
      type: "ATR",
      customId: "821007",
      nameOverride: "ATR-004 821007 48-HR VOLUME",
    });
    expect(nameOf(mid)).toBe("ATR-004 821007 48-HR VOLUME");
    // And a hyphen is an edge as much as a space is.
    const hyphenated = pin({ type: "ATR", customId: "821007", nameOverride: "ATR-821007" });
    expect(nameOf(hyphenated)).toBe("ATR-821007");
  });

  it("is not read out of digits buried inside a longer word", () => {
    const p = pin({ type: "ATR", customId: "821007", nameOverride: "Count 8210071" });
    expect(nameOf(p)).toBe("Count 8210071 821007");
  });

  it("leaves an override alone on a pin the client gave no id", () => {
    expect(nameOf(pin({ type: "ATR", nameOverride: "Count 7" }))).toBe("Count 7");
  });

  it("still tags a client's own name for the placemark", () => {
    const p = pin({ type: "ATR", customId: "821007", sourceName: "Bon Air St" });
    expect(nameOf(p)).toBe("Bon Air St 821007");
  });

  it("sits alongside a suffix typed onto an OTHER pin", () => {
    const pins = [
      pin({ type: "OTHER", customId: "821007", otherSuffix: "ABC" }),
      pin({ type: "OTHER", customId: "821014" }),
    ];
    expect(buildNames(pins)).toEqual(["OTHER-ABC 821007", "OTHER-002 821014"]);
  });
});

describe("visibleSeq — a client's id is never the pin's position", () => {
  it("reads the app's number past the id", () => {
    const p = pin({ type: "TMC", customId: "ABC-12345" });
    expect(visibleSeq(p, nameOf(p))).toBe(1);
  });

  it("reads nothing out of a client-named pin wearing an id", () => {
    // "Bon Air St ABC-12345" is not asking to be pin 12345.
    const p = pin({ type: "ATR", customId: "ABC-12345", sourceName: "Bon Air St" });
    expect(visibleSeq(p, nameOf(p))).toBeNull();
  });

  it("reads the typed number, not the id, out of an override", () => {
    const p = pin({
      type: "ATR",
      customId: "ABC-12345",
      nameOverride: "ATR-003 ABC-12345 48-HR VOLUME",
    });
    expect(visibleSeq(p, nameOf(p))).toBe(3);
  });
});

/**
 * The id is written bare now, so nothing brackets it off from the number
 * parser. What keeps the two apart is that the app's own "-NNN" always comes
 * first in the stem, and that a pin with no number of its own is declined
 * outright — which is what visibleSeq is for.
 */
describe("a bare Custom ID is never read as the pin's number", () => {
  it("reads past a hyphenated id sitting after the app's number", () => {
    const p = pin({ type: "ATR", customId: "ABC-12345", atrSubtypeSelect: "24-HR VOLUME" });
    expect(nameOf(p)).toBe("ATR-001 ABC-12345 24-HR VOLUME");
    expect(visibleSeq(p, nameOf(p))).toBe(1);
  });

  it("declines a client-named pin whose id is the only number in the name", () => {
    const p = pin({ type: "ATR", customId: "ABC-12345", sourceName: "Bon Air St" });
    expect(nameOf(p)).toBe("Bon Air St ABC-12345");
    expect(visibleSeq(p, nameOf(p))).toBeNull();
  });

  it("declines a purely numeric id on a client-named pin as well", () => {
    const p = pin({ type: "ATR", customId: "821007", sourceName: "Creek Rd" });
    expect(visibleSeq(p, nameOf(p))).toBeNull();
  });
});

/**
 * What the export-name field settles on when editing is over: the same text the
 * pin is actually named, so the box does not show a stem the export has quietly
 * added to.
 */
describe("withCustomId — settling a typed name", () => {
  it("puts the id back on the end of what was typed", () => {
    const p = pin({ type: "ATR", customId: "821007" });
    expect(withCustomId("Creek Rd count", p)).toBe("Creek Rd count 821007");
  });

  it("hands back a name that is already carrying it", () => {
    const p = pin({ type: "ATR", customId: "821007" });
    expect(withCustomId("ATR-004 821007", p)).toBe("ATR-004 821007");
  });

  it("leaves an empty field empty, so it falls back to the automatic name", () => {
    const p = pin({ type: "ATR", customId: "821007" });
    expect(withCustomId("", p)).toBe("");
    expect(withCustomId("   ", p)).toBe("   ");
  });

  it("escapes an id that would otherwise read as a pattern", () => {
    const p = pin({ type: "ATR", customId: "A.C" });
    expect(withCustomId("ABC", p)).toBe("ABC A.C");
    expect(withCustomId("Count A.C", p)).toBe("Count A.C");
  });
});

describe("withSeqInName — renumbering past a client's id", () => {
  it("rewrites the app's number and leaves the id alone", () => {
    // The app's own "-NNN" is always ahead of the id in the stem, and the first
    // group found is the one rewritten, so the id's own digits are never it.
    expect(withSeqInName("TMC-001 ABC-12345", 2)).toBe("TMC-002 ABC-12345");
    expect(withSeqInName("ATR-001 821007 48-HR VOLUME", 12)).toBe(
      "ATR-012 821007 48-HR VOLUME",
    );
  });

  it("still steps over a bracketed tag to reach the number", () => {
    expect(withSeqInName("TMC-001 6HR (2 PERSON)", 2)).toBe("TMC-002 6HR (2 PERSON)");
  });

  it("leaves a name with no number of its own untouched", () => {
    expect(withSeqInName("Bon Air St", 2)).toBe("Bon Air St");
  });
});
