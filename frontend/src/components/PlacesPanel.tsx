import { useRef } from "react";
import type { JSX } from "react";
import { LayersPanel } from "./LayersPanel";
import type { LayerNode, LayerState } from "../layers";
import { IconFolder, IconSpinner, IconUpload } from "./icons";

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
  /**
   * Files were picked. Plural because the picker takes several at once and each
   * one becomes a row of its own — the same thing as opening them one after
   * another, minus four trips through the file dialog.
   */
  onOpenFiles: (files: File[]) => void;
  /** A file is being parsed. The button says so and refuses a second pick, so a
   *  slow KMZ cannot be queued up behind itself by an impatient double-click. */
  busy: boolean;
}

/**
 * Google Earth Pro's Places panel.
 *
 * The tree, the checkboxes and the × are all `LayersPanel` — the same component
 * that draws the basemap's layers, because these are the same rows obeying the
 * same rules, which is what the two panels stacked in the corner are supposed to
 * look like. What this adds is the one thing Layers has no use for: a way to put
 * a file *into* the tree.
 *
 * That control sits in the header strip rather than among the rows. The header
 * is the only part of the panel on screen when it is rolled up — which is how it
 * starts — and an "Open file" button hidden behind the triangle that has to be
 * pressed before you can find it would be a button nobody found.
 *
 * Earth reaches this through File ▸ Open and drops the result into Temporary
 * Places. There is no menu bar here to hang that off, so the panel that holds
 * the files is also the panel that opens them, which is the shorter walk anyway.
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
  onOpenFiles,
  busy,
}: Props): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <>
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
        // "Close" rather than "Delete": Earth's own word for taking a file out
        // of Temporary Places, and the honest one — the file on disk is not
        // touched, and opening it again brings the row straight back.
        removeLabel="Close"
        headerAction={
          <button
            type="button"
            className="layers-head-action"
            onClick={() => inputRef.current?.click()}
            disabled={busy}
            title="Open a KMZ or KML file into Temporary Places"
            aria-label="Open a KMZ or KML file into Temporary Places"
          >
            {busy ? <IconSpinner size={12} /> : <IconUpload size={12} />}
            Open
          </button>
        }
      />
      <input
        ref={inputRef}
        type="file"
        accept=".kmz,.kml"
        multiple
        style={{ display: "none" }}
        onChange={(event) => {
          const picked = Array.from(event.target.files ?? []);
          if (picked.length > 0) onOpenFiles(picked);
          // Cleared so picking the very same file again still fires a change —
          // re-opening a file you have just closed is an ordinary thing to do.
          event.target.value = "";
        }}
      />
    </>
  );
}
