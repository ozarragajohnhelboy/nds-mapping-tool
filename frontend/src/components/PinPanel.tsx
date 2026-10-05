import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type {
  CSSProperties,
  PointerEvent as ReactPointerEvent,
  RefObject,
} from "react";
import type {
  AppConfig,
  IconShape,
  MapCamera,
  MapIcon,
  MapRoute,
  OtherPreset,
  Pin,
  PinType,
  RouteEnd,
  RouteEndRole,
} from "../types";
import {
  iconTintHex,
  pinAccentHex,
  ROUTE_DOT_COLORS,
  ROUTE_LINE_COLOR,
  routeDotId,
  TYPE_LABELS,
} from "../types";
import { buildAppNames, buildNames } from "../naming";
import { panelEntries, type PanelEntry } from "../panelOrder";
import { activatesPin, useActivationPulse } from "../pinFocus";
import { BulkPinActions } from "./BulkPinActions";
import { IconArt } from "./IconPicker";
import { PinCard } from "./PinCard";
import { PinDetails } from "./PinDetails";
import { PricingDistanceRow } from "./PricingDistanceRow";
import {
  IconCamera,
  IconChevronRight,
  IconGrip,
  IconPath,
  IconPin,
  IconPlus,
  IconSticker,
  IconTrash,
  IconX,
} from "./icons";

interface Props {
  open: boolean;
  pins: Pin[];
  /** Cameras placed on the map. Not pins and never in the pin list — they are
   *  listed below it, for the one thing about them that is worth editing from a
   *  panel rather than the map: the label they export under. */
  cameras: MapCamera[];
  /** Google Earth icons placed on the map. Listed beside the cameras and on the
   *  same terms: not pins, never in the pin list, and here for the one thing
   *  about them worth editing from a panel — the label they export under. */
  icons: MapIcon[];
  /** The icon catalogue, for drawing each placed icon's own artwork on its card. */
  iconShapes: IconShape[];
  /** Uploaded routes, listed among the pins as the cards they are. A route's
   *  card carries every ATR pin standing on it — the only part of a route that
   *  reaches the export — so those pins have no card of their own: they are
   *  read, renamed and deleted inside the route that placed them. */
  routes: MapRoute[];
  config: AppConfig;
  highlightId: string | null;
  draggingId: string | null;
  selectedIds: Set<string>;
  /** The active pin — the one being configured, see pinFocus — or null. Its
   *  card is lit up; the ticks in `selectedIds` are another matter entirely. */
  activePinId: string | null;
  /** Pins whose pricing-map mileage is still being measured, so their cards can
   *  say so instead of sitting unchanged while the routing service answers. */
  measuringIds: Set<string>;
  /** Take the pricing-map mileage off one pin's card. */
  onClearMeasure: (id: string) => void;
  onToggleSelect: (id: string) => void;
  onToggleSelectAll: (checked: boolean) => void;
  /** Set every ticked pin to one study — see BulkPinActions. */
  onBulkApply: (type: PinType, otherColorKey: string, otherLabel: string) => void;
  /** Delete every ticked pin, and only those. */
  onDeleteSelected: () => void;
  onClose: () => void;
  onClearAll: () => void;
  onPatchPin: (id: string, patch: Partial<Pin>) => void;
  onTypeChange: (id: string, type: PinType) => void;
  onDeletePin: (id: string) => void;
  onDeleteRoute: (routeId: string) => void;
  /** Stand another ATR pin on a route, re-spacing the ones already on it. */
  onAddRoutePin: (routeId: string) => void;
  /** Focus one end of a route on the map, by the marker id its dot carries. */
  onRouteDotFocus: (dotId: string) => void;
  onRenameCamera: (id: string, name: string) => void;
  onDeleteCamera: (id: string) => void;
  onCameraFocus: (id: string) => void;
  onRenameIcon: (id: string, name: string) => void;
  onDeleteIcon: (id: string) => void;
  onIconFocus: (id: string) => void;
  /** A card dropped in a new slot, in list positions: a route card carries
   *  every pin standing on it, so this moves cards rather than pins. */
  onMoveEntry: (fromIndex: number, toIndex: number) => void;
  /** One of a route's own rows dropped in another of that route's slots — the
   *  counters trade numbers without either of them leaving the route. */
  onMoveRoutePin: (routeId: string, fromIndex: number, toIndex: number) => void;
  /** An export-name edit settled: adopt its typed number, moving the pin there. */
  onCommitNumbers: (id: string) => void;
  onPinHover: (id: string | null) => void;
  onPinFocus: (id: string) => void;
  /** A click or focus in a pin's card (or a route's row for it) made that pin
   *  the active one. */
  onPinActivate: (id: string) => void;
  onHighlightDone: () => void;
}

/** Live pointer-drag bookkeeping, captured once at the start of a drag. */
interface DragInfo {
  /** The dragged card's entry key — see panelOrder. */
  id: string;
  from: number;
  startY: number;
  /** Vertical midpoint of each card, in viewport coords, at drag start. */
  mids: number[];
  /** Top edge and height of each card, in viewport coords, at drag start. */
  tops: number[];
  heights: number[];
  /** List scroll/geometry at drag start, to place the preview and track scroll. */
  listScroll: number;
  listLeft: number;
  listWidth: number;
  moved: boolean;
}

/** The floating preview finishing its flight into the dropped card's slot. */
interface DropChip {
  id: string;
  left: number;
  width: number;
  y: number;
  target: number;
  ms: number;
}

/** One ATR pin on a route, with everything its row needs to draw and edit it. */
interface RouteStopView {
  pin: Pin;
  name: string;
  appName: string;
  /** Dragged by hand on the map, and so no longer held in the route's slot. */
  moved: boolean;
  selected: boolean;
  /** The active pin — see pinFocus. */
  active: boolean;
  highlighted: boolean;
  dragging: boolean;
  /** A pricing-map mileage for this pin is still being measured. */
  measuring: boolean;
}

/** Matches the .pin-card margin-bottom in styles.css. */
const CARD_GAP = 10;
/** Matches the .route-mid row gap in styles.css. */
const ROW_GAP = 6;
/** Pointer travel before a press becomes a drag (so clicks still focus). */
const DRAG_THRESHOLD = 4;
/** Offset from a slot's top to the middle of its card header — the chip is
 *  centred on its own `top`, so this is where the drop flight aims. */
const CHIP_CENTRE = 30;
/** Distance from a list edge at which dragging starts auto-scrolling, and the
 *  fastest it may scroll (px per frame) once the pointer is hard against it. */
const EDGE_ZONE = 64;
const MAX_SCROLL_SPEED = 16;
// Drop timing follows Atlassian's react-beautiful-dnd, which tuned these by
// hand: a weighted "drop" curve whose duration scales with distance travelled,
// so a nudge settles fast and a long move keeps its sense of mass.
const DROP_EASE = "cubic-bezier(0.2, 1, 0.1, 1)";
const DROP_MIN_MS = 330;
const DROP_MAX_MS = 550;
/** The curve neighbours use to slide out of the way, also from react-beautiful-dnd. */
const SHIFT_TRANSITION = "transform 200ms cubic-bezier(0.2, 0, 0, 1)";
/** Length of the .is-renumbered pulse in styles.css. */
const RENUMBER_PULSE_MS = 620;

