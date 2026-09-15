import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, DragEvent, JSX, MouseEvent } from "react";
import { isExpanded, layerCheck } from "../layers";
import type { LayerCheck, LayerNode, LayerState } from "../layers";
import { IconChevronDown, IconChevronRight, IconX } from "./icons";
import { RowMenu } from "./RowMenu";
import type { RowMenuItem } from "./RowMenu";

interface Props {
  /**
   * What the tree is called to a screen reader.
   *
   * Two of these are drawn, one per section of the workspace dock: "Places" over
   * the analyst's own work, "Layers" over Google's map data underneath it. Same
   * tree, same rules, different things being switched — which is the whole
   * reason the title is a prop and not a heading typed into the markup.
   *
   * Only the screen reader sees it. The dock section supplies the visible heading, and a title
   * repeated under the section that carries it is furniture.
   */
  title: string;
  /** Distinguishes the two panels' markup where an id has to be unique. */
  id: string;
  /** The top-level rows, in the order they are drawn. */
  tree: LayerNode[];
  /** Which leaves are showing. Groups are derived from it — see layerCheck. */
  state: LayerState;
  /** Groups whose roll-up has been flipped from its default, by id: shut for a
   *  group that starts open, opened for one that starts shut (see
   *  `LayerNode.collapsedByDefault`). Kept by id so a group that comes and goes
   *  (an imported route folder, say) comes back the way it was left. */
  collapsed: ReadonlySet<string>;
  /** A row's checkbox was clicked. The node, not the id: a group click writes
   *  every leaf beneath it, and the node is what knows where those are. */
  onToggle: (node: LayerNode) => void;
  /** A group's triangle was clicked. */
  onCollapse: (id: string) => void;
  /**
   * Take a row out of the tree. Only ever offered on a node marked `removable`,
   * so the panel cannot grow a delete control by accident.
   */
  onRemove?: (node: LayerNode) => void;
  /** What the × says it will do, for its accessible name ("Close"/"Remove"). */
  removeLabel?: string;
  /**
   * Delete a row and whatever is under it. Offered as a × on every node
   * marked `deletable` and in its context menu; what it does to the map, and
   * whether it asks first, is the caller's — see App. The Delete key is the caller's too,
   * since it acts on the picked row and the pick is the caller's state.
   */
  onDelete?: (node: LayerNode) => void;
  /**
   * A row was dragged onto another — by node id, dragged first.
   *
   * Only ever fires between a node marked `draggable` and one marked
   * `dropTarget`, so a panel that marks neither (Layers) can never see it.
   */
  onDropNode?: (draggedId: string, targetId: string) => void;
  /**
   * Which selectable row is the picked one, by id — drawn lit, and scrolled
   * into view when it changes, so a pin picked on the map is found in the
   * tree without hunting for it.
   */
  selectedId?: string | null;
  /** A selectable row's name was clicked: pick the thing it stands for. A
   *  right-click picks it too, before its menu opens. */
  onSelect?: (node: LayerNode) => void;
  /** A selectable row's name was double-clicked: go to it on the map. */
  onActivate?: (node: LayerNode) => void;
}

/**
 * What a row can do, and who to tell.
 *
 * One object for all of it, built once per panel and never rebuilt — see
 * `useStableHandlers`. A row is memoized on its props, and a fresh set of
 * callbacks every render would make that memo worthless: the whole point is
 * that ticking one of four hundred pins redraws one row, not four hundred.
 */
interface RowHandlers {
  onToggle: (node: LayerNode) => void;
  onCollapse: (id: string) => void;
  onRemove: ((node: LayerNode) => void) | null;
  onDelete: ((node: LayerNode) => void) | null;
  onDropNode: ((draggedId: string, targetId: string) => void) | null;
  onSelect: ((node: LayerNode) => void) | null;
  onActivate: ((node: LayerNode) => void) | null;
  /** A row was right-clicked: open its menu there. */
  onMenu: (node: LayerNode, at: { x: number; y: number }) => void;
  removeLabel: string;
}

