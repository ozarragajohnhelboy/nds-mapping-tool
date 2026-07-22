import { useEffect, useRef } from "react";
import type { AppConfig, Pin, PinType, RegionInfo } from "../types";
import { buildNames } from "../naming";
import { PinCard } from "./PinCard";
import { IconTrash, IconX } from "./icons";

interface Props {
  open: boolean;
  pins: Pin[];
  region: RegionInfo | null;
  config: AppConfig;
  highlightId: string | null;
  draggingId: string | null;
  onClose: () => void;
  onClearAll: () => void;
  onPatchPin: (id: string, patch: Partial<Pin>) => void;
  onTypeChange: (id: string, type: PinType) => void;
  onDeletePin: (id: string) => void;
  onPinHover: (id: string | null) => void;
  onPinFocus: (id: string) => void;
  onHighlightDone: () => void;
}

export function PinPanel({
  open,
  pins,
  region,
  config,
  highlightId,
  draggingId,
  onClose,
  onClearAll,
  onPatchPin,
  onTypeChange,
  onDeletePin,
  onPinHover,
  onPinFocus,
  onHighlightDone,
}: Props) {
  const listRef = useRef<HTMLDivElement>(null);
  const names = buildNames(pins);

  // Scroll the clicked marker's card into view, flash it, then clear.
  useEffect(() => {
    if (!open || !highlightId) return;
    const card = listRef.current?.querySelector(`[data-pin-id="${highlightId}"]`);
    card?.scrollIntoView({ behavior: "smooth", block: "center" });
    const timer = window.setTimeout(onHighlightDone, 1600);
    return () => window.clearTimeout(timer);
  }, [open, highlightId, onHighlightDone]);

  useEffect(() => {
    if (!open || !draggingId) return;
    listRef.current
      ?.querySelector(`[data-pin-id="${draggingId}"]`)
      ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [open, draggingId]);

  return (
    <aside
      className={`pin-panel ${open ? "is-open" : ""}`}
      aria-label="Pin list"
      aria-hidden={!open}
      inert={!open}
    >
      <div className="pin-panel-head">
        <div>
          <div className="pin-panel-title">Location details</div>
          <div className="pin-panel-sub">
            {pins.length} pin{pins.length !== 1 ? "s" : ""} · hover to highlight · click to focus
          </div>
        </div>
        <div className="pin-panel-actions">
          <button className="btn btn-outline-danger btn-sm" onClick={onClearAll}>
            <IconTrash size={13} /> Clear pins
          </button>
          <button className="icon-btn" onClick={onClose} aria-label="Close pin list">
            <IconX size={15} />
          </button>
        </div>
      </div>
      <div className="pin-panel-list" ref={listRef}>
        {pins.map((pin, index) => (
          <PinCard
            key={pin.id}
            pin={pin}
            name={names[index]}
            region={region}
            presets={config.otherPinPresets}
            defaultOtherKey={config.defaultOtherKey}
            highlighted={highlightId === pin.id}
            dragging={draggingId === pin.id}
            onPatch={(patch) => onPatchPin(pin.id, patch)}
            onTypeChange={(type) => onTypeChange(pin.id, type)}
            onDelete={() => onDeletePin(pin.id)}
            onHover={(hovered) => onPinHover(hovered ? pin.id : null)}
            onFocusMap={() => onPinFocus(pin.id)}
          />
        ))}
      </div>
    </aside>
  );
}
