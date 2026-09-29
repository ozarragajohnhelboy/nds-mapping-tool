import { useEffect, useRef, useState } from "react";
import {
  STREET_DIRECTION_NAMES,
  STREET_DIRECTIONS,
  mainDirectionOf,
  oppositeDirection,
  parseCount,
  pinStreetDescription,
  pinStreets,
  positionsFor,
  standsBetween,
  stepCount,
  streetPatch,
  streetPositionOf,
  swapStreetsPatch,
} from "../locationDetails";
import { lookupIsCurrent } from "../placeDetails";
import { ATR_STUDY_OPTIONS, withAtrOptions } from "../naming";
import type { AtrOptionField } from "../naming";
import { ATR_COLORS, atrColorForStudy, atrPinColor } from "../types";
import type { OtherPreset, Pin, PinType, StreetDirection, StreetPosition } from "../types";
import { IconChevronDown, IconPlus, IconX } from "./icons";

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
  onTypeChange: (type: PinType) => void;
}

/**
 * A Camera or Person count: a whole number, 0 or more, or a dash while nobody
 * has given one. Typed into the box, or stepped one at a time with the arrows
 * beside it (DEV-367): up from the dash starts at 1, down stops at 0 and does
 * nothing to the dash. Anything else typed or pasted — a minus sign, a decimal
 * point, a letter — is simply not taken, and the box keeps the count it had,
 * so nothing but a count can reach the pin. The dash is only the placeholder:
 * an unset count is stored as null, never as the dash or as 0. A text box
 * rather than a number one: a browser's number box reads a half-typed "-" or
 * "1e" as empty, and would clear the count out from under the analyst.
 */
function CountInput({
  id,
  label,
  count,
  title,
  onChange,
}: {
  id: string;
  label: string;
  count: number | null;
  title: string;
  onChange: (count: number | null) => void;
}) {
  const step = (delta: 1 | -1) => {
    const next = stepCount(count, delta);
    if (next !== count) onChange(next);
  };
  return (
    <div className="count-field">
      <input
        id={id}
        className="mini-input count-input"
        type="text"
        inputMode="numeric"
        autoComplete="off"
        maxLength={4}
        placeholder="–"
        title={title}
        value={count ?? ""}
        onChange={(event) => {
          const typed = parseCount(event.target.value);
          // "05" is the 5 already there: not an edit, and not an undo step.
          if (typed !== undefined && typed !== count) onChange(typed);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            step(event.key === "ArrowUp" ? 1 : -1);
          }
        }}
      />
      <div className="count-stepper">
        <button
          type="button"
          className="count-step count-step-up"
          aria-label={`Increase ${label}`}
          title={`Add one to ${label}`}
          onClick={() => step(1)}
        >
          <IconChevronDown size={11} />
        </button>
        <button
          type="button"
          className="count-step"
          aria-label={`Decrease ${label}`}
          title={`Take one from ${label}`}
          disabled={count === null || count === 0}
          onClick={() => step(-1)}
        >
          <IconChevronDown size={11} />
        </button>
      </div>
    </div>
  );
}

/**
 * Which way a street runs, NS or EW, as the two halves of one small switch
 * under the street it belongs to (DEV-385). Picking the half already chosen is
 * not an edit, and costs no undo press.
 */
function DirectionSwitch({
  label,
  direction,
  onChange,
}: {
  label: string;
  direction: StreetDirection;
  onChange: (direction: StreetDirection) => void;
}) {
  return (
    <div className="detail-control street-direction" role="radiogroup" aria-label={label}>
      {STREET_DIRECTIONS.map((option) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={option === direction}
          title={STREET_DIRECTION_NAMES[option]}
          onClick={() => {
            if (option !== direction) onChange(option);
          }}
        >
          {option}
        </button>
      ))}
    </div>
  );
}

