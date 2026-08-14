import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import type {
  AppConfig,
  MapCamera,
  MapRoute,
  Pin,
  PinType,
  RegionInfo,
  RouteEnd,
  RouteEndRole,
} from "../types";
import { pinAccentHex, ROUTE_DOT_COLORS, routeDotId } from "../types";
import { buildAppNames, buildNames } from "../naming";
import { PinCard } from "./PinCard";
import { IconCamera, IconPath, IconPlus, IconTrash, IconX } from "./icons";

interface Props {
  open: boolean;
  pins: Pin[];
  /** Cameras placed on the map. Not pins and never in the pin list — they are
   *  listed below it, for the one thing about them that is worth editing from a
   *  panel rather than the map: the label they export under. */
  cameras: MapCamera[];
  /** Uploaded routes, listed above the pins as the working drawings they are.
   *  Nothing about a route is editable from here: it is read from a file, and
   *  the only thing to do with one from a panel is find its ends on the map or
   *  take it away. The ATR pin each one placed is in `pins`, on a card of its
   *  own like any other study location. */
  routes: MapRoute[];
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
  onDeleteRoute: (routeId: string) => void;
  /** Stand another ATR pin on a route, re-spacing the ones already on it. */
  onAddRoutePin: (routeId: string) => void;
  /** Focus one end of a route on the map, by the marker id its dot carries. */
  onRouteDotFocus: (dotId: string) => void;
  onRenameCamera: (id: string, name: string) => void;
  onDeleteCamera: (id: string) => void;
  onCameraFocus: (id: string) => void;
  onMovePin: (fromIndex: number, toIndex: number) => void;
  /** An export-name edit settled: adopt its typed number, moving the pin there. */
  onCommitNumbers: (id: string) => void;
  onPinHover: (id: string | null) => void;
  onPinFocus: (id: string) => void;
  onHighlightDone: () => void;
}

