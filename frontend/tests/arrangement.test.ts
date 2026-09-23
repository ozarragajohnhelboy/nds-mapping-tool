/**
 * The Places panel draws the tree the file will have — and this is what
 * makes sure of it.
 *
 * backend/tests/data/arrangement.json is one document; the backend builds
 * the KML from it (backend/tests/test_arrangement.py) and this builds the
 * panel's rows from it, and both are checked against
 * backend/tests/data/arrangement_expected.json. The rules are written twice
 * — kmz_builder.py and arrangement.ts — and a change to one side that the
 * other did not get fails here, or there.
 */
import { describe, expect, it } from "vitest";
// Beside the backend's own test data, since it is the backend's rules being
// checked; the bundler reads a JSON file from wherever it is imported.
import arrangementFixture from "../../backend/tests/data/arrangement.json";
import arrangementExpected from "../../backend/tests/data/arrangement_expected.json";
import { arrange } from "../src/arrangement";
import type { ArrangedRow, ArrangementInput } from "../src/arrangement";
import { flatDistance, pointInRing } from "../src/geometry";
import type { LayerNode } from "../src/layers";
import { buildNames, studyFolderNames } from "../src/naming";
import type { StudyFolderNames } from "../src/naming";
import { placeGroupOfNode, placeItemOfNode, placesTree } from "../src/places";
import type { PlaceDoc, PlaceFile, PlaceFolder, PlaceShelf } from "../src/places";
import { newCamera, newIcon, newPath, newPin, newPolygon } from "../src/types";
import type { LatLon, MapCamera, MapIcon, MapPath, MapPolygon, Pin, PolygonColor } from "../src/types";

/** The fixture, as the wire carries it: every item saying which node it is
 *  filed in, and the nodes themselves. */
interface Fixture {
  nodes: { key: string; name: string; parent: string }[];
  /** What the analyst called the app's own TMC, ATR, DWY and OTHER folders. */
  studyFolders: StudyFolderNames;
  pins: (Partial<Pin> & { id: string; container: string; lat: number; lon: number; origName: string })[];
  polygons: {
    id: string;
    container: string;
    name: string;
    ring: LatLon[];
    pinId?: string;
    color?: PolygonColor;
  }[];
  cameras: { id: string; container: string; name: string; lat: number; lon: number; sourceFolder?: string[] }[];
  paths: { id: string; container: string; name: string; points: LatLon[]; sourceFolder?: string[] }[];
  icons: {
    id: string;
    container: string;
    name: string;
    lat: number;
    lon: number;
    shape: string;
    color: string;
    sourceFolder?: string[];
  }[];
}

/** The shape both sides are reduced to: folders and placemark names, in order. */
type Expected = { folder: string; children: Expected[] } | { placemark: string };

const fixture = arrangementFixture as unknown as Fixture;
const expected = arrangementExpected as Expected[];

/** The fixture's items as the app holds them, ids and all. */
function hydrate() {
  const pins: Pin[] = fixture.pins.map(({ container: _c, ...pin }) => ({
    ...newPin(pin.lat, pin.lon, pin.origName, "ylw"),
    ...pin,
  }));
  const polygons: MapPolygon[] = fixture.polygons.map(({ container: _c, ...polygon }) => ({
    ...newPolygon(polygon.ring, polygon.name),
    ...polygon,
  }));
  const cameras: MapCamera[] = fixture.cameras.map(({ container: _c, ...camera }) => ({
    ...newCamera(camera.lat, camera.lon, camera.name),
    ...camera,
    sourceFolder: camera.sourceFolder ?? [],
  }));
  const paths: MapPath[] = fixture.paths.map(({ container: _c, ...path }) => ({
    ...newPath(path.points, path.name),
    ...path,
    sourceFolder: path.sourceFolder ?? [],
  }));
  const icons: MapIcon[] = fixture.icons.map(({ container: _c, ...icon }) => ({
    ...newIcon(icon.lat, icon.lon, icon.name, icon.shape, icon.color),
    ...icon,
    sourceFolder: icon.sourceFolder ?? [],
  }));
  return { pins, polygons, cameras, paths, icons };
}

