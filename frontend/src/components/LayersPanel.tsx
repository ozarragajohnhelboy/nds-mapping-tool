import { useState } from "react";
import type { CSSProperties, DragEvent, JSX, ReactNode } from "react";
import { hiddenCount, layerCheck } from "../layers";
import type { LayerNode, LayerState } from "../layers";
import { IconChevronDown, IconChevronRight, IconLayers, IconX } from "./icons";

interface Props {
  /**
   * What the panel is called, and what it is called to a screen reader.
   *
   * Two of these are drawn, stacked, the way Google Earth stacks them: "Places"
   * over the analyst's own work, "Layers" over Google's map data underneath it.
   * Same tree, same rules, different things being switched — which is the whole
   * reason the title is a prop and not a heading typed into the markup.
   */
  title: string;
  /** Distinguishes the two panels' markup where an id has to be unique. */
  id: string;
  /** The glyph beside the title. Defaults to the stack the map toolbar uses. */
  icon?: JSX.Element;
  /** What the "n hidden" badge says it means, in this panel's terms. */
  hiddenNote: string;
  /** The top-level rows, in the order they are drawn. */
  tree: LayerNode[];
  /** Which leaves are showing. Groups are derived from it — see layerCheck. */
  state: LayerState;
  /** Groups that are rolled up, by id — so a group that comes and goes (an
   *  imported route folder, say) comes back the way it was left. */
  collapsed: ReadonlySet<string>;
  /** A row's checkbox was clicked. The node, not the id: a group click writes
   *  every leaf beneath it, and the node is what knows where those are. */
  onToggle: (node: LayerNode) => void;
  /** A group's triangle was clicked. */
  onCollapse: (id: string) => void;
  /** Whether the panel is unrolled, and the header triangle that changes it. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * A control for the header strip, beside the title — the Places panel's
   * "Open file" button.
   *
   * In the header rather than in the tree because the header is the one part of
   * the panel that is on screen whether it is unrolled or not, and a way to open
   * a file that is itself hidden behind a triangle is a way nobody finds. Layers
   * passes nothing and the slot draws nothing: there is no file to open in a
   * catalogue of Google's own map data.
   */
  headerAction?: ReactNode;
  /**
   * Take a row out of the tree. Only ever offered on a node marked `removable`,
   * so the panel cannot grow a delete control by accident.
   */
  onRemove?: (node: LayerNode) => void;
  /** What the × says it will do, for its accessible name ("Close"/"Remove"). */
  removeLabel?: string;
  /**
   * A row was dragged onto another — by node id, dragged first.
   *
   * Only ever fires between a node marked `draggable` and one marked
   * `dropTarget`, so a panel that marks neither (Layers) can never see it.
   */
  onDropNode?: (draggedId: string, targetId: string) => void;
}

interface RowProps {
  node: LayerNode;
  /** How deep the row sits, from 1. Drawn as indentation, nothing else. */
  depth: number;
  state: LayerState;
  collapsed: ReadonlySet<string>;
  onToggle: (node: LayerNode) => void;
  onCollapse: (id: string) => void;
  onRemove?: (node: LayerNode) => void;
  removeLabel: string;
  onDropNode?: (draggedId: string, targetId: string) => void;
}

/**
 * The id being dragged, on the drag itself.
 *
 * A custom MIME type rather than "text/plain": it keeps the panel from
 * accepting text dragged in from a document or another tab, and — because the
 * type list is readable during dragover, while the data is not — it is what
 * lets a row light up only for a drag it can actually take.
 */
const NODE_MIME = "application/x-layer-node";

/**
 * One row, and the branch under it.
 *
 * A checkbox inside its own `<label>`, so the name beside it is part of the
 * switch rather than decoration next to it — clicking "Road names" toggles road
 * names, which is what the row looks like it should do and what Google Earth
 * does.
 *
 * The triangle is a button of its own, and only a folder has one. A leaf gets
 * an empty slot the same width instead, so every checkbox down a branch lines
 * up whether or not its neighbours can be opened.
 */
