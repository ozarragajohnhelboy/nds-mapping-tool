import { useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import type { OtherPreset, Pin, PinType, RegionInfo } from "../types";
import { pinAccentHex } from "../types";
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

  // A classified pin from a client's file keeps their name, so the app's own
  // "TMC-001" has to be offered rather than imposed. The swap is written as a
  // name override — the same thing typing it would do — so it is undone by the
  // button changing to read the client's name again.
  // What is actually in the export-name box while it is being edited. Null when
  // nobody is editing, so the field goes back to tracking the pin's live name.
  const [draft, setDraft] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsId = `pin-details-${pin.id}`;

  const keepsUploadedName = Boolean(pin.sourceName) && pin.type !== "SOURCE";
  const renamed = Boolean(pin.nameOverride.trim());
  const swapTo = renamed ? pin.sourceName : appName;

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

      {detailsOpen && (
        <div id={detailsId} className="pin-card-body">
        {pin.type === "TMC" && (
          <div className="extra-grid">
            <div className="extra-field">
              <label>Duration</label>
              <input
                className="mini-input"
                type="text"
                placeholder="e.g. 6HR, 48HR"
                value={pin.tmcDuration}
                onChange={(event) => onPatch({ tmcDuration: event.target.value })}
              />
            </div>
            <div className="extra-field">
              <label>Persons</label>
              <input
                className="mini-input"
                type="number"
                min={1}
                value={pin.persons}
                onChange={(event) => {
                  const parsed = parseInt(event.target.value, 10);
                  onPatch({ persons: Number.isNaN(parsed) || parsed < 1 ? 1 : parsed });
                }}
              />
            </div>
          </div>
        )}

        {pin.type === "ATR" && (
          <>
            <div className="extra-grid">
              {region && !region.hideAtrDuration && (
                <div className="extra-field">
                  <label>Duration</label>
                  <input
                    className="mini-input"
                    type="text"
                    placeholder="e.g. 48-HR, 72-HR"
                    value={pin.atrDurationCustom}
                    onChange={(event) => onPatch({ atrDurationCustom: event.target.value })}
                  />
                </div>
              )}
              {region && region.atrSubtypes.length > 0 && (
                <div className="extra-field">
                  <label>Count type</label>
                  <select
                    className="mini-select"
                    value={pin.atrSubtypeSelect}
                    onChange={(event) => onPatch({ atrSubtypeSelect: event.target.value })}
                  >
                    <option value="">— select —</option>
                    {region.atrSubtypes.map((subtype) => (
                      <option key={subtype} value={subtype}>
                        {subtype}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            {region && region.allowSpeedToggle && (
              <label className={`speed-toggle ${pin.speedRequest ? "checked" : ""}`}>
                <input
                  type="checkbox"
                  checked={pin.speedRequest}
                  onChange={(event) => onPatch({ speedRequest: event.target.checked })}
                />
                <span>
                  {pin.speedRequest
                    ? "🟢 Green pin (speed requested)"
                    : "🔴 Red pin (standard)"}
                </span>
              </label>
            )}
          </>
        )}

        {pin.type === "OTHER" && (
          <div className="extra-field">
            <label>Pin color</label>
            <div className="swatch-row" role="radiogroup" aria-label="Pin color">
              {presets.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  role="radio"
                  aria-checked={(pin.otherColorKey || defaultOtherKey) === preset.key}
                  className={`swatch ${
                    (pin.otherColorKey || defaultOtherKey) === preset.key ? "selected" : ""
                  }`}
                  style={{ background: preset.hex }}
                  title={preset.label}
                  onClick={() => onPatch({ otherColorKey: preset.key })}
                />
              ))}
            </div>
          </div>
        )}

        <div className="extra-field name-field-group">
          <div className="name-field-label">
            <label htmlFor={`export-name-${pin.id}`}>Export name</label>
            {keepsUploadedName && swapTo && swapTo !== name && (
              <button
                type="button"
                className="name-swap-btn"
                title={
                  renamed
                    ? "Put back the name this pin was uploaded with"
                    : "Use the app's automatic name instead of the uploaded one"
                }
                onClick={() => {
                  onPatch({ nameOverride: renamed ? "" : appName });
                  onCommitName();
                }}
              >
                {swapTo}
              </button>
            )}
          </div>
          <div className="name-field">
            <IconPin size={14} />
            <input
              id={`export-name-${pin.id}`}
              className="name-field-input"
              type="text"
              // Pre-filled with the live auto-name until the user edits it. While
              // no override is set the value tracks the fields above; the first
              // edit captures the shown text as the override and freezes it.
              // Clearing the field returns to the automatic name — but only once
              // editing is over, hence the draft: an empty box has no override to
              // show, and refilling it from the automatic name mid-edit would
              // make the last character impossible to delete.
              value={draft ?? (pin.nameOverride || name)}
              aria-label={`Export name for ${pin.origName}`}
              title="Editing the -NNN number moves this pin to that position in the list"
              onChange={(event) => {
                setDraft(event.target.value);
                onPatch({ nameOverride: event.target.value });
              }}
              // Move the pin to the typed number's slot once editing settles (on
              // blur, so the row doesn't jump around while you type), and hand the
              // field back to the automatic name if it was left empty.
              onBlur={() => {
                setDraft(null);
                onCommitName();
              }}
              // Enter is the other way to say "done" — commit without having to
              // click away first.
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
            />
          </div>
        </div>

        {/* What the uploaded file said about this location. Read-only: it is
            the client's note and their folder, and both go back out as they
            came in. Shown for classified pins too, so an analyst can still see
            where a pin will be filed after they have retyped it.
            Kept last, under the export name, for two reasons: the folder is the
            other half of what that field decides — this pin leaves as TMC-001,
            filed under North Points — and a read-only block sitting between the
            editable fields read as a stray line hanging off whichever input
            happened to precede it. */}
        {(pin.sourceFolder.length > 0 || pin.description) && (
          <div className="pin-source-meta">
            <span className="pin-source-meta-label">From the uploaded file</span>
            {pin.sourceFolder.length > 0 && (
              <div title="Folder this pin keeps in the exported file">
                📁 {pin.sourceFolder.join(" › ")}
              </div>
            )}
            {pin.description && <div title="Note from the uploaded file">{pin.description}</div>}
          </div>
        )}
        </div>
      )}
    </div>
  );
}