interface RowProps {
  node: LayerNode;
  /** How deep the row sits, from 1. Drawn as indentation, nothing else. */
  depth: number;
  /** How the row's checkbox is drawn. Worked out by the parent, so a leaf's
   *  props are all primitives and it can skip a render when none has moved. */
  check: LayerCheck;
  /** Whether the branch beneath is drawn. Always false for a leaf. */
  expanded: boolean;
  /** Whether this is the picked row. */
  selected: boolean;
  /**
   * What a group needs to draw its children, and what a leaf is not given:
   * handed only to rows with a branch beneath them, so that the hundreds of
   * leaves in a long list are untouched by a change to any of these — a
   * checkbox ticked elsewhere, a group rolled up, a different row picked.
   */
  branch: { state: LayerState; collapsed: ReadonlySet<string>; selectedId: string | null } | null;
  handlers: RowHandlers;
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

/** A child's props, from what its parent knows. */
function rowPropsFor(
  node: LayerNode,
  depth: number,
  branch: NonNullable<RowProps["branch"]>,
  handlers: RowHandlers,
): RowProps {
  const group = (node.children?.length ?? 0) > 0;
  return {
    node,
    depth,
    check: layerCheck(node, branch.state),
    expanded: group && isExpanded(node, branch.collapsed),
    selected: node.selectable === true && branch.selectedId === node.id,
    branch: group ? branch : null,
    handlers,
  };
}

/** What a row is called to a screen reader: its label, with the count a group
 *  wears after it — "Pins (12)" — so the box and the name read the same. */
const rowName = (node: LayerNode): string =>
  node.count !== undefined ? `${node.label} (${node.count})` : node.label;

/** What a row's menu offers, in the order it lists them. Empty for a row that
 *  can be neither closed nor deleted — the two fixed headings — which gets no
 *  menu at all rather than an empty one. */
function menuItemsFor(node: LayerNode, handlers: RowHandlers): RowMenuItem[] {
  const items: RowMenuItem[] = [];
  if (node.removable && handlers.onRemove) {
    const remove = handlers.onRemove;
    items.push({ label: handlers.removeLabel, onPick: () => remove(node) });
  }
  if (node.deletable && handlers.onDelete) {
    const del = handlers.onDelete;
    items.push({ label: "Delete", danger: true, onPick: () => del(node) });
  }
  return items;
}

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
 *
 * A selectable row — one pin, one folder of them, one opened file — is put
 * together differently: the checkbox stands alone, named by the row, and the
 * name beside it is a button. The two gestures Google Earth's Places tree
 * keeps apart are kept apart here too — the box shows or hides the thing, the
 * name picks it — and a click on "TMC-004" that quietly hid TMC-004 would be
 * the wrong one of the two.
 *
 * Memoized, and the props are shaped for it: a leaf gets primitives and one
 * stable handlers object, so of a few hundred pin rows only the one whose
 * checkbox was ticked, or whose pick changed, is drawn again. The inner
 * function is named differently from the memoized constant on purpose: a
 * named function expression's own name shadows the outer binding, and a row
 * recursing under *that* name would draw its children unmemoized.
 */
const LayerRow = memo(function LayerRowBody({
  node,
  depth,
  check,
  expanded,
  selected,
  branch,
  handlers,
}: RowProps): JSX.Element {
  const children = node.children ?? [];
  const group = children.length > 0;
  // Whether a droppable row currently has something over it. Per row, and only
  // ever true on the row under the pointer, so the panel shows exactly one
  // place the file would land.
  const [over, setOver] = useState(false);
  const { onDropNode, onRemove, onDelete, onSelect, onActivate, removeLabel } = handlers;
  const takesDrop = node.dropTarget === true && onDropNode !== null;
  const canDrag = node.draggable === true && onDropNode !== null;
  // A removable node with nothing in it is still a row that can be closed — an
  // opened file that turned out to hold nothing this map can draw is exactly
  // the file somebody most wants to be rid of.
  const removable = node.removable === true && onRemove !== null;
  const deletable = node.deletable === true && onDelete !== null;
  const selectable = node.selectable === true && onSelect !== null;
  const hasMenu = menuItemsFor(node, handlers).length > 0;

  // Brought into view when it becomes the picked row — a pin clicked on the
  // map is somewhere in a list this long, and the row lighting up off-screen
  // would light up for nobody. "nearest" rather than "center", so a row that
  // is already on screen (the one just clicked, say) does not move the list.
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!selected) return;
    rowRef.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  }, [selected]);

  const count = node.count !== undefined && (
    <>
      {" "}
      <span className="layer-count">({node.count})</span>
    </>
  );

  return (
    <li className="layer-item">
      <div
        ref={rowRef}
        className={`layer-row ${check === "off" ? "is-off" : ""} ${
          canDrag ? "is-draggable" : ""
        } ${over ? "is-drop-over" : ""} ${selected ? "is-selected" : ""}`}
        style={{ "--layer-depth": depth } as CSSProperties}
        draggable={canDrag || undefined}
        // A right-click picks the row, as it does in Google Earth and in every
        // file manager, and opens its menu there. The headings have no menu,
        // and get the browser's own.
        onContextMenu={
          hasMenu
            ? (event: MouseEvent) => {
                event.preventDefault();
                if (selectable) onSelect(node);
                handlers.onMenu(node, { x: event.clientX, y: event.clientY });
              }
            : undefined
        }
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
            onClick={() => handlers.onCollapse(node.id)}
          >
            {expanded ? <IconChevronDown size={11} /> : <IconChevronRight size={11} />}
          </button>
        ) : (
          <span className="layer-twisty is-leaf" aria-hidden="true" />
        )}

        {selectable ? (
          <>
            <input
              type="checkbox"
              className="layer-check"
              aria-label={rowName(node)}
              checked={check === "on"}
              disabled={node.disabled}
              // The in-between state is a property, not an attribute — there is
              // no markup for it — so it is written onto the element each render
              // rather than passed as a prop.
              ref={(el) => {
                if (el) el.indeterminate = check === "mixed";
              }}
              onChange={() => handlers.onToggle(node)}
            />
            <button
              type="button"
              className="layer-pick"
              title={node.hint}
              aria-current={selected || undefined}
              onClick={() => onSelect(node)}
              onDoubleClick={onActivate ? () => onActivate(node) : undefined}
            >
              {node.icon ? <span className="layer-icon">{node.icon}</span> : null}
              <span className="layer-name">{node.label}</span>
              {count}
            </button>
          </>
        ) : (
          <label className="layer-label" title={node.hint}>
            <input
              type="checkbox"
              className="layer-check"
              checked={check === "on"}
              disabled={node.disabled}
              ref={(el) => {
                if (el) el.indeterminate = check === "mixed";
              }}
              onChange={() => handlers.onToggle(node)}
            />
            {node.icon ? <span className="layer-icon">{node.icon}</span> : null}
            <span className="layer-name">{node.label}</span>
            {/* Part of the label, so the checkbox is named "Pins (12)" the way
                the row reads, and a click on the number toggles like a click on
                the name. Its own span so it can step back a shade; the space
                before it is what keeps the accessible name from reading
                "Pins(12)", and the flex label never draws it. */}
            {count}
          </label>
        )}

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
        {/* The same × the cards in Location details carry, on every item and
            folder — the menu and the Delete key are the fast roads, but a
            control you can see is the one an analyst reaches for first. */}
        {deletable && (
          <button
            type="button"
            className="layer-remove"
            // With the count, on a folder: "Delete Pins (8)" says what the ×
            // is about to take before it is pressed.
            title={`Delete ${rowName(node)}`}
            aria-label={`Delete ${rowName(node)}`}
            onClick={() => onDelete(node)}
          >
            <IconX size={12} />
          </button>
        )}
      </div>

      {group && expanded && branch && (
        <ul className="layer-children">
          {children.map((child) => (
            <LayerRow key={child.id} {...rowPropsFor(child, depth + 1, branch, handlers)} />
          ))}
        </ul>
      )}
    </li>
  );
});