/** Live pointer-drag bookkeeping, captured once at the start of a drag. */
interface DragInfo {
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

/** Matches the .pin-card margin-bottom in styles.css. */
const CARD_GAP = 10;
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

/** Distance-scaled drop duration, clamped to the reference min/max. */
function dropDuration(distance: number): number {
  return Math.min(DROP_MAX_MS, DROP_MIN_MS + Math.abs(distance) * 0.4);
}

/** Where the dragged card would land: number of other cards whose midpoint is
 *  above the pointer. */
function targetIndex(info: DragInfo, y: number): number {
  let count = 0;
  for (let i = 0; i < info.mids.length; i++) {
    if (i !== info.from && info.mids[i] < y) count++;
  }
  return count;
}

/**
 * Top edge every card would occupy — in drag-start viewport coords — if the drag
 * landed at index `to`. Laid out from real per-card heights rather than one
 * shared span, because TMC/ATR/OTHER cards are different heights and an averaged
 * span makes the gap drift out of true on a mixed list.
 */
function layoutFor(info: DragInfo, to: number): number[] {
  const n = info.tops.length;
  const others: number[] = [];
  for (let i = 0; i < n; i++) if (i !== info.from) others.push(i);
  const order = [...others.slice(0, to), info.from, ...others.slice(to)];
  const next = new Array<number>(n);
  let y = info.tops[0];
  for (const idx of order) {
    next[idx] = y;
    y += info.heights[idx] + CARD_GAP;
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

/**
 * One route in the list: its two ends, and the ATR pin it stands between them.
 *
 * Laid out the way the route itself is — beginning, middle, ending — because
 * that is what the ATR pin's position means: it is not a footnote about the
 * route, it is a place on it. The pin is named here rather than only on its own
 * card further down, since the export carries it and nothing else of the route,
 * which is worth saying where somebody is looking at the route.
 */
function RouteCard({
  route,
  stops,
  onFocusDot,
  onFocusPin,
  onAddPin,
  onDelete,
}: {
  route: MapRoute;
  /** The pins standing on this route, in order along the line, each with the
   *  name and coordinates it will export under. */
  stops: { id: string; name: string; lat: number; lon: number; moved: boolean }[];
  onFocusDot: (role: RouteEndRole) => void;
  onFocusPin: (pinId: string) => void;
  onAddPin: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="route-card" data-route-id={route.id}>
      <div className="route-card-head">
        <span className="route-card-icon">
          <IconPath size={15} />
        </span>
        <div className="route-card-title">
          <strong>{route.name}</strong>
          <span>
            {route.beginning.label} to {route.ending.label}
          </span>
        </div>
        <button
          className="icon-btn icon-btn-danger"
          title="Remove this route, its dots and the ATR pin at its middle"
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
        <div className="route-mid">
          {stops.map((stop) => (
            <button
              key={stop.id}
              type="button"
              className="route-atr"
              onClick={() => onFocusPin(stop.id)}
            >
              <span>
                ATR exported
                {/* Worth saying, because it is why this one stays put while the
                    rest re-space around it. */}
                {stop.moved && <em> · moved by hand</em>}
              </span>
              <strong>{stop.name}</strong>
              <small>
                {stop.lat.toFixed(6)}, {stop.lon.toFixed(6)}
              </small>
            </button>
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
  onRename,
  onDelete,
  onFocus,
}: {
  camera: MapCamera;
  onRename: (name: string) => void;
  onDelete: () => void;
  onFocus: () => void;
}) {
  return (
    <div
      className="camera-card"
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

export function PinPanel({
  open,
  pins,
  cameras,
  routes,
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
  onDeleteRoute,
  onAddRoutePin,
  onRouteDotFocus,
  onRenameCamera,
  onDeleteCamera,
  onCameraFocus,
  onMovePin,
  onCommitNumbers,
  onPinHover,
  onPinFocus,
  onHighlightDone,
}: Props) {
  const listRef = useRef<HTMLDivElement>(null);
  const names = buildNames(pins);
  // What each pin would be called under the app's own naming — offered on the
  // cards of pins that are still wearing the name a client's file gave them.
  const appNames = buildAppNames(pins);

  // Every pin is an ordinary card now, a route's ATR pin included: it is a study
  // location that happens to have been placed by a route, and there is nothing
  // about it that the list should treat differently.
  const normalEntries = pins.map((pin, index) => ({
    pin,
    index,
    name: names[index],
    appName: appNames[index],
  }));
  // What each pin standing on a route is called and where it stands, so a route
  // card can list what that route will export as.
  const pinById = new Map(
    pins.map((pin, index) => [
      pin.id,
      { id: pin.id, name: names[index], lat: pin.lat, lon: pin.lon },
    ]),
  );

  const selectedCount = normalEntries.reduce((n, { pin }) => (selectedIds.has(pin.id) ? n + 1 : n), 0);
  const allSelected = normalEntries.length > 0 && selectedCount === normalEntries.length;
  const orderIndexesRef = useRef<number[]>([]);
  orderIndexesRef.current = normalEntries.map(({ index }) => index);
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
  // Live copies for the stable window listeners below (which never re-bind).
  const pinsRef = useRef(pins);
  pinsRef.current = pins;
  const onMovePinRef = useRef(onMovePin);
  onMovePinRef.current = onMovePin;
  const pointerYRef = useRef(0);
  const autoScrollRef = useRef<number | null>(null);

  /** Where every card is drawn right now, by pin id — the "First" of a FLIP. */
  const captureTops = useCallback((): Map<string, number> => {
    const tops = new Map<string, number>();
    listRef.current?.querySelectorAll<HTMLElement>("[data-pin-id]").forEach((el) => {
      tops.set(el.dataset.pinId!, el.getBoundingClientRect().top);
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
    list.querySelectorAll<HTMLElement>("[data-pin-id]").forEach((el) => {
      const id = el.dataset.pinId!;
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

  const commitName = (id: string) => {
    nameFlipRef.current = { tops: captureTops(), id };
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
  // sits in an edge zone, so a pin can be moved further than one screenful.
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
      const projected = layoutFor(info, to)[info.from] - shift + CHIP_CENTRE;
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
      // array, then let playFlip slide each card from there into its real final
      // slot. The cards have mostly slid there already during the drag, so this
      // is what absorbs the reflow when renumbering changes a card's height.
      const firstTops = captureTops();
      if (to !== info.from) {
        const orderIndexes = orderIndexesRef.current;
        const fromFull = orderIndexes[info.from];
        const toFull =
          to >= orderIndexes.length
            ? (orderIndexes[orderIndexes.length - 1] ?? pinsRef.current.length - 1)
            : orderIndexes[to];
        onMovePinRef.current(fromFull, toFull);
      }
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

  const beginDrag = (id: string, event: ReactPointerEvent) => {
    if (event.button !== 0) return; // left button only
    const target = event.target as HTMLElement;
    // Form controls keep their normal behavior — never start a drag from them.
    if (target.closest("input, select, textarea, button, label, a, option")) return;
    const list = listRef.current;
    if (!list) return;
    const from = normalEntries.findIndex(({ pin }) => pin.id === id);
    const cards = Array.from(list.querySelectorAll<HTMLElement>("[data-pin-id]"));
    if (from < 0 || cards.length !== normalEntries.length) return;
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
      id,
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
  const layout = active ? layoutFor(active, targetIndex(active, dragY + scrollShift)) : null;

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

  const chipIndex = active
    ? pins.findIndex((p) => p.id === active.id)
    : dropChip
      ? pins.findIndex((p) => p.id === dropChip.id)
      : -1;
  const chipPin = chipIndex >= 0 ? pins[chipIndex] : null;

  // Scroll the clicked marker's card into view, flash it, then clear.
  useEffect(() => {
    if (!open || !highlightId) return;
    const card = listRef.current?.querySelector(
      `[data-pin-id="${highlightId}"]`,
    );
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
      stopAutoScroll();
    };
  }, [handleMove, handleUp, stopAutoScroll]);

  const panel = (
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
            {[
              routes.length > 0
                ? `${routes.length} route${routes.length !== 1 ? "s" : ""}`
                : null,
              `${pins.length} pin${pins.length !== 1 ? "s" : ""}`,
              cameras.length > 0
                ? `${cameras.length} camera${cameras.length !== 1 ? "s" : ""}`
                : null,
              "drag to reorder · click to focus",
            ]
              .filter(Boolean)
              .join(" · ")}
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
      {normalEntries.length > 0 && (
        <div className="pin-panel-selectbar">
          <label className="select-all-toggle">
            <input
              ref={selectAllRef}
              type="checkbox"
              checked={allSelected}
              disabled={normalEntries.length === 0}
              onChange={(event) => onToggleSelectAll(event.target.checked)}
            />
            <span>Select all</span>
          </label>
          <span className="selected-count" aria-live="polite">
            {selectedCount} selected
          </span>
        </div>
      )}
      <div className={`pin-panel-list ${active ? "is-dragging-list" : ""}`} ref={listRef}>
        {routes.map((route) => (
          <RouteCard
            key={route.id}
            route={route}
            stops={route.stops.flatMap((stop) => {
              // A stop whose pin has gone from the list has nothing to show —
              // it is on its way out in the same commit that removed the pin.
              const found = pinById.get(stop.pinId);
              return found
                ? [{ ...found, moved: stop.moved }]
                : [];
            })}
            onFocusDot={(role) => onRouteDotFocus(routeDotId(route.id, role))}
            onFocusPin={onPinFocus}
            onAddPin={() => onAddRoutePin(route.id)}
            onDelete={() => onDeleteRoute(route.id)}
          />
        ))}
        {normalEntries.map(({ pin, name, appName }, visibleIndex) => (
          <PinCard
            key={pin.id}
            pin={pin}
            name={name}
            appName={appName}
            region={region}
            presets={config.otherPinPresets}
            defaultOtherKey={config.defaultOtherKey}
            highlighted={highlightId === pin.id}
            dragging={draggingId === pin.id}
            reordering={dragId === pin.id}
            selected={selectedIds.has(pin.id)}
            onToggleSelect={() => onToggleSelect(pin.id)}
            dragStyle={dragStyleFor(visibleIndex)}
            onPatch={(patch) => onPatchPin(pin.id, patch)}
            onTypeChange={(type) => onTypeChange(pin.id, type)}
            onDelete={() => onDeletePin(pin.id)}
            onCommitName={() => commitName(pin.id)}
            onDragPointerDown={(event) => beginDrag(pin.id, event)}
            // The pointer sweeps across neighbours mid-drag; ignore the hover
            // they report or it would strobe markers on the map.
            onHover={(hovered) => {
              if (dragId) return;
              onPinHover(hovered ? pin.id : null);
            }}
            onFocusMap={() => {
              if (suppressClickRef.current) return;
              onPinFocus(pin.id);
            }}
          />
        ))}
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
            onRename={(name) => onRenameCamera(camera.id, name)}
            onDelete={() => onDeleteCamera(camera.id)}
            onFocus={() => onCameraFocus(camera.id)}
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
      {chipPin &&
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
                background: pinAccentHex(chipPin, config.otherPinPresets, config.defaultOtherKey),
              }}
            />
            <span className="pin-drag-chip-body">
              <span className="pin-drag-chip-name">{names[chipIndex]}</span>
              {/* Same condition the card header uses — the source line is only
                  meaningful while it still differs from the export name. */}
              {chipPin.origName !== names[chipIndex] && (
                <span className="pin-drag-chip-origin">Source: {chipPin.origName}</span>
              )}
              <span className="pin-drag-chip-coord">
                {chipPin.lat.toFixed(6)}, {chipPin.lon.toFixed(6)}
              </span>
            </span>
          </div>,
          document.body,
        )}
    </>
  );
}
