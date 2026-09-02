import { useState } from "react";
import type { Pin, RouteStep } from "../types";
import {
  formatStepDistance,
  isPricingDistanceStale,
  pinPlaceText,
  pricingDistanceText,
  refPlaceText,
  stepText,
} from "../pricingDistance";
import {
  IconChevronDown,
  IconChevronRight,
  IconManeuver,
  IconRuler,
  IconSpinner,
  IconX,
} from "./icons";

interface Props {
  /** The pin the reading hangs off. Which end of the drive it is depends on the
   *  reading's `run` — it is not always the A. */
  pin: Pin;
  /** What that pin is called in the export, which is what an analyst knows it by. */
  pinName: string;
  /** A reading for this pin is still out with the routing service. */
  measuring: boolean;
  /** Take the reading off the pin — the same clear the pin's own card offers,
   *  and the thing that empties this panel. */
  onClear: () => void;
}

/**
 * The route behind a measurement, laid out beside the map.
 *
 * A mileage on a pin's card answers "how far"; it cannot answer "which way",
 * and an analyst pricing a job off a number that looks too long has no way to
 * tell a genuine detour from a router that has crossed the wrong river. So the
 * turns come out where they can be read against the map: origin, every
 * maneuver with its own distance and street, destination.
 *
 * Wholly derived from the picked pin and the reading on it, with no state of
 * its own but whether it is rolled up. That is what makes the panel keep step
 * with the map for free: pick another pin and it is that pin's route, measure
 * to a second hub and it is the new one, clear the reading and there is no
 * panel. Nothing to reset, because there is nothing held.
 *
 * Which puts one obligation on the other side: taking a measurement has to pick
 * the pin it lands on, or the answer arrives somewhere this panel is not
 * looking. See `measureBetween` in App.
 *
 * On the left, under the layers panel. The right-hand side of the map is the
 * pin drawer's, and a route list that had to fight it for the same edge would
 * be a panel you could only read by closing the list of the pins it is about.
 * The middle stays clear, which is where the pin and the hub being measured
 * actually are.
 *
 * That left-hand column is shared rather than claimed: this panel is a card in
 * `.map-left-rail`, which owns the corner, the width and the height, so a
 * second thing wanting the same edge stacks under it instead of over it.
 */
/**
 * The line that goes under an endpoint's name, or nothing.
 *
 * Nothing when the name is the place: a pin dropped on the map takes the
 * address it landed at for its name, and an address printed a second time
 * directly under itself reads as a fault rather than as an answer.
 */
function placeUnder(place: string, name: string): string {
  return place.toLowerCase() === name.trim().toLowerCase() ? "" : place;
}

