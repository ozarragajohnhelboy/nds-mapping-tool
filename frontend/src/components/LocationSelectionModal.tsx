import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import {
  checkRange,
  rangeBoxText,
  rangeSelection,
  tickedRange,
  type LocationOption,
  type RangeBox,
} from "../locationSelection";
import { IconX } from "./icons";

/** What an empty Range box shows: no range, and nothing to clear before typing one. */
const NO_RANGE = "–";

/**
 * What the Range boxes hold for a set of ticks: the first and last number of
 * an unbroken run, or both blank — showing NO_RANGE — when nothing is ticked
 * or the ticks have a gap.
 */
const rangeText = (ticks: boolean[]): [string, string] => {
  const run = tickedRange(ticks);
  return run ? [String(run.first), String(run.last)] : ["", ""];
};

interface Props {
  /** The file the locations were read from, named under the title. */
  fileName: string;
  /** Every location the file holds, in file order: location n is options[n - 1]. */
  options: LocationOption[];
  /** The ticked locations, as indexes into `options` in file order. */
  onLoad: (indexes: number[]) => void;
  /** Closed without loading anything. */
  onCancel: () => void;
}

/**
 * Which of a file's locations to load (DEV-368).
 *
 * Asked between reading a location or route list and putting anything on the
 * map. Every location starts ticked, so loading a whole file is still one
 * click. The Range boxes swap the ticks for a run of locations by number the
 * moment both make a valid range, and the ticks can then be adjusted one by
 * one — a location added outside the run, one inside it dropped — before Load.
 *
 * The boxes follow the ticks back, too (DEV-374): every tick change, Select All
 * included, rewrites them to the run the ticks make — "2 to 4", "3 to 3" — or
 * blanks both to a dash when nothing is ticked or the ticks have a gap. That
 * only says what is ticked; it never changes it.
 *
 * And the boxes take nothing but location numbers (DEV-383): a letter, a
 * symbol, a decimal point, a minus sign or 0 is not taken, typed or pasted,
 * and the box keeps what it had, while a number past the last location is
 * brought down to the last one. All that can still be wrong is a start after
 * its end.
 *
 * Portalled to document.body, as every viewport overlay here is: the map shell
 * keeps a transform for good, and a fixed box inside it measures from the
 * shell rather than the window.
 */