/**
 * Everything about a pin that is edited rather than read, in the order the
 * revised card lays it out (DEV-367): Study, Name, the main and secondary
 * street with the line that joins them, Person, Camera and Location Notes —
 * then whatever settings the study type has of its own, and the note and
 * folder the pin was uploaded with.
 *
 * Its own component because two different cards open it. A pin standing on no
 * route has a card of its own and shows these under its summary; a pin
 * standing on a route has no card of its own at all — it is a row inside that
 * route's card, and opens the same fields there, so a counter is renamed where
 * the route that placed it is being read rather than three cards further down.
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

  // The boxes hold what the pin's import said; a street it left blank shows
  // what the last CSV export looked up there as the placeholder, since that is
  // what the export will write in its place. The line beneath and the swap go
  // by both, so they read the streets the export will.
  const ownPlace = pin.place;
  const lookup = lookupIsCurrent(pin) ? pin.placeLookup : null;
  const streets = pinStreets(pin);
  const description = pinStreetDescription(pin);

  // An ATR pin places itself by its streets (DEV-385): the way its main street
  // runs, where it stands against the secondary one, and — for a count between
  // two cross streets — a tertiary street. A TMC pin's directions are fixed,
  // and every other type's streets are only names, so neither has controls.
  const isAtr = pin.type === "ATR";
  const direction = mainDirectionOf(pin);
  const position = streetPositionOf(pin);
  const between = standsBetween(pin);
  const tertiary = ownPlace?.tertiaryStreet ?? "";
  // Open from the moment + is pressed until × is — so emptying the box by
  // hand leaves it there to type into again — and while it holds a street.
  // Kept on the pin rather than on the card, because the press alone puts the
  // count between two streets, which the export writes too.
  const showTertiary = isAtr && (between || tertiary !== "");
  // Which control takes the focus once the box it follows has come or gone,
  // so the keyboard is not dropped back at the top of the page.
  const tertiaryRef = useRef<HTMLInputElement>(null);
  const addTertiaryRef = useRef<HTMLButtonElement>(null);
  const focusNext = useRef<"tertiary" | "add" | null>(null);
  useEffect(() => {
    if (!focusNext.current) return;
    (focusNext.current === "tertiary" ? tertiaryRef : addTertiaryRef).current?.focus();
    focusNext.current = null;
  });
  // The tertiary street always runs across the main one, so its switch is the
  // main street's read the other way round, and setting either sets both.
  const setMainDirection = (next: StreetDirection) => {
    if (next !== direction) onPatch({ mainStreetDirection: next });
  };

  const hasStudySettings = pin.type === "TMC" || pin.type === "ATR" || pin.type === "OTHER";

  return (
    <>
      <div className="detail-rows">
        <label className="detail-label" htmlFor={`pin-type-${pin.id}`}>
          Study
        </label>
        <select
          id={`pin-type-${pin.id}`}
          className="mini-select detail-control detail-study"
          value={pin.type}
          aria-label="Pin study type"
          onChange={(event) => onTypeChange(event.target.value as PinType)}
        >
          {/* An uploaded pin nobody has classified yet is neither of the four:
              offered only while it is, so the box reads what the pin is. */}
          {pin.type === "SOURCE" && <option value="SOURCE">— unassigned —</option>}
          <option value="TMC">TMC</option>
          <option value="ATR">ATR</option>
          <option value="DWY">DWY</option>
          <option value="OTHER">OTHER</option>
        </select>

        <label className="detail-label" htmlFor={`export-name-${pin.id}`}>
          Name
        </label>
        <div className="detail-control detail-wide name-field-group">
          <input
            id={`export-name-${pin.id}`}
            className="mini-input"
            type="text"
            // Pre-filled with the live auto-name until the user edits it. While
            // no override is set the value tracks the fields below; the first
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

        {/* The streets the location is at (DEV-367), what the CSV export
            writes as its Main, Secondary and Tertiary Street. Kept on the
            pin's place, beside its city, county and state, which an edit here
            leaves as they were. Only names are typed: since DEV-385 the line
            beneath writes a TMC or ATR pin's directions itself, and the swap
            trades the names while the directions stay with the boxes. */}
        <label className="detail-label" htmlFor={`main-street-${pin.id}`}>
          Main St
        </label>
        <input
          id={`main-street-${pin.id}`}
          className="mini-input detail-control"
          type="text"
          autoComplete="off"
          placeholder={lookup?.mainStreet ?? ""}
          value={ownPlace?.mainStreet ?? ""}
          onChange={(event) => onPatch(streetPatch(pin, { mainStreet: event.target.value }))}
        />
        <button
          type="button"
          // Down past the main street's switch on an ATR pin, so it still runs
          // from one street box to the other.
          className={`street-swap-btn ${isAtr ? "is-tall" : ""}`}
          aria-label="Swap Main St and Secondary St"
          title="Swap Main St and Secondary St"
          disabled={!streets.main && !streets.secondary}
          onClick={() => onPatch(swapStreetsPatch(pin))}
        >
          <svg
            width={14}
            height={14}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M7 4v16M3 8l4-4 4 4M17 20V4M13 16l4 4 4-4" />
          </svg>
        </button>
        {isAtr && (
          <DirectionSwitch
            label="Main St direction"
            direction={direction}
            onChange={setMainDirection}
          />
        )}
        <label className="detail-label" htmlFor={`secondary-street-${pin.id}`}>
          Secondary St
        </label>
        <input
          id={`secondary-street-${pin.id}`}
          className="mini-input detail-control"
          type="text"
          autoComplete="off"
          placeholder={lookup?.secondaryStreet ?? ""}
          value={ownPlace?.secondaryStreet ?? ""}
          onChange={(event) =>
            onPatch(streetPatch(pin, { secondaryStreet: event.target.value }))
          }
        />
        {isAtr && (
          // Where the count stands against the secondary street: north or
          // south of it on a north–south street, east or west of it on an
          // east–west one. Between two streets the box says so and cannot be
          // changed, keeping the choice underneath for when × is pressed.
          <select
            id={`street-position-${pin.id}`}
            className="mini-select detail-wide street-position"
            aria-label="Position relative to Secondary St"
            title={
              between
                ? "Between Secondary St and Tertiary St — remove Tertiary St to pick a position"
                : "Where the count stands along Main St, relative to Secondary St"
            }
            disabled={between}
            value={between ? "between" : position}
            onChange={(event) => {
              const next = event.target.value as StreetPosition;
              if (next !== position) onPatch({ secondaryStreetPosition: next });
            }}
          >
            {between ? (
              <option value="between">between</option>
            ) : (
              <>
                {/* Only a prompt, never a third choice to go back to. */}
                <option value="" disabled>
                  Position…
                </option>
                {positionsFor(direction).map(({ key, label }) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </>
            )}
          </select>
        )}
        {/* A third street, for a count between two cross streets. Pressing +
            is what puts the count between them; the street itself is
            optional, and × takes the box away again. */}
        {isAtr &&
          (showTertiary ? (
            <>
              <label className="detail-label" htmlFor={`tertiary-street-${pin.id}`}>
                Tertiary St
              </label>
              <input
                ref={tertiaryRef}
                id={`tertiary-street-${pin.id}`}
                className="mini-input detail-control"
                type="text"
                autoComplete="off"
                placeholder="Optional"
                value={tertiary}
                // Typing here is using the box, so it counts as added — one
                // an import filled in included, which × then takes away.
                onChange={(event) =>
                  onPatch({
                    ...streetPatch(pin, { tertiaryStreet: event.target.value }),
                    tertiaryStreetAdded: true,
                  })
                }
              />
              <button
                type="button"
                className="street-remove-btn"
                aria-label="Remove Tertiary St"
                title="Remove Tertiary St"
                onClick={() => {
                  focusNext.current = "add";
                  onPatch({
                    tertiaryStreetAdded: false,
                    ...(tertiary !== "" ? streetPatch(pin, { tertiaryStreet: "" }) : {}),
                  });
                }}
              >
                <IconX size={12} />
              </button>
              <DirectionSwitch
                label="Tertiary St direction"
                direction={oppositeDirection(direction)}
                onChange={(next) => setMainDirection(oppositeDirection(next))}
              />
            </>
          ) : (
            <button
              ref={addTertiaryRef}
              type="button"
              className="street-add-btn"
              aria-label="Add Tertiary St"
              title="Add a tertiary street, for a count between two streets"
              onClick={() => {
                focusNext.current = "tertiary";
                onPatch({ tertiaryStreetAdded: true });
              }}
            >
              <IconPlus size={12} />
              Tertiary St
            </button>
          ))}
        <div className="street-description" aria-live="polite" data-testid="street-description">
          {description}
        </div>

        {/* The location details (DEV-365): the same on every type, because
            they describe the place rather than the count done there — a pin
            keeps them through a change of type. The person count is TMC's old
            Persons field; since DEV-367 it no longer reaches the name. */}
        <label className="detail-label" htmlFor={`person-count-${pin.id}`}>
          Person
        </label>
        <div className="detail-control detail-wide">
          <CountInput
            id={`person-count-${pin.id}`}
            label="Person"
            count={pin.persons}
            title="Number of people assigned to this location"
            onChange={(persons) => onPatch({ persons })}
          />
        </div>
        <label className="detail-label" htmlFor={`camera-count-${pin.id}`}>
          Camera
        </label>
        <div className="detail-control detail-wide">
          <CountInput
            id={`camera-count-${pin.id}`}
            label="Camera"
            count={pin.cameraCount}
            title="Number of cameras assigned to this location"
            onChange={(cameraCount) => onPatch({ cameraCount })}
          />
        </div>

        <label className="detail-label detail-label-top" htmlFor={`location-notes-${pin.id}`}>
          Location Notes
        </label>
        <textarea
          id={`location-notes-${pin.id}`}
          className="mini-input detail-control detail-wide location-notes"
          rows={3}
          placeholder="e.g. access, parking, camera placement"
          value={pin.locationNotes}
          onChange={(event) => onPatch({ locationNotes: event.target.value })}
        />
      </div>

      {/* Whatever settings the study type has of its own, under the details
          every type shares. A DWY pin has none (DEV-358). TMC's Persons field
          sat here until DEV-365, when it became the Person field above. */}
      {hasStudySettings && (
        <div className="detail-study-settings">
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
                  decided — named the same count differently from one region to
                  the next, and in two regions could not name it at all. */}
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
                  being measured: it describes the road, and it is the only
                  option the name puts in brackets. */}
              <label className="check-line check-line-standalone">
                <input
                  type="checkbox"
                  checked={pin.atrLarge}
                  onChange={(event) => patchAtrOption("atrLarge", event.target.checked)}
                />
                <span>More than 2 lanes</span>
              </label>
              {/* Every ATR pin, in every region (DEV-357), laid out like an
                  OTHER pin's. Ticking a study above picks the color for it;
                  these are for choosing another by hand, and change nothing
                  but the pushpin — not the name, not the study options. */}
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
        </div>
      )}

      {/* What the uploaded file said about this location. Read-only: it is
          the client's note and their folder, and both go back out as they
          came in. Shown for classified pins too, so an analyst can still see
          where a pin will be filed after they have retyped it. Kept last, and
          ruled off, because everything above it can be edited. */}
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
