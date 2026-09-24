/**
 * The pricing map's overlays, feature by feature — DEV-369.
 *
 * What the map has to promise the Layers panel: exactly the ticked features
 * are on it; a feature is built the first time it is shown and never again, so
 * showing it a second time brings back the same overlay rather than a copy; a
 * feature never shown is never built; and a new file throws the old one's
 * overlays away. Google Maps is not needed to check any of that — an overlay
 * here is anything that can be put on a map and taken off it.
 */
import { describe, expect, it, vi } from "vitest";
import { ReferenceOverlayCache } from "../src/referenceOverlays";

type FakeMap = { name: string };

/** Every attach and detach, in order, across every overlay. */
let log: string[] = [];

class FakeOverlay {
  map: FakeMap | null = null;
  constructor(readonly id: number) {}
  setMap(map: FakeMap | null): void {
    log.push(`${map ? "on" : "off"} ${this.id}`);
    this.map = map;
  }
  getMap(): FakeMap | null {
    return this.map;
  }
}

const MAP: FakeMap = { name: "map" };
const FEATURES = ["hub", "tier 1", "tier 2", "outline"];

function setUp() {
  log = [];
  const disposed: number[] = [];
  const cache = new ReferenceOverlayCache<FakeMap, FakeOverlay, string>((overlay) => {
    disposed.push(overlay.id);
    overlay.setMap(null);
  });
  const build = vi.fn((_feature: string, index: number) => new FakeOverlay(index));
  const sync = (shown: number[], key = "pricing.kmz@1", features = FEATURES) =>
    cache.sync(key, features, new Set(shown), MAP, build);
  const onMap = () =>
    cache
      .overlays()
      .filter((overlay) => overlay.getMap() === MAP)
      .map((overlay) => overlay.id)
      .sort();
  return { cache, build, sync, onMap, disposed };
}

describe("the pricing map's overlays", () => {
  it("builds nothing until something is shown", () => {
    const { build, sync, onMap } = setUp();
    sync([]);
    expect(build).not.toHaveBeenCalled();
    expect(onMap()).toEqual([]);
  });

  it("puts exactly the shown features on the map, and builds only those", () => {
    const { build, sync, onMap } = setUp();
    sync([0, 2]);
    expect(onMap()).toEqual([0, 2]);
    expect(build.mock.calls.map(([, index]) => index)).toEqual([0, 2]);
  });

  it("brings back the same overlay when a feature is shown again, never a second one", () => {
    const { cache, build, sync, onMap } = setUp();
    sync([0]);
    const [hub] = cache.overlays();

    sync([]);
    expect(onMap()).toEqual([]);
    expect(hub.getMap()).toBeNull();

    sync([0]);
    expect(onMap()).toEqual([0]);
    expect(cache.overlays()).toEqual([hub]);
    expect(build).toHaveBeenCalledTimes(1);
  });

  it("leaves what is showing alone when something else is switched", () => {
    const { sync } = setUp();
    sync([0]);
    log = [];
    sync([0, 1]);
    // The hub is not taken off and put back: nothing is done to it at all.
    expect(log).toEqual(["on 1"]);
  });

  it("takes the old branch off before putting the new one on", () => {
    const { sync } = setUp();
    sync([0, 1]);
    log = [];
    sync([2, 3]);
    expect(log).toEqual(["off 0", "off 1", "on 2", "on 3"]);
  });

  it("does not ask again for a feature that drew nothing", () => {
    const { cache, sync } = setUp();
    const nothing = vi.fn(() => null);
    cache.sync("pricing.kmz@1", FEATURES, new Set([1]), MAP, nothing);
    cache.sync("pricing.kmz@1", FEATURES, new Set([1]), MAP, nothing);
    expect(nothing).toHaveBeenCalledTimes(1);
    expect(cache.overlays()).toEqual([]);
    // And the rest still build as usual.
    sync([0, 1]);
    expect(cache.overlays().map((overlay) => overlay.id)).toEqual([0]);
  });

  it("throws the old file's overlays away when the file changes", () => {
    const { cache, build, sync, onMap, disposed } = setUp();
    sync([0, 1]);
    const before = cache.overlays();

    sync([0], "pricing.kmz@2", ["new hub", "new tier"]);
    expect(disposed.sort()).toEqual([0, 1]);
    expect(before.every((overlay) => overlay.getMap() === null)).toBe(true);
    // Built afresh from the new file, under the same index.
    expect(onMap()).toEqual([0]);
    expect(cache.overlays()[0]).not.toBe(before[0]);
    expect(build.mock.calls.at(-1)).toEqual(["new hub", 0]);
  });

  it("clears everything when the map goes", () => {
    const { cache, sync, disposed } = setUp();
    sync([0, 3]);
    cache.clear();
    expect(disposed.sort()).toEqual([0, 3]);
    expect(cache.overlays()).toEqual([]);
  });
});