export function LocationSelectionModal({ fileName, options, onLoad, onCancel }: Props) {
  const count = options.length;
  const [picked, setPicked] = useState<boolean[]>(() => options.map(() => true));
  const [from, setFrom] = useState(() => rangeText(picked)[0]);
  const [to, setTo] = useState(() => rangeText(picked)[1]);
  const dialogRef = useRef<HTMLDivElement>(null);
  const fromRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const hintId = useId();

  const selected = picked.filter(Boolean).length;
  const range = checkRange(from, to, count);
  const invalid = (box: RangeBox) => range.kind === "invalid" && range.boxes.includes(box);

  // Applied as it is typed: a valid range replaces the ticks at once, and an
  // incomplete or invalid one leaves them exactly as they were.
  const typeRange = (nextFrom: string, nextTo: string) => {
    setFrom(nextFrom);
    setTo(nextTo);
    const check = checkRange(nextFrom, nextTo, count);
    if (check.kind === "valid") setPicked(rangeSelection(count, check.first, check.last));
  };

  // What is typed or pasted into one box: taken as a location number — one
  // past the last location as the last — or as nothing at all, and anything
  // else leaves the box as it was.
  const typeInto = (box: RangeBox, typed: string) => {
    const text = rangeBoxText(typed, count);
    if (text === null) return;
    if (box === "from") typeRange(text, to);
    else typeRange(from, text);
  };

  // Only a digit can be typed, and not one that makes the box 0. A key that
  // cannot go in is stopped before it lands, rather than refused once it has:
  // a refused change puts the caret back at the end, and this keeps the box's
  // selection as well as its text — the 1 the From box opens with stays
  // selected through a stray letter, for the next digit to replace.
  const refuseKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
    const { value, selectionStart, selectionEnd } = event.currentTarget;
    const typed =
      value.slice(0, selectionStart ?? value.length) +
      event.key +
      value.slice(selectionEnd ?? value.length);
    if (!/^\d$/.test(event.key) || rangeBoxText(typed, count) === null) event.preventDefault();
  };

  // A tick change the other way: the boxes are rewritten to say what is now
  // ticked, set directly rather than typed, so they cannot re-select anything.
  const tick = (next: boolean[]) => {
    setPicked(next);
    const [nextFrom, nextTo] = rangeText(next);
    setFrom(nextFrom);
    setTo(nextTo);
  };

  const toggle = (index: number) => tick(picked.map((on, i) => (i === index ? !on : on)));

  // Ticks every location unless every one is ticked already — so from the
  // partly-ticked state it selects all, the way a tri-state box reads.
  const toggleAll = () => tick(options.map(() => selected < count));

  const load = () => onLoad(picked.flatMap((on, index) => (on ? [index] : [])));

  // Focus starts in the Range box, the question this is here to ask, and goes
  // back to wherever it was — the upload zone, usually — once it closes. The
  // box opens holding the 1 of "1 to count", selected so a number typed
  // straight away replaces it instead of running on from it.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    fromRef.current?.focus();
    fromRef.current?.select();
    return () => before?.focus?.();
  }, []);

  // Esc cancels. Caught on the way down and stopped there, so it closes this
  // and nothing else — not the tool armed on the map, not the map's pick.
  // Bound as the dialog goes into the page, not an effect later: an Esc
  // pressed the moment it appears would otherwise go unheard.
  useLayoutEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onCancel]);

  // Tab goes round the dialog rather than out of it into the app behind.
  const keepFocusInside = (event: ReactKeyboardEvent) => {
    if (event.key !== "Tab") return;
    const stops = dialogRef.current?.querySelectorAll<HTMLElement>(
      "button:not(:disabled), input:not(:disabled)",
    );
    if (!stops || stops.length === 0) return;
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return createPortal(
    // Deliberately not closed by a click outside it: the ticks are work, and a
    // stray click should not throw them away. The mousedown is swallowed so
    // focus stays in the dialog, where Tab and Esc are listened for.
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) event.preventDefault();
      }}
    >
      <div
        ref={dialogRef}
        className="modal location-select"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={keepFocusInside}
      >
        <div className="location-select-head">
          <div className="location-select-headings">
            <h2 id={titleId} className="modal-title">
              Select locations to be loaded in the map:
            </h2>
            <p className="location-select-sub">
              {count} location{count === 1 ? "" : "s"} in {fileName}
            </p>
          </div>
          <button
            type="button"
            className="icon-btn location-select-close"
            aria-label="Close"
            title="Close without loading"
            onClick={onCancel}
          >
            <IconX size={15} />
          </button>
        </div>

        <div className="location-select-range">
          <span aria-hidden="true">Range:</span>
          <input
            ref={fromRef}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            aria-label="Range from"
            aria-invalid={invalid("from")}
            aria-describedby={hintId}
            placeholder={NO_RANGE}
            value={from}
            onKeyDown={refuseKey}
            onChange={(event) => typeInto("from", event.target.value)}
          />
          <span aria-hidden="true">to</span>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            aria-label="Range to"
            aria-invalid={invalid("to")}
            aria-describedby={hintId}
            placeholder={NO_RANGE}
            value={to}
            onKeyDown={refuseKey}
            onChange={(event) => typeInto("to", event.target.value)}
          />
        </div>
        <p
          id={hintId}
          className={`hint location-select-hint ${range.kind === "invalid" ? "hint-warn" : ""}`}
          aria-live="polite"
        >
          {range.kind === "invalid"
            ? range.message
            : `Type a range to select locations by number, 1 to ${count}.`}
        </p>

        <div className="location-select-all">
          <label>
            <input
              type="checkbox"
              className="layer-check"
              checked={selected === count}
              // The partly-ticked state is a DOM property with no attribute or
              // prop behind it, so it is written onto the element each render.
              ref={(element) => {
                if (element) element.indeterminate = selected > 0 && selected < count;
              }}
              onChange={toggleAll}
            />
            Select All
          </label>
          <span className="location-select-count" aria-live="polite">
            {selected} of {count} selected
          </span>
        </div>

        <ul className="location-select-list">
          {options.map((option, index) => (
            <li key={index}>
              <label className="location-select-row">
                <input
                  type="checkbox"
                  className="layer-check"
                  checked={picked[index]}
                  aria-label={`Location ${index + 1}: ${option.label}`}
                  onChange={() => toggle(index)}
                />
                <span className="location-select-num" aria-hidden="true">
                  {index + 1}
                </span>
                <span className="location-select-text">
                  <span className="location-select-label">{option.label}</span>
                  {option.detail && (
                    <span className="location-select-detail">{option.detail}</span>
                  )}
                </span>
              </label>
            </li>
          ))}
        </ul>

        <div className="location-select-foot">
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary location-select-load"
            disabled={selected === 0}
            onClick={load}
          >
            Load ({selected})
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
