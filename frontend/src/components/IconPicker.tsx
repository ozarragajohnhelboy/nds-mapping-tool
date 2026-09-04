import { useEffect, useMemo, useRef, useState, type JSX } from "react";
import { iconShapeUrl, iconTintHex, type IconShape, type OtherPreset } from "../types";
import { IconX } from "./icons";

/**
 * One of Google Earth's icons, drawn at whatever colour it is wearing.
 *
 * The artwork is the element's background and the colour is a `multiply` layer
 * over the top, masked by that same artwork so only the icon's own pixels are
 * touched. That is exactly what Google Earth does with an IconStyle colour — a
 * multiply, not a paint — which is why white leaves an icon as its designer
 * drew it and why a red car comes out darker rather than becoming a red shape.
 *
 * Shared by the picker and the location list, so a placed icon reads the same
 * everywhere it is shown. The map cannot use it: a marker needs a URL, so it
 * builds the same multiply on a canvas instead (see MapCanvas).
 */
export function IconArt({
  path,
  tint,
  size,
}: {
  path: string;
  tint: string;
  size: number;
}): JSX.Element {
  const art = `url(${iconShapeUrl(path)})`;
  return (
    <span
      className="icon-art"
      aria-hidden="true"
      style={
        {
          "--icon-art": art,
          "--icon-tint": tint,
          width: size,
          height: size,
        } as React.CSSProperties
      }
    />
  );
}

interface IconPickerProps {
  open: boolean;
  /** The whole catalogue, in the order GET /api/config served it. */
  shapes: IconShape[];
  /** The palette an icon can be tinted with — the app's one palette. */
  presets: OtherPreset[];
  /** What is armed right now, so reopening the picker starts where it left off. */
  shape: string;
  color: string;
  /** Picked an icon and a colour and asked for it. Arms placement and closes. */
  onPick: (shape: string, color: string) => void;
  onClose: () => void;
}

/**
 * Google Earth Pro's Icon dialog, as this app's version of it.
 *
 * Two choices and a preview: which of Google Earth's stock icons, and what
 * colour Earth should multiply into it. Both are needed before an icon means
 * anything — the colour is not decoration on the side, it is half the picture —
 * so they are made in one place rather than the colour being hidden behind a
 * flyout the way the path tool's is.
 *
 * The grid shows each icon's own artwork, untinted, exactly as Earth's picker
 * does: tinting the grid would make fifty variations of one picture out of
 * fifty different pictures. What the two choices come to is shown once, big, in
 * the preview beside the button that arms them.
 *
 * The tint is a `multiply` blend masked by the icon itself, which is what
 * Google Earth does to an IconStyle colour and is why white leaves artwork
 * alone. Done in CSS rather than on a canvas because nothing here has to become
 * an image — the map does need one, and pays for it there.
 */
export function IconPicker({
  open,
  shapes,
  presets,
  shape,
  color,
  onPick,
  onClose,
}: IconPickerProps): JSX.Element | null {
  const [pickedShape, setPickedShape] = useState(shape);
  const [pickedColor, setPickedColor] = useState(color);
  const dialogRef = useRef<HTMLDivElement>(null);

  // Opening starts from whatever is armed, so a picker reopened to change only
  // the colour does not quietly reset the icon as well.
  useEffect(() => {
    if (!open) return;
    setPickedShape(shape);
    setPickedColor(color);
  }, [open, shape, color]);

  // Focus lands on the icon already chosen, so the arrow keys start from the
  // choice being reconsidered rather than from the top of the catalogue.
  useEffect(() => {
    if (!open) return;
    const grid = dialogRef.current;
    const current = grid?.querySelector<HTMLButtonElement>(".icon-choice.is-picked");
    (current ?? grid?.querySelector<HTMLButtonElement>(".icon-choice"))?.focus();
  }, [open]);

  // Esc closes the dialog and nothing else. Stopped here rather than left to
  // bubble: the app's own Esc handler disarms map tools, and closing a dialog
  // must not also cancel whatever was armed behind it.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  // The catalogue as the picker lays it out: one block per heading, in the
  // order the entries arrived, so the backend's list is the running order and
  // this component never has an opinion about what comes first.
  const groups = useMemo(() => {
    const byGroup = new Map<string, IconShape[]>();
    for (const entry of shapes) {
      const bucket = byGroup.get(entry.group);
      if (bucket) bucket.push(entry);
      else byGroup.set(entry.group, [entry]);
    }
    return [...byGroup];
  }, [shapes]);

  if (!open) return null;

  const chosen = shapes.find((entry) => entry.key === pickedShape) ?? shapes[0];
  const tint = iconTintHex(pickedColor, presets);
  const colorLabel =
    presets.find((preset) => preset.key === pickedColor)?.label ?? pickedColor;

  return (
    <div className="icon-picker-backdrop" onPointerDown={onClose}>
      <div
        className="icon-picker"
        role="dialog"
        aria-modal="true"
        aria-label="Choose an icon"
        ref={dialogRef}
        // The backdrop closes on a click; the dialog itself must not, or every
        // pick made inside it would be its last.
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header className="icon-picker-head">
          <div>
            <strong>Choose an icon</strong>
            <small>The exported file opens wearing the icon and colour you pick</small>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close"
            title="Close"
            onClick={onClose}
          >
            <IconX size={16} />
          </button>
        </header>

        <div className="icon-picker-grid">
          {groups.map(([group, entries]) => (
            <section key={group}>
              <h3 className="icon-picker-group">{group}</h3>
              <div className="icon-choices">
                {entries.map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    role="radio"
                    aria-checked={entry.key === pickedShape}
                    aria-label={entry.label}
                    title={entry.label}
                    className={`icon-choice ${entry.key === pickedShape ? "is-picked" : ""}`}
                    onClick={() => setPickedShape(entry.key)}
                    // Double-click is the shortcut past the button below, the
                    // way it is in any picker: choose it and go.
                    onDoubleClick={() => onPick(entry.key, pickedColor)}
                  >
                    <img src={iconShapeUrl(entry.path)} alt="" loading="lazy" />
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>

        <div className="icon-picker-foot">
          <div className="icon-picker-colors" role="radiogroup" aria-label="Icon color">
            {presets.map((preset) => (
              <button
                key={preset.key}
                type="button"
                role="radio"
                aria-checked={preset.key === pickedColor}
                aria-label={preset.label}
                title={preset.label}
                className={`swatch ${preset.key === pickedColor ? "selected" : ""}`}
                style={{ background: preset.hex }}
                onClick={() => setPickedColor(preset.key)}
              />
            ))}
          </div>

          <div className="icon-picker-preview">
            <IconArt path={chosen?.path ?? ""} tint={tint} size={40} />
            <span className="icon-picker-name">
              {chosen?.label ?? ""}
              <small>{colorLabel}</small>
            </span>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            disabled={!chosen}
            onClick={() => chosen && onPick(chosen.key, pickedColor)}
          >
            Place on map
          </button>
        </div>
      </div>
    </div>
  );
}
