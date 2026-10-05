import { useEffect, useRef, useState, type JSX } from "react";
import { IconCheck, IconChevronDown, IconChevronRight, IconTarget } from "./icons";

/**
 * A colour a tool can be armed with — the palette the path tool draws from.
 *
 * These are not tools of their own: every one of them arms the same tool, and
 * picking one is picking what it will draw in. Kept off the top level and shown
 * as swatches, so a tool with a palette behind it costs one row in the menu
 * rather than one row per colour.
 */
export interface MapToolOption {
  id: string;
  /** The colour's name — what a screen reader reads and the tooltip shows. */
  label: string;
  /** The hex the swatch is filled with, and what the tool will draw in. */
  color: string;
  /** Whether this is the colour the tool would use if armed right now. */
  selected?: boolean;
  onSelect: () => void;
}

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
  /** Colours this tool can be armed with, behind a ">" at the end of its row.
   *  The row itself still arms the tool with whichever is selected, so the
   *  flyout is there to be reached for, never to be gone through. */
  options?: MapToolOption[];
  /** Other ways of using the tool, behind the same ">" — the polygon tool's
   *  "Draw a square" (DEV-381). Each is a tool of its own, armed and put away
   *  on its own, listed as a row rather than a swatch; the row the ">" hangs
   *  off is still the tool it always was. */
  subtools?: MapSubTool[];
  /** What the flyout is called to a screen reader, e.g. "Path color". */
  optionsLabel?: string;
}

/** A tool reached through another tool's ">" — everything a tool is but a
 *  flyout of its own. */
