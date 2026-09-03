import type { CSSProperties, JSX } from "react";
import { hiddenCount, layerCheck } from "../layers";
import type { LayerNode, LayerState } from "../layers";
import { IconChevronDown, IconChevronRight, IconLayers } from "./icons";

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
}

interface RowProps {
  node: LayerNode;
  /** How deep the row sits, from 1. Drawn as indentation, nothing else. */
  depth: number;
  state: LayerState;
  collapsed: ReadonlySet<string>;
  onToggle: (node: LayerNode) => void;
  onCollapse: (id: string) => void;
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
 */
function LayerRow({ node, depth, state, collapsed, onToggle, onCollapse }: RowProps): JSX.Element {
  const check = layerCheck(node, state);
  const children = node.children ?? [];
  const group = children.length > 0;
  const expanded = group && !collapsed.has(node.id);

  return (
    <li className="layer-item">
      <div
        className={`layer-row ${check === "off" ? "is-off" : ""}`}
        style={{ "--layer-depth": depth } as CSSProperties}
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
            />
          ))}
        </ul>
      )}
    </aside>
  );
}