/** Every card that takes part in the drag — a route's card and a lone pin's,
 *  but not the cameras below them, which are in no order worth dragging. */
const CARD_SELECTOR = "[data-route-id],[data-pin-id]";

/** The entry key a rendered card stands for, read back off the DOM. */
function cardKey(el: HTMLElement): string {
  return el.dataset.routeId ? `route:${el.dataset.routeId}` : `pin:${el.dataset.pinId}`;
}

/** Distance-scaled drop duration, clamped to the reference min/max. */
function dropDuration(distance: number): number {
  return Math.min(DROP_MAX_MS, DROP_MIN_MS + Math.abs(distance) * 0.4);
}

/** Where the dragged card would land: number of other cards whose midpoint is
 *  above the pointer. */
function targetIndex(info: { from: number; mids: number[] }, y: number): number {
  let count = 0;
  for (let i = 0; i < info.mids.length; i++) {
    if (i !== info.from && info.mids[i] < y) count++;
  }
  return count;
}

/**
 * Top edge every card would occupy — in drag-start viewport coords — if the drag
 * landed at index `to`. Laid out from real per-card heights rather than one
 * shared span, because a route's card, a TMC card and an ATR card are different
 * heights and an averaged span makes the gap drift out of true on a mixed list.
 *
 * Serves the ATR rows inside a route card too, which are laid out the same way
 * and differ in height for the same reason (an opened row is a form).
 */
function layoutFor(
  info: { from: number; tops: number[]; heights: number[] },
  to: number,
  gap: number,
): number[] {
  const n = info.tops.length;
  const others: number[] = [];
  for (let i = 0; i < n; i++) if (i !== info.from) others.push(i);
  const order = [...others.slice(0, to), info.from, ...others.slice(to)];
  const next = new Array<number>(n);
  let y = info.tops[0];
  for (const idx of order) {
    next[idx] = y;
    y += info.heights[idx] + gap;
  }
  return next;
}

/** Auto-scroll speed for a pointer `depth` px into the list's edge zone. */
function edgeSpeed(depth: number): number {
  return Math.min(MAX_SCROLL_SPEED, Math.max(1, (depth / EDGE_ZONE) * MAX_SCROLL_SPEED));
}

/**
 * One end of a route: the dot as it is drawn on the map, then where it is.
 *
 * Bare — no card, no border, nothing but the dot and the words beside it. That
 * is the whole point of the shape: an end is a reference, a place an uploaded
 * address landed, and it has to read as something lighter than the boxed ATR
 * row sitting between the two of them, which is the only part of a route that
 * ends up in the file.
 */
function RouteEndRow({
  role,
  end,
  onFocus,
}: {
  role: RouteEndRole;
  end: RouteEnd;
  onFocus: () => void;
}) {
  return (
    <button type="button" className={`route-end route-end-${role}`} onClick={onFocus}>
      {/* The colour comes from the same constant the map draws with, so the dot
          in the list is provably the dot on the map. */}
      <span
        className="route-end-dot"
        style={{ background: ROUTE_DOT_COLORS[role] }}
        aria-hidden="true"
      />
      <span className="route-end-body">
        <span className="route-end-role">{role === "beginning" ? "Beginning" : "Ending"}</span>
        <strong>{end.label}</strong>
        <small>
          {end.at.lat.toFixed(6)}, {end.at.lon.toFixed(6)}
        </small>
      </span>
    </button>
  );
}

/** Live bookkeeping for a row drag, captured once as the grip is pressed. */
interface RowDragInfo {
  from: number;
  startY: number;
  mids: number[];
  tops: number[];
  heights: number[];
  /** The panel's scroll position when the rows were measured, and how far it has
   *  moved since — the list can still be wheeled while a row is held. */
  listScroll: number;
  shift: number;
  moved: boolean;
}

/**
 * Drag-to-reorder for the ATR rows inside one route card.
 *
 * Deliberately smaller than the card drag above. A row is a compact tile, so it
 * is the thing under the pointer: no preview chip standing in for it, and no
 * landing slot, because there is nowhere for it to land except this card. It is
 * started from the row's grip alone — pressing anywhere else on a row still
 * drags the route card it belongs to, which is the gesture that was there first.
 *
 * No auto-scroll either: a row can only be dropped between its own siblings, and
 * a card taller than the panel is a card with more counters on one route than
 * anyone has yet had.
 */
function useRowDrag(
  midRef: RefObject<HTMLDivElement | null>,
  scrollRef: RefObject<HTMLDivElement | null>,
  /** Raised for the drop's trailing click, which must not also focus the pin on
   *  the map. The panel's own, so one drag can only ever swallow one click. */
  suppressClickRef: RefObject<boolean>,
  /** The rows as they now stand, so a finished drop can find the row it moved. */
  order: string,
  onMove: (from: number, to: number) => void,
) {
  const infoRef = useRef<RowDragInfo | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragY, setDragY] = useState(0);
  const landingRef = useRef<{ id: string; offset: number } | null>(null);
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;

  /** Rows were measured in viewport coords; the panel may have scrolled since. */
  const trackScroll = useCallback(
    (info: RowDragInfo) => {
      info.shift = (scrollRef.current?.scrollTop ?? 0) - info.listScroll;
      return info.shift;
    },
    [scrollRef],
  );

  // Stable identities (empty deps) so add/removeEventListener always pair up.
  const handleMove = useCallback(
    (event: PointerEvent) => {
      const info = infoRef.current;
      if (!info) return;
      if (!info.moved) {
        if (Math.abs(event.clientY - info.startY) < DRAG_THRESHOLD) return;
        info.moved = true;
        suppressClickRef.current = true;
        setDragFrom(info.from);
      }
      event.preventDefault(); // stop text selection while dragging
      trackScroll(info);
      setDragY(event.clientY);
    },
    [suppressClickRef, trackScroll],
  );

  const handleUp = useCallback(
    (event: PointerEvent) => {
      const info = infoRef.current;
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      infoRef.current = null;
      setDragFrom(null);
      if (!info?.moved) return;
      window.setTimeout(() => (suppressClickRef.current = false), 0);
      const shift = trackScroll(info);
      const to = targetIndex(info, event.clientY + shift);
      if (to === info.from) return;
      // How far the row still is from the slot it was dropped over: the pointer
      // rarely stops exactly on it, and the row is re-rendered *in* it.
      const slot = layoutFor(info, to, ROW_GAP)[info.from] - info.tops[info.from];
      const id = midRef.current
        ?.querySelectorAll<HTMLElement>("[data-stop-id]")
        [info.from]?.dataset.stopId;
      if (id) landingRef.current = { id, offset: event.clientY - info.startY + shift - slot };
      onMoveRef.current(info.from, to);
    },
    [handleMove, midRef, suppressClickRef, trackScroll],
  );

  // The dropped row finishes its move: it is put back under the pointer with no
  // transition and then released, so it slides the last few pixels into its new
  // slot rather than appearing there. The same trick, and the same curve, as the
  // card list's FLIP.
  useLayoutEffect(() => {
    const landing = landingRef.current;
    if (!landing) return;
    landingRef.current = null;
    const el = midRef.current?.querySelector<HTMLElement>(`[data-stop-id="${landing.id}"]`);
    if (!el || Math.abs(landing.offset) < 0.5) return;
    const ms = dropDuration(landing.offset);
    el.style.transition = "none";
    el.style.transform = `translateY(${landing.offset}px)`;
    el.getBoundingClientRect(); // force reflow before releasing it
    el.style.transition = `transform ${ms}ms ${DROP_EASE}`;
    el.style.transform = "";
    window.setTimeout(() => {
      el.style.transition = "";
    }, ms);
  }, [order, midRef]);

  useEffect(
    () => () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
    },
    [handleMove, handleUp],
  );

  const begin = (from: number, event: ReactPointerEvent) => {
    if (event.button !== 0) return; // left button only
    event.stopPropagation(); // never also start the route card's own drag
    const mid = midRef.current;
    if (!mid) return;
    const rows = Array.from(mid.querySelectorAll<HTMLElement>("[data-stop-id]"));
    if (rows.length < 2 || from >= rows.length) return;
    const rects = rows.map((row) => row.getBoundingClientRect());
    infoRef.current = {
      from,
      startY: event.clientY,
      mids: rects.map((r) => r.top + r.height / 2),
      tops: rects.map((r) => r.top),
      heights: rects.map((r) => r.height),
      listScroll: scrollRef.current?.scrollTop ?? 0,
      shift: 0,
      moved: false,
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
  };

  const info = dragFrom !== null ? infoRef.current : null;
  const layout = info ? layoutFor(info, targetIndex(info, dragY + info.shift), ROW_GAP) : null;

  /** The dragged row follows the pointer; the rest slide to open its gap. */
  const styleFor = (index: number): CSSProperties => {
    if (!info || !layout) return {};
    if (index === info.from) {
      return {
        // Plus the scroll: the row has already moved with the list's content,
        // and this is what keeps it under the pointer that is holding it.
        transform: `translateY(${dragY - info.startY + info.shift}px)`,
        position: "relative",
        zIndex: 2,
      };
    }
    return {
      transform: `translateY(${layout[index] - info.tops[index]}px)`,
      transition: SHIFT_TRANSITION,
      position: "relative",
    };
  };

  return { dragging: dragFrom !== null, dragFrom, begin, styleFor };
}