function LayerRow({
  node,
  depth,
  state,
  collapsed,
  onToggle,
  onCollapse,
  onRemove,
  removeLabel,
  onDropNode,
}: RowProps): JSX.Element {
  const check = layerCheck(node, state);
  const children = node.children ?? [];
  const group = children.length > 0;
  const expanded = group && !collapsed.has(node.id);
  // Whether a droppable row currently has something over it. Per row, and only
  // ever true on the row under the pointer, so the panel shows exactly one
  // place the file would land.
  const [over, setOver] = useState(false);
  const takesDrop = node.dropTarget === true && onDropNode !== undefined;
  const canDrag = node.draggable === true && onDropNode !== undefined;
  // A removable node with nothing in it is still a row that can be closed — an
  // opened file that turned out to hold nothing this map can draw is exactly
  // the file somebody most wants to be rid of.
  const removable = node.removable === true && onRemove !== undefined;

  return (
    <li className="layer-item">
      <div
        className={`layer-row ${check === "off" ? "is-off" : ""} ${
          canDrag ? "is-draggable" : ""
        } ${over ? "is-drop-over" : ""}`}
        style={{ "--layer-depth": depth } as CSSProperties}
        draggable={canDrag || undefined}
        onDragStart={
          canDrag
            ? (event: DragEvent) => {
                event.dataTransfer.setData(NODE_MIME, node.id);
                event.dataTransfer.effectAllowed = "move";
              }
            : undefined
        }
        onDragOver={
          takesDrop
            ? (event: DragEvent) => {
                // Only for a drag carrying one of our rows. Without the type
                // check the heading would light up for a file dragged in from
                // the desktop, which it has nothing to do with.
                if (!event.dataTransfer.types.includes(NODE_MIME)) return;
                // preventDefault is what makes an element a drop target at all
                // — the default is to refuse.
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                setOver(true);
              }
            : undefined
        }
        onDragLeave={takesDrop ? () => setOver(false) : undefined}
        onDrop={
          takesDrop
            ? (event: DragEvent) => {
                const dragged = event.dataTransfer.getData(NODE_MIME);
                setOver(false);
                if (!dragged || dragged === node.id) return;
                event.preventDefault();
                onDropNode(dragged, node.id);
              }
            : undefined
        }
      >
        {group ? (
          <button
            type="button"
            className="layer-twisty"
            aria-expanded={expanded}
            aria-label={`${expanded ? "Collapse" : "Expand"} ${node.label}`}
            onClick={() => onCollapse(node.id)}
          >
            {expanded ? <IconChevronDown size={11} /> : <IconChevronRight size={11} />}
          </button>
        ) : (
          <span className="layer-twisty is-leaf" aria-hidden="true" />
        )}

        <label className="layer-label" title={node.hint}>
          <input
            type="checkbox"
            className="layer-check"
            checked={check === "on"}
            disabled={node.disabled}
            // The in-between state is a property, not an attribute — there is no
            // markup for it — so it is written onto the element each render
            // rather than passed as a prop.
            ref={(el) => {
              if (el) el.indeterminate = check === "mixed";
            }}
            onChange={() => onToggle(node)}
          />
          {node.icon ? <span className="layer-icon">{node.icon}</span> : null}
          <span className="layer-name">{node.label}</span>
        </label>

        {removable && (
          <button
            type="button"
            className="layer-remove"
            title={`${removeLabel} ${node.label}`}
            aria-label={`${removeLabel} ${node.label}`}
            onClick={() => onRemove(node)}
          >
            <IconX size={12} />
          </button>
        )}
      </div>

      {group && expanded && (
        <ul className="layer-children">
          {children.map((child) => (
            <LayerRow
              key={child.id}
              node={child}
              depth={depth + 1}
              state={state}
              collapsed={collapsed}
              onToggle={onToggle}
              onCollapse={onCollapse}
              onRemove={onRemove}
              onDropNode={onDropNode}
              removeLabel={removeLabel}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * The layers panel — Google Earth's, over this map's own contents.
 *
 * A nested list of checkboxes: a leaf switches one kind of thing on the map, a
 * group switches its whole branch, and a group whose children disagree shows
 * the third, in-between state rather than picking a side. All of that maths is
 * in layers.ts; what is here is the drawing of it.
 *
 * Nested `<ul>`s and real checkboxes rather than an ARIA tree. A tree role is a
 * promise about keyboard navigation — arrows walk the rows, Home and End jump
 * the ends, focus roves rather than tabs — and a half-kept promise reads worse
 * to a screen reader than the plain nested list this genuinely is. Tab reaches
 * every row, Space toggles it, Enter opens a group: no roving focus to get
 * wrong, and the grouping is still announced.
 *
 * Rolled up, the header keeps saying how many layers are hidden. That line is
 * the panel's whole safety net: a hidden layer looks exactly like work that has
 * gone missing, and an analyst who has forgotten a checkbox needs the map to
 * say so from the one strip still on screen.
 */
export function LayersPanel({
  title,
  id,
  icon = <IconLayers size={14} />,
  hiddenNote,
  tree,
  state,
  collapsed,
  onToggle,
  onCollapse,
  open,
  onOpenChange,
  headerAction,
  onRemove,
  removeLabel = "Remove",
  onDropNode,
}: Props): JSX.Element {
  const hidden = hiddenCount(tree, state);

  return (
    <aside className={`layers-panel ${open ? "is-open" : "is-rolled"}`} aria-label={title}>
      <div className="layers-head">
        <button
          type="button"
          className="layers-head-toggle"
          aria-expanded={open}
          aria-controls={`${id}-tree`}
          onClick={() => onOpenChange(!open)}
        >
          <span className="layers-head-twisty" aria-hidden="true">
            {open ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />}
          </span>
          {icon}
          <span className="layers-title">{title}</span>
        </button>
        {hidden > 0 && (
          <span className="layers-hidden-badge" title={hiddenNote}>
            {hidden} hidden
          </span>
        )}
        {headerAction}
      </div>

      {open && (
        <ul className="layers-tree" id={`${id}-tree`}>
          {tree.map((node) => (
            <LayerRow
              key={node.id}
              node={node}
              depth={1}
              state={state}
              collapsed={collapsed}
              onToggle={onToggle}
              onCollapse={onCollapse}
              onRemove={onRemove}
              onDropNode={onDropNode}
              removeLabel={removeLabel}
            />
          ))}
        </ul>
      )}
    </aside>
  );
}
