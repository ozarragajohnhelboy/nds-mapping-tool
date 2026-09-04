import type { JSX } from "react";
import { LayersPanel } from "./LayersPanel";
import type { LayerNode, LayerState } from "../layers";
import { IconFolder, IconSpinner } from "./icons";

interface Props {
  /** The two roots and everything under them — see places.placesTree. */
  tree: LayerNode[];
  state: LayerState;
  collapsed: ReadonlySet<string>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onToggle: (node: LayerNode) => void;
  onCollapse: (id: string) => void;
  /** A file row's × was pressed. */
  onRemove: (node: LayerNode) => void;
  /** A row was dragged onto another — an opened file onto My Places. */
  onDropNode: (draggedId: string, targetId: string) => void;
  /** A file is being read, or My Places is being saved. Shown in the header so
   *  the panel says why a row has not appeared yet. */
  busy: boolean;
}

/**
 * Google Earth Pro's Places panel.
 *
 * The tree, the checkboxes, the × and the drag are all `LayersPanel` — the same
 * component that draws the basemap's layers, because these are the same rows
 * obeying the same rules, which is what the two panels stacked in the corner are
 * supposed to look like.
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
  open,
  onOpenChange,
  onToggle,
  onCollapse,
  onRemove,
  onDropNode,
  busy,
}: Props): JSX.Element {
  return (
    <LayersPanel
      title="Places"
      id="places"
      icon={<IconFolder size={14} />}
      hiddenNote="Rows switched off in this panel — nothing has been deleted, and the export is unaffected"
      tree={tree}
      state={state}
      collapsed={collapsed}
      open={open}
      onOpenChange={onOpenChange}
      onToggle={onToggle}
      onCollapse={onCollapse}
      onRemove={onRemove}
      onDropNode={onDropNode}
      // "Close" rather than "Delete": Earth's own word for taking a file out of
      // Temporary Places, and the honest one — the file on disk is not touched,
      // and uploading it again brings the row straight back.
      removeLabel="Close"
      headerAction={
        busy ? (
          <span className="layers-head-busy" role="status" aria-label="Working">
            <IconSpinner size={12} />
          </span>
        ) : undefined
      }
    />
  );
}
