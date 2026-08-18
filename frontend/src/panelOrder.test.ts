import { describe, expect, it } from "vitest";
import { buildNames } from "./naming";
import { nextSeq, renumberByOrder } from "./pinOrder";
import {
  moveEntry,
  moveWithinRoute,
  nextRouteSeq,
  panelEntries,
  routeInsertIndex,
} from "./panelOrder";
import { newPin } from "./types";
import type { MapRoute, Pin } from "./types";

let counter = 0;

/** An ATR pin with a stable id, so a reorder can be read back by name. */
function pin(overrides: Partial<Pin> = {}): Pin {
  return {
    ...newPin(0, 0, "orig", "blue"),
    id: `p${counter++}`,
    type: "ATR",
    ...overrides,
  };
}

const END = { at: { lat: 0, lon: 0 }, label: "First St", address: "First St" };

/** A route holding the given pins, named for its position at import. */
function route(name: string, pins: Pin[]): MapRoute {
  return {
    id: `r-${name}`,
    name,
    beginning: END,
    ending: { ...END, label: "Last St" },
    points: [
      { lat: 0, lon: 0 },
      { lat: 1, lon: 1 },
    ],
    stops: pins.map((p) => ({ pinId: p.id, moved: false })),
  };
}

/** The list as the panel draws it: route names and the pins they carry. */
const listOf = (pins: Pin[], routes: MapRoute[]): string[] => {
  const names = new Map(pins.map((p, i) => [p.id, buildNames(pins)[i]]));
  return panelEntries(pins, routes).map((entry) =>
    entry.kind === "route"
      ? `${entry.route.name} [${entry.pins.map((p) => names.get(p.id)).join(", ")}]`
      : (names.get(entry.pin.id) ?? "?"),
  );
};

/**
 * The map the user described: two routes carrying pins, a pin standing on no
 * route, then a third route — in that order down the panel.
 */
function scenario() {
  // A pin a route placed is called after that route ("Source: Route 003"),
  // which is what has to follow the route when it is renumbered.
  const [a, b] = [pin({ origName: "Route 001" }), pin({ origName: "Route 001" })];
  const c = pin({ origName: "Route 002" });
  const loose = pin();
  const d = pin({ origName: "Route 003" });
  const routes = [route("Route 001", [a, b]), route("Route 002", [c]), route("Route 003", [d])];
  // The pin array is the order: each route's pins together, where its card is.
  return { pins: renumberByOrder([a, b, c, loose, d]), routes };
}

describe("panelEntries — the list a route's card makes", () => {
  it("draws a route where its pins stand, carrying every one of them", () => {
    const { pins, routes } = scenario();
    expect(listOf(pins, routes)).toEqual([
      "Route 001 [ATR-001, ATR-002]",
      "Route 002 [ATR-003]",
      "ATR-004",
      "Route 003 [ATR-005]",
    ]);
  });

  it("gives a pin standing on a route no card of its own", () => {
    const { pins, routes } = scenario();
    const entries = panelEntries(pins, routes);
    const loose = entries.filter((entry) => entry.kind === "pin");
    expect(loose).toHaveLength(1);
    expect(entries).toHaveLength(4);
  });

  /* A route whose pins have all been deleted has nothing to be drawn at, so it
   * holds its place among the other routes — ahead of the next one that still
   * has pins — rather than dropping to the bottom of the panel the moment its
   * last counter goes. */
  it("keeps an emptied route among the others", () => {
    const { pins, routes } = scenario();
    const emptied = [routes[0], { ...routes[1], stops: [] }, routes[2]];
    const left = pins.filter((p) => p.id !== routes[1].stops[0].pinId);
    expect(listOf(left, emptied)).toEqual([
      "Route 001 [ATR-001, ATR-002]",
      "ATR-004",
      "Route 002 []",
      "Route 003 [ATR-005]",
    ]);
  });

  it("lists a route that has never had a pin at all", () => {
    expect(listOf([], [route("Route 001", [])])).toEqual(["Route 001 []"]);
  });
});

