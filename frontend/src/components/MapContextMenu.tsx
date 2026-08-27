import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconRuler } from "./icons";

/** Which end of a drive the menu is being asked to set. */
export type DirectionsEnd = "from" | "to";

/** Somewhere a drive can start or finish: one of the user's pins, or a named
 *  point on the pricing map. `pinId` is what tells the two apart. */
export interface DirectionsPoint {
  name: string;
  lat: number;
  lon: number;
  pinId?: string;
}

interface Props {
  /** Where the right-click landed, in viewport coordinates. */
  at: { x: number; y: number };
  /** What was right-clicked — the menu names it, so a menu opened on the wrong
   *  marker is obvious before anything is picked. */
  point: DirectionsPoint;
  /** The end already chosen, if the user is midway through a pair. Its own row
   *  is marked, because picking it again is a correction, not the other half. */
  pending: DirectionsEnd | null;
  onPick: (end: DirectionsEnd) => void;
  onClose: () => void;
}

/**
 * The right-click menu on a pin or a pricing-map point.
 *
 * Google Earth's gesture, because this is the tool an analyst is checking our
 * mileage against: right-click a placemark, take "Directions from here" or
 * "Directions to here", right-click the other end and take the opposite one.
 * Two picks, in either order, on anything the map draws — which is the whole
 * reason it replaced an armed "measure" tool. A tool had to be found in a menu,
 * armed before the thing it acted on was known, and could only ever measure
 * *from* what was already picked; this asks the question at the place the
 * question is about, and either end can be named first.
 *
 * Positioned in viewport coordinates because that is where a right-click
 * happens, and clamped after it renders — a menu opened near the bottom of the
 * map would otherwise open downwards off the edge of it.
 *
 * Rendered into `document.body` through a portal, and it has to be. `position:
 * fixed` is only fixed to the viewport while no ancestor carries a transform;
 * one that does becomes the containing block instead, and the map shell carries
 * one permanently — its entrance animation is declared `both`, so the last
 * keyframe's `translate3d(0, 0, 0)` stays applied long after the animation has
 * finished. Left in the tree, this menu therefore measured its coordinates from
 * the shell's top-left corner and opened a sidebar's width and a header's
 * height away from the marker that was clicked. The portal takes it out from
 * under that transform, which is the fix; moving it back into the map area
 * would bring the bug back with it.
 */
export function MapContextMenu({ at, point, pending, onPick, onClose }: Props) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ left: number; top: number } | null>(null);

  // Measured and moved before the browser paints, so it never shows for a frame
  // hanging off the edge it is about to be pulled back from.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const { width, height } = menu.getBoundingClientRect();
    const margin = 8;
    setBox({
      // Flipped rather than merely pushed: a menu that has run out of room to
      // the right belongs to the left of the cursor, not slid along under it,
      // where it would cover the marker that was clicked.
      left:
        at.x + width + margin > window.innerWidth
          ? Math.max(margin, at.x - width)
          : at.x,
      top:
        at.y + height + margin > window.innerHeight
          ? Math.max(margin, at.y - height)
          : at.y,
    });
  }, [at.x, at.y]);

  // Anything else the user does puts it away: a pointer elsewhere, Esc, or the
  // map moving under it — a menu pinned to the viewport while the ground slides
  // past would end up naming a marker that is no longer beneath it.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Esc is also the app's "drop the selection" key. Stopping it here means
      // the first Esc only closes the menu.
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("pointerdown", onPointerDown);
    // Capture, so it is heard before the window-level handler App binds.
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("wheel", onClose, { passive: true });
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("wheel", onClose);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  useEffect(() => {
    menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, []);

  const row = (end: DirectionsEnd, label: string) => (
    <button
      type="button"
      className={`map-menu-item ${pending === end ? "is-pending" : ""}`}
      onClick={() => onPick(end)}
    >
      {label}
      {/* The half already chosen. Said on the row rather than only in the pill
          at the bottom of the map, because this is where it is about to be
          either completed or changed. */}
      {pending === end && <span className="map-menu-note">chosen</span>}
    </button>
  );

  return createPortal(
    <div
      ref={menuRef}
      className="map-menu"
      role="menu"
      aria-label={`Directions from ${point.name}`}
      // The menu is portalled to the body, out of reach of the map's own
      // suppression — so a second right-click, on the menu the first one just
      // opened, would raise the browser's menu over it.
      onContextMenu={(event) => event.preventDefault()}
      style={{
        left: box?.left ?? at.x,
        top: box?.top ?? at.y,
        // Hidden for the one frame between rendering at the cursor and being
        // measured, rather than flashing in the wrong place.
        visibility: box ? "visible" : "hidden",
      }}
    >
      <div className="map-menu-head">
        <IconRuler size={12} />
        <span className="map-menu-name">{point.name}</span>
      </div>
      {row("from", "Directions from here")}
      {row("to", "Directions to here")}
    </div>,
    document.body,
  );
}
