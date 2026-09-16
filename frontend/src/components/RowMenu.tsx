import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { JSX } from "react";
import { createPortal } from "react-dom";

/** One thing the menu offers. */
export interface RowMenuItem {
  label: string;
  /** Drawn in the warning colour — it takes something away. */
  danger?: boolean;
  /** How far in to draw it, in steps — a list of folders keeping their
   *  nesting, so "North" reads as inside "Site A" here as in the tree. */
  indent?: number;
  onPick: () => void;
}

interface Props {
  /** Where the right-click landed, in viewport coordinates. */
  at: { x: number; y: number };
  /** What was right-clicked, named at the top so a menu opened on the wrong
   *  row is obvious before anything in it is picked. */
  title: string;
  icon?: JSX.Element;
  items: RowMenuItem[];
  onClose: () => void;
}

/**
 * The right-click menu on a row of the Places tree.
 *
 * Google Earth's gesture: right-click a placemark or a folder and act on it
 * where it is listed. The menu is small on purpose — the row's name, and the
 * things that can be done to it — and it is put away by anything else the
 * user does: a pointer elsewhere, Esc, a scroll, a resize.
 *
 * Positioned in viewport coordinates because that is where a right-click
 * happens, and clamped after it renders so a menu opened near the bottom of
 * the sidebar does not open downwards off the edge of the window.
 *
 * Rendered into `document.body` through a portal, and it has to be: `position:
 * fixed` is only fixed to the viewport while no ancestor carries a transform,
 * and the sidebar carries one (its collapse slides it). Left in the tree the
 * menu would measure its coordinates from the sidebar's corner rather than
 * the window's — the same trap the map's right-click menu had to step out of.
 */
export function RowMenu({ at, title, icon, items, onClose }: Props): JSX.Element {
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

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Esc is also the app's "drop the pick" key. Stopping it here means the
      // first Esc only closes the menu and leaves the row picked.
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("pointerdown", onPointerDown);
    // Capture, so it is heard before the window-level handlers App binds.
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

  return createPortal(
    <div
      ref={menuRef}
      className="map-menu row-menu"
      role="menu"
      aria-label={title}
      // A second right-click, on the menu the first one just opened, would
      // raise the browser's own menu over it.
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
        {icon}
        <span className="map-menu-name">{title}</span>
      </div>
      {items.map((item, index) => (
        <button
          // By position as well as label: a list of folders can hold two
          // called the same thing, and they are two different places to go.
          key={`${index}:${item.label}`}
          type="button"
          role="menuitem"
          className={`map-menu-item ${item.danger ? "is-danger" : ""}`}
          style={item.indent ? { paddingLeft: 9 + item.indent * 14 } : undefined}
          onClick={() => {
            onClose();
            item.onPick();
          }}
        >
          {item.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}