/**
 * One ATR pin standing on a route, as a row inside that route's card.
 *
 * This is the pin's card — it has no other. A counter placed by a route is read
 * where the route is read: the same header a pin card carries (tick it, focus
 * it, open it, delete it) over the same fields, so renaming the third counter on
 * a route is done in the card that says it is the third counter on that route.
 */
function RouteStopRow({
  stop,
  presets,
  defaultOtherKey,
  reorderable,
  reordering,
  dragStyle,
  routeName,
  onGripPointerDown,
  onToggleSelect,
  onPatch,
  onTypeChange,
  onDelete,
  onCommitName,
  onFocus,
  onActivate,
  onHover,
  onClearMeasure,
}: {
  stop: RouteStopView;
  presets: OtherPreset[];
  defaultOtherKey: string;
  /** There is another row to trade places with. */
  reorderable: boolean;
  /** This row is the one being dragged within its card. */
  reordering: boolean;
  dragStyle: CSSProperties;
  routeName: string;
  onGripPointerDown: (event: ReactPointerEvent) => void;
  onToggleSelect: () => void;
  onPatch: (patch: Partial<Pin>) => void;
  onTypeChange: (type: PinType) => void;
  onDelete: () => void;
  onCommitName: () => void;
  onFocus: () => void;
  /** A click or focus in the row made this pin the active one. */
  onActivate: () => void;
  onHover: (hovered: boolean) => void;
  onClearMeasure: () => void;
}) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const { pin, name } = stop;
  const detailsId = `route-stop-details-${pin.id}`;
  const accent = pinAccentHex(pin, presets, defaultOtherKey);
  const activating = useActivationPulse(stop.active);

  return (
    <div
      className={`route-atr ${detailsOpen ? "is-expanded" : ""} ${
        stop.selected ? "is-selected" : ""
      } ${stop.active ? "is-active" : ""} ${activating ? "is-activating" : ""} ${
        stop.highlighted ? "flash" : ""
      } ${stop.dragging ? "is-dragging" : ""} ${reordering ? "is-reordering-row" : ""}`}
      // The accent follows the pin rather than the row: a counter switched to a
      // speed request turns green on the map, and this is that pin. The
      // stylesheet gets it too, for the row's look as the active pin.
      style={{ borderLeftColor: accent, "--pin-accent": accent, ...dragStyle } as CSSProperties}
      data-stop-id={pin.id}
      aria-current={stop.active ? "true" : undefined}
      title="Click to focus this pin on the map"
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      // The same rules as a lone pin's card: anywhere in the row makes the pin
      // the active one, and only its bare surface also flies the map there.
      onClick={(event) => {
        const target = event.target as HTMLElement;
        if (activatesPin(target)) onActivate();
        if (!target.closest("button, input, select, textarea, label")) onFocus();
      }}
      onFocus={(event) => {
        if (activatesPin(event.target)) onActivate();
      }}
    >
      <div className={`route-atr-head ${reorderable ? "has-grip" : ""}`}>
        <label
          className="pin-select"
          title="Select this pin for the bulk actions above the list"
          data-card-control
        >
          <input
            type="checkbox"
            checked={stop.selected}
            aria-label={`Select ${name}`}
            onChange={onToggleSelect}
          />
        </label>
        {/* `display: contents`, like a pin card's title block: the three lines
            take their own places in the header grid, so the name and the
            coordinates get the full width under the row of buttons. */}
        <div className="route-atr-title">
          <span className="route-atr-tag">{TYPE_LABELS[pin.type]}</span>
          <div className="route-atr-name">
            <strong title={`Current export name: ${name}`}>{name}</strong>
            {/* Beside the name rather than up on the tag line, which is the one
                line the row's buttons share and so the one with no room. Worth
                saying at all because it is why this pin stays put while the
                rest re-space around it. */}
            {stop.moved && <em>· moved by hand</em>}
          </div>
          <small className="route-atr-coord">
            {pin.lat.toFixed(6)}, {pin.lon.toFixed(6)}
          </small>
        </div>
        <button
          className="icon-btn pin-focus-btn"
          title="Focus this pin on the map"
          aria-label={`Focus ${name} on the map`}
          onClick={onFocus}
        >
          <IconPin size={13} />
        </button>
        <button
          type="button"
          className="pin-details-toggle"
          aria-expanded={detailsOpen}
          aria-controls={detailsId}
          aria-label={detailsOpen ? `Hide details for ${name}` : `Show details for ${name}`}
          title={detailsOpen ? "Hide pin details" : "Rename this pin and set its study details"}
          onClick={() => setDetailsOpen((open) => !open)}
        >
          <IconChevronRight size={13} />
        </button>
        <button
          className="icon-btn icon-btn-danger"
          title="Remove this pin from the route"
          aria-label={`Remove pin ${name}`}
          data-card-control
          onClick={onDelete}
        >
          <IconX size={13} />
        </button>
        {/* The one part of the row that drags the row: everywhere else still
            picks up the whole route card, which is the gesture that was here
            first and the one that moves this pin's number *out* of the route.
            Only offered where there is another counter to trade places with. */}
        {reorderable && (
          <button
            type="button"
            className="route-atr-grip"
            title={`Drag to reorder ${name} within ${routeName}`}
            aria-label={`Reorder ${name} within ${routeName}`}
            onPointerDown={onGripPointerDown}
          >
            <IconGrip size={13} />
          </button>
        )}
      </div>
      <PricingDistanceRow pin={pin} measuring={stop.measuring} onClear={onClearMeasure} />
      {detailsOpen && (
        <div id={detailsId} className="pin-card-body route-atr-body">
          <PinDetails
            pin={pin}
            name={name}
            appName={stop.appName}
            presets={presets}
            defaultOtherKey={defaultOtherKey}
            onPatch={onPatch}
            onCommitName={onCommitName}
            // No type control in the row above, so it opens with the rest of
            // the settings — a counter retyped out of ATR is still this
            // route's pin, and the row's label follows what it became.
            onTypeChange={onTypeChange}
          />
        </div>
      )}
    </div>
  );
}