describe("moveEntry — dragging a card", () => {
  /* The whole point of dragging a route: the counters on it move together and
   * the numbering follows the cards, so what a route counts reads down the
   * panel in order. */
  it("takes a route's pins with it, and renumbers the run", () => {
    const { pins, routes } = scenario();
    const moved = moveEntry(pins, routes, 3, 0);
    expect(listOf(moved.pins, moved.routes)).toEqual([
      "Route 001 [ATR-001]",
      "Route 002 [ATR-002, ATR-003]",
      "Route 003 [ATR-004]",
      "ATR-005",
    ]);
  });

  it("renumbers the routes themselves, and the pins that name them", () => {
    const { pins, routes } = scenario();
    const before = routes[2];
    const moved = moveEntry(pins, routes, 3, 0);
    // The route dragged to the top is the first route now, name and all.
    expect(moved.routes[0].id).toBe(before.id);
    expect(moved.routes.map((r) => r.name)).toEqual(["Route 001", "Route 002", "Route 003"]);
    // ...including on the pin it placed, which was called after it.
    const carried = moved.pins.find((p) => p.id === before.stops[0].pinId);
    expect(carried?.origName).toBe("Route 001");
  });

  it("moves a lone pin without disturbing the routes", () => {
    const { pins, routes } = scenario();
    const moved = moveEntry(pins, routes, 2, 0);
    expect(listOf(moved.pins, moved.routes)).toEqual([
      "ATR-001",
      "Route 001 [ATR-002, ATR-003]",
      "Route 002 [ATR-004]",
      "Route 003 [ATR-005]",
    ]);
    expect(moved.routes).toBe(routes);
  });

  /* A route's name is the row it was uploaded from until somebody moves it:
   * renumbering on an unrelated drag would quietly close the gap a pair that
   * failed to geocode left behind. */
  it("leaves a gap in the route names alone when no route moved", () => {
    const [a, loose] = [pin(), pin()];
    const routes = [route("Route 003", [a])];
    const pins = renumberByOrder([a, loose]);
    expect(moveEntry(pins, routes, 1, 0).routes[0].name).toBe("Route 003");
  });

  it("hands the arrays back untouched when the card did not move", () => {
    const { pins, routes } = scenario();
    expect(moveEntry(pins, routes, 1, 1)).toEqual({ pins, routes });
    expect(moveEntry(pins, routes, 9, 0)).toEqual({ pins, routes });
  });

  it("clamps a drop past the end of the list to the last slot", () => {
    const { pins, routes } = scenario();
    const moved = moveEntry(pins, routes, 0, 99);
    expect(listOf(moved.pins, moved.routes)).toEqual([
      "Route 001 [ATR-001]",
      "ATR-002",
      "Route 002 [ATR-003]",
      "Route 003 [ATR-004, ATR-005]",
    ]);
  });
});

/**
 * Dragging one of a route's rows says which counter is 002 and which is 004. It
 * does not say where either of them stands: the stops keep the order they run
 * along the line, so nothing on the map moves and a later reroute still holds
 * each pin in the slot it has always had.
 */
