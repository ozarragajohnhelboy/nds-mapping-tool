import type { Pin } from "../types";
import { isPricingDistanceStale, pricingDistanceText } from "../pricingDistance";
import { IconRuler, IconSpinner, IconX } from "./icons";

interface Props {
  pin: Pin;
  /** A reading for this pin is still out with the routing service. */
  measuring: boolean;
  onClear: () => void;
}

/**
 * The mileage from a pin to a point on the national pricing map, as a strip
 * under that pin's header.
 *
 * Its own component because two different cards show it, the same way
 * PinDetails is: a pin standing on no route has a card of its own, and a pin
 * standing on a route is a row inside that route's card. A reading is read the
 * same way in both.
 *
 * Under the header rather than inside it. Both headers are tight grids of
 * named rows — checkbox, name, source, coordinates, three buttons — and a
 * reading is not one more line of the pin's identity: it is a note taken about
 * it, which comes and goes, and belongs in a band of its own that simply is not
 * there until somebody takes one.
 */
export function PricingDistanceRow({ pin, measuring, onClear }: Props) {
  const distance = pin.pricingDistance;

  if (measuring) {
    return (
      <div className="pin-measure is-measuring" role="status">
        <IconSpinner size={12} />
        <span className="pin-measure-text">Measuring to the pricing map…</span>
      </div>
    );
  }

  if (!distance) return null;

  // The pin has moved out from under the reading, so this number is still the
  // distance from where it used to be. The app is already taking it again —
  // once the pin has been still long enough to be worth asking about — so this
  // marks the gap between the two rather than warning of a number nobody will
  // fix. Said at all because that gap is visible: a drag holds the old number
  // on screen for as long as it lasts.
  const stale = isPricingDistanceStale(pin);
  // Which way the drive was asked for. One word, and it has to be the right
  // one: "to Hartford" and "from Hartford" are different journeys, and the
  // strip is the only place a reading is read when the directions panel is
  // rolled up or another pin is picked.
  const towards = distance.run === "pin-to-ref" ? "to" : "from";

  return (
    <div className={`pin-measure ${stale ? "is-stale" : ""}`}>
      <IconRuler size={12} />
      <span
        className="pin-measure-text"
        title={
          `${pricingDistanceText(distance)} ${towards} ${distance.refName} ` +
          `(${distance.refAt.lat.toFixed(5)}, ${distance.refAt.lon.toFixed(5)})` +
          (stale ? " — taken before this pin was moved, and being taken again" : "") +
          (distance.by === "line"
            ? " — no drive could be routed, so this is the straight line"
            : "")
        }
      >
        <strong className="pin-measure-value">{pricingDistanceText(distance)}</strong>
        <span className="pin-measure-ref">
          {towards} {distance.refName}
        </span>
        {/* Short deliberately. It rides on the end of a line that already
            carries a number and a hub name, in a panel narrow enough that the
            hub name is regularly the half being ellipsised — and this is the
            half that must survive, because it is what says the number beside
            it is not the current one. */}
        {stale && <em className="pin-measure-stale">· pin moved</em>}
      </span>
      <button
        type="button"
        className="icon-btn pin-measure-clear"
        title="Clear this pricing-map distance"
        aria-label={`Clear the pricing-map distance on ${pin.origName}`}
        onClick={onClear}
      >
        <IconX size={11} />
      </button>
    </div>
  );
}
