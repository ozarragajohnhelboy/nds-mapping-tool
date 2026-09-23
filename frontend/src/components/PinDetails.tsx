import { useState } from "react";
import { parseCount } from "../locationDetails";
import { ATR_STUDY_OPTIONS, withAtrOptions } from "../naming";
import type { AtrOptionField } from "../naming";
import { ATR_COLORS, atrColorForStudy, atrPinColor } from "../types";
import type { OtherPreset, Pin, PinType } from "../types";
import { IconPin } from "./icons";

interface Props {
  pin: Pin;
  /** The name this pin exports under as things stand. */
  name: string;
  /** The name it would carry under the app's own naming, offered as a one-click
   *  alternative to the name it was uploaded with. */
  appName: string;
  presets: OtherPreset[];
  defaultOtherKey: string;
  onPatch: (patch: Partial<Pin>) => void;
  onCommitName: () => void;
  /** Given only where the card around these fields has no type control of its
   *  own — a route's ATR rows, which are compact enough that the study type
   *  belongs down here with the rest of the settings rather than in the row. */
  onTypeChange?: (type: PinType) => void;
}

/**
 * A Camera or Person count: a whole number, 0 or more, or an empty box while
 * nobody has given one. Anything else typed or pasted — a minus sign, a
 * decimal point, a letter — is simply not taken, and the box keeps the count
 * it had, so nothing but a count can reach the pin. A text box rather than a
 * number one: a browser's number box reads a half-typed "-" or "1e" as empty,
 * and would clear the count out from under the analyst.
 */
function CountInput({
  id,
  count,
  title,
  onChange,
}: {
  id: string;
  count: number | null;
  title: string;
  onChange: (count: number | null) => void;
}) {
  return (
    <input
      id={id}
      className="mini-input"
      type="text"
      inputMode="numeric"
      autoComplete="off"
      maxLength={4}
      placeholder="—"
      title={title}
      value={count ?? ""}
      onChange={(event) => {
        const typed = parseCount(event.target.value);
        // "05" is the 5 already there: not an edit, and not an undo step.
        if (typed !== undefined && typed !== count) onChange(typed);
      }}
    />
  );
}

/**
 * Everything about a pin that is edited rather than read: its study settings,
 * the location details every type shares, the name it exports under, and the
 * note and folder it was uploaded with.
 *
 * Its own component because two different cards open it. A pin standing on no
 * route has a card of its own and shows these under its header; a pin standing
 * on a route has no card of its own at all — it is a row inside that route's
 * card, and opens the same fields there, so a counter is renamed where the
 * route that placed it is being read rather than three cards further down.
 */
