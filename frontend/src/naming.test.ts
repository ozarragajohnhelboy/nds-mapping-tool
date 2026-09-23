import { describe, expect, it } from "vitest";
import {
  buildAppNames,
  buildNames,
  countByType,
  visibleSeq,
  withAtrOptions,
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
      nameOf(pin({ type: "TMC", atrVolume: true, atrClass: true, atrLarge: true })),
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

// ── ATR study options (DEV-355) ─────────────────────────────────────────────
// Four checkboxes in place of the old duration and region-specific count type:
// Volume, Class and Speed, plus "more than 2 lanes". Every combination of them
// is enumerated below — that is the whole naming rule, and the backend's
// ATR_COMBINATIONS table in test_naming.py asserts the identical list.

const ATR_COMBINATIONS: [Partial<Pin>, string][] = [
  [{}, "ATR-001"],
  [{ atrVolume: true }, "ATR-001 Volume"],
  [{ atrClass: true }, "ATR-001 Class"],
  [{ atrSpeed: true }, "ATR-001 Speed"],
  [{ atrVolume: true, atrClass: true }, "ATR-001 Volume Class"],
  [{ atrVolume: true, atrSpeed: true }, "ATR-001 Volume Speed"],
  [{ atrClass: true, atrSpeed: true }, "ATR-001 Class Speed"],
  [{ atrVolume: true, atrClass: true, atrSpeed: true }, "ATR-001 Volume Class Speed"],
  [{ atrLarge: true }, "ATR-001 (Large)"],
  [{ atrVolume: true, atrLarge: true }, "ATR-001 Volume (Large)"],
  [{ atrClass: true, atrLarge: true }, "ATR-001 Class (Large)"],
  [{ atrSpeed: true, atrLarge: true }, "ATR-001 Speed (Large)"],
  [{ atrVolume: true, atrClass: true, atrLarge: true }, "ATR-001 Volume Class (Large)"],
  [{ atrVolume: true, atrSpeed: true, atrLarge: true }, "ATR-001 Volume Speed (Large)"],
  [{ atrClass: true, atrSpeed: true, atrLarge: true }, "ATR-001 Class Speed (Large)"],
  [
    { atrVolume: true, atrClass: true, atrSpeed: true, atrLarge: true },
    "ATR-001 Volume Class Speed (Large)",
  ],
];

/**
 * This pin's name, with the ATR folder speaking for none of its options.
 *
 * The table above is the rule for what one pin's *own* name carries. A pin
 * alone in the ATR folder has every option it is ticked for hoisted into the
 * folder's name instead (DEV-356), so a second counter with nothing ticked
 * stands beside it here: the two share nothing, the folder has nothing to say,
 * and each pin carries its own words. The hoisting is tested in
 * tests/studyFolders.test.ts.
 */
const atrName = (p: Pin) => buildNames([p, pin({ type: "ATR" })])[0];

describe("buildNames — ATR study options", () => {
  it.each(ATR_COMBINATIONS)("names %o as '%s'", (ticked, expected) => {
    expect(atrName(pin({ type: "ATR", ...ticked }))).toBe(expected);
  });

  it("starts with nothing ticked, so a new pin is simply 'ATR-001'", () => {
    const fresh = pin({ type: "ATR" });
    expect([fresh.atrVolume, fresh.atrClass, fresh.atrSpeed, fresh.atrLarge]).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(nameOf(fresh)).toBe("ATR-001");
  });

  it("keeps the options in order however they were ticked", () => {
    // The order is the rule's, not the analyst's — two counters doing the same
    // study have to produce the same name.
    expect(
      atrName(pin({ type: "ATR", atrSpeed: true, atrClass: true, atrVolume: true })),
    ).toBe("ATR-001 Volume Class Speed");
  });

  it("brackets only '(Large)', and always puts it last", () => {
    const name = atrName(pin({ type: "ATR", atrClass: true, atrSpeed: true, atrLarge: true }));
    expect(name).toBe("ATR-001 Class Speed (Large)");
    expect(name.match(/\(/g)).toHaveLength(1);
    expect(name.endsWith("(Large)")).toBe(true);
  });

  it("appends the options to a kept client name", () => {
    expect(
      atrName(pin({ type: "ATR", sourceName: "Bon Air St", atrVolume: true, atrLarge: true })),
    ).toBe("Bon Air St Volume (Large)");
  });

  it("says nothing about the pin's color", () => {
    // atrColorKey picks the pushpin; atrSpeed writes a word in the name. Ticking
    // Speed turns a pin green (DEV-357), but a color picked by hand renames
    // nothing, and a green pin with nothing ticked is still plain ATR-001.
    expect(atrName(pin({ type: "ATR", atrColorKey: "grn" }))).toBe("ATR-001");
    expect(atrName(pin({ type: "ATR", atrColorKey: "purple" }))).toBe("ATR-001");
    expect(atrName(pin({ type: "ATR", atrSpeed: true }))).toBe("ATR-001 Speed");
    expect(atrName(pin({ type: "ATR", atrSpeed: true, atrColorKey: "purple" }))).toBe(
      "ATR-001 Speed",
    );
  });

  it("leaves the -NNN readable behind a '(Large)' tag", () => {
    // seqInName steps over bracketed tags, which is what moves a pin when its
    // number is retyped. "(Large)" has to be stepped over like "(2 PERSON)".
    const p = pin({ type: "ATR", atrVolume: true, atrLarge: true, seq: 12 });
    expect(atrName(p)).toBe("ATR-012 Volume (Large)");
    expect(visibleSeq(p, atrName(p))).toBe(12);
  });
});

// A typed name is the pin's name and a tick does not take that away — but the
// option words in it are the app's, so they are swapped for the ones the new
// ticks ask for. Without this, renaming a counter is the act that stops you
// correcting the study you named it for.
describe("withAtrOptions — a typed name keeps up with the checkboxes", () => {
  it("adds the newly ticked option to the end of the typed name", () => {
    const p = pin({ type: "ATR", nameOverride: "Creek Rd count", atrVolume: false });
    expect(withAtrOptions(p, { atrVolume: true })).toBe("Creek Rd count Volume");
  });

  it("swaps the words it wrote last time rather than piling them up", () => {
    const p = pin({ type: "ATR", nameOverride: "Creek Rd count Volume", atrVolume: true });
    expect(withAtrOptions(p, { atrClass: true })).toBe("Creek Rd count Volume Class");
  });

  it("puts the options back in order, whichever box was ticked last", () => {
    const p = pin({ type: "ATR", nameOverride: "Creek Rd count Speed", atrSpeed: true });
    expect(withAtrOptions(p, { atrVolume: true })).toBe("Creek Rd count Volume Speed");
  });

  it("moves '(Large)' along to stay last", () => {
    const p = pin({
      type: "ATR",
      nameOverride: "Creek Rd count Volume (Large)",
      atrVolume: true,
      atrLarge: true,
    });
    expect(withAtrOptions(p, { atrSpeed: true })).toBe("Creek Rd count Volume Speed (Large)");
  });

  it("takes an option away again when its box is unticked", () => {
    const p = pin({
      type: "ATR",
      nameOverride: "Creek Rd count Volume Class",
      atrVolume: true,
      atrClass: true,
    });
    expect(withAtrOptions(p, { atrClass: false })).toBe("Creek Rd count Volume");
  });

  it("gives the typed name back untouched when the last box is unticked", () => {
    const p = pin({
      type: "ATR",
      nameOverride: "Creek Rd count Volume (Large)",
      atrVolume: true,
      atrLarge: true,
    });
    expect(withAtrOptions(p, { atrVolume: false, atrLarge: false })).toBe("Creek Rd count");
  });

  it("keeps the client's id on the end, with the options in front of it", () => {
    // commitPinNumbers settles the id onto a typed name, so it is sitting past
    // the option words — the study describes the count, the id names the place.
    const p = pin({
      type: "ATR",
      customId: "821007",
      nameOverride: "Creek Rd count Volume 821007",
      atrVolume: true,
    });
    expect(withAtrOptions(p, { atrClass: true })).toBe("Creek Rd count Volume Class 821007");
  });

  it("only ever removes option words trailing the name, never ones inside it", () => {
    // "Volume Rd" is the road's name — it is not a tail, so it stays put.
    const p = pin({ type: "ATR", nameOverride: "Volume Rd at 5th" });
    expect(withAtrOptions(p, { atrClass: true })).toBe("Volume Rd at 5th Class");
  });

  it("never writes a word the name is already carrying", () => {
    // The bug this guards: a name typed with "Volume" in it, and the box for
    // Volume ticked, used to come back reading "… Volume Volume Class".
    const p = pin({ type: "ATR", nameOverride: "Volume Rd at 5th", atrVolume: true });
    expect(withAtrOptions(p, { atrClass: true })).toBe("Volume Rd at 5th Class");
  });

  it("is stable however many times the same box is ticked and unticked", () => {
    // Every pass over the same name has to produce the same name, or a box
    // clicked twice leaves the pin named something it was never called.
    let p = pin({ type: "ATR", nameOverride: "Volume Rd at 5th", atrVolume: true });
    for (let i = 0; i < 4; i += 1) {
      p = { ...p, nameOverride: withAtrOptions(p, { atrVolume: !p.atrVolume }), atrVolume: !p.atrVolume };
      expect(p.nameOverride).toBe("Volume Rd at 5th");
    }
  });

  it("reads a word only as a whole word", () => {
    // "Vol" is not "Volume", so the name is not treated as carrying it.
    const p = pin({ type: "ATR", nameOverride: "Creek Rd count Vol", atrVolume: true });
    expect(withAtrOptions(p, { atrClass: true })).toBe("Creek Rd count Vol Volume Class");
  });

  it("counts a word the analyst typed in their own case", () => {
    const p = pin({ type: "ATR", nameOverride: "Creek Rd speed check", atrSpeed: true });
    expect(withAtrOptions(p, { atrClass: true })).toBe("Creek Rd speed check Class");
  });

  it("takes off a whole run of trailing option words, in any order", () => {
    // The name no longer matches what the boxes say — an edit, an undo, a pin
    // retyped — so the end is rebuilt rather than matched against one spelling.
    const p = pin({ type: "ATR", nameOverride: "Creek Rd count Speed Class", atrVolume: true });
    expect(withAtrOptions(p, { atrLarge: true })).toBe("Creek Rd count Volume (Large)");
  });

  it("hands a pin with nothing but options back to automatic naming", () => {
    // Everything typed was the app's own words, so there is no chosen name
    // here to keep — clearing the override is what puts "ATR-001 …" back.
    const p = pin({ type: "ATR", nameOverride: "Volume Class", atrVolume: true, atrClass: true });
    expect(withAtrOptions(p, { atrSpeed: true })).toBe("");
  });

  it("leaves a pin that was never renamed to the automatic name", () => {
    const p = pin({ type: "ATR", atrVolume: true });
    expect(withAtrOptions(p, { atrClass: true })).toBe("");
  });

  it("round-trips: ticking and unticking returns the name typed", () => {
    let p = pin({ type: "ATR", nameOverride: "Creek Rd count" });
    for (const field of ["atrVolume", "atrClass", "atrSpeed", "atrLarge"] as const) {
      p = { ...p, nameOverride: withAtrOptions(p, { [field]: true }), [field]: true };
    }
    expect(p.nameOverride).toBe("Creek Rd count Volume Class Speed (Large)");

    for (const field of ["atrLarge", "atrSpeed", "atrClass", "atrVolume"] as const) {
      p = { ...p, nameOverride: withAtrOptions(p, { [field]: false }), [field]: false };
    }
    expect(p.nameOverride).toBe("Creek Rd count");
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
      nameOf(pin({ type: "ATR", nameOverride: "Count point 7", atrVolume: true, atrLarge: true })),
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
    expect(atrName(client({ type: "ATR", atrVolume: true, atrClass: true }))).toBe(
      "W 9th St Volume Class",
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
      pin({ type: "DWY" }),
      pin({ type: "OTHER" }),
      pin({ type: "SOURCE" }),
    ];
    expect(countByType(pins)).toEqual({ TMC: 2, ATR: 0, DWY: 1, OTHER: 1, SOURCE: 1 });
  });

  it("returns all zeroes for an empty list", () => {
    expect(countByType([])).toEqual({ TMC: 0, ATR: 0, DWY: 0, OTHER: 0, SOURCE: 0 });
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
      atrVolume: true,
      atrClass: true,
      atrLarge: true,
    });
    expect(atrName(p)).toBe("ATR-001 821007 Volume Class (Large)");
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
      nameOverride: "ATR-004 821007 Volume Class",
    });
    expect(nameOf(mid)).toBe("ATR-004 821007 Volume Class");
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
      nameOverride: "ATR-003 ABC-12345 Volume Class",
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
    const p = pin({ type: "ATR", customId: "ABC-12345", atrVolume: true, atrLarge: true });
    expect(atrName(p)).toBe("ATR-001 ABC-12345 Volume (Large)");
    expect(visibleSeq(p, atrName(p))).toBe(1);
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
    expect(withSeqInName("ATR-001 821007 Volume Class", 12)).toBe(
      "ATR-012 821007 Volume Class",
    );
  });

  it("still steps over a bracketed tag to reach the number", () => {
    expect(withSeqInName("TMC-001 6HR (2 PERSON)", 2)).toBe("TMC-002 6HR (2 PERSON)");
  });

  it("leaves a name with no number of its own untouched", () => {
    expect(withSeqInName("Bon Air St", 2)).toBe("Bon Air St");
  });
});
