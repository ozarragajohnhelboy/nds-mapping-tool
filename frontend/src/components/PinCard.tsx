import { useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import type { OtherPreset, Pin, PinType } from "../types";
import { pinAccentHex } from "../types";
import { pinAddress } from "../locationDetails";
import { activatesPin, useActivationPulse } from "../pinFocus";
import { PinDetails } from "./PinDetails";
import { PricingDistanceRow } from "./PricingDistanceRow";
import { IconChevronDown, IconPin, IconTrash } from "./icons";

interface Props {
  pin: Pin;
  name: string;
  /** The name this pin would carry under the app's own naming, offered as a
   *  one-click alternative to the name it was uploaded with. */
  appName: string;
  presets: OtherPreset[];
  defaultOtherKey: string;
  highlighted: boolean;
  dragging: boolean;
  /** This card is the one being dragged in the list. */
  reordering: boolean;
  /** Pin is ticked for the bulk actions — set to one study, delete. */
  selected: boolean;
  onToggleSelect: () => void;
  /** This is the active pin, the one being configured — see pinFocus. Not
   *  the tick above: a card can be either, both or neither. */
  active: boolean;
  /** A click or focus landed in the card, making this pin the active one. */
  onActivate: () => void;
  /** A pricing-map mileage for this pin is still being measured. */
  measuring: boolean;
  /** Take the pricing-map mileage off this pin. */
  onClearMeasure: () => void;
  /** Transform/z-index applied while a drag is in progress (follow the pointer,
   *  or slide aside to open a gap). Empty when no drag is happening. */
  dragStyle: CSSProperties;
  onPatch: (patch: Partial<Pin>) => void;
  onTypeChange: (type: PinType) => void;
  onDelete: () => void;
  onCommitName: () => void;
  onDragPointerDown: (event: ReactPointerEvent) => void;
  onHover: (hovered: boolean) => void;
  onFocusMap: () => void;
}

export function PinCard({
  pin,
  name,
  appName,
  presets,
  defaultOtherKey,
  highlighted,
  dragging,
  reordering,
  selected,
  onToggleSelect,
  active,
  onActivate,
  measuring,
  onClearMeasure,
  dragStyle,
  onPatch,
  onTypeChange,
  onDelete,
  onCommitName,
  onDragPointerDown,
  onHover,
  onFocusMap,
}: Props) {
  const accent = pinAccentHex(pin, presets, defaultOtherKey);
  const address = pinAddress(pin, name);

  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsId = `pin-details-${pin.id}`;
  const activating = useActivationPulse(active);

  // Which half of the coordinate readout just changed, so dragging the marker on
  // the map lights up latitude for vertical movement and longitude for
  // horizontal — and both when the drag runs diagonally.
  const [moving, setMoving] = useState({ lat: false, lon: false });
  const lastCoord = useRef({ lat: pin.lat, lon: pin.lon });
  const settleRef = useRef<number | null>(null);

  useEffect(() => {
    const latMoved = lastCoord.current.lat !== pin.lat;
    const lonMoved = lastCoord.current.lon !== pin.lon;
    lastCoord.current = { lat: pin.lat, lon: pin.lon };
    if (!latMoved && !lonMoved) return;
    // Replaced rather than accumulated: the highlight follows the direction of
    // the latest movement, so a drag that turns from vertical to horizontal
    // hands the emphasis over instead of leaving both lit for the rest of it.
    setMoving({ lat: latMoved, lon: lonMoved });
    if (settleRef.current) window.clearTimeout(settleRef.current);
    settleRef.current = window.setTimeout(() => setMoving({ lat: false, lon: false }), 480);
  }, [pin.lat, pin.lon]);

  useEffect(
    () => () => {
      if (settleRef.current) window.clearTimeout(settleRef.current);
    },
    [],
  );

  return (
    <div
      className={`pin-card ${highlighted ? "flash" : ""} ${dragging ? "is-dragging" : ""} ${
        reordering ? "is-reordering" : ""
      } ${selected ? "is-selected" : ""} ${active ? "is-active" : ""} ${
        activating ? "is-activating" : ""
      } ${detailsOpen ? "is-expanded" : ""}`}
      // The accent is handed to the stylesheet as well, for the ring, wash and
      // pulse the card wears as the active pin — in its own study colour.
      style={{ borderLeftColor: accent, "--pin-accent": accent, ...dragStyle } as CSSProperties}
      data-pin-id={pin.id}
      aria-current={active ? "true" : undefined}
      title="Drag to reorder · click to focus this pin on the map"
      onPointerDown={onDragPointerDown}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      onClick={(event) => {
        const target = event.target as HTMLElement;
        // Anywhere in the card makes the pin the one being worked on; only
        // its bare surface also flies the map to it — a click into a field
        // is somebody typing, and the map lurching under them is no help.
        if (activatesPin(target)) onActivate();
        if (!target.closest("button, input, select, textarea, label")) onFocusMap();
      }}
      // Tabbing into one of its fields makes it the active pin as well.
      onFocus={(event) => {
        if (activatesPin(event.target)) onActivate();
      }}
    >
      {/* The summary (DEV-367): what the pin is, where it is and its
          coordinate, one line each, with its two controls stacked in a column
          of their own on the right. Everything that is edited — the study
          type included — is in the details the lower control opens. */}
      <div className="pin-card-head">
        <div className="pin-card-summary">
          <div className="pin-card-title-row">
            <label
              className="pin-select"
              title="Select this pin for the bulk actions above the list"
              data-card-control
            >
              <input
                type="checkbox"
                checked={selected}
                aria-label={`Select ${name}`}
                onChange={onToggleSelect}
              />
            </label>
            <div className="pin-name" title={`Current export name: ${name}`}>
              {name}
            </div>
          </div>
          {address && (
            <div className="pin-address" title={address}>
              <IconPin size={13} />
              <span className="pin-address-text">{address}</span>
            </div>
          )}
          <div className="coord-text">
            <span className={`coord-part ${moving.lat ? "is-moving" : ""}`}>
              {pin.lat.toFixed(6)}
            </span>
            {", "}
            <span className={`coord-part ${moving.lon ? "is-moving" : ""}`}>
              {pin.lon.toFixed(6)}
            </span>
          </div>
        </div>
        <div className="pin-card-actions">
          <button
            type="button"
            className="icon-btn icon-btn-danger"
            title="Remove this pin"
            aria-label={`Remove pin ${name}`}
            data-card-control
            onClick={onDelete}
          >
            <IconTrash size={14} />
          </button>
          <button
            type="button"
            className="pin-details-toggle"
            aria-expanded={detailsOpen}
            aria-controls={detailsId}
            aria-label={detailsOpen ? `Hide details for ${name}` : `Show details for ${name}`}
            onClick={() => setDetailsOpen((open) => !open)}
            title={detailsOpen ? "Hide pin details" : "Show pin details"}
          >
            <IconChevronDown size={14} />
          </button>
        </div>
      </div>

      <PricingDistanceRow pin={pin} measuring={measuring} onClear={onClearMeasure} />

      {detailsOpen && (
        <div id={detailsId} className="pin-card-body">
          <PinDetails
            pin={pin}
            name={name}
            appName={appName}
            presets={presets}
            defaultOtherKey={defaultOtherKey}
            onPatch={onPatch}
            onCommitName={onCommitName}
            onTypeChange={onTypeChange}
          />
        </div>
      )}
    </div>
  );
}
