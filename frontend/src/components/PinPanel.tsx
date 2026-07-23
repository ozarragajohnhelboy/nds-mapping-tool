import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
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
  selectedIds: Set<string>;
  onToggleSelect: (id: string) => void;
  onToggleSelectAll: (checked: boolean) => void;
  onClose: () => void;
  onClearAll: () => void;
  onPatchPin: (id: string, patch: Partial<Pin>) => void;
  onTypeChange: (id: string, type: PinType) => void;
  onDeletePin: (id: string) => void;
  onMovePin: (fromIndex: number, toIndex: number) => void;
  onCommitNumbers: () => void;
  onPinHover: (id: string | null) => void;
  onPinFocus: (id: string) => void;
  onHighlightDone: () => void;
}

/** Live pointer-drag bookkeeping, captured once at the start of a drag. */
interface DragInfo {
  id: string;
  from: number;
  startY: number;
  /** Height (incl. inter-card gap) the dragged card frees when it leaves. */
  span: number;
  /** Vertical midpoint of each card, in viewport coords, at drag start. */
  mids: number[];
  moved: boolean;
}

/** Matches the .pin-card margin-bottom in styles.css. */
const CARD_GAP = 10;
/** Pointer travel before a press becomes a drag (so clicks still focus). */
const DRAG_THRESHOLD = 4;

/** Where the dragged card would land: number of other cards whose midpoint is
 *  above the pointer. */
function targetIndex(info: DragInfo, clientY: number): number {
  let count = 0;
  for (let i = 0; i < info.mids.length; i++) {
    if (i !== info.from && info.mids[i] < clientY) count++;
  }
  return count;
}

export function PinPanel({
  open,
  pins,
  region,
  config,
  highlightId,
  draggingId,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  onClose,
  onClearAll,
  onPatchPin,
  onTypeChange,
  onDeletePin,
  onMovePin,
  onCommitNumbers,
  onPinHover,
  onPinFocus,
  onHighlightDone,
}: Props) {
  const listRef = useRef<HTMLDivElement>(null);
  const names = buildNames(pins);

  const selectedCount = pins.reduce((n, p) => (selectedIds.has(p.id) ? n + 1 : n), 0);
  const allSelected = pins.length > 0 && selectedCount === pins.length;
  // Show the "some but not all" tick state on the Select-all checkbox.
  const selectAllRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = selectedCount > 0 && !allSelected;
    }
  }, [selectedCount, allSelected]);

  // Pointer-drag reordering: the card follows the pointer while the others slide
  // aside to open the gap it will drop into. dragId drives styling; dragY (the
  // live pointer Y) drives the follow transform. dragRef holds the static setup.
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragY, setDragY] = useState(0);
  const [settling, setSettling] = useState(false);
  const dragRef = useRef<DragInfo | null>(null);
  // A completed drag ends in a click event we must swallow (so the drop doesn't
  // also focus the pin on the map).
  const suppressClickRef = useRef(false);
  // Live copies for the stable window listeners below (which never re-bind).
  const pinsRef = useRef(pins);
  pinsRef.current = pins;
  const onMovePinRef = useRef(onMovePin);
  onMovePinRef.current = onMovePin;

  // Stable identities (empty deps) so add/removeEventListener always pair up —
  // every value they touch is a ref or a stable state setter.
  const handleMove = useCallback((event: PointerEvent) => {
    const info = dragRef.current;
    if (!info) return;
    if (!info.moved) {
      if (Math.abs(event.clientY - info.startY) < DRAG_THRESHOLD) return;
      info.moved = true;
      suppressClickRef.current = true;
      setDragId(info.id);
    }
    event.preventDefault(); // stop text selection while dragging
    setDragY(event.clientY);
  }, []);

  const handleUp = useCallback(
    (event: PointerEvent) => {
      const info = dragRef.current;
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      dragRef.current = null;
      if (info?.moved) {
        const to = targetIndex(info, event.clientY);
        if (to !== info.from) onMovePinRef.current(info.from, to);
        // Snap the cards into their final places without animating the reorder,
        // then re-enable transitions for future hovers/drags.
        setSettling(true);
        requestAnimationFrame(() =>
          requestAnimationFrame(() => setSettling(false)),
        );
        window.setTimeout(() => (suppressClickRef.current = false), 0);
      }
      setDragId(null);
    },
    [handleMove],
  );

  const beginDrag = (id: string, event: ReactPointerEvent) => {
    if (event.button !== 0) return; // left button only
    const target = event.target as HTMLElement;
    // Form controls keep their normal behavior — never start a drag from them.
    if (target.closest("input, select, textarea, button, label, a, option")) return;
    const list = listRef.current;
    if (!list) return;
    const from = pinsRef.current.findIndex((p) => p.id === id);
    const cards = Array.from(list.querySelectorAll<HTMLElement>("[data-pin-id]"));
    if (from < 0 || cards.length !== pinsRef.current.length) return;
    const rects = cards.map((card) => card.getBoundingClientRect());
    dragRef.current = {
      id,
      from,
      startY: event.clientY,
      span: rects[from].height + CARD_GAP,
      mids: rects.map((r) => r.top + r.height / 2),
      moved: false,
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
  };

  // Transform a card gets during a drag: the dragged one tracks the pointer; the
  // others slide by one card-span to open the gap it will drop into.
  const dragStyleFor = (index: number, id: string): CSSProperties => {
    const info = dragRef.current;
    if (!info || dragId === null) return {};
    if (id === dragId) {
      return {
        transform: `translateY(${dragY - info.startY}px)`,
        transition: "none",
        position: "relative",
        zIndex: 30,
        cursor: "grabbing",
      };
    }
    let shift = 0;
    if (index > info.from && dragY > info.mids[index]) shift = -info.span;
    else if (index < info.from && dragY < info.mids[index]) shift = info.span;
    return { transform: `translateY(${shift}px)`, position: "relative" };
  };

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

  // Detach any straggling window listeners if the panel unmounts mid-drag.
  useEffect(() => {
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
    };
  }, [handleMove, handleUp]);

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
            {pins.length} pin{pins.length !== 1 ? "s" : ""} · drag to reorder · click to focus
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
      <div className="pin-panel-selectbar">
        <label className="select-all-toggle">
          <input
            ref={selectAllRef}
            type="checkbox"
            checked={allSelected}
            disabled={pins.length === 0}
            onChange={(event) => onToggleSelectAll(event.target.checked)}
          />
          <span>Select all</span>
        </label>
        <span className="selected-count" aria-live="polite">
          {selectedCount} selected
        </span>
      </div>
      <div className={`pin-panel-list ${settling ? "no-anim" : ""}`} ref={listRef}>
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
            reordering={dragId === pin.id}
            selected={selectedIds.has(pin.id)}
            onToggleSelect={() => onToggleSelect(pin.id)}
            dragStyle={dragStyleFor(index, pin.id)}
            onPatch={(patch) => onPatchPin(pin.id, patch)}
            onTypeChange={(type) => onTypeChange(pin.id, type)}
            onDelete={() => onDeletePin(pin.id)}
            onCommitName={onCommitNumbers}
            onDragPointerDown={(event) => beginDrag(pin.id, event)}
            onHover={(hovered) => onPinHover(hovered ? pin.id : null)}
            onFocusMap={() => {
              if (suppressClickRef.current) return;
              onPinFocus(pin.id);
            }}
          />
        ))}
      </div>
    </aside>
  );
}