export function PinDetails({
  pin,
  name,
  appName,
  presets,
  defaultOtherKey,
  onPatch,
  onCommitName,
  onTypeChange,
}: Props) {
  // What is actually in the export-name box while it is being edited. Null when
  // nobody is editing, so the field goes back to tracking the pin's live name.
  const [draft, setDraft] = useState<string | null>(null);

  // A classified pin from a client's file keeps their name, so the app's own
  // "TMC-001" has to be offered rather than imposed. The swap is written as a
  // name override — the same thing typing it would do — so it is undone by the
  // button changing to read the client's name again.
  const keepsUploadedName = Boolean(pin.sourceName) && pin.type !== "SOURCE";
  const renamed = Boolean(pin.nameOverride.trim());
  const swapTo = renamed ? pin.sourceName : appName;

  // Tick or untick one of the ATR boxes. A pin wearing a typed name has that
  // name's option words rewritten in the same patch, so the box still shows up
  // in what the pin is called — renaming a counter must not be the thing that
  // stops you correcting the study you named it for. See withAtrOptions for
  // what is swapped and what is kept.
  //
  // A study option also repaints the pin in the color its options now call
  // for — Speed green, Volume red, Class purple (see atrColorForStudy) — over
  // any color picked by hand before, since the box just clicked is the latest
  // word on what the pin is. The lane count describes the road, not the count,
  // and leaves the color alone. One patch either way, so it is one undo press.
  const patchAtrOption = (field: AtrOptionField, checked: boolean) => {
    const patch: Partial<Pin> = { [field]: checked };
    if (renamed) patch.nameOverride = withAtrOptions(pin, { [field]: checked });
    if (field !== "atrLarge") {
      patch.atrColorKey = atrColorForStudy({ ...pin, [field]: checked });
    }
    onPatch(patch);
  };

  const atrColor = atrPinColor(pin);

  return (
    <>
      {onTypeChange && (
        <div className="extra-field">
          <label htmlFor={`pin-type-${pin.id}`}>Study type</label>
          <select
            id={`pin-type-${pin.id}`}
            className="mini-select"
            value={pin.type}
            aria-label="Pin study type"
            onChange={(event) => onTypeChange(event.target.value as PinType)}
          >
            {/* Always offered, so classifying a pin by mistake is one click to
                undo: back to unassigned restores the name it was uploaded with. */}
            <option value="SOURCE">— unassigned —</option>
            <option value="TMC">TMC</option>
            <option value="ATR">ATR</option>
            <option value="DWY">DWY</option>
            <option value="OTHER">OTHER</option>
          </select>
        </div>
      )}

      {/* A DWY pin has no study settings of its own (DEV-358): nothing
          between the type and the location details every pin shares below. */}

      {/* TMC's Persons field sat beside this until DEV-365, when it became
          the Person field every type shares, further down. */}
      {pin.type === "TMC" && (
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
      )}

      {pin.type === "ATR" && (
        <>
          {/* The same four boxes in every region (DEV-355). What used to sit
              here — a free-text duration and a count-type list the region
              decided — named the same count differently from one region to the
              next, and in two regions could not name it at all. */}
          <div className="extra-field">
            <label id={`atr-study-${pin.id}`}>Study options</label>
            <div
              className="check-group"
              role="group"
              aria-labelledby={`atr-study-${pin.id}`}
            >
              {ATR_STUDY_OPTIONS.map(({ field, label }) => (
                <label key={field} className="check-line">
                  <input
                    type="checkbox"
                    checked={pin[field]}
                    onChange={(event) => patchAtrOption(field, event.target.checked)}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </div>
          {/* Apart from the group above, because it is not one of the things
              being measured: it describes the road, and it is the only option
              the name puts in brackets. */}
          <label className="check-line check-line-standalone">
            <input
              type="checkbox"
              checked={pin.atrLarge}
              onChange={(event) => patchAtrOption("atrLarge", event.target.checked)}
            />
            <span>More than 2 lanes</span>
          </label>
          {/* Every ATR pin, in every region (DEV-357), laid out like an OTHER
              pin's. Ticking a study above picks the color for it; these are
              for choosing another by hand, and change nothing but the pushpin
              — not the name, not the study options. */}
          <div className="extra-field atr-color-field">
            <label>Pin color</label>
            <div className="swatch-row" role="radiogroup" aria-label="Pin color">
              {ATR_COLORS.map((color) => {
                const study = ATR_STUDY_OPTIONS.find(({ field }) => field === color.study);
                const selected = atrColor === color.key;
                return (
                  <button
                    key={color.key}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={color.label}
                    className={`swatch ${selected ? "selected" : ""}`}
                    style={{ background: color.hex }}
                    title={study ? `${color.label} — the ${study.label} pin` : color.label}
                    // Picking the color it already wears is not an edit, and
                    // must not cost an undo press that changes nothing.
                    onClick={() => {
                      if (!selected) onPatch({ atrColorKey: color.key });
                    }}
                  />
                );
              })}
            </div>
          </div>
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

      {/* The location details (DEV-365): the same three on every type, under
          whatever study settings the type has, because they describe the
          place rather than the count done there — a pin keeps them through a
          change of type. The person count is TMC's old Persons field, so on a
          TMC pin a count above 1 still reaches the name as "(2 PERSON)". */}
      <div className="extra-grid location-counts">
        <div className="extra-field">
          <label htmlFor={`camera-count-${pin.id}`}>Camera</label>
          <CountInput
            id={`camera-count-${pin.id}`}
            count={pin.cameraCount}
            title="Number of cameras assigned to this location"
            onChange={(cameraCount) => onPatch({ cameraCount })}
          />
        </div>
        <div className="extra-field">
          <label htmlFor={`person-count-${pin.id}`}>Person</label>
          <CountInput
            id={`person-count-${pin.id}`}
            count={pin.persons}
            title="Number of people assigned to this location"
            onChange={(persons) => onPatch({ persons })}
          />
        </div>
      </div>
      <div className="extra-field location-notes-field">
        <label htmlFor={`location-notes-${pin.id}`}>Location Notes</label>
        <textarea
          id={`location-notes-${pin.id}`}
          className="mini-input location-notes"
          rows={3}
          placeholder="Notes about this location"
          value={pin.locationNotes}
          onChange={(event) => onPatch({ locationNotes: event.target.value })}
        />
      </div>

      <div className="extra-field name-field-group">
        <div className="name-field-label">
          <label htmlFor={`export-name-${pin.id}`}>Name</label>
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
            aria-label={`Name for ${pin.origName}`}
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
    </>
  );
}
