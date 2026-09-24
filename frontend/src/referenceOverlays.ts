/**
 * The pricing map's overlays on the map, feature by feature (DEV-369).
 *
 * The Layers panel switches the pricing map a folder or a single placemark at
 * a time, so the map has to follow it a feature at a time: exactly the
 * features the panel has ticked are on the map, and nothing else. Each one is
 * built the first time it is asked for and never again — after that it is only
 * attached to the map or taken off it. That is what makes a hub shown, hidden
 * and shown again the *same* hub, not a second one drawn over the first, and
 * what keeps a click on a folder of five hundred county lines from rebuilding
 * five hundred polylines every time. A session that only ever looks at one
 * region never builds the rest.
 *
 * Kept apart from MapCanvas, and from google.maps, so that promise can be
 * tested: an overlay here is anything that can be put on a map and taken off
 * it, which Polygon, Polyline and Marker all are.
 */

/** What the cache needs of an overlay. */
export interface SwitchableOverlay<M> {
  setMap(map: M | null): void;
  getMap(): unknown;
}

export class ReferenceOverlayCache<M, O extends SwitchableOverlay<M>, F = unknown> {
  // By index into the layer's features. null records a feature that drew
  // nothing, so it is not asked to build again on every pass.
  private built = new Map<number, O | null>();
  private layerKey = "";

  /** `dispose` takes an overlay off the map for good — its listeners too. */
  constructor(private readonly dispose: (overlay: O) => void) {}

  /**
   * Put exactly the `shown` features on `map`, and take every other one off.
   *
   * `layerKey` names the file the features came from; a different one — a
   * pricing map swapped for a newer file — throws away everything built from
   * the old one first, since its indexes now mean different shapes. Features
   * are built with `build` on first showing, in index order, and never while
   * hidden.
   */
  sync(
    layerKey: string,
    features: readonly F[],
    shown: ReadonlySet<number>,
    map: M,
    build: (feature: F, index: number) => O | null,
  ): void {
    if (layerKey !== this.layerKey) {
      this.clear();
      this.layerKey = layerKey;
    }
    // Take off first, then put on, so a pass that swaps one branch for another
    // never has both up at once.
    for (const [index, overlay] of this.built) {
      if (overlay && !shown.has(index) && overlay.getMap()) overlay.setMap(null);
    }
    features.forEach((feature, index) => {
      if (!shown.has(index)) return;
      let overlay = this.built.get(index);
      if (overlay === undefined) {
        overlay = build(feature, index);
        this.built.set(index, overlay);
      }
      if (overlay && overlay.getMap() !== map) overlay.setMap(map);
    });
  }

  /** Every overlay built so far, on the map or not — for the passes that
   *  restyle them (a theme change) or arm them (a tool put away). */
  overlays(): O[] {
    return [...this.built.values()].filter((overlay): overlay is O => overlay !== null);
  }

  /** Throw everything away: the map is going, or the file has changed. */
  clear(): void {
    for (const overlay of this.built.values()) {
      if (overlay) this.dispose(overlay);
    }
    this.built.clear();
    this.layerKey = "";
  }
}
