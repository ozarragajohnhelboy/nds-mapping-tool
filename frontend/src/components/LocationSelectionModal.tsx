import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import {
  checkRange,
  rangeSelection,
  type LocationOption,
  type RangeBox,
} from "../locationSelection";
import { IconX } from "./icons";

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
 * Portalled to document.body, as every viewport overlay here is: the map shell
 * keeps a transform for good, and a fixed box inside it measures from the
 * shell rather than the window.
 */
export function LocationSelectionModal({ fileName, options, onLoad, onCancel }: Props) {
  const count = options.length;
  const [picked, setPicked] = useState<boolean[]>(() => options.map(() => true));
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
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

  const toggle = (index: number) =>
    setPicked((prev) => prev.map((on, i) => (i === index ? !on : on)));

  // Ticks every location unless every one is ticked already — so from the
  // partly-ticked state it selects all, the way a tri-state box reads.
  const toggleAll = () => setPicked(options.map(() => selected < count));

  const load = () => onLoad(picked.flatMap((on, index) => (on ? [index] : [])));

  // Focus starts in the Range box, the question this is here to ask, and goes
  // back to wherever it was — the upload zone, usually — once it closes.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    fromRef.current?.focus();
    return () => before?.focus?.();
  }, []);

  // Esc cancels. Caught on the way down and stopped there, so it closes this
  // and nothing else — not the tool armed on the map, not the map's pick.
  useEffect(() => {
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
            placeholder="1"
            value={from}
            onChange={(event) => typeRange(event.target.value, to)}
          />
          <span aria-hidden="true">to</span>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            aria-label="Range to"
            aria-invalid={invalid("to")}
            aria-describedby={hintId}
            placeholder={String(count)}
            value={to}
            onChange={(event) => typeRange(from, event.target.value)}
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
