/**
 * The export settings a standard import template's header fills in — DEV-359.
 *
 * The rules on their own; standardImportTemplate.test.tsx walks the same file
 * through the real App. The Region itself is matched on the backend, by the
 * client's field mapping (backend/tests/test_parse.py) — here it arrives as a
 * key, and what is tested is what the browser makes of it.
 */
import { describe, expect, it } from "vitest";
import {
  fileNameDate,
  headerFileName,
  headerRegion,
  headerSettingsNote,
} from "../src/importHeader";
import type { ImportMetadata, RegionInfo } from "../src/types";

/** constants.py's DEFAULT_FILENAME_TEMPLATE, as /api/config serves it. */
const TEMPLATE = "MAP_(Firm)_(Client Name)_(City/State)_(Dates)_v#";

const REGIONS: RegionInfo[] = [
  { key: "NOCAL", label: "NoCal" },
  { key: "SOCAL", label: "SoCal" },
  { key: "FL_SE", label: "FL & SE" },
  { key: "NE_MIDATL", label: "NE & Mid Atlantic" },
  { key: "SOUTH_CENTRAL", label: "South Central" },
];
const FL_SE = REGIONS[2];

/** The ticket's screenshot, as the backend reads its header block. */
const NEWNAN: ImportMetadata = {
  region: "Florida",
  regionKey: "FL_SE",
  studyType: "TMC",
  date: "09.21.2026",
  clientName: "Client",
  firmName: "Firm",
  emailSubject: "FW: 23-072 - April Court, Newnan - turning movement counts",
  cityState: "Newnan, GA",
};

const NOTHING: ImportMetadata = {
  region: "",
  regionKey: "",
  studyType: "",
  date: "",
  clientName: "",
  firmName: "",
  emailSubject: "",
  cityState: "",
};

/** The day these tests are run "on": 23 September 2026, mid-morning. */
const TODAY = new Date(2026, 8, 23, 10, 30);

describe("the output filename a header fills in", () => {
  it("is the template with the header typed over it, all but the version", () => {
    expect(headerFileName(TEMPLATE, NEWNAN, TODAY)).toBe("MAP_Firm_Client_Newnan-GA_09.21.2026_v#");
  });

  it("is dated today when the header gives no date", () => {
    expect(headerFileName(TEMPLATE, { ...NEWNAN, date: "" }, TODAY)).toBe(
      "MAP_Firm_Client_Newnan-GA_09.23.2026_v#",
    );
    expect(headerFileName(TEMPLATE, { ...NEWNAN, date: "   " }, TODAY)).toBe(
      "MAP_Firm_Client_Newnan-GA_09.23.2026_v#",
    );
  });

  it("keeps the placeholder for any other value the header leaves out", () => {
    expect(
      headerFileName(TEMPLATE, { ...NEWNAN, firmName: "", clientName: " ", cityState: "" }, TODAY),
    ).toBe("MAP_(Firm)_(Client Name)_(City/State)_09.21.2026_v#");
  });

  it("never says null or undefined, even for a header with nothing in it", () => {
    const name = headerFileName(TEMPLATE, NOTHING, TODAY);
    expect(name).toBe("MAP_(Firm)_(Client Name)_(City/State)_09.23.2026_v#");
    expect(name).not.toMatch(/null|undefined/i);
  });

  it.each([
    ["Newnan, GA", "Newnan-GA"],
    ["Newnan,GA", "Newnan-GA"],
    ["Newnan/GA", "Newnan-GA"],
    ["Newnan - GA", "Newnan-GA"],
    ["Winston-Salem, NC", "Winston-Salem-NC"],
    ["Salt Lake City, UT", "Salt Lake City-UT"],
    ["Newnan GA", "Newnan GA"],
    [", GA", "GA"],
  ])("joins the city and state of %j with one hyphen", (written, joined) => {
    expect(headerFileName(TEMPLATE, { ...NEWNAN, cityState: written }, TODAY)).toBe(
      `MAP_Firm_Client_${joined}_09.21.2026_v#`,
    );
  });

  it("takes a value as written, dollar signs and all", () => {
    expect(headerFileName(TEMPLATE, { ...NEWNAN, clientName: "A$&B $1" }, TODAY)).toBe(
      "MAP_Firm_A$&B $1_Newnan-GA_09.21.2026_v#",
    );
  });
});

describe("a day as the filename writes it", () => {
  it.each([
    [new Date(2026, 8, 23), "09.23.2026"],
    [new Date(2027, 0, 5), "01.05.2027"],
    [new Date(2026, 11, 31, 23, 59), "12.31.2026"],
  ])("is mm.dd.yyyy — %s", (day, written) => {
    expect(fileNameDate(day)).toBe(written);
  });
});

describe("the region a header names", () => {
  it("is the served region the backend matched it to", () => {
    expect(headerRegion(NEWNAN, REGIONS)).toBe(FL_SE);
  });

  it("is none for a name the client's mapping leaves blank", () => {
    expect(headerRegion({ ...NEWNAN, region: "Midwest", regionKey: "" }, REGIONS)).toBeNull();
  });

  it("is none for a key the served list has no option for", () => {
    expect(headerRegion({ ...NEWNAN, regionKey: "MIDWEST" }, REGIONS)).toBeNull();
  });
});

describe("what the import says about it", () => {
  it("names the region it set, with the file's own word for it", () => {
    expect(headerSettingsNote(NEWNAN, FL_SE)).toBe(
      " From the file header: Region set to FL & SE (“Florida”) and output filename filled in — check both in Configure & Export.",
    );
  });

  it("does not repeat a name the picker already shows", () => {
    expect(headerSettingsNote({ ...NEWNAN, region: "FL & SE" }, FL_SE)).toBe(
      " From the file header: Region set to FL & SE and output filename filled in — check both in Configure & Export.",
    );
  });

  it("says when the date in the name is today's rather than the file's", () => {
    expect(headerSettingsNote({ ...NEWNAN, date: "" }, FL_SE)).toContain(
      "output filename filled in, dated today (the file gives no Date)",
    );
  });

  it("says why the Region was left for the analyst to choose", () => {
    expect(headerSettingsNote({ ...NEWNAN, region: "Midwest", regionKey: "" }, null)).toBe(
      " From the file header: output filename filled in. Region left on “— choose —” (“Midwest” is not a region the app maps) — pick one in Configure & Export.",
    );
    expect(headerSettingsNote({ ...NEWNAN, region: "", regionKey: "" }, null)).toBe(
      " From the file header: output filename filled in. Region left on “— choose —” (the file gives none) — pick one in Configure & Export.",
    );
  });
});