/**
 * One route in the list: its two ends, and the ATR pins it stands between them.
 *
 * Laid out the way the route itself is — beginning, middle, ending — because
 * that is what an ATR pin's position means: it is not a footnote about the
 * route, it is a place on it. The pins are named and edited here rather than on
 * cards of their own further down, since the export carries them and nothing
 * else of the route; and the whole card drags as one, so a route moved up the
 * list takes its counters — and their numbers — with it.
 */
function RouteCard({
  route,
  stops,
  presets,
  defaultOtherKey,
  highlighted,
  reordering,
  dragStyle,
  onDragPointerDown,
  onFocusDot,
  onFocusPin,
  onActivatePin,
  onHoverPin,
  onAddPin,
  onDelete,
  onToggleSelect,
  onPatchPin,
  onTypeChange,
  onDeletePin,
  onCommitName,
  onClearMeasure,
  onMoveStop,
  scrollRef,
  suppressClickRef,
}: {
  route: MapRoute;
  /** The pins standing on this route, in the order the card lists them. */
  stops: RouteStopView[];
  presets: OtherPreset[];
  defaultOtherKey: string;
  /** One of this route's pins was just clicked on the map. */
  highlighted: boolean;
  reordering: boolean;
  dragStyle: CSSProperties;
  onDragPointerDown: (event: ReactPointerEvent) => void;
  onFocusDot: (role: RouteEndRole) => void;
  onFocusPin: (pinId: string) => void;
  onActivatePin: (pinId: string) => void;
  onHoverPin: (pinId: string, hovered: boolean) => void;
  onAddPin: () => void;
  onDelete: () => void;
  onToggleSelect: (pinId: string) => void;
  onPatchPin: (pinId: string, patch: Partial<Pin>) => void;
  onTypeChange: (pinId: string, type: PinType) => void;
  onDeletePin: (pinId: string) => void;
  onCommitName: (pinId: string) => void;
  onClearMeasure: (pinId: string) => void;
  /** One of this route's rows dropped in another of its slots. */
  onMoveStop: (fromIndex: number, toIndex: number) => void;
  /** The panel's scrolling list, so a row drag can follow it if it is wheeled. */
  scrollRef: RefObject<HTMLDivElement | null>;
  /** The panel's click guard, raised while either kind of drag is running. */
  suppressClickRef: RefObject<boolean>;
}) {
  const midRef = useRef<HTMLDivElement>(null);
  const rows = useRowDrag(
    midRef,
    scrollRef,
    suppressClickRef,
    stops.map((stop) => stop.pin.id).join("|"),
    onMoveStop,
  );
  // The active pin is one of this route's rows, so the card around it stays at
  // full strength while the rest of the list fades back (DEV-377).
  const holdsActive = stops.some((stop) => stop.active);
  return (
    <div
      className={`route-card ${highlighted ? "flash" : ""} ${reordering ? "is-reordering" : ""} ${
        holdsActive ? "holds-active" : ""
      }`}
      style={dragStyle}
      data-route-id={route.id}
      // What the highlight machinery looks a route up by: a pin clicked on the
      // map has no card of its own to scroll to, so it scrolls to this one.
      data-pin-ids={stops.map((stop) => stop.pin.id).join(" ")}
      title="Drag to reorder this route and the pins on it"
      onPointerDown={onDragPointerDown}
    >
      <div className="route-card-head">
        <span className="route-card-icon">
          <IconPath size={15} />
        </span>
        <div className="route-card-title">
          <strong>{route.name}</strong>
          <span>
            {route.beginning.label} to {route.ending.label}
          </span>
          {/* A fallback says it is one (DEV-382): the dashed line on the map
              is not a road the router confirmed. */}
          {route.straight && (
            <span
              className="route-card-straight"
              title="Road routing was unavailable, so this line is drawn straight rather than along the roads. Drag an end dot to try the road route again."
            >
              Straight line – road route unavailable
            </span>
          )}
        </div>
        <button
          className="icon-btn icon-btn-danger"
          title="Remove this route, its dots and the ATR pins along it"
          aria-label={`Remove ${route.name}`}
          onClick={onDelete}
        >
          <IconX size={13} />
        </button>
      </div>
      <div className="route-card-body">
        <RouteEndRow
          role="beginning"
          end={route.beginning}
          onFocus={() => onFocusDot("beginning")}
        />
        {/* The wrapper is what keeps the thread straight. It carries the middle
            segment of the rail, and it has no border or padding of its own — so
            the segment measures from the same edge the two end rows measure
            from, rather than from inside an ATR row's 4px accent border. */}
        <div className={`route-mid ${rows.dragging ? "is-reordering-rows" : ""}`} ref={midRef}>
          {stops.map((stop, index) => (
            <RouteStopRow
              key={stop.pin.id}
              stop={stop}
              presets={presets}
              defaultOtherKey={defaultOtherKey}
              reorderable={stops.length > 1}
              reordering={rows.dragFrom === index}
              dragStyle={rows.styleFor(index)}
              routeName={route.name}
              onGripPointerDown={(event) => rows.begin(index, event)}
              onToggleSelect={() => onToggleSelect(stop.pin.id)}
              onPatch={(patch) => onPatchPin(stop.pin.id, patch)}
              onTypeChange={(type) => onTypeChange(stop.pin.id, type)}
              onDelete={() => onDeletePin(stop.pin.id)}
              onCommitName={() => onCommitName(stop.pin.id)}
              onFocus={() => onFocusPin(stop.pin.id)}
              onActivate={() => onActivatePin(stop.pin.id)}
              onHover={(hovered) => onHoverPin(stop.pin.id, hovered)}
              onClearMeasure={() => onClearMeasure(stop.pin.id)}
            />
          ))}
          {stops.length === 0 && (
            <p className="route-card-note">
              Every ATR pin on this route was deleted — it now exports nothing.
            </p>
          )}
          <button
            type="button"
            className="route-add"
            title={`Add another ATR pin to ${route.name}`}
            onClick={onAddPin}
          >
            <IconPlus size={13} /> Add ATR pin
          </button>
        </div>
        <RouteEndRow role="ending" end={route.ending} onFocus={() => onFocusDot("ending")} />
      </div>
    </div>
  );
}