describe("moveWithinRoute — reordering rows inside one route card", () => {
  it("trades two counters' numbers without either leaving the route", () => {
    const { pins, routes } = scenario();
    const moved = moveWithinRoute(pins, routes, routes[0].id, 1, 0);
    expect(listOf(moved, routes)).toEqual([
      "Route 001 [ATR-001, ATR-002]",
      "Route 002 [ATR-003]",
      "ATR-004",
      "Route 003 [ATR-005]",
    ]);
    // Same two pins, the other way round — so the numbers have swapped owners.
    const [first, second] = routes[0].stops.map((stop) => stop.pinId);
    expect(moved.slice(0, 2).map((p) => p.id)).toEqual([second, first]);
    expect(moved.find((p) => p.id === second)?.seq).toBe(1);
    expect(moved.find((p) => p.id === first)?.seq).toBe(2);
  });

  it("leaves every pin's position on the map alone", () => {
    const { pins, routes } = scenario();
    const moved = moveWithinRoute(pins, routes, routes[0].id, 1, 0);
    for (const pin of pins) {
      const after = moved.find((p) => p.id === pin.id)!;
      expect([after.lat, after.lon]).toEqual([pin.lat, pin.lon]);
    }
  });

  it("moves nothing on the other routes, or off them", () => {
    const { pins, routes } = scenario();
    const moved = moveWithinRoute(pins, routes, routes[0].id, 1, 0);
    expect(moved.slice(2).map((p) => p.id)).toEqual(pins.slice(2).map((p) => p.id));
  });

  it("hands the pins back untouched for a no-op, or a route that is not there", () => {
    const { pins, routes } = scenario();
    expect(moveWithinRoute(pins, routes, routes[0].id, 1, 1)).toBe(pins);
    expect(moveWithinRoute(pins, routes, routes[1].id, 0, 5)).toBe(pins);
    expect(moveWithinRoute(pins, routes, "gone", 0, 1)).toBe(pins);
  });

  /* The card lists its pins in list order, so a row drag is what the next
   * render draws — and a route card dragged afterwards carries that order. */
  it("is the order the card lists, and survives the card being moved", () => {
    const { pins, routes } = scenario();
    const swapped = moveWithinRoute(pins, routes, routes[0].id, 1, 0);
    const ids = panelEntries(swapped, routes)[0];
    expect(ids.kind === "route" && ids.pins.map((p) => p.id)).toEqual(
      [routes[0].stops[1].pinId, routes[0].stops[0].pinId],
    );
    const moved = moveEntry(swapped, routes, 0, 3);
    const last = panelEntries(moved.pins, moved.routes)[3];
    expect(last.kind === "route" && last.pins.map((p) => p.id)).toEqual(
      [routes[0].stops[1].pinId, routes[0].stops[0].pinId],
    );
  });
});

describe("a route's next counter", () => {
  /* The reported bug: a route counting up to ATR-003 gained ATR-005, because
   * the new pin took the next number on the *map* rather than on the route. */
  it("follows the last number on that route, not the highest on the map", () => {
    const { pins, routes } = scenario();
    expect(nextRouteSeq(pins, routes[1])).toBe(4);
    expect(nextRouteSeq(pins, routes[0])).toBe(3);
  });

  it("has no number to offer for a route holding no pins", () => {
    expect(nextRouteSeq([], route("Route 001", []))).toBeNull();
  });

  /* A route imported with the client's Custom ID stands at ATR-821007, which is
   * their number and not a place in our run. So the route has no run to
   * continue, and "Add ATR Pin" falls through to the map's next free number —
   * which on a map imported that way is still 001, then 002. */
  it("has none to offer either for a route counted by a Custom ID", () => {
    const counted = pin({ customId: "821007" });
    const other = pin({ customId: "821014" });
    const routes = [route("Route 001", [counted]), route("Route 002", [other])];
    const pins = renumberByOrder([counted, other]);
    expect(nextRouteSeq(pins, routes[0])).toBeNull();
    expect(nextSeq(pins, "ATR")).toBe(1);

    // The pin that adds takes 001 — and the next one, on either route, 002.
    const added = { ...pin(), seq: nextSeq(pins, "ATR") };
    expect(nextRouteSeq([...pins, added], routes[1])).toBeNull();
    expect(nextSeq([...pins, added], "ATR")).toBe(2);
  });

  it("puts the new pin directly after the ones the route already holds", () => {
    const { pins, routes } = scenario();
    expect(routeInsertIndex(pins, routes[0])).toBe(2);
    expect(routeInsertIndex(pins, routes[1])).toBe(3);
    // Nothing to stand after: it joins the end of the list.
    expect(routeInsertIndex(pins, route("Route 004", []))).toBe(pins.length);
  });
});
