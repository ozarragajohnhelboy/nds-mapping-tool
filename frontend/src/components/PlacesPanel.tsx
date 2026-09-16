import type { JSX } from "react";
import { LayersPanel } from "./LayersPanel";
import type { LayerNode, LayerState } from "../layers";

interface Props {
  /** The two roots and everything under them — see places.placesTree. */
  tree: LayerNode[];
  state: LayerState;
  collapsed: ReadonlySet<string>;
  onToggle: (node: LayerNode) => void;
  onCollapse: (id: string) => void;
  /** A file row's × was pressed, or "Close" picked from its menu. */
  onRemove: (node: LayerNode) => void;
  /** "Delete" picked from an item's or a group's menu. */
  onDelete: (node: LayerNode) => void;
  /** A row was dragged onto another — an opened file onto My Places. */
  onDropNode: (draggedId: string, targetId: string) => void;
  /** The picked row, by row id — see places.placeItemNodeId. */
  selectedId: string | null;
  /** A row was clicked: pick it — on the map and in Location details, where
   *  the thing it stands for can be picked there. */
  onSelect: (node: LayerNode) => void;
  /** "Go to" was picked from a row's menu: fly the map to it. */
  onActivate: (node: LayerNode) => void;
  /** A row was renamed in place, from its menu — see LayersPanel.onRename for
   *  what the name has already been checked for. */
  onRename: (node: LayerNode, name: string) => void;
}

/**
 * Google Earth Pro's Places panel.
 *
 * The tree, the checkboxes, the × and the drag are all `LayersPanel` — the same
 * component that draws the basemap's layers, because these are the same rows
 * obeying the same rules, which is what the two workspace panels are
 * supposed to look like. What this panel has that Layers does not is a row per
 * item, and the gestures such a row answers to: click it to pick the thing it
 * stands for, double-click to rename it where it stands, right-click to go
 * there, rename it or delete it — or close it, when the row is an opened file.
 *
 * There is no "open a file" control here, and that is deliberate. Earth has one
 * (File ▸ Open) because Earth has a menu bar; this app already has an upload
 * step in the sidebar that an analyst has been through before they ever look at
 * this panel, and a second way in would only raise the question of how the two
 * differ. They do not: a file uploaded in the sidebar lands here, in Temporary
 * Places, exactly as Earth's File ▸ Open lands one there.
 *
 * What the panel does own is the gesture that moves a file *out* of Temporary
 * Places: drag its row onto My Places and it becomes the analyst's own work —
 * drawn, editable, exported, and saved against their login so it is still there
 * at the next sign-in. That is Earth's own gesture, and the reason Earth's two
 * headings are worth having rather than one flat list.
 */
export function PlacesPanel({
  tree,
  state,
  collapsed,
  onToggle,
  onCollapse,
  onRemove,
  onDelete,
  onDropNode,
  selectedId,
  onSelect,
  onActivate,
  onRename,
}: Props): JSX.Element {
  return (
    <LayersPanel
      title="Places"
      id="places"
      tree={tree}
      state={state}
      collapsed={collapsed}
      onToggle={onToggle}
      onCollapse={onCollapse}
      onRemove={onRemove}
      onDelete={onDelete}
      onDropNode={onDropNode}
      selectedId={selectedId}
      onSelect={onSelect}
      onActivate={onActivate}
      onRename={onRename}
      // "Close" rather than "Delete": Earth's own word for taking a file out of
      // Temporary Places, and the honest one — the file on disk is not touched,
      // and uploading it again brings the row straight back.
      removeLabel="Close"
    />
  );
}
