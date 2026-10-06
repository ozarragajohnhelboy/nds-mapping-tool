import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, DragEvent, JSX, MouseEvent } from "react";
import { useStableHandlers } from "../hooks/useStableHandlers";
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
   * A row was dragged onto another — by node id, dragged first — or picked
   * for it from "Move to…" in the dragged row's menu.
   *
   * Only ever fires between a node marked `draggable` and one marked
   * `dropTarget` that `canDrop` allows, so a panel that marks neither
   * (Layers) can never see it.
   */
  onDropNode?: (draggedId: string, targetId: string) => void;
  /**
   * Whether one row may be dropped on another, both by id. What decides
   * whether a target lights up under a drag, whether the drop lands, and
   * which rows "Move to…" lists. Left out, every marked target takes every
   * marked row — the rule a panel has to state is the caller's, since only
   * the caller knows what a row holds (see places.canFileRow).
   */
  canDrop?: (draggedId: string, targetId: string) => boolean;
  /**
   * Which selectable row is the picked one, by id — drawn lit, and scrolled
   * into view when it changes, so a pin picked on the map is found in the
   * tree without hunting for it.
   */
  selectedId?: string | null;
  /** A selectable row's name was clicked: pick the thing it stands for. A
   *  right-click picks it too, before its menu opens. */
  onSelect?: (node: LayerNode) => void;
  /**
   * A selectable row's name was clicked once — or Enter or Space pressed on
   * it: bring what it stands for into view (DEV-398). Called after onSelect,
   * and only for that gesture: a right-click picks the row without it, and so
   * does the checkbox, the triangle, the ×, the menu and the rename field.
   */
  onFocus?: (node: LayerNode) => void;
  /** Go to a selectable row on the map: "Go to" from its menu, or a
   *  double-click on the name of a row that cannot be renamed. */
  onActivate?: (node: LayerNode) => void;
  /**
   * A row was renamed in place: the node, and the name typed over it. Only
   * ever offered on a node marked `renamable` — from its menu, or by a
   * double-click on its name — and only ever called with a name worth having:
   * trimmed, never empty, and never the name the row already wore, so the
   * caller records a step for a rename and not for a field that was opened
   * and closed again.
   */
  onRename?: (node: LayerNode, name: string) => void;
  /**
   * "New folder" was picked — from a row's menu, with that row, or from the
   * menu on the panel's empty space, with null. Where the folder goes is the
   * caller's to decide from the row (see places.folderPlacement); offering
   * it at all is what this prop decides, so a panel over Google's basemap,
   * which passes nothing, never grows the entry.
   */
  onNewFolder?: (node: LayerNode | null) => void;
  /**
   * A row whose name should be opened for editing as if Rename had been
   * picked from its menu — a folder just made, say, which Earth hands over
   * with its name already selected for typing. The row's id, and a counter
   * so the same row can be asked for twice running.
   */
  renameRequest?: { id: string; signal: number } | null;
  /**
   * "Save place as…" was picked from a row's menu — Google Earth's own entry,
   * on every row it offers it on: write that row and everything under it as
   * a file. Offered on rows marked `exportable`; a panel that passes nothing
   * never grows the entry.
   */
  onExport?: (node: LayerNode) => void;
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
  onFocus: ((node: LayerNode) => void) | null;
  onActivate: ((node: LayerNode) => void) | null;
  onRename: ((node: LayerNode, name: string) => void) | null;
  onNewFolder: ((node: LayerNode | null) => void) | null;
  onExport: ((node: LayerNode) => void) | null;
  /** A row was right-clicked: open its menu there. */
  onMenu: (node: LayerNode, at: { x: number; y: number }) => void;
  /** "Rename" was picked from a row's menu: turn its name into a field. */
  onBeginRename: (node: LayerNode) => void;
  /** The field is done with, whether or not it changed anything. */
  onEndRename: () => void;
  /** "Move to…" was picked from a row's menu: list where it can go. */
  onMoveMenu: (node: LayerNode) => void;
  /** A row was picked up, and put down again wherever it landed. */
  onDragBegin: (node: LayerNode) => void;
  onDragEnd: () => void;
  /** The panel's `canDrop`, for the drop itself, which knows what was dragged. */
  canDrop: ((draggedId: string, targetId: string) => boolean) | null;
  /** The same, asked about the drag in progress — for dragover, which does
   *  not know what is being dragged, only that something is. */
  mayDrop: (targetId: string) => boolean;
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
  /** Whether this row's name is currently a field being typed into. */
  renaming: boolean;
  /**
   * What a group needs to draw its children, and what a leaf is not given:
   * handed only to rows with a branch beneath them, so that the hundreds of
   * leaves in a long list are untouched by a change to any of these — a
   * checkbox ticked elsewhere, a group rolled up, a different row picked, a
   * name opened for editing.
   */
  branch: {
    state: LayerState;
    collapsed: ReadonlySet<string>;
    selectedId: string | null;
    renamingId: string | null;
  } | null;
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