const NO_ICONS = {
  folder: () => undefined,
  file: () => undefined,
  pins: () => undefined,
  polygons: () => undefined,
  paths: () => undefined,
  cameras: () => undefined,
  icons: () => undefined,
  routes: () => undefined,
};

/**
 * The panel's rows reduced to the file's shape: a pin's attachments, which
 * the panel draws one level under it, become the rows after it, which is
 * where the file writes them; the routes group, which the file leaves out,
 * is left out.
 */
function reduce(nodes: LayerNode[]): Expected[] {
  return nodes.flatMap((node) => {
    if (placeItemOfNode(node.id)) {
      return [{ placemark: node.label }, ...reduce(node.children ?? [])];
    }
    if (placeGroupOfNode(node.id)?.kind === "routes") return [];
    return [{ folder: node.label, children: reduce(node.children ?? []) }];
  });
}

describe("the Places panel draws the tree the file will have", () => {
  it("arranges the fixture document as the export does — folder for folder, row for row", () => {
    const { pins, polygons, cameras, paths, icons } = hydrate();
    const all = [...fixture.pins, ...fixture.polygons, ...fixture.cameras, ...fixture.paths, ...fixture.icons];
    const filedIn = (key: string) => all.filter((item) => item.container === key).map((item) => item.id);
    // The client's upload is a file row; every other node is a folder of the
    // analyst's. The file arranges its contents exactly as a folder does, so
    // the fixture exercises both roads to the same rows. Siblings are listed
    // by when they arrived, and the export sends its nodes in that order, so
    // the fixture's order is what each one's clock says.
    const files: PlaceFile[] = fixture.nodes
      .map((node, index) => ({ node, at: index + 1 }))
      .filter(({ node }) => node.key === "client")
      .map(({ node, at }) => ({
        id: node.key,
        name: node.name,
        openedAt: at,
        home: "mine",
        items: filedIn(node.key),
        parentId: node.parent || null,
      }));
    const folders: PlaceFolder[] = fixture.nodes
      .map((node, index) => ({ node, at: index + 1 }))
      .filter(({ node }) => node.key !== "client")
      .map(({ node, at }) => ({
        id: node.key,
        name: node.name,
        home: "mine",
        parentId: node.parent || null,
        createdAt: at,
        items: filedIn(node.key),
      }));
    const shelf: PlaceShelf = {
      files,
      folders,
      looseTemporary: [],
      studyFolders: fixture.studyFolders,
    };
    const doc: PlaceDoc = { pins, polygons, paths, cameras, icons, routes: [] };

    const [mine] = placesTree(shelf, doc, NO_ICONS);
    expect(reduce(mine.children ?? [])).toEqual(expected);
  });

  it("arranges the document straight from arrangement.ts, container by container", () => {
    // The same rules without the panel in between: the whole document
    // arranged once, and each container's rows read back and reduced the
    // same way — the document's top level, and each folder's own rows.
    const { pins, polygons, cameras, paths, icons } = hydrate();
    const all = [...fixture.pins, ...fixture.polygons, ...fixture.cameras, ...fixture.paths, ...fixture.icons];
    const containerOf = (id: string) => all.find((item) => item.id === id)?.container ?? "";
    const names = buildNames(pins);
    const items = { pins, polygons, cameras, paths, icons };
    const { rows, follows } = arrange({
      ...items,
      names,
      containerOf,
      studyFolders: studyFolderNames(pins, fixture.studyFolders),
    });
    const label = (row: ArrangedRow): string =>
      row.type === "folder"
        ? row.name
        : row.kind === "pins"
          ? names[row.index]
          : (items[row.kind][row.index] as { name: string }).name;
    const reduceRows = (list: ArrangedRow[]): Expected[] =>
      list.flatMap((row) =>
        row.type === "item"
          ? [{ placemark: label(row) }, ...reduceRows(row.children)]
          : [{ folder: row.name, children: reduceRows(row.children) }],
      );
    const folderNamed = (name: string) =>
      expected.find((node): node is { folder: string; children: Expected[] } => "folder" in node && node.folder === name)!;
    const ownRows = (children: Expected[]) =>
      children.filter((node) => !("folder" in node && ["Site A", "Empty", "North", "client.kmz"].includes(node.folder)));

    expect(reduceRows(rows.get("") ?? [])).toEqual(ownRows(expected));
    expect(reduceRows(rows.get("site-a") ?? [])).toEqual(ownRows(folderNamed("Site A").children));
    const north = folderNamed("Site A").children.find(
      (node): node is { folder: string; children: Expected[] } => "folder" in node && node.folder === "North",
    )!;
    expect(reduceRows(rows.get("north") ?? [])).toEqual(north.children);
    // An empty folder has no rows of its own.
    expect(rows.has("empty")).toBe(false);
    // And who follows whom: the area over TMC-002 and the site's line have
    // left the folders they were filed in for the pin and the camera.
    expect(follows.get("g-across")).toBe("p-tmc2");
    expect(follows.get("l-site")).toBe("c-3");
    expect(follows.get("c-3")).toBe("p-atr3");
    expect(follows.has("g-loose")).toBe(false);
    // A study area follows the pin it is linked to, not the one it encloses
    // — and one whose pin is gone follows nothing, whoever stands inside it.
    expect(follows.get("g-square")).toBe("p-tmc2");
    expect(follows.has("g-orphan")).toBe(false);
  });
});

