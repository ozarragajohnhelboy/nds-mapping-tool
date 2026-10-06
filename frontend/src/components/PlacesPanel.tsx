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
  /** A row was dragged onto another — an item, a file or a folder onto a
   *  folder, a file or a heading — or "Move to…" picked it a place. */
  onDropNode: (draggedId: string, targetId: string) => void;
  /** Which drops are allowed — see places.canFileRow. */
  canDrop: (draggedId: string, targetId: string) => boolean;
  /** The picked row, by row id — see places.placeItemNodeId. */
  selectedId: string | null;
  /** A row was clicked: pick it — on the map and in Location details, where
   *  the thing it stands for can be picked there. */
  onSelect: (node: LayerNode) => void;
  /** A row's name was clicked once (DEV-398): after picking it, show it on
   *  the map — see LayersPanel.onFocus for what does not count. */
  onFocus: (node: LayerNode) => void;
  /** "Go to" was picked from a row's menu: fly the map to it. */
  onActivate: (node: LayerNode) => void;
  /** A row was renamed in place, from its menu — see LayersPanel.onRename for
   *  what the name has already been checked for. */
  onRename: (node: LayerNode, name: string) => void;
  /** "New folder" was picked: from a row's menu, with the row; from the menu
   *  on the panel's empty space, with null. See places.folderPlacement. */
  onNewFolder: (node: LayerNode | null) => void;
  /** A row to open for renaming, unasked — a folder just made. See
   *  LayersPanel.renameRequest. */
  renameRequest: { id: string; signal: number } | null;
  /** "Save place as…" was picked from a row's menu: write that row and
   *  everything under it as a file — Earth's own entry, on every row the
   *  file has a shape for. See LayersPanel.onExport. */
  onExport: (node: LayerNode) => void;
}

/**
 * Google Earth Pro's Places panel.
 *
 * The tree, the checkboxes, the × and the drag are all `LayersPanel` — the same
 * component that draws the basemap's layers, because these are the same rows
 * obeying the same rules, which is what the two workspace panels are
 * supposed to look like. What this panel has that Layers does not is a row per
 * item, and the gestures such a row answers to: click it to pick the thing it
 * stands for and bring it into view on the map, the way a card click in
 * Location details does (DEV-398), double-click to rename it where it stands,
 * right-click to go there, save it as a file of its own, rename it, make a
 * folder in it or delete it — or close it, when the row is an opened file.
 *
 * The rows are the file. Under each heading, folder and file the panel draws
 * the arrangement the export writes — see places.placesTree and
 * arrangement.ts — so what is on screen is what a client opens in Google
 * Earth, and a route, which the file leaves out, says so in its row.
 *
 * The panel's empty space takes a right-click too, for the folder alone; the
 * section's header carries the same "New folder" as a button, for whoever
 * would rather not right-click at all.
 *
 * There is no "open a file" control here, and that is deliberate. Earth has one
 * (File ▸ Open) because Earth has a menu bar; this app already has an upload
 * step in the sidebar that an analyst has been through before they ever look at
 * this panel, and a second way in would only raise the question of how the two
 * differ. They do not: a file uploaded in the sidebar lands here, in Temporary
 * Places, exactly as Earth's File ▸ Open lands one there.
 *
 * What the panel does own is the gesture that moves a row about: drag it onto
 * a folder to file it there, onto a file to file it with what the file
 * brought, onto a heading to put it at the top. A file dragged out of
 * Temporary Places and onto My Places becomes the analyst's own work — drawn,
 * editable, exported, and saved against their login so it is still there at
 * the next sign-in — and so does anything else that crosses. That is Earth's
 * own gesture, and the reason Earth's two headings are worth having rather
 * than one flat list.
 *
 * The picked folder is where new work goes. Clicking it again or pressing
 * Esc clears the selection.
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
  canDrop,
  selectedId,
  onSelect,
  onFocus,
  onActivate,
  onRename,
  onNewFolder,
  renameRequest,
  onExport,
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
      canDrop={canDrop}
      selectedId={selectedId}
      onSelect={onSelect}
      onFocus={onFocus}
      onActivate={onActivate}
      onRename={onRename}
      onNewFolder={onNewFolder}
      renameRequest={renameRequest}
      onExport={onExport}
      // "Close" rather than "Delete": Earth's own word for taking a file out of
      // Temporary Places, and the honest one — the file on disk is not touched,
      // and uploading it again brings the row straight back.
      removeLabel="Close"
    />
  );
}
