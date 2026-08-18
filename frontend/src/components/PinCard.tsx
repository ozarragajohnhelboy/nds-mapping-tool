import { useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import type { OtherPreset, Pin, PinType, RegionInfo } from "../types";
import { pinAccentHex } from "../types";
import { PinDetails } from "./PinDetails";
import { PricingDistanceRow } from "./PricingDistanceRow";
import { IconChevronRight, IconPin, IconX } from "./icons";

interface Props {
  pin: Pin;
  name: string;
  /** The name this pin would carry under the app's own naming, offered as a
   *  one-click alternative to the name it was uploaded with. */
  appName: string;
  region: RegionInfo | null;
  presets: OtherPreset[];
  defaultOtherKey: string;
  highlighted: boolean;
  dragging: boolean;
  /** This card is the one being dragged in the list. */
  reordering: boolean;
  /** Pin is ticked for the bulk "set study" action. */
  selected: boolean;
  onToggleSelect: () => void;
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
  region,
  presets,
  defaultOtherKey,
  highlighted,
  dragging,
  reordering,
  selected,
  onToggleSelect,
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

  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsId = `pin-details-${pin.id}`;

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
      } ${selected ? "is-selected" : ""} ${detailsOpen ? "is-expanded" : ""}`}
      style={{ borderLeftColor: accent, ...dragStyle }}
      data-pin-id={pin.id}
      title="Drag to reorder · click to focus this pin on the map"
      onPointerDown={onDragPointerDown}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      onClick={(event) => {
        const target = event.target as HTMLElement;
        if (!target.closest("button, input, select, label")) onFocusMap();
      }}
    >
      <div className="pin-card-head">
        <label className="pin-select" title="Select this pin for bulk study changes">
          <input
            type="checkbox"
            checked={selected}
            aria-label={`Select ${name}`}
            onChange={onToggleSelect}
          />
        </label>
        <div className="pin-card-title">
          <div className="pin-name" title={`Current export name: ${name}`}>
            {name}
          </div>
          {pin.origName !== name && (
            <div className="pin-origin" title={`Imported as ${pin.origName}`}>
              Source: {pin.origName}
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
        <button
          className="icon-btn pin-focus-btn"
          title="Focus this pin on the map"
          aria-label={`Focus ${name} on the map`}
          onClick={onFocusMap}
        >
          <IconPin size={13} />
        </button>
        <select
          className="tag-select"
          value={pin.type}
          aria-label="Pin study type"
          onChange={(event) => onTypeChange(event.target.value as PinType)}
        >
          {/* Always offered, so classifying a pin by mistake is one click to
              undo: back to unassigned restores the name it was uploaded with. */}
          <option value="SOURCE">— unassigned —</option>
          <option value="TMC">TMC</option>
          <option value="ATR">ATR</option>
          <option value="OTHER">OTHER</option>
        </select>
        <button
          type="button"
          className="pin-details-toggle"
          aria-expanded={detailsOpen}
          aria-controls={detailsId}
          aria-label={detailsOpen ? `Hide details for ${name}` : `Show details for ${name}`}
          onClick={() => setDetailsOpen((open) => !open)}
          title={detailsOpen ? "Hide pin details" : "Show pin details"}
        >
          <IconChevronRight size={13} />
        </button>
        <button
          className="icon-btn icon-btn-danger"
          title="Remove this pin"
          aria-label={`Remove pin ${name}`}
          onClick={onDelete}
        >
          <IconX size={13} />
        </button>
      </div>

      <PricingDistanceRow pin={pin} measuring={measuring} onClear={onClearMeasure} />

      {detailsOpen && (
        <div id={detailsId} className="pin-card-body">
          <PinDetails
            pin={pin}
            name={name}
            appName={appName}
            region={region}
            presets={presets}
            defaultOtherKey={defaultOtherKey}
            onPatch={onPatch}
            onCommitName={onCommitName}
          />
        </div>
      )}
    </div>
  );
}