describe("the geometry the arrangement is decided by", () => {
  it("measures a few hundred metres the way the backend does", () => {
    // One degree of latitude is 111,320 m on both sides, by construction.
    expect(flatDistance({ lat: 40, lon: -74 }, { lat: 41, lon: -74 })).toBeCloseTo(111_320, 3);
    // And a degree of longitude at 60° north is half of that.
    expect(flatDistance({ lat: 60, lon: -74 }, { lat: 60, lon: -73 })).toBeCloseTo(111_320 / 2, 0);
  });

  it("finds a pin inside a square and not outside it, and nothing inside a line", () => {
    const square: LatLon[] = [
      { lat: 40.599, lon: -73.901 },
      { lat: 40.601, lon: -73.901 },
      { lat: 40.601, lon: -73.899 },
      { lat: 40.599, lon: -73.899 },
    ];
    expect(pointInRing({ lat: 40.6, lon: -73.9 }, square)).toBe(true);
    expect(pointInRing({ lat: 40.7, lon: -73.9 }, square)).toBe(false);
    expect(pointInRing({ lat: 40.6, lon: -73.9 }, square.slice(0, 2))).toBe(false);
  });
});

describe("the arrangement's own rules", () => {
  const at = (lat: number, lon: number) => ({ lat, lon });
  const square = (center: LatLon): LatLon[] => [
    at(center.lat - 0.001, center.lon - 0.001),
    at(center.lat + 0.001, center.lon - 0.001),
    at(center.lat + 0.001, center.lon + 0.001),
    at(center.lat - 0.001, center.lon + 0.001),
  ];
  const tmc = (lat: number, lon: number, name: string): Pin => ({
    ...newPin(lat, lon, name, "ylw"),
    type: "TMC",
    nameOverride: name,
  });
  const atr = (lat: number, lon: number, name: string): Pin => ({
    ...newPin(lat, lon, name, "ylw"),
    type: "ATR",
    nameOverride: name,
  });
  /** Everything in one container, arranged — the rows of that container. */
  const arranged = (input: Partial<Omit<ArrangementInput, "containerOf">>) => {
    const pins = input.pins ?? [];
    return (
      arrange({
        pins,
        names: input.names ?? pins.map((pin) => pin.nameOverride),
        polygons: input.polygons ?? [],
        cameras: input.cameras ?? [],
        paths: input.paths ?? [],
        icons: input.icons ?? [],
        containerOf: () => "",
      }).rows.get("") ?? []
    );
  };
  const shape = (rows: ArrangedRow[]): unknown[] =>
    rows.map((row) =>
      row.type === "folder"
        ? { [row.name]: shape(row.children) }
        : { [`${row.kind}:${row.index}`]: shape(row.children) },
    );

  it("files pins by type, in TMC, ATR, OTHER order, and gives an unused type no folder", () => {
    const pins = [atr(40.6, -73.9, "ATR-001"), tmc(40.7, -73.8, "TMC-001")];
    expect(shape(arranged({ pins }))).toEqual([{ TMC: [{ "pins:1": [] }] }, { ATR: [{ "pins:0": [] }] }]);
  });

  it("files an area under the first pin found inside it, and the rest in Polygons", () => {
    const pins = [tmc(40.6, -73.9, "TMC-001"), tmc(40.6, -73.9, "TMC-002")];
    const polygons = [newPolygon(square(at(40.6, -73.9)), "Around"), newPolygon(square(at(41, -74)), "Loose")];
    expect(shape(arranged({ pins, polygons }))).toEqual([
      { TMC: [{ "pins:0": [{ "polygons:0": [] }] }, { "pins:1": [] }] },
      { Polygons: [{ "polygons:1": [] }] },
    ]);
  });

  it("files a camera under the nearest pin carrying its number, and one numbered for no pin in Cameras", () => {
    const pins = [tmc(40.6, -73.9, "TMC-001"), atr(40.7, -73.8, "ATR-001")];
    const cameras = [newCamera(40.7001, -73.8001, "CAM-001"), newCamera(40.9, -73.5, "CAM-009")];
    expect(shape(arranged({ pins, cameras }))).toEqual([
      { TMC: [{ "pins:0": [] }] },
      { ATR: [{ "pins:1": [{ "cameras:0": [] }] }] },
      { Cameras: [{ "cameras:1": [] }] },
    ]);
  });

  it("files a path under the camera it was drawn nearest to, and in Paths where there is none", () => {
    const pins = [atr(40.6, -73.9, "ATR-001")];
    const cameras = [newCamera(40.6001, -73.9001, "CAM-001")];
    const paths = [newPath([at(40.6002, -73.9002), at(40.6003, -73.9003)], "Beside")];
    expect(shape(arranged({ pins, cameras, paths }))).toEqual([
      { ATR: [{ "pins:0": [{ "cameras:0": [] }, { "paths:0": [] }] }] },
    ]);
    expect(shape(arranged({ pins, paths }))).toEqual([
      { ATR: [{ "pins:0": [] }] },
      { Paths: [{ "paths:0": [] }] },
    ]);
  });

  it("puts every icon placed here in Icons, and one from an upload back in its folder", () => {
    const icons = [
      newIcon(40.6, -73.9, "Here", "marker", "blue"),
      { ...newIcon(40.7, -73.8, "Theirs", "marker", "wht"), sourceFolder: ["Icons of theirs"] },
    ];
    expect(shape(arranged({ icons }))).toEqual([
      { "Icons of theirs": [{ "icons:1": [] }] },
      { Icons: [{ "icons:0": [] }] },
    ]);
  });

  it("rebuilds an upload's nesting level for level, with an unfoldered pin at the top", () => {
    const source = (lat: number, lon: number, name: string, folder: string[]): Pin => ({
      ...newPin(lat, lon, name, "ylw"),
      type: "SOURCE",
      sourceName: name,
      sourceFolder: folder,
    });
    const pins = [
      source(40.6, -73.9, "A", ["Project", "North"]),
      source(40.7, -73.8, "B", ["Project"]),
      source(40.8, -73.7, "C", []),
      tmc(40.9, -73.6, "TMC-001"),
    ];
    expect(shape(arranged({ pins, names: ["A", "B", "C", "TMC-001"] }))).toEqual([
      { "pins:2": [] },
      { Project: [{ "pins:1": [] }, { North: [{ "pins:0": [] }] }] },
      { TMC: [{ "pins:3": [] }] },
    ]);
  });

  it("leaves a route's pin alone — it claims no camera", () => {
    const routePin: Pin = { ...atr(40.6, -73.9, "ATR-001"), sourceFolder: ["Routes", "Route 001"] };
    const cameras = [newCamera(40.6001, -73.9001, "CAM-001")];
    expect(shape(arranged({ pins: [routePin], cameras }))).toEqual([
      { Routes: [{ "Route 001": [{ "pins:0": [] }] }] },
      { Cameras: [{ "cameras:0": [] }] },
    ]);
  });

  it("arranges nothing into nothing", () => {
    expect(arranged({})).toEqual([]);
  });

  it("lets an item filed by hand pair only within its own container", () => {
    const outside = atr(40.6, -73.9, "ATR-001");
    const inside = tmc(40.7, -73.8, "TMC-001");
    const camera = { ...newCamera(40.6001, -73.9001, "CAM-001"), placed: true };
    const containerOf = (id: string) => (id === outside.id ? "" : "f");
    const { rows, follows } = arrange({
      pins: [outside, inside],
      names: ["ATR-001", "TMC-001"],
      polygons: [],
      cameras: [camera],
      paths: [],
      icons: [],
      containerOf,
    });
    expect(shape(rows.get("") ?? [])).toEqual([{ ATR: [{ "pins:0": [] }] }]);
    expect(shape(rows.get("f") ?? [])).toEqual([{ TMC: [{ "pins:1": [{ "cameras:0": [] }] }] }]);
    expect(follows.get(camera.id)).toBe(inside.id);
  });

  it("writes a path after its camera, one level under the pin with it — never under the camera", () => {
    const pins = [atr(40.6, -73.9, "ATR-001")];
    const cameras = [newCamera(40.6001, -73.9001, "CAM-001")];
    const paths = [newPath([at(40.6002, -73.9002), at(40.6003, -73.9003)], "Beside")];
    const [folder] = arranged({ pins, cameras, paths });
    const pin = folder.type === "folder" ? folder.children[0] : folder;
    expect(pin.children.map((row) => row.type === "item" && `${row.kind}:${row.index}`)).toEqual([
      "cameras:0",
      "paths:0",
    ]);
    expect(pin.children.every((row) => row.children.length === 0)).toBe(true);
  });

  it("draws an area under the pin it encloses wherever either was filed, and leaves the rest where filed", () => {
    // The pin in one folder, the area round it filed loose, and another area
    // filed loose that encloses nothing.
    const pins = [tmc(40.6, -73.9, "TMC-001")];
    const polygons = [newPolygon(square(at(40.6, -73.9)), "Around"), newPolygon(square(at(41, -74)), "Loose")];
    const { rows, follows } = arrange({
      pins,
      names: ["TMC-001"],
      polygons,
      cameras: [],
      paths: [],
      icons: [],
      containerOf: (id) => (id === pins[0].id ? "site-a" : ""),
    });
    expect(shape(rows.get("site-a") ?? [])).toEqual([{ TMC: [{ "pins:0": [{ "polygons:0": [] }] }] }]);
    expect(shape(rows.get("") ?? [])).toEqual([{ Polygons: [{ "polygons:1": [] }] }]);
    expect(follows.get(polygons[0].id)).toBe(pins[0].id);
    expect(follows.has(polygons[1].id)).toBe(false);
  });
});
