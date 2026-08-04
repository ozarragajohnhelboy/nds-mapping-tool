import { useEffect, useRef, useState, type JSX } from "react";
import { IconCheck, IconChevronDown, IconTarget } from "./icons";

/**
 * One entry in the map-tools menu.
 *
 * `active` is what separates a mode from an action: a mode (drop pin, draw
 * polygon) is armed and stays on until it is picked again or Esc'd, so it
 * reports true/false; a one-shot action (Street View's "pin this spot") leaves
 * it undefined and is never shown as running.
 */
export interface MapTool {
  id: string;
  /** Stable name of the tool — what the menu row always reads. */
  label: string;
  /** What the closed trigger reads while this tool is armed, e.g. "Click map to pin". */
  activeLabel?: string;
  /** The hint under the label, and the trigger's tooltip while armed. */
  description: string;
  icon: JSX.Element;
  active?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

interface MapToolsMenuProps {
  tools: MapTool[];
  /** Trigger label when nothing is armed. */
  label?: string;
}

/**
 * The map's tool picker.
 *
 * Placing and drawing used to be two toolbar buttons side by side, which only
 * holds while there are two of them — every tool we add next (draw path, add
 * camera, …) would cost another slot in a row that already carries the view and
 * theme toggles. They live behind one trigger instead, so adding a tool is one
 * more entry in the array the toolbar passes down.
 *
 * The trigger still doubles as the mode indicator: while a tool is armed it
 * wears that tool's icon and running label, so the toolbar says as much at a
 * glance as it did when the buttons were laid out flat.
 */
export function MapToolsMenu({ tools, label = "Map tools" }: MapToolsMenuProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const activeTool = tools.find((tool) => tool.active) ?? null;
  const allDisabled = tools.every((tool) => tool.disabled);

  const close = (returnFocus = false) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  };

  // A pointer anywhere else dismisses the menu — including on the map, where the
  // very next click is usually the one placing a pin with the tool just picked.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  // Opening moves focus into the menu — onto the armed tool if there is one, so
  // Enter straight away turns it back off.
  useEffect(() => {
    if (!open) return;
    const items = itemsOf(menuRef.current);
    const armed = items.find((item) => item.getAttribute("aria-checked") === "true");
    (armed ?? items[0])?.focus();
  }, [open]);

  const onMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const items = itemsOf(menuRef.current);
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") {
      // Esc is also the app's "leave this mode" key. Stopping it here means the
      // first Esc only puts the menu away and leaves the armed tool alone.
      event.stopPropagation();
      close(true);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      items[(index + 1) % items.length]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      items[(index - 1 + items.length) % items.length]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      items[items.length - 1]?.focus();
    } else if (event.key === "Tab") {
      close();
    }
  };

  return (
    <div className="map-tools" ref={wrapRef}>
      <button
        type="button"
        ref={triggerRef}
        className={`btn btn-sm map-drop-toggle map-tools-trigger ${activeTool ? "is-active" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={allDisabled}
        title={activeTool ? activeTool.description : "Pick a map tool"}
        onClick={() => setOpen((was) => !was)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            setOpen(true);
          } else if (event.key === "Escape" && open) {
            event.stopPropagation();
            setOpen(false);
          }
        }}
      >
        {activeTool ? activeTool.icon : <IconTarget size={14} />}
        {activeTool ? (activeTool.activeLabel ?? activeTool.label) : label}
        <IconChevronDown size={13} className="map-tools-caret" />
      </button>

      {open && (
        <div
          className="map-tools-menu"
          role="menu"
          ref={menuRef}
          aria-label="Map tools"
          onKeyDown={onMenuKeyDown}
        >
          {tools.map((tool) => (
            <button
              key={tool.id}
              type="button"
              role={tool.active === undefined ? "menuitem" : "menuitemradio"}
              aria-checked={tool.active === undefined ? undefined : tool.active}
              className={`map-tools-item ${tool.active ? "is-active" : ""}`}
              disabled={tool.disabled}
              onClick={() => {
                tool.onSelect();
                close(true);
              }}
            >
              <span className="map-tools-item-icon">{tool.icon}</span>
              <span className="map-tools-item-text">
                <strong>{tool.label}</strong>
                <small>{tool.description}</small>
              </span>
              {tool.active && <IconCheck size={14} className="map-tools-item-check" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The menu's focusable rows, in view order — disabled tools are skipped. */
function itemsOf(menu: HTMLDivElement | null): HTMLButtonElement[] {
  return Array.from(menu?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
}
