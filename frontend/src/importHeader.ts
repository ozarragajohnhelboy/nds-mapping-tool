/**
 * What a location list's header block fills in on import — DEV-359.
 *
 * A file in the standard import template opens with a label/value row each for
 * Region, Study Type, Date, Client Name, Firm Name, Email Subject and
 * City-State, which the backend reads into ImportMetadata. Two of the export
 * settings come from them: the Region, by the client's field mapping (matched
 * on the backend — see kml_io._region_key), and the output filename, typed over
 * the shared filename template here. Both land in Configure & Export as
 * ordinary values, for the analyst to check and change before exporting.
 */
import type { ImportMetadata, RegionInfo } from "./types";

/**
 * The region the header names, as one of the served regions — or null when it
 * names none the app maps (Midwest, NYC, Nationwide …) or gives none at all.
 * Looked up in the served list rather than taken on trust, so the Region
 * picker is never handed a key it has no option for.
 */
export function headerRegion(metadata: ImportMetadata, regions: RegionInfo[]): RegionInfo | null {
  return regions.find((region) => region.key === metadata.regionKey) ?? null;
}

/** A day as the filename writes one: mm.dd.yyyy, the client's own format. */
export function fileNameDate(day: Date): string {
  const month = String(day.getMonth() + 1).padStart(2, "0");
  const date = String(day.getDate()).padStart(2, "0");
  return `${month}.${date}.${day.getFullYear()}`;
}

/**
 * However the city and state were separated in the header — "Newnan, GA",
 * "Newnan/GA", "Newnan - GA" — the name joins them with the one hyphen the
 * (City/State) placeholder itself becomes once a name is made safe to save.
 */
const CITY_STATE_SEPARATOR = /(?:\s*[,/\\-]\s*)+/g;

const joinCityState = (value: string): string =>
  value.trim().replace(CITY_STATE_SEPARATOR, "-").replace(/^-+|-+$/g, "");

/**
 * The output filename template with a header typed over its placeholders.
 *
 * Firm Name over (Firm), Client Name over (Client Name), City-State over
 * (City/State) and Date over (Dates) — or, when the header gives no date,
 * today's, in the browser's own calendar: the client's rule for a file with
 * the Date left empty, and today is the analyst's today, not the server's.
 * Any other value the header leaves out keeps its placeholder, the
 * convention's own way of saying what is still to be typed — never a "null"
 * or a gap. The version stays "v#": which one this is is the analyst's to say.
 *
 * The four placeholders are the ones constants.DEFAULT_FILENAME_TEMPLATE
 * carries, which backend/tests/test_naming.py holds it to.
 */
export function headerFileName(template: string, metadata: ImportMetadata, today: Date): string {
  const fills: [placeholder: string, value: string][] = [
    ["(Firm)", metadata.firmName.trim()],
    ["(Client Name)", metadata.clientName.trim()],
    ["(City/State)", joinCityState(metadata.cityState)],
    ["(Dates)", metadata.date.trim() || fileNameDate(today)],
  ];
  return fills.reduce(
    // A function rather than the value itself: a replacement string reads "$&"
    // and "$1" as patterns, and a client's name is not one.
    (name, [placeholder, value]) => (value ? name.replace(placeholder, () => value) : name),
    template,
  );
}

/**
 * What an import says about the settings its header filled in, so the analyst
 * knows to look at them before exporting — including a date nobody typed, and
 * a Region left on "— choose —" and why.
 */
export function headerSettingsNote(metadata: ImportMetadata, region: RegionInfo | null): string {
  const filename = metadata.date.trim()
    ? "output filename filled in"
    : "output filename filled in, dated today (the file gives no Date)";
  const named = metadata.region.trim();
  if (region) {
    // The file's own word for the region, when it is not what the picker shows:
    // "FL & SE" alone would not say why a file headed "Florida" landed there.
    const said = named.toLowerCase() === region.label.toLowerCase() ? "" : ` (“${named}”)`;
    return ` From the file header: Region set to ${region.label}${said} and ${filename} — check both in Configure & Export.`;
  }
  const why = named ? `“${named}” is not a region the app maps` : "the file gives none";
  return ` From the file header: ${filename}. Region left on “— choose —” (${why}) — pick one in Configure & Export.`;
}