export function DirectionsPanel({ pin, pinName, measuring, onClear }: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const distance = pin.pricingDistance;

  if (measuring) {
    return (
      <aside className="directions-panel" aria-label="Directions">
        <div className="directions-head">
          <IconSpinner size={14} />
          <div className="directions-heading">
            <div className="directions-title">Directions</div>
            <div className="directions-total">Measuring…</div>
          </div>
        </div>
      </aside>
    );
  }

  if (!distance) return null;

  // The pin has moved out from under the reading, so these are the turns from
  // where it used to stand. The app is already measuring again — see the watch
  // effect in App — so this marks the gap rather than warning of something
  // nobody will fix.
  const stale = isPricingDistanceStale(pin);
  const steps = distance.steps ?? [];
  // The last step of a route is arriving at it, which is not a turn and does not
  // belong in a numbered list of them. Its wording is the one thing worth
  // keeping — which side of the road the destination is on — so it goes under
  // the destination's own name instead.
  const arrival = steps.at(-1)?.turn === "arrive" ? steps.at(-1) : undefined;
  const turns: RouteStep[] = arrival ? steps.slice(0, -1) : steps;
  // A and B are the two ends of the *journey*, which is not the same question
  // as which end the reading is stored on: a drive asked for out of a pricing
  // hub starts at the hub, however it is filed. The turns below run in that
  // order, so the names above and below them have to as well.
  const [startName, endName] =
    distance.run === "pin-to-ref"
      ? [pinName, distance.refName]
      : [distance.refName, pinName];
  // A hub names the town it is in, and the arrival step says which kerb of it
  // you stop at; a pin is "TMC-001", which names a study and leaves an analyst
  // reading the route with no idea where it set off from. So an end that is a
  // pin says where it is underneath — the near one always, the far one when the
  // drive was between two of the analyst's own pins and both ends are numbers.
  // A hub gets nothing, which is `refPlaceText`'s empty string.
  const pinPlace = placeUnder(pinPlaceText(distance), pinName);
  const refPlace = placeUnder(refPlaceText(distance), distance.refName);
  // Which of the two ends each of those goes under is `run`'s to say, exactly
  // as the names above them are: the drive out of a hub ends at the pin.
  const [startPlace, endPlace] =
    distance.run === "pin-to-ref" ? [pinPlace, refPlace] : [refPlace, pinPlace];

  return (
    <aside className="directions-panel" aria-label={`Directions from ${startName} to ${endName}`}>
      <div className="directions-head">
        <IconRuler size={14} />
        <div className="directions-heading">
          <div className="directions-title">Directions</div>
          <div className="directions-total" title={`${pricingDistanceText(distance)}, ${startName} to ${endName}`}>
            {pricingDistanceText(distance)}
          </div>
        </div>
        <button
          type="button"
          className="icon-btn directions-collapse"
          aria-expanded={!collapsed}
          title={collapsed ? "Show the route" : "Hide the route"}
          aria-label={collapsed ? "Show the route" : "Hide the route"}
          onClick={() => setCollapsed((on) => !on)}
        >
          {collapsed ? <IconChevronRight size={13} /> : <IconChevronDown size={13} />}
        </button>
        <button
          type="button"
          className="icon-btn directions-clear"
          title="Clear this measurement"
          aria-label={`Clear the measurement on ${pinName}`}
          onClick={onClear}
        >
          <IconX size={13} />
        </button>
      </div>

      {!collapsed && (
        <div className="directions-body">
          {stale && (
            <p className="directions-note is-stale">
              {pinName} has moved since this route was driven — measuring it again.
            </p>
          )}

          <div className="directions-endpoint">
            <span className="directions-marker" aria-hidden="true">
              A
            </span>
            <span className="directions-endpoint-name">
              {startName}
              {startPlace && <em className="directions-place">{startPlace}</em>}
            </span>
          </div>

          {distance.by === "line" ? (
            <p className="directions-note">
              No drive could be routed between these two points, so the distance above is the
              straight line — there are no turns to list.
            </p>
          ) : turns.length === 0 ? (
            <p className="directions-note">
              The router gave no turn-by-turn steps for this route.
            </p>
          ) : (
            <ol className="directions-steps">
              {turns.map((step, index) => (
                <li className="directions-step" key={index} title={stepText(step)}>
                  <span className="directions-step-icon" aria-hidden="true">
                    <IconManeuver size={15} turn={step.turn} />
                  </span>
                  <span className="directions-step-num" aria-hidden="true">
                    {index + 1}
                  </span>
                  <span className="directions-step-text">
                    {step.maneuver}
                    {step.road && (
                      <>
                        {" "}
                        <strong className="directions-step-road">{step.road}</strong>
                      </>
                    )}
                  </span>
                  <span className="directions-step-miles">{formatStepDistance(step.miles)}</span>
                </li>
              ))}
            </ol>
          )}

          <div className="directions-endpoint is-end">
            <span className="directions-marker" aria-hidden="true">
              B
            </span>
            <span className="directions-endpoint-name">
              {endName}
              {endPlace && <em className="directions-place">{endPlace}</em>}
              {arrival && <em className="directions-arrival">{arrival.maneuver}</em>}
            </span>
          </div>
        </div>
      )}
    </aside>
  );
}
