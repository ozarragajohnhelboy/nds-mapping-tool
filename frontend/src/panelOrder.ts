/**
 * The Location details list as one order: routes and pins together.
 *
 * A route is a single card carrying every ATR pin standing on it, so the list
 * is not the pin array — it is a list of *entries*, each one either a route
 * (with its stops) or a pin that stands on no route. Dragging moves an entry,
 * which is what makes a route travel as the block its card already reads as.
 *
 * That order lives in the pin array and nowhere else: a route's card is drawn
 * where the first of its pins stands, so flattening the entries hands back the
 * pins in exactly the order the list showed them. There is no second ordering
 * to keep in step, because there is only one thing that can be right or wrong.
 *
 * The one thing the pin array cannot say is where a route with no pins left on
 * it belongs. Those keep their place among the other routes, which is the only
 * position they have — see panelEntries.
 */
import { pad } from "./naming";
import { renumberByOrder } from "./pinOrder";
import type { MapRoute, Pin } from "./types";

/** One card in the list: a route and the pins it holds, or a lone pin. */
export type PanelEntry =
  | { kind: "route"; key: string; route: MapRoute; pins: Pin[] }
  | { kind: "pin"; key: string; pin: Pin };

/** Routes and pins share one list, so their ids are kept apart by kind. */
export const routeEntryKey = (routeId: string): string => `route:${routeId}`;
export const pinEntryKey = (pinId: string): string => `pin:${pinId}`;

/**
 * The list, top to bottom.
 *
 * Walked from the pins, so the cards come out in the order the pins are in: a
 * route surfaces at its first stop and takes all of its stops with it (in the
 * order the route holds them, which is the order they stand along the line),
 * and every pin standing on no route is a card of its own.
 *
 * A route whose pins have all been deleted has no place of its own to be drawn
 * at, so it keeps the place it holds among the other routes — immediately
 * before the next route that still has pins, or at the end when there is none.
 */
export function panelEntries(pins: Pin[], routes: MapRoute[]): PanelEntry[] {
  const routeOfPin = new Map<string, MapRoute>();
  for (const route of routes) {
    for (const stop of route.stops) routeOfPin.set(stop.pinId, route);
  }
  // Each route's pins in *list* order, not in the order the route holds its
  // stops. Those are two different things: a stop's position in `route.stops`
  // is where that pin stands along the line, and the card's rows can be dragged
  // into an order of their own without moving anything on the map — see
  // moveWithinRoute. A stop whose pin has gone from the list contributes
  // nothing: it is on its way out in the same commit that removed the pin.
  const carried = new Map<string, Pin[]>(routes.map((route) => [route.id, []]));
  for (const pin of pins) carried.get(routeOfPin.get(pin.id)?.id ?? "")?.push(pin);

  const routeIndex = new Map(routes.map((route, index) => [route.id, index]));
  const entries: PanelEntry[] = [];
  const emitted = new Set<string>();

  const emitRoute = (route: MapRoute) => {
    if (emitted.has(route.id)) return;
    emitted.add(route.id);
    entries.push({
      kind: "route",
      key: routeEntryKey(route.id),
      route,
      pins: carried.get(route.id) ?? [],
    });
  };

  for (const pin of pins) {
    const route = routeOfPin.get(pin.id);
    if (!route) {
      entries.push({ kind: "pin", key: pinEntryKey(pin.id), pin });
      continue;
    }
    if (emitted.has(route.id)) continue;
    // Any emptied route standing ahead of this one goes in front of it, so
    // deleting a route's last pin does not send its card to the bottom.
    const here = routeIndex.get(route.id) ?? routes.length;
    for (let i = 0; i < here; i++) {
      if ((carried.get(routes[i].id) ?? []).length === 0) emitRoute(routes[i]);
    }
    emitRoute(route);
  }
  // Whatever is left holds no pins at all: emptied routes past the last one
  // that still has some.
  routes.forEach(emitRoute);
  return entries;
}

/** The pins these entries hold, in the order the list draws them. */
export function orderedPins(entries: PanelEntry[]): Pin[] {
  return entries.flatMap((entry) => (entry.kind === "route" ? entry.pins : [entry.pin]));
}

/**
 * Renumber the routes 1..n in list order, and bring along the pins still
 * wearing the name of the route that placed them ("Source: Route 003").
 *
 * Only ever called for a move that reordered the routes themselves: a route's
 * name is the row it was uploaded from until somebody deliberately moves it,
 * and renaming on an unrelated pin drag would quietly close the gaps a failed
 * geocode left behind.
 */
export function renameRoutesByOrder(
  pins: Pin[],
  routes: MapRoute[],
): { pins: Pin[]; routes: MapRoute[] } {
  const next = routes.map((route, index) => {
    const name = `Route ${pad(index + 1)}`;
    return name === route.name ? route : { ...route, name };
  });
  if (next.every((route, index) => route === routes[index])) return { pins, routes };

  const renamed = new Map<string, { from: string; to: string }>();
  routes.forEach((route, index) => {
    if (next[index] === route) return;
    for (const stop of route.stops) {
      renamed.set(stop.pinId, { from: route.name, to: next[index].name });
    }
  });
  return {
    pins: pins.map((pin) => {
      const change = renamed.get(pin.id);
      // Only a pin still called what its route called it follows the rename.
      return change && pin.origName === change.from ? { ...pin, origName: change.to } : pin;
    }),
    routes: next,
  };
}