/** Whether a row opens: it has rows beneath it, or will have once they arrive
 *  (`expandable`). */
const isGroup = (node: LayerNode): boolean =>
  (node.children?.length ?? 0) > 0 || node.expandable === true;

/** A child's props, from what its parent knows. */
function rowPropsFor(
  node: LayerNode,
  depth: number,
  branch: NonNullable<RowProps["branch"]>,
  handlers: RowHandlers,
): RowProps {
  const group = isGroup(node);
  return {
    node,
    depth,
    check: layerCheck(node, branch.state),
    expanded: group && isExpanded(node, branch.collapsed),
    selected: node.selectable === true && branch.selectedId === node.id,
    renaming: node.renamable === true && branch.renamingId === node.id,
    branch: group ? branch : null,
    handlers,
  };
}

/** What a row is called to a screen reader: its label, with the count a group
 *  wears after it — "Pins (12)" — so the box and the name read the same. */
const rowName = (node: LayerNode): string =>
  (node.count !== undefined ? `${node.label} (${node.count})` : node.label) +
  (node.note ? ` — ${node.note}` : "");

/** What a row's menu offers, in the order it lists them: going to the row on
 *  the map, renaming it, making a folder, then whichever of closing and
 *  deleting the row allows — the harmless entries above the one that takes
 *  something away. Empty for a row that can do none of it, which gets no
 *  menu at all rather than an empty one. The panel's empty space (`null`)
 *  offers the folder alone. */