/**
 * The panel's callbacks as one object that never changes identity.
 *
 * The rows are memoized, and the callbacks the app hands this panel are
 * ordinarily written inline — a fresh function every render, which would make
 * every row a fresh render too. So the latest ones are kept in a ref and the
 * rows are handed thin wrappers that read it, rebuilt only when a callback
 * appears or disappears altogether (which is what decides whether a row draws
 * its × at all, or its name as a button).
 */
function useStableHandlers(
  onToggle: Props["onToggle"],
  onCollapse: Props["onCollapse"],
  onRemove: Props["onRemove"],
  onDelete: Props["onDelete"],
  onDropNode: Props["onDropNode"],
  onSelect: Props["onSelect"],
  onActivate: Props["onActivate"],
  onMenu: RowHandlers["onMenu"],
  removeLabel: string,
): RowHandlers {
  const latest = useRef({ onToggle, onCollapse, onRemove, onDelete, onDropNode, onSelect, onActivate, onMenu });
  latest.current = { onToggle, onCollapse, onRemove, onDelete, onDropNode, onSelect, onActivate, onMenu };
  const hasRemove = onRemove !== undefined;
  const hasDelete = onDelete !== undefined;
  const hasDrop = onDropNode !== undefined;
  const hasSelect = onSelect !== undefined;
  const hasActivate = onActivate !== undefined;
  return useMemo(
    () => ({
      onToggle: (node) => latest.current.onToggle(node),
      onCollapse: (id) => latest.current.onCollapse(id),
      onRemove: hasRemove ? (node) => latest.current.onRemove?.(node) : null,
      onDelete: hasDelete ? (node) => latest.current.onDelete?.(node) : null,
      onDropNode: hasDrop ? (dragged, target) => latest.current.onDropNode?.(dragged, target) : null,
      onSelect: hasSelect ? (node) => latest.current.onSelect?.(node) : null,
      onActivate: hasActivate ? (node) => latest.current.onActivate?.(node) : null,
      onMenu: (node, at) => latest.current.onMenu(node, at),
      removeLabel,
    }),
    [hasRemove, hasDelete, hasDrop, hasSelect, hasActivate, removeLabel],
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
 * A selectable row (see `LayerNode.selectable`) adds a second control beside
 * the box — its name, as a button that picks the item — so a row for one pin
 * is reached by Tab twice: once for whether it shows, once for picking it.
 * A row that can be closed or deleted has a right-click menu saying so.
 *
 * The dock section owns the header, collapse control, scrolling and hidden count.
 */
export function LayersPanel({
  title,
  id,
  tree,
  state,
  collapsed,
  onToggle,
  onCollapse,
  onRemove,
  removeLabel = "Remove",
  onDelete,
  onDropNode,
  selectedId = null,
  onSelect,
  onActivate,
}: Props): JSX.Element {
  // The one open menu: which row, and where. Owned here rather than per row so
  // there is only ever one, and so a row can be redrawn — or drop out of the
  // tree — without taking a menu's state with it.
  const [menu, setMenu] = useState<{ node: LayerNode; at: { x: number; y: number } } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const handlers = useStableHandlers(
    onToggle,
    onCollapse,
    onRemove,
    onDelete,
    onDropNode,
    onSelect,
    onActivate,
    (node, at) => setMenu({ node, at }),
    removeLabel,
  );
  // One object while none of the three has moved, so a render of the app that
  // touched none of them — a keystroke in a name field, say — leaves every
  // row, group and leaf alike, exactly as it was.
  const branch = useMemo(() => ({ state, collapsed, selectedId }), [state, collapsed, selectedId]);
  return (
    <>
      <ul className="layers-tree" id={`${id}-tree`} aria-label={title}>
        {tree.map((node) => (
          <LayerRow key={node.id} {...rowPropsFor(node, 1, branch, handlers)} />
        ))}
      </ul>
      {menu && (
        <RowMenu
          at={menu.at}
          title={rowName(menu.node)}
          icon={menu.node.icon}
          items={menuItemsFor(menu.node, handlers)}
          onClose={closeMenu}
        />
      )}
    </>
  );
}