/**
 * Move one card to another slot in the list, and renumber from the new order.
 *
 * Moving a route moves every pin on it, together and in one piece, so the
 * numbers follow the cards: a route dragged to the top takes 001 and the run
 * below it shifts down. Indices are into the entry list — what the drag can
 * see — never into the pin array, which is what the entries are built from.
 *
 * Returns the arrays it was given when nothing moved, which is what tells
 * `commit` there is no step to undo.
 */
export function moveEntry(
  pins: Pin[],
  routes: MapRoute[],
  fromIndex: number,
  toIndex: number,
): { pins: Pin[]; routes: MapRoute[] } {
  const entries = panelEntries(pins, routes);
  if (fromIndex < 0 || fromIndex >= entries.length) return { pins, routes };
  const to = Math.max(0, Math.min(toIndex, entries.length - 1));
  if (to === fromIndex) return { pins, routes };

  const reordered = [...entries];
  reordered.splice(to, 0, ...reordered.splice(fromIndex, 1));
  const movedPins = renumberByOrder(orderedPins(reordered));
  // A pin dragged past a route changes no route's position, so the routes are
  // only ever renamed by a drag that actually moved one of them.
  if (entries[fromIndex].kind !== "route") return { pins: movedPins, routes };
  const movedRoutes = reordered.flatMap((entry) =>
    entry.kind === "route" ? [entry.route] : [],
  );
  return renameRoutesByOrder(movedPins, movedRoutes);
}

/**
 * Move one of a route's ATR pins to another row of that same route's card.
 *
 * The pins swap places in the list — and so swap numbers, the way every other
 * drag in this panel does — and stay exactly where they are on the map. That is
 * the whole point of the gesture: it says which counter is 002 and which is
 * 004, not where either of them stands.
 *
 * Which is why `route.stops` is deliberately left alone. A stop's place in that
 * array is the slot it holds along the line, and the route re-spaces its pins by
 * it whenever the line changes — reordering it here would make a later reroute
 * quietly swap two pins' positions on the map. The card's row order lives in the
 * pin array, the line's order lives in the stops, and neither has to answer for
 * the other.
 *
 * Only the slots this route's pins occupy take part, so anything standing
 * between them (which nothing does, until a typed number moves a pin out of its
 * block) stays exactly where it is.
 */
export function moveWithinRoute(
  pins: Pin[],
  routes: MapRoute[],
  routeId: string,
  fromIndex: number,
  toIndex: number,
): Pin[] {
  const route = routes.find((r) => r.id === routeId);
  if (!route) return pins;
  const stops = new Set(route.stops.map((stop) => stop.pinId));
  const slots: number[] = [];
  pins.forEach((pin, index) => {
    if (stops.has(pin.id)) slots.push(index);
  });
  if (fromIndex < 0 || fromIndex >= slots.length) return pins;
  const to = Math.max(0, Math.min(toIndex, slots.length - 1));
  if (to === fromIndex) return pins;

  const order = slots.slice();
  order.splice(to, 0, ...order.splice(fromIndex, 1));
  const next = [...pins];
  slots.forEach((slot, k) => (next[slot] = pins[order[k]]));
  return renumberByOrder(next);
}

/**
 * Where a route's next ATR pin goes in the list: directly after the last pin
 * that route already holds, so it lands inside its own card's block rather than
 * at the bottom of the map's pins.
 *
 * The end of the list when the route holds none — an emptied route's first new
 * pin has nothing to stand after.
 */
export function routeInsertIndex(pins: Pin[], route: MapRoute): number {
  const stops = new Set(route.stops.map((stop) => stop.pinId));
  for (let i = pins.length - 1; i >= 0; i--) {
    if (stops.has(pins[i].id)) return i + 1;
  }
  return pins.length;
}

/**
 * The number a route's next ATR pin takes: one past the highest the pins
 * already standing on that route carry.
 *
 * The route's run, not the map's. A route counting up to ATR-003 gains ATR-004
 * even when the map's ATR numbering has run on to 020 elsewhere — the pins at
 * 004 and beyond move up one to make room (shiftSeqsFrom), so no number is
 * worn twice. It is the same promise the card makes by listing its pins in
 * order: what a route counts reads down the card.
 *
 * Null for a route holding no pins at all, which has no run to continue.
 */
export function nextRouteSeq(pins: Pin[], route: MapRoute): number | null {
  const stops = new Set(route.stops.map((stop) => stop.pinId));
  const last = pins.reduce((max, pin) => (stops.has(pin.id) ? Math.max(max, pin.seq ?? 0) : max), 0);
  return last > 0 ? last + 1 : null;
}