/**
 * One camera in the list: the label it exports under, and where it stands.
 *
 * The label is the whole point of the card. A camera's number is what files it
 * under a pin in the exported document — CAM-001 lands under the pin numbered
 * 001 — so it is the one thing about a camera that needs typing rather than
 * dragging, and the map, which can only place and move one, is the wrong place
 * for it.
 */
function CameraCard({
  camera,
  highlighted,
  onRename,
  onDelete,
  onFocus,
}: {
  camera: MapCamera;
  /** Its row was just picked in the Places panel. */
  highlighted: boolean;
  onRename: (name: string) => void;
  onDelete: () => void;
  onFocus: () => void;
}) {
  return (
    <div
      className={`camera-card ${highlighted ? "flash" : ""}`}
      data-camera-id={camera.id}
      title="Click to focus this camera on the map"
      onClick={(event) => {
        const target = event.target as HTMLElement;
        if (!target.closest("button, input, label")) onFocus();
      }}
    >
      <span className="camera-card-icon">
        <IconCamera size={15} />
      </span>
      <div className="camera-card-body">
        <input
          className="camera-name-input"
          type="text"
          value={camera.name}
          aria-label={`Label for ${camera.name}`}
          title="The number in this label files the camera under the pin that carries it: CAM-001 goes under 001"
          onChange={(event) => onRename(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
        <small>
          {camera.lat.toFixed(6)}, {camera.lon.toFixed(6)}
        </small>
      </div>
      <button
        className="icon-btn icon-btn-danger"
        title="Remove this camera"
        aria-label={`Remove ${camera.name}`}
        onClick={onDelete}
      >
        <IconX size={13} />
      </button>
    </div>
  );
}

/**
 * One placed icon in the list: the picture it wears, the label it exports
 * under, and where it stands.
 *
 * The label is the only thing here that needs typing. Unlike a camera's it
 * files the icon under nothing — an icon pairs with no pin — so it is a name
 * and only a name, which is what somebody reading the file in Google Earth
 * sees beside the picture.
 */
function IconCard({
  icon,
  shape,
  presets,
  highlighted,
  onRename,
  onDelete,
  onFocus,
}: {
  icon: MapIcon;
  shape: IconShape | undefined;
  presets: OtherPreset[];
  /** Its row was just picked in the Places panel. */
  highlighted: boolean;
  onRename: (name: string) => void;
  onDelete: () => void;
  onFocus: () => void;
}) {
  return (
    <div
      className={`camera-card icon-card ${highlighted ? "flash" : ""}`}
      data-icon-id={icon.id}
      title="Click to focus this icon on the map"
      onClick={(event) => {
        const target = event.target as HTMLElement;
        if (!target.closest("button, input, label")) onFocus();
      }}
    >
      <span className="camera-card-icon icon-card-icon">
        {/* The icon as it is drawn on the map, colour and all — a card showing
            a generic glyph would leave the list unable to say which of five
            icons a row is about. A shape the catalogue has since dropped falls
            back to the tool's own mark rather than a broken image. */}
        {shape ? (
          <IconArt path={shape.path} tint={iconTintHex(icon.color, presets)} size={22} />
        ) : (
          <IconSticker size={15} />
        )}
      </span>
      <div className="camera-card-body">
        <input
          className="camera-name-input"
          type="text"
          value={icon.name}
          aria-label={`Label for ${icon.name}`}
          title="What this icon is called in the exported file"
          onChange={(event) => onRename(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
        <small>
          {icon.lat.toFixed(6)}, {icon.lon.toFixed(6)}
        </small>
      </div>
      <button
        className="icon-btn icon-btn-danger"
        title="Remove this icon"
        aria-label={`Remove ${icon.name}`}
        onClick={onDelete}
      >
        <IconX size={13} />
      </button>
    </div>
  );
}

export function PinPanel({
  open,
  pins,
  cameras,
  icons,
  iconShapes,
  routes,
  config,
  highlightId,
  draggingId,
  selectedIds,
  activePinId,
  measuringIds,
  onClearMeasure,
  onToggleSelect,
  onToggleSelectAll,
  onBulkApply,
  onDeleteSelected,
  onClose,
  onClearAll,
  onPatchPin,
  onTypeChange,
  onDeletePin,
  onDeleteRoute,
  onAddRoutePin,
  onRouteDotFocus,
  onRenameCamera,
  onDeleteCamera,
  onCameraFocus,
  onRenameIcon,
  onDeleteIcon,
  onIconFocus,
  onMoveEntry,
  onMoveRoutePin,
  onCommitNumbers,
  onPinHover,
  onPinFocus,
  onPinActivate,
  onHighlightDone,
}: Props) {
  const listRef = useRef<HTMLDivElement>(null);
  const names = buildNames(pins);
  // What each pin would be called under the app's own naming — offered on the
  // cards of pins that are still wearing the name a client's file gave them.
  const appNames = buildAppNames(pins);
  const nameById = new Map(pins.map((pin, index) => [pin.id, names[index]]));
  const appNameById = new Map(pins.map((pin, index) => [pin.id, appNames[index]]));

  // The list as it is drawn: a card per route, carrying the pins standing on
  // it, and a card per pin standing on none. This is also the order a drag
  // works in — see panelOrder.
  const entries = panelEntries(pins, routes);

  const selectedCount = pins.reduce((n, pin) => (selectedIds.has(pin.id) ? n + 1 : n), 0);
  const allSelected = pins.length > 0 && selectedCount === pins.length;
  // Show the "some but not all" tick state on the Select-all checkbox.
  const selectAllRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = selectedCount > 0 && !allSelected;
    }
  }, [selectedCount, allSelected]);

  // Pointer-drag reordering. The card itself never leaves the list: it stays in
  // flow as a dashed landing slot that slides to wherever the drop would go,
  // while a compact preview chip follows the pointer. Keeping the tall, form-
  // heavy card out of the pointer layer is what makes the drag feel light.
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragY, setDragY] = useState(0);
  // How far the list has auto-scrolled since the drag began. Card measurements
  // are frozen at drag start, so this converts live pointer Y back into them.
  const [scrollShift, setScrollShift] = useState(0);
  const [dropChip, setDropChip] = useState<DropChip | null>(null);
  const dragRef = useRef<DragInfo | null>(null);
  const chipRef = useRef<HTMLDivElement>(null);
  // A completed drag ends in a click event we must swallow (so the drop doesn't
  // also focus the pin on the map).
  const suppressClickRef = useRef(false);
  // Live copy for the stable window listeners below (which never re-bind).
  const onMoveEntryRef = useRef(onMoveEntry);
  onMoveEntryRef.current = onMoveEntry;
  const pointerYRef = useRef(0);
  const autoScrollRef = useRef<number | null>(null);

  /** Where every card is drawn right now, by entry — the "First" of a FLIP. */
  const captureTops = useCallback((): Map<string, number> => {
    const tops = new Map<string, number>();
    listRef.current?.querySelectorAll<HTMLElement>(CARD_SELECTOR).forEach((el) => {
      tops.set(cardKey(el), el.getBoundingClientRect().top);
    });
    return tops;
  }, []);

  /**
   * The "Invert and Play" half of a FLIP, run once React has laid the reordered
   * cards out in their real slots: each card is put back where it was drawn with
   * no transition, then released to slide to where it now belongs. Without it a
   * reorder is instantaneous and reads as the numbers randomly swapping around.
   *
   * Cards that slid also pulse, and so does `pulseId` — the card the change
   * started from, which may have been renumbered without moving at all.
   */
  const playFlip = useCallback((firstTops: Map<string, number>, pulseId?: string) => {
    const list = listRef.current;
    if (!list) return;
    list.querySelectorAll<HTMLElement>(CARD_SELECTOR).forEach((el) => {
      const id = cardKey(el);
      const first = firstTops.get(id);
      if (first === undefined) return;
      const delta = first - el.getBoundingClientRect().top;
      const slid = Math.abs(delta) >= 0.5;
      if (slid) {
        const ms = dropDuration(delta);
        el.style.transition = "none";
        el.style.transform = `translateY(${delta}px)`;
        el.getBoundingClientRect(); // force reflow before un-inverting
        el.style.transition = `transform ${ms}ms ${DROP_EASE}`;
        el.style.transform = "";
        window.setTimeout(() => {
          el.style.transition = "";
        }, ms);
      }
      if (!slid && id !== pulseId) return;
      // Removed and re-added across a reflow so a card renumbered twice in quick
      // succession restarts the pulse instead of ignoring the second one.
      el.classList.remove("is-renumbered");
      el.getBoundingClientRect();
      el.classList.add("is-renumbered");
      window.setTimeout(() => el.classList.remove("is-renumbered"), RENUMBER_PULSE_MS);
    });
  }, []);

  // An export-name edit reorders the list from outside the drag machinery, so it
  // runs the same FLIP: measure as the field is committed, then slide the cards
  // once the new order has been laid out. A layout effect rather than a frame
  // callback, so the cards are inverted before the browser paints the new order
  // — otherwise the reorder flashes into place and the slide starts from there.
  const nameFlipRef = useRef<{ tops: Map<string, number>; id: string } | null>(null);

  const commitName = (id: string, key: string) => {
    nameFlipRef.current = { tops: captureTops(), id: key };
    onCommitNumbers(id);
    // An edit that changes no numbers re-renders nothing, so the layout effect
    // below never runs; drop the measurement rather than leave it to fire on
    // some later, unrelated change. Timers run after React has flushed this
    // handler's update, so a real reorder has already consumed it by now.
    window.setTimeout(() => (nameFlipRef.current = null), 0);
  };

  useLayoutEffect(() => {
    const pending = nameFlipRef.current;
    if (!pending) return;
    nameFlipRef.current = null;
    playFlip(pending.tops, pending.id);
  }, [pins, playFlip]);

  const stopAutoScroll = useCallback(() => {
    if (autoScrollRef.current !== null) {
      cancelAnimationFrame(autoScrollRef.current);
      autoScrollRef.current = null;
    }
  }, []);

  // Runs every frame for the life of the drag: scrolls the list when the pointer
  // sits in an edge zone, so a card can be moved further than one screenful.
  const autoScrollStep = useCallback(() => {
    const info = dragRef.current;
    const list = listRef.current;
    if (!info || !info.moved || !list) {
      autoScrollRef.current = null;
      return;
    }
    const rect = list.getBoundingClientRect();
    const y = pointerYRef.current;
    let delta = 0;
    if (y < rect.top + EDGE_ZONE) delta = -edgeSpeed(rect.top + EDGE_ZONE - y);
    else if (y > rect.bottom - EDGE_ZONE) delta = edgeSpeed(y - (rect.bottom - EDGE_ZONE));
    if (delta !== 0) {
      const before = list.scrollTop;
      list.scrollTop = before + delta;
      // Only re-render when the scroll actually moved — at either end it won't.
      if (list.scrollTop !== before) setScrollShift(list.scrollTop - info.listScroll);
    }
    autoScrollRef.current = requestAnimationFrame(autoScrollStep);
  }, []);

  // Stable identities (empty deps) so add/removeEventListener always pair up —
  // every value they touch is a ref or a stable state setter.
  const handleMove = useCallback(
    (event: PointerEvent) => {
      const info = dragRef.current;
      if (!info) return;
      pointerYRef.current = event.clientY;
      if (!info.moved) {
        if (Math.abs(event.clientY - info.startY) < DRAG_THRESHOLD) return;
        info.moved = true;
        suppressClickRef.current = true;
        setDragId(info.id);
        if (autoScrollRef.current === null) {
          autoScrollRef.current = requestAnimationFrame(autoScrollStep);
        }
      }
      event.preventDefault(); // stop text selection while dragging
      setDragY(event.clientY);
    },
    [autoScrollStep],
  );

  const handleUp = useCallback(
    (event: PointerEvent) => {
      const info = dragRef.current;
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      stopAutoScroll();
      dragRef.current = null;
      if (!info?.moved) {
        setDragId(null);
        return;
      }
      const list = listRef.current;
      const shift = list ? list.scrollTop - info.listScroll : 0;
      const to = targetIndex(info, event.clientY + shift);
      // Send the preview chip flying into the slot it was hovering over, rather
      // than letting it blink out — the flight is what makes the drop land.
      const projected = layoutFor(info, to, CARD_GAP)[info.from] - shift + CHIP_CENTRE;
      const slotTop = Number.isFinite(projected) ? projected : event.clientY;
      setDropChip({
        id: info.id,
        left: info.listLeft,
        width: info.listWidth,
        y: event.clientY,
        target: slotTop,
        ms: dropDuration(slotTop - event.clientY),
      });

      // FLIP: record where every card is drawn right now, reorder the underlying
      // list, then let playFlip slide each card from there into its real final
      // slot. The cards have mostly slid there already during the drag, so this
      // is what absorbs the reflow when renumbering changes a card's height.
      const firstTops = captureTops();
      if (to !== info.from) onMoveEntryRef.current(info.from, to);
      setDragId(null);
      setScrollShift(0);
      requestAnimationFrame(() => playFlip(firstTops));
      window.setTimeout(() => (suppressClickRef.current = false), 0);
    },
    [captureTops, handleMove, playFlip, stopAutoScroll],
  );

  // Fly the dropped preview into its slot, then unmount it. The flight is driven
  // by mutating `top` rather than re-setting state: feeding the new position back
  // through `dropChip` would re-run this effect, and its cleanup would cancel the
  // very timeout meant to end the flight — one non-finite coordinate and that
  // becomes an unbounded render loop.
  useEffect(() => {
    if (!dropChip) return;
    const el = chipRef.current;
    let raf = 0;
    if (el && Number.isFinite(dropChip.target)) {
      raf = requestAnimationFrame(() => {
        el.style.top = `${dropChip.target}px`;
      });
    }
    const timer = window.setTimeout(() => setDropChip(null), dropChip.ms + 40);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [dropChip]);

  const beginDrag = (key: string, event: ReactPointerEvent) => {
    if (event.button !== 0) return; // left button only
    const target = event.target as HTMLElement;
    // Form controls keep their normal behavior — never start a drag from them.
    if (target.closest("input, select, textarea, button, label, a, option")) return;
    const list = listRef.current;
    if (!list) return;
    const from = entries.findIndex((entry) => entry.key === key);
    const cards = Array.from(list.querySelectorAll<HTMLElement>(CARD_SELECTOR));
    if (from < 0 || cards.length !== entries.length) return;
    // Measured plainly, with no attempt to suspend the cards' `content-visibility`
    // first: toggling that while forcing synchronous layout crashes the Chrome
    // renderer, and this runs on every pointerdown, plain clicks included. Cards
    // scrolled far out of view may therefore report their `contain-intrinsic-size`
    // placeholder rather than a true height — `auto` means the browser reuses the
    // last real size it saw, so this only bites for cards never yet on screen.
    const rects = cards.map((card) => card.getBoundingClientRect());
    const listRect = list.getBoundingClientRect();
    pointerYRef.current = event.clientY;
    setScrollShift(0);
    dragRef.current = {
      id: key,
      from,
      startY: event.clientY,
      mids: rects.map((r) => r.top + r.height / 2),
      tops: rects.map((r) => r.top),
      heights: rects.map((r) => r.height),
      listScroll: list.scrollTop,
      listLeft: listRect.left + 12, // list padding, so the chip lines up with the cards
      listWidth: listRect.width - 24,
      moved: false,
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
  };

  // Live drag geometry, recomputed each render from the frozen measurements.
  const active = dragId ? dragRef.current : null;
  const layout = active
    ? layoutFor(active, targetIndex(active, dragY + scrollShift), CARD_GAP)
    : null;

  // Every card — the dragged one included — sits at its projected slot. The
  // dragged card's slot is what the chip is aiming at, so it must move too.
  const dragStyleFor = (index: number): CSSProperties => {
    if (!active || !layout) return {};
    return {
      transform: `translateY(${layout[index] - active.tops[index]}px)`,
      transition: SHIFT_TRANSITION,
      position: "relative",
    };
  };

  // A drop ends in a click on the card it dropped, which must not make that
  // pin the active one any more than it may fly the map there.
  const activatePin = (id: string) => {
    if (!suppressClickRef.current) onPinActivate(id);
  };
  // While a pin is active every other card fades back (DEV-377). Asked of the
  // pins rather than taken from the id alone: the pick outlives a deleted pin
  // by one render, and the list would fade for that render behind nothing.
  const hasActivePin = activePinId !== null && pins.some((pin) => pin.id === activePinId);

  const chipKey = active ? active.id : dropChip ? dropChip.id : null;
  const chipEntry = chipKey ? (entries.find((entry) => entry.key === chipKey) ?? null) : null;

  // Scroll the clicked marker's card into view, flash it, then clear. A pin
  // standing on a route has no card of its own, so the route's card answers for
  // it — which is where that pin is read and edited. Cameras, icons and routes
  // are looked up here as well as pins: a row picked in the Places panel
  // deserves the same scroll-and-flash a marker click gives a pin, and ids are
  // one namespace across all of them, so the id alone says which card.
  useEffect(() => {
    if (!open || !highlightId) return;
    const card = listRef.current?.querySelector(
      [
        `[data-pin-id="${highlightId}"]`,
        `[data-pin-ids~="${highlightId}"]`,
        `[data-route-id="${highlightId}"]`,
        `[data-camera-id="${highlightId}"]`,
        `[data-icon-id="${highlightId}"]`,
      ].join(", "),
    );
    card?.scrollIntoView({ behavior: "smooth", block: "center" });
    const timer = window.setTimeout(onHighlightDone, 1600);
    return () => window.clearTimeout(timer);
  }, [open, highlightId, onHighlightDone]);

  useEffect(() => {
    if (!open || !draggingId) return;
    listRef.current
      ?.querySelector(`[data-pin-id="${draggingId}"], [data-pin-ids~="${draggingId}"]`)
      ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [open, draggingId]);

  // Detach any straggling window listeners if the panel unmounts mid-drag.
  useEffect(() => {
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      stopAutoScroll();
    };
  }, [handleMove, handleUp, stopAutoScroll]);

  /** The pins of one route entry, dressed with everything a row needs. */
  const stopViews = (entry: Extract<PanelEntry, { kind: "route" }>): RouteStopView[] => {
    // By id rather than by position: a stop whose pin has already gone from the
    // list is skipped when the entry is built, so the two are not index-aligned.
    const moved = new Map(entry.route.stops.map((stop) => [stop.pinId, stop.moved]));
    return entry.pins.map((pin) => ({
      pin,
      name: nameById.get(pin.id) ?? pin.origName,
      appName: appNameById.get(pin.id) ?? "",
      moved: moved.get(pin.id) ?? false,
      selected: selectedIds.has(pin.id),
      active: activePinId === pin.id,
      highlighted: highlightId === pin.id,
      dragging: draggingId === pin.id,
      measuring: measuringIds.has(pin.id),
    }));
  };

  const panel = (
    <aside
      className={`pin-panel ${open ? "is-open" : ""}`}
      id="location-details"
      aria-label="Pin list"
      aria-hidden={!open}
      inert={!open}
    >
      <div className="pin-panel-head">
        <div className="pin-panel-headings">
          <div className="pin-panel-title">Location details</div>
          {/* Counts only. This line used to carry "drag to reorder · click to
              focus" as well, which in a 300px column wrapped it to four lines
              and made the header taller than the first card under it. The hint
              is now a caption at the top of the list — beside the cards it is
              actually describing, and out of the way once you scroll. */}
          <div className="pin-panel-sub">
            {[
              routes.length > 0
                ? `${routes.length} route${routes.length !== 1 ? "s" : ""}`
                : null,
              `${pins.length} pin${pins.length !== 1 ? "s" : ""}`,
              cameras.length > 0
                ? `${cameras.length} camera${cameras.length !== 1 ? "s" : ""}`
                : null,
              icons.length > 0
                ? `${icons.length} icon${icons.length !== 1 ? "s" : ""}`
                : null,
            ].filter(Boolean).join(" · ")}
          </div>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Close pin list">
          <IconX size={15} />
        </button>
      </div>

      {/* Select all and Clear pins — the controls that act on the list rather
          than on the panel. Clear pins sat up in the title bar before, where it
          had to share 300px with a heading and a count line and squeezed both.
          The running count moved down a row in DEV-376, to sit beside the bulk
          actions whose reach it measures. */}
      {pins.length > 0 && (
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
          <button className="btn btn-outline-danger btn-xs" onClick={onClearAll}>
            <IconTrash size={12} /> Clear pins
          </button>
        </div>
      )}
      {/* Directly above the list, outside its scroll, so the actions stay in
          reach wherever the ticks being made are. */}
      {pins.length > 0 && (
        <BulkPinActions
          config={config}
          selectedCount={selectedCount}
          onBulkApply={onBulkApply}
          onDeleteSelected={onDeleteSelected}
        />
      )}
      <div
        className={`pin-panel-list ${active ? "is-dragging-list" : ""} ${
          hasActivePin ? "has-active-pin" : ""
        }`}
        ref={listRef}
      >
        {/* Where the header's old hint went. Beside the cards it describes, and
            only once there are two of them — with a single card there is
            nothing to reorder and the line would be an instruction to do
            something impossible. */}
        {entries.length > 1 && (
          <p className="pin-panel-hint">drag to reorder · click to focus</p>
        )}
        {entries.map((entry, index) =>
          entry.kind === "route" ? (
            <RouteCard
              key={entry.key}
              route={entry.route}
              stops={stopViews(entry)}
              presets={config.otherPinPresets}
              defaultOtherKey={config.defaultOtherKey}
              highlighted={
                entry.route.id === highlightId ||
                entry.pins.some((pin) => pin.id === highlightId)
              }
              reordering={dragId === entry.key}
              dragStyle={dragStyleFor(index)}
              onDragPointerDown={(event) => beginDrag(entry.key, event)}
              onFocusDot={(role) => {
                if (suppressClickRef.current) return;
                onRouteDotFocus(routeDotId(entry.route.id, role));
              }}
              onFocusPin={(pinId) => {
                if (suppressClickRef.current) return;
                onPinFocus(pinId);
              }}
              onActivatePin={activatePin}
              // The pointer sweeps across rows mid-drag; ignore the hover they
              // report or it would strobe markers on the map.
              onHoverPin={(pinId, hovered) => {
                if (dragId) return;
                onPinHover(hovered ? pinId : null);
              }}
              onAddPin={() => onAddRoutePin(entry.route.id)}
              onDelete={() => onDeleteRoute(entry.route.id)}
              onToggleSelect={onToggleSelect}
              onPatchPin={onPatchPin}
              onTypeChange={onTypeChange}
              onDeletePin={onDeletePin}
              onCommitName={(pinId) => commitName(pinId, entry.key)}
              onClearMeasure={onClearMeasure}
              onMoveStop={(from, to) => onMoveRoutePin(entry.route.id, from, to)}
              scrollRef={listRef}
              suppressClickRef={suppressClickRef}
            />
          ) : (
            <PinCard
              key={entry.key}
              pin={entry.pin}
              name={nameById.get(entry.pin.id) ?? entry.pin.origName}
              appName={appNameById.get(entry.pin.id) ?? ""}
              presets={config.otherPinPresets}
              defaultOtherKey={config.defaultOtherKey}
              highlighted={highlightId === entry.pin.id}
              dragging={draggingId === entry.pin.id}
              reordering={dragId === entry.key}
              selected={selectedIds.has(entry.pin.id)}
              onToggleSelect={() => onToggleSelect(entry.pin.id)}
              active={activePinId === entry.pin.id}
              onActivate={() => activatePin(entry.pin.id)}
              measuring={measuringIds.has(entry.pin.id)}
              onClearMeasure={() => onClearMeasure(entry.pin.id)}
              dragStyle={dragStyleFor(index)}
              onPatch={(patch) => onPatchPin(entry.pin.id, patch)}
              onTypeChange={(type) => onTypeChange(entry.pin.id, type)}
              onDelete={() => onDeletePin(entry.pin.id)}
              onCommitName={() => commitName(entry.pin.id, entry.key)}
              onDragPointerDown={(event) => beginDrag(entry.key, event)}
              // The pointer sweeps across neighbours mid-drag; ignore the hover
              // they report or it would strobe markers on the map.
              onHover={(hovered) => {
                if (dragId) return;
                onPinHover(hovered ? entry.pin.id : null);
              }}
              onFocusMap={() => {
                if (suppressClickRef.current) return;
                onPinFocus(entry.pin.id);
              }}
            />
          ),
        )}
        {/* Under the pins, not among them: a camera is equipment placed for a
            location rather than a location, and it takes no part in the
            numbering or the drag-to-reorder the cards above it are built on. */}
        {cameras.length > 0 && (
          <div className="panel-section-label">
            <IconCamera size={12} /> Cameras
          </div>
        )}
        {cameras.map((camera) => (
          <CameraCard
            key={camera.id}
            camera={camera}
            highlighted={highlightId === camera.id}
            onRename={(name) => onRenameCamera(camera.id, name)}
            onDelete={() => onDeleteCamera(camera.id)}
            onFocus={() => onCameraFocus(camera.id)}
          />
        ))}
        {/* And the icons under those, on the same terms. */}
        {icons.length > 0 && (
          <div className="panel-section-label">
            <IconSticker size={12} /> Icons
          </div>
        )}
        {icons.map((icon) => (
          <IconCard
            key={icon.id}
            icon={icon}
            shape={iconShapes.find((entry) => entry.key === icon.shape)}
            presets={config.otherPinPresets}
            highlighted={highlightId === icon.id}
            onRename={(name) => onRenameIcon(icon.id, name)}
            onDelete={() => onDeleteIcon(icon.id)}
            onFocus={() => onIconFocus(icon.id)}
          />
        ))}
      </div>
    </aside>
  );

  return (
    <>
      {panel}
      {/* Portalled to <body> deliberately. `.pin-panel` carries a transform and
          `will-change: transform`, either of which makes it the containing block
          for `position: fixed` descendants — so a chip rendered inside it would
          resolve these viewport coordinates against the panel and land far off
          screen, dragging a large blurred shadow across a promoted layer. */}
      {chipEntry &&
        (active || dropChip) &&
        createPortal(
          <div
            ref={chipRef}
            className={`pin-drag-chip ${dropChip ? "is-landing" : ""}`}
            aria-hidden="true"
            style={{
              top: active ? dragY : dropChip!.y,
              left: active ? active.listLeft : dropChip!.left,
              width: active ? active.listWidth : dropChip!.width,
              transition: dropChip ? `top ${dropChip.ms}ms ${DROP_EASE}` : undefined,
            }}
          >
            <span
              className="pin-drag-chip-dot"
              style={{
                background:
                  chipEntry.kind === "route"
                    ? ROUTE_LINE_COLOR
                    : pinAccentHex(
                        chipEntry.pin,
                        config.otherPinPresets,
                        config.defaultOtherKey,
                      ),
              }}
            />
            <span className="pin-drag-chip-body">
              {chipEntry.kind === "route" ? (
                <>
                  <span className="pin-drag-chip-name">{chipEntry.route.name}</span>
                  <span className="pin-drag-chip-origin">
                    {chipEntry.route.beginning.label} to {chipEntry.route.ending.label}
                  </span>
                  {/* What actually moves with the card: the pins it carries are
                      the only part of a route the export ever sees. */}
                  <span className="pin-drag-chip-coord">
                    {chipEntry.pins.length} ATR pin
                    {chipEntry.pins.length !== 1 ? "s" : ""}
                    {chipEntry.pins.length > 0 &&
                      ` · ${chipEntry.pins
                        .map((pin) => nameById.get(pin.id) ?? pin.origName)
                        .join(", ")}`}
                  </span>
                </>
              ) : (
                <>
                  <span className="pin-drag-chip-name">
                    {nameById.get(chipEntry.pin.id) ?? chipEntry.pin.origName}
                  </span>
                  {/* Same condition the card header uses — the source line is only
                      meaningful while it still differs from the export name. */}
                  {chipEntry.pin.origName !== nameById.get(chipEntry.pin.id) && (
                    <span className="pin-drag-chip-origin">
                      Source: {chipEntry.pin.origName}
                    </span>
                  )}
                  <span className="pin-drag-chip-coord">
                    {chipEntry.pin.lat.toFixed(6)}, {chipEntry.pin.lon.toFixed(6)}
                  </span>
                </>
              )}
            </span>
          </div>,
          document.body,
        )}
    </>
  );
}