export type MapSubTool = Omit<MapTool, "options" | "subtools" | "optionsLabel">;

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
 *
 * A tool that draws in a colour of your choosing (the path tool) hangs its
 * palette off a ">" at the end of its row rather than taking a row per colour.
 * The row on its own still arms the tool, so the flyout only has to be opened
 * to change the colour, not to use the tool. A tool with another way of being
 * used (the polygon tool's square) hangs that off the same ">", as rows.
 */
export function MapToolsMenu({ tools, label = "Map tools" }: MapToolsMenuProps): JSX.Element {
  const [open, setOpen] = useState(false);
  // Which tool has its options flyout open, if any — only ever one.
  const [openOptions, setOpenOptions] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  // What the trigger wears while something is armed: a tool from the flyout
  // reads as itself ("Click map to place square"), not as the row it hangs off.
  const activeTool: MapSubTool | null =
    tools.find((tool) => tool.active) ??
    tools.flatMap((tool) => tool.subtools ?? []).find((subtool) => subtool.active) ??
    null;
  const allDisabled = tools.every((tool) => tool.disabled);
  const hasFlyout = (tool: MapTool | undefined) =>
    Boolean(tool?.options?.length || tool?.subtools?.length);

  const close = (returnFocus = false) => {
    setOpen(false);
    setOpenOptions(null);
    if (returnFocus) triggerRef.current?.focus();
  };

  // Put the flyout away without leaving the menu — Esc inside a flyout steps
  // back to the row it hangs off, it does not walk out of the whole thing.
  const closeOptions = (toolId: string) => {
    setOpenOptions(null);
    menuRef.current
      ?.querySelector<HTMLButtonElement>(`.map-tools-item[data-tool="${toolId}"]`)
      ?.focus();
  };

  // A pointer anywhere else dismisses the menu — including on the map, where the
  // very next click is usually the one placing a pin with the tool just picked.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) close();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  // Opening moves focus into the menu — onto the armed tool if there is one, so
  // Enter straight away turns it back off. One armed from a flyout puts focus
  // on the row it hangs off, a right arrow away from it.
  useEffect(() => {
    if (!open) return;
    const items = itemsOf(menuRef.current);
    const armed =
      items.find((item) => item.getAttribute("aria-checked") === "true") ??
      items.find((item) =>
        tools.find((tool) => tool.id === item.dataset.tool)?.subtools?.some((s) => s.active),
      );
    (armed ?? items[0])?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // A flyout that has just opened takes focus with it, however it was opened —
  // the arrow key into it and the click on its ">" both leave the keyboard
  // inside the choice being made.
  useEffect(() => {
    if (!openOptions) return;
    optionsOf(menuRef.current, openOptions)[0]?.focus();
  }, [openOptions]);

  const onMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const items = itemsOf(menuRef.current);
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") {
      // Esc is also the app's "leave this mode" key. Stopping it here means the
      // first Esc only puts the menu away and leaves the armed tool alone.
      event.stopPropagation();
      close(true);
    } else if (event.key === "ArrowRight") {
      // Into the options of the row focus is on, if it has any — the standard
      // submenu key, and the keyboard's answer to the ">" the mouse clicks.
      const tool = tools.find((t) => t.id === items[index]?.dataset.tool);
      if (tool && hasFlyout(tool)) {
        event.preventDefault();
        setOpenOptions(tool.id);
      }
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

  // The flyout's own keys. Everything it handles is stopped here rather than
  // left to bubble: Escape out of a flyout closes the flyout, and the row list
  // above must not read the same press as "close the menu". The swatches wrap
  // over more than one line, so all four arrows walk the one order they are in
  // rather than pretending the grid has columns to move between. A flyout of
  // tools is a plain list instead: up and down walk it, and left is the way
  // back to the row, as in any other submenu.
  const onOptionsKeyDown = (toolId: string) => (event: React.KeyboardEvent<HTMLDivElement>) => {
    const items = optionsOf(menuRef.current, toolId);
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const listed = Boolean(tools.find((tool) => tool.id === toolId)?.subtools?.length);
    const step = listed
      ? { ArrowDown: 1, ArrowUp: -1 }[event.key]
      : { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (event.key === "Escape" || (listed && event.key === "ArrowLeft")) {
      event.preventDefault();
      event.stopPropagation();
      closeOptions(toolId);
    } else if (step) {
      event.preventDefault();
      event.stopPropagation();
      items[(index + step + items.length) % items.length]?.focus();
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
            close();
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
            // role="none" because a menu takes menuitems as children, and this
            // is only the box holding a row beside its ">".
            <div className="map-tools-row" role="none" key={tool.id}>
              <button
                type="button"
                data-tool={tool.id}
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

              {hasFlyout(tool) && (
                <button
                  type="button"
                  role="menuitem"
                  // Lit while a tool in its flyout is armed — the row beside it
                  // is not, and something on the line should say where it is.
                  className={`map-tools-more ${
                    tool.subtools?.some((subtool) => subtool.active) ? "is-active" : ""
                  }`}
                  aria-haspopup="menu"
                  aria-expanded={openOptions === tool.id}
                  aria-label={`${tool.label}: ${tool.optionsLabel ?? "options"}`}
                  disabled={tool.disabled}
                  onClick={() => setOpenOptions((was) => (was === tool.id ? null : tool.id))}
                >
                  <IconChevronRight size={14} />
                </button>
              )}

              {hasFlyout(tool) && openOptions === tool.id && (
                <div
                  className="map-tools-submenu"
                  role="menu"
                  data-options={tool.id}
                  aria-label={tool.optionsLabel ?? `${tool.label} options`}
                  onKeyDown={onOptionsKeyDown(tool.id)}
                >
                  <span className="map-tools-submenu-title">
                    {tool.optionsLabel ?? tool.label}
                  </span>
                  {tool.subtools?.map((subtool) => (
                    // Dressed as a row of the menu, because it is one — a tool
                    // armed and put away like the rest — just one step out.
                    <button
                      key={subtool.id}
                      type="button"
                      data-subtool={subtool.id}
                      role={subtool.active === undefined ? "menuitem" : "menuitemradio"}
                      aria-checked={subtool.active === undefined ? undefined : subtool.active}
                      className={`map-tools-item map-tools-subitem ${
                        subtool.active ? "is-active" : ""
                      }`}
                      disabled={subtool.disabled}
                      onClick={() => {
                        subtool.onSelect();
                        close(true);
                      }}
                    >
                      <span className="map-tools-item-icon">{subtool.icon}</span>
                      <span className="map-tools-item-text">
                        <strong>{subtool.label}</strong>
                        <small>{subtool.description}</small>
                      </span>
                      {subtool.active && <IconCheck size={14} className="map-tools-item-check" />}
                    </button>
                  ))}
                  {tool.options && tool.options.length > 0 && (
                    <div className="map-tools-swatches">
                      {tool.options.map((option) => (
                        <button
                          key={option.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={option.selected === true}
                          aria-label={option.label}
                          title={option.label}
                          className={`swatch ${option.selected ? "selected" : ""}`}
                          style={{ background: option.color }}
                          onClick={() => {
                            option.onSelect();
                            close(true);
                          }}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** The menu's focusable rows, in view order — disabled tools are skipped, and
 *  so is everything inside a flyout, which walks by its own arrow keys. */
function itemsOf(menu: HTMLDivElement | null): HTMLButtonElement[] {
  return Array.from(
    menu?.querySelectorAll<HTMLButtonElement>(
      "button.map-tools-item:not(:disabled):not(.map-tools-subitem)",
    ) ?? [],
  );
}

/** The open flyout's choices, in view order. */
function optionsOf(menu: HTMLDivElement | null, toolId: string): HTMLButtonElement[] {
  return Array.from(
    menu?.querySelectorAll<HTMLButtonElement>(
      `[data-options="${toolId}"] button:not(:disabled)`,
    ) ?? [],
  );
}