function menuItemsFor(node: LayerNode | null, handlers: RowHandlers): RowMenuItem[] {
  const items: RowMenuItem[] = [];
  if (node?.selectable && handlers.onActivate) {
    const activate = handlers.onActivate;
    items.push({ label: "Go to", onPick: () => activate(node) });
  }
  if (node?.exportable && handlers.onExport) {
    const save = handlers.onExport;
    items.push({ label: "Save place as…", onPick: () => save(node) });
  }
  if (node?.renamable && handlers.onRename) {
    items.push({ label: "Rename", onPick: () => handlers.onBeginRename(node) });
  }
  if (handlers.onNewFolder) {
    const newFolder = handlers.onNewFolder;
    items.push({ label: "New folder", onPick: () => newFolder(node) });
  }
  if (!node) return items;
  // The keyboard's way of dragging: for whoever cannot, or would rather not.
  if (node.draggable && handlers.onDropNode) {
    items.push({ label: "Move to…", onPick: () => handlers.onMoveMenu(node) });
  }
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
 * Where a row can be moved to, for its "Move to…" menu: every row that takes
 * a drop and would take this one, in the order the tree draws them and as
 * deep as they sit, so the list reads like the tree does. The row itself is
 * never offered — a row cannot be put inside itself.
 */
function moveTargetsFor(
  tree: LayerNode[],
  node: LayerNode,
  handlers: RowHandlers,
  canDrop: ((draggedId: string, targetId: string) => boolean) | undefined,
): RowMenuItem[] {
  const drop = handlers.onDropNode;
  if (!drop) return [];
  const items: RowMenuItem[] = [];
  const walk = (nodes: LayerNode[], depth: number) => {
    for (const target of nodes) {
      if (
        target.dropTarget &&
        target.id !== node.id &&
        (canDrop ? canDrop(node.id, target.id) : true)
      ) {
        items.push({
          label: rowName(target),
          indent: depth,
          onPick: () => drop(node.id, target.id),
        });
      }
      if (target.children?.length) walk(target.children, depth + 1);
    }
  };
  walk(tree, 0);
  return items;
}

/**
 * A row's name as a field, while it is being typed over.
 *
 * Google Earth's rename: the label turns into a box holding the current name,
 * all of it selected so that typing replaces it. Enter keeps what was typed
 * and Esc puts the old name back — and so does a name that is nothing but
 * blanks, since a row with no name is a row nobody can find again. A click
 * anywhere else, the ordinary way to stop typing, keeps what was typed too.
 *
 * What it hands back is already trimmed, and it hands back nothing at all for
 * a name that is empty or unchanged: the caller is only told about a rename
 * when one happened, and never has to ask.
 */
function RenameField({
  name,
  onFinish,
}: {
  name: string;
  onFinish: (renamed: string | null) => void;
}): JSX.Element {
  const [draft, setDraft] = useState(name);
  const inputRef = useRef<HTMLInputElement>(null);
  // Answered once. Enter and Esc both take the field away, and taking a
  // focused field away can fire its blur on the way out — a second answer
  // from that blur would commit a rename Esc had just cancelled.
  const done = useRef(false);
  const finish = (renamed: string | null) => {
    if (done.current) return;
    done.current = true;
    onFinish(renamed);
  };
  const commit = () => {
    const typed = draft.trim();
    finish(typed === "" || typed === name ? null : typed);
  };

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  return (
    <input
      ref={inputRef}
      type="text"
      className="layer-rename-input"
      aria-label={`Rename ${name}`}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          // Kept to the field. Committing hands the focus back to the row's
          // name before the key is done with, and the browser would then
          // press that button with the same Enter — picking the row again,
          // letting go of a picked folder, and flying the map to an item
          // (DEV-398) — for a key that only meant "keep this name".
          event.preventDefault();
          commit();
        } else if (event.key === "Escape") {
          // Esc is also the app's "drop the pick" key. Stopping it here means
          // the first Esc only puts the old name back and leaves the row picked.
          event.stopPropagation();
          finish(null);
        }
      }}
    />
  );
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
 * While a row is being renamed — from its menu, or by a double-click on its
 * name — the name, button or label text, gives way to a field in the same
 * place (see RenameField); the checkbox stays, standing alone and named by
 * the row as it is on a selectable row, since a field cannot sit inside a
 * label without the label claiming the clicks on it.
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
  renaming,
  branch,
  handlers,
}: RowProps): JSX.Element {
  const children = node.children ?? [];
  const group = isGroup(node);
  // Whether a droppable row currently has something over it. Per row, and only
  // ever true on the row under the pointer, so the panel shows exactly one
  // place the file would land.
  const [over, setOver] = useState(false);
  const { onDropNode, onRemove, onDelete, onSelect, onFocus, onActivate, onRename, removeLabel } =
    handlers;
  const takesDrop = node.dropTarget === true && onDropNode !== null;
  // Not while its name is a field: a drag that starts inside a text box is
  // the browser's way of selecting text, and a row that picked itself up
  // instead would make the field impossible to select in.
  const canDrag = node.draggable === true && onDropNode !== null && !renaming;
  // A removable node with nothing in it is still a row that can be closed — an
  // opened file that turned out to hold nothing this map can draw is exactly
  // the file somebody most wants to be rid of.
  const removable = node.removable === true && onRemove !== null;
  const deletable = node.deletable === true && onDelete !== null;
  const selectable = node.selectable === true && onSelect !== null;
  const renamable = node.renamable === true && onRename !== null;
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

  // When the rename field goes, the focus it held goes with it — to the body,
  // from where Tab starts over at the top of the page. Put it back on the
  // row's name, which is where a keyboard user was when they opened the menu.
  // Only when nothing else has taken it: a click on another row is what ended
  // the rename in the mouse's case, and that row is where the focus belongs.
  const wasRenaming = useRef(renaming);
  useEffect(() => {
    if (wasRenaming.current && !renaming && document.activeElement === document.body) {
      rowRef.current?.querySelector<HTMLElement>(".layer-pick")?.focus();
    }
    wasRenaming.current = renaming;
  }, [renaming]);

  const count = (
    <>
      {node.count !== undefined && (
        <>
          {" "}
          <span className="layer-count">({node.count})</span>
        </>
      )}
      {/* What the row is not — "not exported" on a route. Part of the row's
          name, so the checkbox and the pick say it too. */}
      {node.note && (
        <>
          {" "}
          <span className="layer-note">— {node.note}</span>
        </>
      )}
    </>
  );

  /** The row's checkbox. Named by the row itself wherever no label wraps it —
   *  beside a name that is a button, or beside a name that is a field. */
  const checkbox = (named: boolean) => (
    <input
      type="checkbox"
      className="layer-check"
      aria-label={named ? rowName(node) : undefined}
      checked={check === "on"}
      disabled={node.disabled}
      // The in-between state is a property, not an attribute — there is no
      // markup for it — so it is written onto the element each render rather
      // than passed as a prop.
      ref={(el) => {
        if (el) el.indeterminate = check === "mixed";
      }}
      onChange={() => handlers.onToggle(node)}
    />
  );

  return (
    <li className={`layer-item ${node.wrapNames ? "wraps-names" : ""}`}>
      <div
        ref={rowRef}
        className={`layer-row ${check === "off" ? "is-off" : ""} ${
          canDrag ? "is-draggable" : ""
        } ${over ? "is-drop-over" : ""} ${selected ? "is-selected" : ""} ${
          node.muted ? "is-muted" : ""
        }`}
        style={{ "--layer-depth": depth } as CSSProperties}
        draggable={canDrag || undefined}
        // A right-click picks the row, as it does in Google Earth and in every
        // file manager, and opens its menu there. A row with nothing to offer
        // gets the browser's own. Stopped here so the panel's empty-space
        // menu, further out, does not open over this one. The row already
        // picked is left as it is: a pick repeated is how the app lets go of a
        // row (see App.pickPlaceRow), and a right-click is not asking for that.
        onContextMenu={
          hasMenu
            ? (event: MouseEvent) => {
                event.preventDefault();
                event.stopPropagation();
                if (selectable && !selected) onSelect(node);
                handlers.onMenu(node, { x: event.clientX, y: event.clientY });
              }
            : undefined
        }
        onDragStart={
          canDrag
            ? (event: DragEvent) => {
                event.dataTransfer.setData(NODE_MIME, node.id);
                event.dataTransfer.effectAllowed = "move";
                // The panel keeps which row is being dragged, because the
                // data itself is sealed until the drop: dragover may read the
                // types but not the id, and the id is what says whether a
                // row may take it.
                handlers.onDragBegin(node);
              }
            : undefined
        }
        onDragEnd={canDrag ? () => handlers.onDragEnd() : undefined}
        onDragOver={
          takesDrop
            ? (event: DragEvent) => {
                // Only for a drag carrying one of our rows. Without the type
                // check the heading would light up for a file dragged in from
                // the desktop, which it has nothing to do with. And only for
                // a row it may take: a folder over its own contents gets no
                // light and no drop.
                if (!event.dataTransfer.types.includes(NODE_MIME)) return;
                if (!handlers.mayDrop(node.id)) return;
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
                if (handlers.canDrop && !handlers.canDrop(dragged, node.id)) return;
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

        {renaming && onRename ? (
          <>
            {checkbox(true)}
            {/* The field takes the name's place and nothing else's: the icon
                stays ahead of it and the count after it, since neither is
                part of what is being typed — "Pins (12)" renamed is the word,
                not the number. */}
            <span className="layer-rename">
              {node.icon ? <span className="layer-icon">{node.icon}</span> : null}
              <RenameField
                name={node.label}
                onFinish={(renamed) => {
                  if (renamed !== null) onRename(node, renamed);
                  handlers.onEndRename();
                }}
              />
              {count}
            </span>
          </>
        ) : selectable ? (
          <>
            {checkbox(true)}
            <button
              type="button"
              className="layer-pick"
              title={node.hint}
              aria-current={selected || undefined}
              // The second click of a double-click is not a second pick: it
              // is on its way to the rename below, and a pick repeated on the
              // picked row lets go of it (see App.pickPlaceRow) — which is a
              // click, not half of one. Nor is it a second trip to the row on
              // the map: the first click has already gone there.
              onClick={(event: MouseEvent) => {
                if (event.detail > 1) return;
                onSelect(node);
                onFocus?.(node);
              }}
              // A double-click on the name opens it for renaming — the same
              // field the menu's Rename opens, reached the way a file's name
              // is in a file manager. The row is picked on the way, in case
              // the first click let go of it. A row that cannot be renamed
              // keeps Earth's fly-to on the gesture instead.
              onDoubleClick={
                renamable
                  ? () => {
                      if (!selected) onSelect(node);
                      handlers.onBeginRename(node);
                    }
                  : onActivate
                    ? () => onActivate(node)
                    : undefined
              }
            >
              {node.icon ? <span className="layer-icon">{node.icon}</span> : null}
              <span className="layer-name">{node.label}</span>
              {count}
            </button>
          </>
        ) : (
          <label className="layer-label" title={node.hint}>
            {checkbox(false)}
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

      {/* Under the row and ahead of its branch, open or shut: the one place
          the row can say it is loading, or could not be. Indented past the
          row's triangle and box, so it reads as the row's own. */}
      {node.status && (
        <div className="layer-status" style={{ "--layer-depth": depth } as CSSProperties}>
          {node.status}
        </div>
      )}

      {group && expanded && branch && children.length > 0 && (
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
 * A row that can be gone to, renamed, closed or deleted has a right-click
 * menu saying so; "Rename", like a double-click on the name, turns the name
 * into a field where it stands. A panel that can grow folders offers "New
 * folder" on every row and on its empty space besides.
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
  onFocus,
  onActivate,
  onRename,
  onNewFolder,
  onExport,
  canDrop,
  renameRequest = null,
}: Props): JSX.Element {
  // The one open menu: which row — or none, for the panel's empty space —
  // and where; and whether it is the row's own menu or the list of places
  // "Move to…" opens onto. Owned here rather than per row so there is only
  // ever one, and so a row can be redrawn — or drop out of the tree — without
  // taking a menu's state with it.
  const [menu, setMenu] = useState<{
    node: LayerNode | null;
    at: { x: number; y: number };
    move?: boolean;
  } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  // Where the last menu opened, for the list "Move to…" reopens in its place
  // — the menu has already put itself away by the time the pick is answered.
  const menuAt = useRef({ x: 0, y: 0 });
  // Which row is being dragged, while one is. A ref rather than state: it is
  // read inside dragover, which fires many times a second, and nothing is
  // drawn from it — the row under the pointer draws its own light.
  const dragging = useRef<string | null>(null);
  // The one row being renamed, by id, for the same reasons: one field at a
  // time, and a field that outlives a redraw of its row.
  const [renamingId, setRenamingId] = useState<string | null>(null);
  // Asked for from outside — a folder just made opens with its name ready to
  // type over. Answered on the counter, not the id, so the same row can be
  // asked for again after the field has been closed.
  useEffect(() => {
    if (renameRequest) setRenamingId(renameRequest.id);
  }, [renameRequest]);
  // The app writes these inline — a fresh function every render — and a fresh
  // function would redraw every memoized row. So the rows get stable wrappers
  // instead, rebuilt only when a callback appears or disappears (which is what
  // decides whether a row draws its × at all, or its name as a button), and
  // the label rides along so that a row's handlers are still one object.
  const stable = useStableHandlers({
    onToggle,
    onCollapse,
    onRemove,
    onDelete,
    onDropNode,
    onSelect,
    onFocus,
    onActivate,
    onRename,
    onNewFolder,
    onExport,
    canDrop,
    onMenu: (node: LayerNode, at: { x: number; y: number }) => {
      menuAt.current = at;
      setMenu({ node, at });
    },
    onBeginRename: (node: LayerNode) => setRenamingId(node.id),
    onEndRename: () => setRenamingId(null),
    // Reopened where the row's menu was, as the list of places it can go.
    onMoveMenu: (node: LayerNode) => setMenu({ node, at: menuAt.current, move: true }),
    onDragBegin: (node: LayerNode) => {
      dragging.current = node.id;
    },
    onDragEnd: () => {
      dragging.current = null;
    },
    mayDrop: (targetId: string) =>
      canDrop ? dragging.current !== null && canDrop(dragging.current, targetId) : true,
  });
  const handlers = useMemo<RowHandlers>(() => ({ ...stable, removeLabel }), [stable, removeLabel]);
  // One object while none of the four has moved, so a render of the app that
  // touched none of them — a keystroke in a name field, say — leaves every
  // row, group and leaf alike, exactly as it was.
  const branch = useMemo(
    () => ({ state, collapsed, selectedId, renamingId }),
    [state, collapsed, selectedId, renamingId],
  );
  return (
    <>
      {/* The shell fills whatever of the section the rows do not, so a
          right-click on the empty space under the last row is a right-click
          on the panel — Earth's "add a folder here" — and not on nothing. A
          row's own right-click never reaches it (see the row). */}
      <div
        className="layers-tree-shell"
        onContextMenu={
          onNewFolder
            ? (event: MouseEvent) => {
                event.preventDefault();
                const at = { x: event.clientX, y: event.clientY };
                menuAt.current = at;
                setMenu({ node: null, at });
              }
            : undefined
        }
      >
        <ul className="layers-tree" id={`${id}-tree`} aria-label={title}>
          {tree.map((node) => (
            <LayerRow key={node.id} {...rowPropsFor(node, 1, branch, handlers)} />
          ))}
        </ul>
      </div>
      {menu && menu.move && menu.node ? (
        // Keyed apart from the row's own menu, so the list mounts afresh —
        // measured for its own height and clamped to the window, with the
        // focus on its first entry.
        <RowMenu
          key="move"
          at={menu.at}
          title={`Move ${rowName(menu.node)} to…`}
          icon={menu.node.icon}
          items={moveTargetsFor(tree, menu.node, handlers, canDrop)}
          onClose={closeMenu}
        />
      ) : menu ? (
        <RowMenu
          key="row"
          at={menu.at}
          title={menu.node ? rowName(menu.node) : title}
          icon={menu.node?.icon}
          items={menuItemsFor(menu.node, handlers)}
          onClose={closeMenu}
        />
      ) : null}
    </>
  );
}
