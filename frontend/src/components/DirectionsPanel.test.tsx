import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DirectionsPanel } from "./DirectionsPanel";
import { newPin } from "../types";
import type { Pin, PricingDistance, RouteStep } from "../types";

/** A study pin in downtown Raleigh, and the hub it is priced against. */
const AT = { lat: 35.78, lon: -78.638 };
const HUB = { lat: 33.749, lon: -84.388 };

const step = (over: Partial<RouteStep> = {}): RouteStep => ({
  maneuver: "Turn left onto",
  road: "S Wilmington St",
  turn: "left",
  miles: 279 / 5280,
  ...over,
});

/** The walk in the Google Earth capture: leave, one turn, arrive. */
const RALEIGH: RouteStep[] = [
  { maneuver: "Head east on", road: "New Bern Pl", turn: "depart", miles: 138 / 5280 },
  step(),
  { maneuver: "Arrive on S Wilmington St, on the right", road: "", turn: "arrive", miles: 0 },
];

const reading = (over: Partial<PricingDistance> = {}): PricingDistance => ({
  refName: "Atlanta, GA - 18",
  refAt: HUB,
  miles: 24.6,
  by: "road",
  run: "pin-to-ref",
  pinAt: AT,
  steps: RALEIGH,
  ...over,
});

const pinWith = (taken?: PricingDistance, at = AT): Pin => ({
  ...newPin(at.lat, at.lon, "New Bern Pl", "blue"),
  pricingDistance: taken,
});

const panel = (pin: Pin, over: Partial<Parameters<typeof DirectionsPanel>[0]> = {}) => (
  <DirectionsPanel
    pin={pin}
    pinName="TMC-001 Raleigh"
    measuring={false}
    onClear={() => {}}
    {...over}
  />
);

describe("DirectionsPanel", () => {
  it("shows nothing at all until a reading has been taken", () => {
    const { container } = render(panel(pinWith(undefined)));
    expect(container).toBeEmptyDOMElement();
  });

  it("says it is working while the router is still thinking", () => {
    render(panel(pinWith(undefined), { measuring: true }));
    expect(screen.getByText("Measuring…")).toBeInTheDocument();
  });

  it("leads with the total, which is the number the pin's own card carries", () => {
    render(panel(pinWith(reading())));
    expect(screen.getByText("24.6 mi by road")).toBeInTheDocument();
  });

  it("names both ends of the drive", () => {
    render(panel(pinWith(reading())));
    expect(screen.getByText("TMC-001 Raleigh")).toBeInTheDocument();
    expect(screen.getByText(/Atlanta, GA - 18/)).toBeInTheDocument();
  });

  it("lists every turn with its street and its own distance", () => {
    render(panel(pinWith(reading())));
    const steps = screen.getAllByRole("listitem");
    // Two, not three: arriving is not a turn.
    expect(steps).toHaveLength(2);
    expect(steps[0]).toHaveTextContent("Head east on New Bern Pl");
    expect(steps[0]).toHaveTextContent("138 ft");
    expect(steps[1]).toHaveTextContent("Turn left onto S Wilmington St");
    expect(steps[1]).toHaveTextContent("279 ft");
  });

  it("sets the street apart from the maneuver, which is what a route is scanned by", () => {
    render(panel(pinWith(reading())));
    const [, turn] = screen.getAllByRole("listitem");
    expect(within(turn).getByText("S Wilmington St").tagName).toBe("STRONG");
  });

  it("moves the last step's news about the destination under the destination", () => {
    render(panel(pinWith(reading())));
    // Not one of the numbered turns…
    for (const item of screen.getAllByRole("listitem")) {
      expect(item).not.toHaveTextContent("Arrive");
    }
    // …but not thrown away either.
    expect(screen.getByText("Arrive on S Wilmington St, on the right")).toBeInTheDocument();
  });

  it("lists no turns for a straight line, and says why there are none", () => {
    render(panel(pinWith(reading({ by: "line", steps: [] }))));
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getByText(/no drive could be routed/i)).toBeInTheDocument();
    // The distance is still shown — it is the honest one, just not driven.
    expect(screen.getByText("24.6 mi straight line")).toBeInTheDocument();
  });

  it("says as much for a drive the router would not break down", () => {
    render(panel(pinWith(reading({ steps: [] }))));
    expect(screen.getByText(/no turn-by-turn steps/i)).toBeInTheDocument();
  });

  it("survives a reading taken before the app asked for turns at all", () => {
    const { steps: _dropped, ...old } = reading();
    render(panel(pinWith(old)));
    expect(screen.getByText("24.6 mi by road")).toBeInTheDocument();
    expect(screen.getByText(/no turn-by-turn steps/i)).toBeInTheDocument();
  });

  it("marks the route as behind the pin once the pin has been dragged off it", () => {
    // ~330 m north of where the reading was taken.
    const moved = pinWith(reading(), { lat: AT.lat + 0.003, lon: AT.lon });
    render(panel(moved));
    expect(screen.getByText(/has moved since this route was driven/i)).toBeInTheDocument();
  });

  it("clears the reading — the thing that empties the panel", async () => {
    const onClear = vi.fn();
    render(panel(pinWith(reading()), { onClear }));
    await userEvent.click(screen.getByRole("button", { name: /clear the measurement/i }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("rolls up to its total and back, for a route standing over the map", async () => {
    render(panel(pinWith(reading())));
    await userEvent.click(screen.getByRole("button", { name: "Hide the route" }));
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    // The total stays: rolled up is still a measurement you can read.
    expect(screen.getByText("24.6 mi by road")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Show the route" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });
});

describe("DirectionsPanel — a drive out of the hub", () => {
  /** The same reading, asked for the other way round: the analyst wanted
   *  directions *from* the pricing hub *to* their pin. */
  const inbound = reading({
    run: "ref-to-pin",
    steps: [
      { maneuver: "Head west on", road: "Peachtree St NE", turn: "depart", miles: 0.2 },
      { maneuver: "Turn right onto", road: "New Bern Pl", turn: "right", miles: 0.1 },
      { maneuver: "Arrive on New Bern Pl, on the left", road: "", turn: "arrive", miles: 0 },
    ],
  });

  it("starts at the hub and ends at the pin, whichever end the reading is filed on", () => {
    render(panel(pinWith(inbound)));
    const [a, b] = screen.getAllByText(/Atlanta, GA - 18|TMC-001 Raleigh/);
    expect(a).toHaveTextContent("Atlanta, GA - 18");
    expect(b).toHaveTextContent("TMC-001 Raleigh");
  });

  it("puts the pin at the A end when the drive was asked for out of the pin", () => {
    render(panel(pinWith(reading())));
    const [a, b] = screen.getAllByText(/Atlanta, GA - 18|TMC-001 Raleigh/);
    expect(a).toHaveTextContent("TMC-001 Raleigh");
    expect(b).toHaveTextContent("Atlanta, GA - 18");
  });

  it("lists the turns of the journey that was actually asked for", () => {
    render(panel(pinWith(inbound)));
    const steps = screen.getAllByRole("listitem");
    expect(steps[0]).toHaveTextContent("Head west on Peachtree St NE");
    expect(steps[1]).toHaveTextContent("Turn right onto New Bern Pl");
  });

  it("still blames the pin for going stale — it is the only end that can move", () => {
    const moved = pinWith(inbound, { lat: AT.lat + 0.003, lon: AT.lon });
    render(panel(moved));
    expect(screen.getByText(/TMC-001 Raleigh has moved since/)).toBeInTheDocument();
  });
});
