import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PlacesPanel } from "./PlacesPanel";
import {
  canFileRow,
  EMPTY_PLACE_DOC,
  EMPTY_SHELF,
  placeArrangementId,
  placeFileId,
  placeFolderId,
  placeItemId,
  placesTree,
  PLACE_ROOT,
} from "../places";
import type { PlaceContainer, PlaceDoc, PlaceFile, PlaceFolder, PlaceHome, PlaceShelf } from "../places";
import { toggleLayer } from "../layers";
import type { LayerNode, LayerState } from "../layers";
import { newPath, newPin, newRoute } from "../types";

/**
 * A file and the one pin it brought.
 *
 * The pin goes in the document; the file is a row *over* its id. Keeping the
 * two apart in the fixture is the point — it is the whole shape of the model.
 */
function opened(name: string, id = name, home: PlaceHome = "temporary") {
  const pin = newPin(1, 2, name, "ylw");
  const file: PlaceFile = { id, name, openedAt: 1, home, items: [pin.id] };
  return { file, pin };
}

/** The document a set of opened files implies, plus any loose work. */
function docOf(files: ReturnType<typeof opened>[], loose: PlaceDoc = EMPTY_PLACE_DOC): PlaceDoc {
  return { ...loose, pins: [...loose.pins, ...files.map((entry) => entry.pin)] };
}

/** A file, as somewhere an item can be filed — see places.PlaceContainer. */
const inFile = (id: string): PlaceContainer => ({ type: "file", id });
const MINE: PlaceContainer = { type: "heading", home: "mine" };

const ICONS = {
  folder: () => undefined,
  file: () => undefined,
  pins: () => undefined,
  polygons: () => undefined,
  paths: () => undefined,
  cameras: () => undefined,
  icons: () => undefined,
  routes: () => undefined,
};

/**
 * The panel wired to state the way App wires it — the toggling rules live in
 * layers.ts and the tree in places.ts, and the point of most of these is that
 * the pieces meet.
 */
function Harness({
  files = [],
  doc,
  folders = [],
  selectedId = null,
  onRemove = () => {},
  onDelete = () => {},
  onDropNode = () => {},
  onSelect = () => {},
  onFocus = () => {},
  onActivate = () => {},
  onRename = () => {},
  onNewFolder = () => {},
  renameRequest = null,
  onExport = () => {},
}: {
  files?: ReturnType<typeof opened>[];
  doc?: PlaceDoc;
  folders?: PlaceFolder[];
  selectedId?: string | null;
  onRemove?: (node: LayerNode) => void;
  onDelete?: (node: LayerNode) => void;
  onDropNode?: (draggedId: string, targetId: string) => void;
  onSelect?: (node: LayerNode) => void;
  onFocus?: (node: LayerNode) => void;
  onActivate?: (node: LayerNode) => void;
  onRename?: (node: LayerNode, name: string) => void;
  onNewFolder?: (node: LayerNode | null) => void;
  renameRequest?: { id: string; signal: number } | null;
  onExport?: (node: LayerNode) => void;
}) {
  const [state, setState] = useState<LayerState>({});
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const shelf: PlaceShelf = { ...EMPTY_SHELF, files: files.map((entry) => entry.file), folders };
  return (
    <PlacesPanel
      tree={placesTree(shelf, doc ?? docOf(files), ICONS)}
      state={state}
      collapsed={collapsed}
      onToggle={(node) => setState((was) => toggleLayer(node, was))}
      onCollapse={(id) =>
        setCollapsed((was) => {
          const next = new Set(was);
          if (!next.delete(id)) next.add(id);
          return next;
        })
      }
      onRemove={onRemove}
      onDelete={onDelete}
      onDropNode={onDropNode}
      canDrop={(draggedId, targetId) => canFileRow(shelf, draggedId, targetId)}
      selectedId={selectedId}
      onSelect={onSelect}
      onFocus={onFocus}
      onActivate={onActivate}
      onRename={onRename}
      onNewFolder={onNewFolder}
      renameRequest={renameRequest}
      onExport={onExport}
    />
  );
}

/**
 * A row's checkbox by the name the row reads. A group's is named with its
 * count on the end — "a.kmz (1)", "Pins (2)" — and the count is the
 * document's business rather than the test's, so a bare name matches it too.
 */
const box = (name: string) =>
  screen.getByRole("checkbox", {
    name: (found) => found === name || found.startsWith(`${name} (`),
  });
const row = (name: string) => box(name).closest(".layer-row") as HTMLElement;
/** An item row's name — the button that picks it. */
const pick = (name: string) => screen.getByRole("button", { name });
const expand = (name: string) =>
  userEvent.click(screen.getByRole("button", { name: `Expand ${name}` }));

/** A dataTransfer good enough for the handlers under test. */
function transfer() {
  const store = new Map<string, string>();
  return {
    types: [] as string[],
    effectAllowed: "",
    dropEffect: "",
    setData(type: string, value: string) {
      store.set(type, value);
      this.types = [...store.keys()];
    },
    getData: (type: string) => store.get(type) ?? "",
  };
}

describe("the places panel", () => {
  it("draws Earth's two headings", () => {
    render(<Harness />);
    expect(box("My Places")).toBeInTheDocument();
    expect(box("Temporary Places")).toBeInTheDocument();
  });

  it("lists every uploaded file, not just the last one", () => {
    render(<Harness files={[opened("first.kmz"), opened("second.kmz")]} />);
    expect(box("first.kmz")).toBeInTheDocument();
    expect(box("second.kmz")).toBeInTheDocument();
  });

  it("keeps a file's name as its own row under My Places", () => {
    render(<Harness files={[opened("kept.kmz", "kept", "mine")]} />);
    const mine = box("My Places").closest(".layer-item")!;
    expect(mine.textContent).toContain("kept.kmz");
  });

  /* There is no header to unroll from any more: the panel is a tab of the
     details drawer, and reaching it is the drawer's business — see App's tests
     for the tab that opens it. */

  it("offers no way to open a file of its own — the sidebar does that", () => {
    render(<Harness />);
    expect(screen.queryByRole("button", { name: /open a kmz/i })).not.toBeInTheDocument();
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });

  /* "Reading file…" is said under the drawer's title now rather than in a
     header strip this panel no longer has — see PinPanel's tests for the note a
     tab puts there. */

  it("says how much a file and each of the folders the export gives it hold", () => {
    const a = opened("a.kmz");
    const line = newPath([{ lat: 0, lon: 0 }], "Fence line");
    a.file.items.push(line.id);
    render(<Harness files={[a]} doc={{ ...docOf([a]), paths: [line] }} />);
    expect(box("a.kmz")).toHaveAccessibleName("a.kmz (2)");
    // The pin made here goes in TMC; a path drawn where there is no camera
    // goes to the trailing Paths folder — the file's own folders, by name.
    expect(box("TMC")).toHaveAccessibleName("TMC (1)");
    expect(box("Paths")).toHaveAccessibleName("Paths (1)");
  });
});

/**
 * The rows under a group: one per pin, area, path, camera, icon and route,
 * each its own checkbox and its own name. The tree is places.ts's and the
 * arithmetic layers.ts's; what these check is that the panel draws a row that
 * can be picked, and that picking and hiding are two different gestures.
 */
describe("item rows", () => {
  it("keeps a group's rows put away until it is opened", async () => {
    render(<Harness files={[opened("a.kmz")]} />);
    expect(box("a.kmz")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "TMC-001" })).not.toBeInTheDocument();

    await expand("TMC");
    // The file's one pin — read by the name its card reads.
    expect(pick("TMC-001")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "TMC-001" })).toBeChecked();
  });

  it("names a pin the way Location details does", async () => {
    // Two pins the app made itself, numbered as the drawer numbers them.
    const first = { ...newPin(1, 2, "First St", "ylw"), seq: 1 };
    const second = { ...newPin(1, 2, "Second St", "ylw"), seq: 2 };
    render(<Harness doc={{ ...EMPTY_PLACE_DOC, pins: [first, second] }} />);
    await expand("TMC");
    expect(pick("TMC-001")).toHaveAttribute("title", "Source: First St");
    expect(pick("TMC-002")).toBeInTheDocument();
  });

  it("hands back the row that was clicked, so the caller knows which item", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const a = opened("a.kmz", "id-a");
    render(<Harness files={[a]} onSelect={onSelect} />);
    await expand("TMC");
    await user.click(pick("TMC-001"));
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: placeItemId(inFile(a.file.id), "pins", a.pin.id) }),
    );
  });

  it("hands Go to from the row's menu to the fly-to", async () => {
    const user = userEvent.setup();
    const onActivate = vi.fn();
    const a = opened("a.kmz", "id-a");
    render(<Harness files={[a]} onActivate={onActivate} />);
    await expand("TMC");
    fireEvent.contextMenu(pick("TMC-001"), { clientX: 40, clientY: 40 });
    await user.click(screen.getByRole("menuitem", { name: "Go to" }));
    expect(onActivate).toHaveBeenCalledWith(
      expect.objectContaining({ id: placeItemId(inFile(a.file.id), "pins", a.pin.id) }),
    );
  });

  it("opens a double-clicked name for renaming rather than flying to it", async () => {
    const user = userEvent.setup();
    const onActivate = vi.fn();
    const a = opened("a.kmz", "id-a");
    render(<Harness files={[a]} onActivate={onActivate} />);
    await expand("TMC");
    await user.dblClick(pick("TMC-001"));
    expect(screen.getByRole("textbox", { name: "Rename TMC-001" })).toHaveFocus();
    expect(onActivate).not.toHaveBeenCalled();
  });

  it("lights the picked row, and only that one", async () => {
    const a = opened("a.kmz", "id-a");
    const b = opened("b.kmz", "id-b");
    render(<Harness files={[a, b]} selectedId={placeItemId(inFile(b.file.id), "pins", b.pin.id)} />);
    // Both files hold one pin, so both folders are called "TMC" — and the pins
    // are numbered across the whole map, so the second file's is TMC-002.
    for (const button of screen.getAllByRole("button", { name: "Expand TMC" })) {
      await userEvent.click(button);
    }
    expect(pick("TMC-002")).toHaveAttribute("aria-current", "true");
    expect(pick("TMC-002").closest(".layer-row")).toHaveClass("is-selected");
    expect(pick("TMC-001")).not.toHaveAttribute("aria-current");
  });

  it("hides one pin from its own box, leaving the pin beside it and the group half-lit", async () => {
    const user = userEvent.setup();
    const first = { ...newPin(1, 2, "First St", "ylw"), seq: 1 };
    const second = { ...newPin(1, 2, "Second St", "ylw"), seq: 2 };
    render(<Harness doc={{ ...EMPTY_PLACE_DOC, pins: [first, second] }} />);
    await expand("TMC");

    await user.click(screen.getByRole("checkbox", { name: "TMC-001" }));

    expect(screen.getByRole("checkbox", { name: "TMC-001" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "TMC-002" })).toBeChecked();
    expect(box("TMC")).toBePartiallyChecked();
    expect(box("My Places")).toBePartiallyChecked();
  });

  it("clears every pin from the group's box, and brings them all back", async () => {
    const user = userEvent.setup();
    const first = { ...newPin(1, 2, "First St", "ylw"), seq: 1 };
    const second = { ...newPin(1, 2, "Second St", "ylw"), seq: 2 };
    render(<Harness doc={{ ...EMPTY_PLACE_DOC, pins: [first, second] }} />);
    await expand("TMC");

    await user.click(box("TMC"));
    expect(screen.getByRole("checkbox", { name: "TMC-001" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "TMC-002" })).not.toBeChecked();

    await user.click(box("TMC"));
    expect(screen.getByRole("checkbox", { name: "TMC-001" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "TMC-002" })).toBeChecked();
  });

  it("does not pick a pin when its name is clicked to toggle — the box alone hides it", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const a = opened("a.kmz");
    render(<Harness files={[a]} onSelect={onSelect} />);
    await expand("TMC");

    await user.click(screen.getByRole("checkbox", { name: "TMC-001" }));
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole("checkbox", { name: "TMC-001" })).not.toBeChecked();
  });
});

/**
 * Click to focus — DEV-398. A single click on a row's name picks it and then
 * asks for it to be shown on the map; every other control on the row keeps to
 * its own job and never asks. Which rows actually move the map, and how, is
 * App's (see tests/placesFocusApp.test.tsx); these check the panel only
 * reports the click that means it.
 */
describe("click to focus", () => {
  const pinRowId = (a: ReturnType<typeof opened>) => placeItemId(inFile(a.file.id), "pins", a.pin.id);

  it("asks for the row after picking it, from one click on its name", async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    const a = opened("a.kmz", "id-a");
    render(
      <Harness
        files={[a]}
        onSelect={(node) => calls.push(`select ${node.id}`)}
        onFocus={(node) => calls.push(`focus ${node.id}`)}
      />,
    );
    await expand("TMC");
    await user.click(pick("TMC-001"));
    expect(calls).toEqual([`select ${pinRowId(a)}`, `focus ${pinRowId(a)}`]);
  });

  it("asks again when the picked row is clicked again", async () => {
    const user = userEvent.setup();
    const onFocus = vi.fn();
    const a = opened("a.kmz", "id-a");
    render(<Harness files={[a]} selectedId={pinRowId(a)} onFocus={onFocus} />);
    await expand("TMC");
    await user.click(pick("TMC-001"));
    await user.click(pick("TMC-001"));
    expect(onFocus).toHaveBeenCalledTimes(2);
  });

  it("asks from the keyboard too — Enter on the name", async () => {
    const user = userEvent.setup();
    const onFocus = vi.fn();
    const a = opened("a.kmz", "id-a");
    render(<Harness files={[a]} onFocus={onFocus} />);
    await expand("TMC");
    pick("TMC-001").focus();
    await user.keyboard("{Enter}");
    expect(onFocus).toHaveBeenCalledWith(expect.objectContaining({ id: pinRowId(a) }));
  });

  it("never asks from the checkbox, which only shows and hides", async () => {
    const user = userEvent.setup();
    const onFocus = vi.fn();
    render(<Harness files={[opened("a.kmz")]} onFocus={onFocus} />);
    await expand("TMC");
    await user.click(screen.getByRole("checkbox", { name: "TMC-001" }));
    await user.click(screen.getByRole("checkbox", { name: "TMC-001" }));
    expect(onFocus).not.toHaveBeenCalled();
  });

  it("leaves the checkbox as it was when the name is clicked", async () => {
    const user = userEvent.setup();
    render(<Harness files={[opened("a.kmz")]} />);
    await expand("TMC");
    await user.click(screen.getByRole("checkbox", { name: "TMC-001" }));
    await user.click(pick("TMC-001"));
    expect(screen.getByRole("checkbox", { name: "TMC-001" })).not.toBeChecked();
  });

  it("never asks from a folder's triangle", async () => {
    const user = userEvent.setup();
    const onFocus = vi.fn();
    render(<Harness files={[opened("a.kmz")]} onFocus={onFocus} />);
    await expand("TMC");
    await user.click(screen.getByRole("button", { name: "Collapse TMC" }));
    expect(onFocus).not.toHaveBeenCalled();
  });

  it("never asks from a right-click, even one that picks the row", () => {
    const onSelect = vi.fn();
    const onFocus = vi.fn();
    const a = opened("a.kmz", "id-a");
    render(<Harness files={[a]} onSelect={onSelect} onFocus={onFocus} />);
    fireEvent.click(screen.getByRole("button", { name: "Expand TMC" }));
    fireEvent.contextMenu(pick("TMC-001"), { clientX: 40, clientY: 40 });
    expect(onSelect).toHaveBeenCalled();
    expect(onFocus).not.toHaveBeenCalled();
  });

  it("never asks from the menu's Rename, nor from the Enter that keeps the name", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onFocus = vi.fn();
    const onRename = vi.fn();
    render(<Harness files={[opened("a.kmz")]} onSelect={onSelect} onFocus={onFocus} onRename={onRename} />);
    await expand("TMC");
    fireEvent.contextMenu(pick("TMC-001"), { clientX: 40, clientY: 40 });
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    await user.keyboard("Creek Rd{Enter}");
    expect(onRename).toHaveBeenCalled();
    // The Enter hands the focus back to the name and stops there: it does
    // not go on to press the name, which would pick the row a second time.
    expect(screen.getByRole("button", { name: "TMC-001" })).toHaveFocus();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onFocus).not.toHaveBeenCalled();
  });

  it("leaves a picked folder picked after it is renamed with Enter", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const site: PlaceFolder = {
      id: "a",
      name: "Site A",
      home: "temporary",
      parentId: null,
      createdAt: 1,
      items: [],
    };
    render(<Harness folders={[site]} selectedId={placeFolderId("a")} onSelect={onSelect} />);
    fireEvent.contextMenu(pick("Site A"), { clientX: 40, clientY: 40 });
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    await user.keyboard("Site B{Enter}");
    // A second pick of the picked folder is how the app lets go of it.
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("never asks from the × or the menu's Delete", async () => {
    const user = userEvent.setup();
    const onFocus = vi.fn();
    const onDelete = vi.fn();
    render(<Harness files={[opened("a.kmz")]} onFocus={onFocus} onDelete={onDelete} />);
    await expand("TMC");
    await user.click(screen.getByRole("button", { name: "Delete TMC-001" }));
    fireEvent.contextMenu(pick("TMC-001"), { clientX: 40, clientY: 40 });
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalledTimes(2);
    expect(onFocus).not.toHaveBeenCalled();
  });

  it("asks once for a double-click — its second click is on its way to renaming", async () => {
    const user = userEvent.setup();
    const onFocus = vi.fn();
    render(<Harness files={[opened("a.kmz")]} onFocus={onFocus} />);
    await expand("TMC");
    await user.dblClick(pick("TMC-001"));
    expect(onFocus).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("textbox", { name: "Rename TMC-001" })).toBeInTheDocument();
  });
});

describe("switching a row off", () => {
  it("clears the file's own box without touching the file beside it", async () => {
    const user = userEvent.setup();
    render(<Harness files={[opened("a.kmz"), opened("b.kmz")]} />);
    await user.click(box("a.kmz"));
    expect(box("a.kmz")).not.toBeChecked();
    expect(box("b.kmz")).toBeChecked();
  });

  it("starts every row ticked — an uploaded file is a visible file", () => {
    render(<Harness files={[opened("a.kmz")]} />);
    expect(box("a.kmz")).toBeChecked();
    expect(box("Temporary Places")).toBeChecked();
  });

  /* How many rows are switched off is said on the Places tab now, not in a
     header this panel no longer has — see PinPanel's tests for the badge, and
     layers.test.ts for the counting. */

  it("shows the in-between state on a heading whose rows disagree", async () => {
    const user = userEvent.setup();
    render(<Harness files={[opened("a.kmz"), opened("b.kmz")]} />);
    await user.click(box("a.kmz"));
    expect((box("Temporary Places") as HTMLInputElement).indeterminate).toBe(true);
  });
});

describe("dragging a file between the headings", () => {
  const drag = (from: string, to: string) => {
    const data = transfer();
    fireEvent.dragStart(row(from), { dataTransfer: data });
    fireEvent.dragOver(row(to), { dataTransfer: data });
    fireEvent.drop(row(to), { dataTransfer: data });
  };

  it("lets an uploaded file be picked up", () => {
    render(<Harness files={[opened("a.kmz")]} />);
    expect(row("a.kmz")).toHaveAttribute("draggable", "true");
  });

  it("lets a kept file be picked up again, to send it back", () => {
    render(<Harness files={[opened("kept.kmz", "kept", "mine")]} />);
    expect(row("kept.kmz")).toHaveAttribute("draggable", "true");
  });

  it("lets generated folders be picked up but keeps headings fixed", () => {
    const loose = newPin(1, 2, "Loose", "ylw");
    render(<Harness doc={{ ...EMPTY_PLACE_DOC, pins: [loose] }} />);
    expect(row("TMC (1)")).toHaveAttribute("draggable", "true");
    expect(row("My Places")).not.toHaveAttribute("draggable");
  });

  it("hands back both ends of the drag onto My Places", () => {
    const onDropNode = vi.fn();
    render(<Harness files={[opened("a.kmz", "id-a")]} onDropNode={onDropNode} />);
    drag("a.kmz", "My Places");
    expect(onDropNode).toHaveBeenCalledWith(placeFileId("id-a"), PLACE_ROOT.mine);
  });

  it("hands back both ends of the drag back onto Temporary Places", () => {
    const onDropNode = vi.fn();
    render(
      <Harness files={[opened("kept.kmz", "kept", "mine")]} onDropNode={onDropNode} />,
    );
    drag("kept.kmz", "Temporary Places");
    expect(onDropNode).toHaveBeenCalledWith(placeFileId("kept"), PLACE_ROOT.temporary);
  });

  it("lights up a heading only for a drag it can take", () => {
    render(<Harness files={[opened("a.kmz")]} />);
    const data = transfer();

    // A file dragged in from the desktop carries no row of ours.
    fireEvent.dragOver(row("My Places"), { dataTransfer: { ...data, types: ["Files"] } });
    expect(row("My Places")).not.toHaveClass("is-drop-over");

    fireEvent.dragStart(row("a.kmz"), { dataTransfer: data });
    fireEvent.dragOver(row("My Places"), { dataTransfer: data });
    expect(row("My Places")).toHaveClass("is-drop-over");
  });

  it("stops lighting up once the drag leaves", () => {
    render(<Harness files={[opened("a.kmz")]} />);
    const data = transfer();
    fireEvent.dragStart(row("a.kmz"), { dataTransfer: data });
    fireEvent.dragOver(row("My Places"), { dataTransfer: data });
    fireEvent.dragLeave(row("My Places"), { dataTransfer: data });
    expect(row("My Places")).not.toHaveClass("is-drop-over");
  });
});

describe("closing a file", () => {
  it("offers a × on an uploaded file", () => {
    render(<Harness files={[opened("a.kmz")]} />);
    expect(screen.getByRole("button", { name: "Close a.kmz" })).toBeInTheDocument();
  });

  it("offers one on a kept file too", () => {
    render(<Harness files={[opened("kept.kmz", "kept", "mine")]} />);
    expect(screen.getByRole("button", { name: "Close kept.kmz" })).toBeInTheDocument();
  });

  it("offers none on the headings, or on the analyst's own loose rows", () => {
    const loose = newPin(1, 2, "Loose", "ylw");
    render(<Harness doc={{ ...EMPTY_PLACE_DOC, pins: [loose] }} />);
    expect(screen.queryByRole("button", { name: /^close/i })).not.toBeInTheDocument();
  });

  it("hands back the row that was pressed, so the caller knows which file", async () => {
    const user = userEvent.setup();
    const onRemove = vi.fn();
    render(
      <Harness files={[opened("a.kmz", "id-a"), opened("b.kmz", "id-b")]} onRemove={onRemove} />,
    );
    await user.click(screen.getByRole("button", { name: "Close b.kmz" }));
    expect(onRemove).toHaveBeenCalledWith(expect.objectContaining({ label: "b.kmz" }));
  });
});

/**
 * Picking a folder or a file. Their names are buttons like an item's, so a
 * click picks the row rather than toggling its box — Google Earth's split of
 * the two gestures — and the box keeps its count in its name.
 */
describe("picking a folder or a file", () => {
  it("picks a folder from its name, and leaves its box alone", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const loose = newPin(1, 2, "Loose", "ylw");
    render(<Harness doc={{ ...EMPTY_PLACE_DOC, pins: [loose] }} onSelect={onSelect} />);
    await user.click(screen.getByRole("button", { name: "TMC (1)" }));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: placeArrangementId(MINE, "type", ["TMC"]) }));
    expect(box("TMC")).toBeChecked();
    expect(box("TMC")).toHaveAccessibleName("TMC (1)");
  });

  it("picks a file from its name", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<Harness files={[opened("a.kmz", "id-a")]} onSelect={onSelect} />);
    await user.click(screen.getByRole("button", { name: "a.kmz (1)" }));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: placeFileId("id-a") }));
  });

  it("lights a picked folder", () => {
    const loose = newPin(1, 2, "Loose", "ylw");
    render(<Harness doc={{ ...EMPTY_PLACE_DOC, pins: [loose] }} selectedId={placeArrangementId(MINE, "type", ["TMC"])} />);
    expect(screen.getByRole("button", { name: "TMC (1)" })).toHaveAttribute("aria-current", "true");
  });

  it("picks a heading from its name — a new folder goes in the picked one — and leaves its box to the branch", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<Harness files={[opened("a.kmz")]} onSelect={onSelect} />);
    await user.click(screen.getByRole("button", { name: "Temporary Places" }));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: PLACE_ROOT.temporary }));
    expect(box("Temporary Places")).toBeChecked();

    await user.click(box("Temporary Places"));
    expect(box("Temporary Places")).not.toBeChecked();
    expect(box("a.kmz")).not.toBeChecked();
  });
});

/**
 * The picked row is where new work lands — Earth's rule — so the panel says
 * where that is, and the gestures around picking have to leave the app's
 * "click the picked row again to let go of it" alone: a right-click on the
 * picked row is for its menu, and the second click of a double-click is on
 * its way to renaming. What letting go does is App's (see App.pickPlaceRow);
 * these check the panel only reports the clicks that mean it.
 */
describe("where new work lands", () => {
  const site: PlaceFolder = {
    id: "a",
    name: "Site A",
    home: "temporary",
    parentId: null,
    createdAt: 1,
    items: [],
  };

  it("reports a click on the picked row — that is how the app lets go of it", () => {
    const onSelect = vi.fn();
    render(<Harness folders={[site]} selectedId={placeFolderId("a")} onSelect={onSelect} />);
    fireEvent.click(pick("Site A"));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: placeFolderId("a") }));
  });

  it("does not report the second click of a double-click — it is on its way to renaming", () => {
    const onSelect = vi.fn();
    render(<Harness folders={[site]} selectedId={placeFolderId("a")} onSelect={onSelect} />);
    fireEvent.click(pick("Site A"), { detail: 2 });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("does not re-pick the picked row from a right-click — that click is for the menu", () => {
    const onSelect = vi.fn();
    render(<Harness folders={[site]} selectedId={placeFolderId("a")} onSelect={onSelect} />);
    fireEvent.contextMenu(pick("Site A"), { clientX: 40, clientY: 40 });
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole("menu")).toHaveAccessibleName("Site A");
  });

  it("still picks an unpicked row from a right-click, as a file manager does", () => {
    const onSelect = vi.fn();
    render(<Harness folders={[site]} onSelect={onSelect} />);
    fireEvent.contextMenu(pick("Site A"), { clientX: 40, clientY: 40 });
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: placeFolderId("a") }));
  });

  it("picks an unpicked row on the way to renaming it, and leaves a picked one as it is", () => {
    const onSelect = vi.fn();
    const { unmount } = render(<Harness folders={[site]} onSelect={onSelect} />);
    fireEvent.doubleClick(pick("Site A"));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: placeFolderId("a") }));
    expect(screen.getByRole("textbox", { name: "Rename Site A" })).toBeInTheDocument();
    unmount();

    onSelect.mockClear();
    render(<Harness folders={[site]} selectedId={placeFolderId("a")} onSelect={onSelect} />);
    fireEvent.doubleClick(pick("Site A"));
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Rename Site A" })).toBeInTheDocument();
  });
});

/**
 * The right-click menu: "Delete" on an item or a folder, "Close" on a file,
 * nothing at all on the two headings. What each does to the map is App's;
 * these check that the menu offers the right word and hands back the right
 * row.
 */
describe("a row's menu", () => {
  const menu = () => screen.queryByRole("menu");

  it("offers Delete on an item, and picks the row on the way", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    const onSelect = vi.fn();
    const a = opened("a.kmz", "id-a");
    render(<Harness files={[a]} onDelete={onDelete} onSelect={onSelect} />);
    await expand("TMC");

    fireEvent.contextMenu(pick("TMC-001"), { clientX: 40, clientY: 40 });
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: placeItemId(inFile(a.file.id), "pins", a.pin.id) }),
    );
    expect(menu()).toHaveAccessibleName("TMC-001");
    expect(screen.queryByRole("menuitem", { name: "Close" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalledWith(
      expect.objectContaining({ id: placeItemId(inFile(a.file.id), "pins", a.pin.id) }),
    );
    // Picked, the menu is put away.
    expect(menu()).not.toBeInTheDocument();
  });

  it("offers Delete on a folder", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    const loose = newPin(1, 2, "Loose", "ylw");
    render(<Harness doc={{ ...EMPTY_PLACE_DOC, pins: [loose] }} onDelete={onDelete} />);

    fireEvent.contextMenu(row("TMC"), { clientX: 40, clientY: 40 });
    expect(menu()).toHaveAccessibleName("TMC (1)");
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: placeArrangementId(MINE, "type", ["TMC"]) }));
  });

  it("offers Close on a file, in the ×'s own words, and never Delete", async () => {
    const user = userEvent.setup();
    const onRemove = vi.fn();
    const onDelete = vi.fn();
    render(<Harness files={[opened("a.kmz", "id-a")]} onRemove={onRemove} onDelete={onDelete} />);

    fireEvent.contextMenu(row("a.kmz"), { clientX: 40, clientY: 40 });
    expect(screen.queryByRole("menuitem", { name: "Delete" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "Close" }));
    expect(onRemove).toHaveBeenCalledWith(expect.objectContaining({ id: placeFileId("id-a") }));
    expect(onDelete).not.toHaveBeenCalled();
  });

  it("offers a heading nothing that takes anything away — a folder to make, Go to, and a file of its own", () => {
    render(<Harness files={[opened("a.kmz")]} />);
    fireEvent.contextMenu(row("My Places"), { clientX: 40, clientY: 40 });
    expect(menu()).toHaveAccessibleName("My Places");
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Go to",
      "Save place as…",
      "New folder",
    ]);
  });

  it("hands Save place as… to the export with the row it was picked on", async () => {
    const onExport = vi.fn();
    const a = opened("a.kmz", "id-a");
    render(<Harness files={[a]} onExport={onExport} />);
    await expand("TMC");
    fireEvent.contextMenu(pick("TMC-001"), { clientX: 40, clientY: 40 });
    await userEvent.click(screen.getByRole("menuitem", { name: "Save place as…" }));
    expect(onExport).toHaveBeenCalledWith(
      expect.objectContaining({ id: placeItemId(inFile("id-a"), "pins", a.pin.id) }),
    );
  });

  it("offers no Save place as… on a route, which the file leaves out — and says so on the row", () => {
    const route = newRoute(
      "Route 001",
      { at: { lat: 0, lon: 0 }, label: "Main St", address: "1 Main St" },
      { at: { lat: 1, lon: 1 }, label: "High St", address: "2 High St" },
      [],
      "",
    );
    render(<Harness doc={{ ...EMPTY_PLACE_DOC, routes: [route] }} />);
    expect(box("Route")).toHaveAccessibleName("Route (1) — not exported");
    expect(row("Route")).toHaveClass("is-muted");
    fireEvent.contextMenu(row("Route"), { clientX: 40, clientY: 40 });
    expect(screen.queryByRole("menuitem", { name: "Save place as…" })).not.toBeInTheDocument();
  });

  it("is put away by Esc, leaving the row picked", async () => {
    const onDelete = vi.fn();
    const loose = newPin(1, 2, "Loose", "ylw");
    render(<Harness doc={{ ...EMPTY_PLACE_DOC, pins: [loose] }} onDelete={onDelete} />);
    fireEvent.contextMenu(row("TMC"), { clientX: 40, clientY: 40 });
    expect(menu()).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(menu()).not.toBeInTheDocument());
    expect(onDelete).not.toHaveBeenCalled();
  });
});

/**
 * The × on the right of every item and folder — the same control the cards
 * in Location details carry. A file's × still says Close; the headings have
 * none at all.
 */
describe("the × on a row", () => {
  it("deletes an item", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    const a = opened("a.kmz", "id-a");
    render(<Harness files={[a]} onDelete={onDelete} />);
    await expand("TMC");
    await user.click(screen.getByRole("button", { name: "Delete TMC-001" }));
    expect(onDelete).toHaveBeenCalledWith(
      expect.objectContaining({ id: placeItemId(inFile(a.file.id), "pins", a.pin.id) }),
    );
  });

  it("deletes a folder, and says how much it is about to take", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    const loose = newPin(1, 2, "Loose", "ylw");
    render(<Harness doc={{ ...EMPTY_PLACE_DOC, pins: [loose] }} onDelete={onDelete} />);
    await user.click(screen.getByRole("button", { name: "Delete TMC (1)" }));
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: placeArrangementId(MINE, "type", ["TMC"]) }));
  });

  it("closes a file rather than deleting it", () => {
    render(<Harness files={[opened("a.kmz")]} />);
    expect(screen.getByRole("button", { name: "Close a.kmz" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Delete a\.kmz/ })).not.toBeInTheDocument();
  });

  it("is missing from the two headings", () => {
    render(<Harness files={[opened("a.kmz")]} />);
    expect(screen.queryByRole("button", { name: /^(Delete|Close) (My|Temporary) Places/ })).not.toBeInTheDocument();
  });
});

/**
 * Renaming a row where it stands. "Rename" in the menu of every item, folder
 * and file — or a double-click on its name — turns the name into a field
 * holding the current one, selected whole; Enter keeps what was typed, Esc
 * puts the old name back, and a click elsewhere keeps what was typed too.
 * What the new name does to the map is App's; these check the field, the
 * keys, and that the caller is only ever handed a name worth recording.
 */
describe("renaming a row", () => {
  const menuItem = (name: string) => screen.getByRole("menuitem", { name });
  const field = (name: string) =>
    screen.getByRole("textbox", { name: `Rename ${name}` }) as HTMLInputElement;
  const noField = () => expect(screen.queryByRole("textbox")).not.toBeInTheDocument();

  /** Open a row's menu and pick Rename. */
  async function beginRename(target: HTMLElement): Promise<void> {
    fireEvent.contextMenu(target, { clientX: 40, clientY: 40 });
    await userEvent.click(menuItem("Rename"));
  }

  it("offers Rename on an item, a folder and a file — after Go to, ahead of the entry that takes something away", async () => {
    render(<Harness files={[opened("a.kmz")]} />);
    await expand("TMC");

    // A study folder is renamed like any other row — the analyst's name for
    // the work in it (DEV-356). Every row the file has a shape for offers
    // "Save place as…", Earth's own entry.
    const expected: [HTMLElement, string[]][] = [
      [pick("TMC-001"), ["Go to", "Save place as…", "Rename", "New folder", "Move to…", "Delete"]],
      [row("TMC"), ["Go to", "Save place as…", "Rename", "New folder", "Move to…", "Delete"]],
      [row("a.kmz"), ["Go to", "Save place as…", "Rename", "New folder", "Move to…", "Close"]],
    ];
    for (const [target, items] of expected) {
      fireEvent.contextMenu(target, { clientX: 40, clientY: 40 });
      expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(items);
      fireEvent.keyDown(window, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    }
  });

  it("turns the name into a field holding the current name, focused and selected whole", async () => {
    render(<Harness files={[opened("a.kmz")]} />);
    await expand("TMC");
    await beginRename(pick("TMC-001"));

    const box = field("TMC-001");
    expect(box).toHaveValue("TMC-001");
    expect(box).toHaveFocus();
    expect([box.selectionStart, box.selectionEnd]).toEqual([0, "TMC-001".length]);
    // The name button is gone while the field stands in its place; the
    // checkbox beside it stays, still named by the row.
    expect(screen.queryByRole("button", { name: "TMC-001" })).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "TMC-001" })).toBeInTheDocument();
  });

  it("keeps what was typed on Enter — over the old name, and trimmed", async () => {
    const user = userEvent.setup();
    const onRename = vi.fn();
    const a = opened("a.kmz", "id-a");
    render(<Harness files={[a]} onRename={onRename} />);
    await expand("TMC");
    await beginRename(pick("TMC-001"));

    // Typed straight over the selection, the way a renamed file's name is.
    await user.keyboard("  Creek Rd  {Enter}");

    expect(onRename).toHaveBeenCalledTimes(1);
    expect(onRename).toHaveBeenCalledWith(
      expect.objectContaining({ id: placeItemId(inFile(a.file.id), "pins", a.pin.id) }),
      "Creek Rd",
    );
    noField();
    // The focus the field held lands back on the row's name, not on the body.
    expect(screen.getByRole("button", { name: "TMC-001" })).toHaveFocus();
  });

  it("puts the old name back on Esc, and keeps the key to itself", async () => {
    const user = userEvent.setup();
    const onRename = vi.fn();
    const onWindowKey = vi.fn();
    window.addEventListener("keydown", onWindowKey);
    try {
      render(<Harness files={[opened("a.kmz")]} onRename={onRename} />);
      await expand("TMC");
      await beginRename(pick("TMC-001"));

      await user.keyboard("Something else{Escape}");

      expect(onRename).not.toHaveBeenCalled();
      noField();
      expect(pick("TMC-001")).toBeInTheDocument();
      // Esc is also the app's "drop the pick" key, bound on the window. The
      // field's Esc never gets that far, so the row stays picked.
      const escapes = onWindowKey.mock.calls.filter(([event]) => event.key === "Escape");
      expect(escapes).toHaveLength(0);
    } finally {
      window.removeEventListener("keydown", onWindowKey);
    }
  });

  it("keeps what was typed when the focus goes elsewhere", async () => {
    const onRename = vi.fn();
    render(<Harness files={[opened("a.kmz")]} onRename={onRename} />);
    await expand("TMC");
    await beginRename(pick("TMC-001"));

    fireEvent.change(field("TMC-001"), { target: { value: "Creek Rd" } });
    fireEvent.blur(field("TMC-001"));

    expect(onRename).toHaveBeenCalledWith(expect.anything(), "Creek Rd");
    noField();
  });

  it("rejects a name that is nothing but blanks, and puts the old one back", async () => {
    const onRename = vi.fn();
    render(<Harness files={[opened("a.kmz")]} onRename={onRename} />);
    await expand("TMC");
    await beginRename(pick("TMC-001"));

    fireEvent.change(field("TMC-001"), { target: { value: "   " } });
    fireEvent.keyDown(field("TMC-001"), { key: "Enter" });

    expect(onRename).not.toHaveBeenCalled();
    expect(pick("TMC-001")).toBeInTheDocument();
  });

  it("records nothing for a name left as it was", async () => {
    const user = userEvent.setup();
    const onRename = vi.fn();
    render(<Harness files={[opened("a.kmz")]} onRename={onRename} />);
    await expand("TMC");
    await beginRename(pick("TMC-001"));

    await user.keyboard("{Enter}");

    expect(onRename).not.toHaveBeenCalled();
    noField();
  });

  it("offers Rename on a study folder, and none on a client's own — the file names that one", async () => {
    const first = { ...newPin(1, 2, "First St", "ylw"), seq: 1 };
    const second = { ...newPin(1, 2, "Second St", "ylw"), seq: 2 };
    // A pin that came up inside a folder of the client's own, which the
    // export rebuilds under their name and nobody here gets to retype.
    const theirs = {
      ...newPin(1, 2, "North Rd", "ylw"),
      type: "SOURCE" as const,
      sourceName: "North Rd",
      sourceFolder: ["Points"],
    };
    render(<Harness doc={{ ...EMPTY_PLACE_DOC, pins: [first, second, theirs] }} />);

    fireEvent.contextMenu(row("TMC"), { clientX: 40, clientY: 40 });
    expect(screen.getByRole("menuitem", { name: "Rename" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());

    fireEvent.contextMenu(row("Points"), { clientX: 40, clientY: 40 });
    expect(screen.queryByRole("menuitem", { name: "Rename" })).not.toBeInTheDocument();
    // The count stays on the row, as on any folder.
    expect(row("TMC").textContent).toContain("(2)");
  });

  it("renames a file", async () => {
    const user = userEvent.setup();
    const onRename = vi.fn();
    render(<Harness files={[opened("a.kmz", "id-a")]} onRename={onRename} />);
    await beginRename(row("a.kmz"));

    expect(field("a.kmz")).toHaveValue("a.kmz");
    await user.keyboard("site.kmz{Enter}");

    expect(onRename).toHaveBeenCalledWith(
      expect.objectContaining({ id: placeFileId("id-a") }),
      "site.kmz",
    );
  });

  it("does not let a file be dragged while its name is a field", async () => {
    render(<Harness files={[opened("a.kmz")]} />);
    expect(row("a.kmz")).toHaveAttribute("draggable", "true");

    await beginRename(row("a.kmz"));

    expect(row("a.kmz")).not.toHaveAttribute("draggable");
  });

});

/**
 * The analyst's own folders — Earth's Add ▸ Folder. Where a new one goes is
 * App's (places.folderPlacement); what these check is the panel's part: that
 * "New folder" is offered on every row and on the empty space, that it hands
 * back the row it was asked for on, that a folder is drawn nested with the
 * tree's own triangle and checkbox, and that a row can be opened for naming
 * from outside.
 */
describe("folders of the analyst's own", () => {
  const folder = (
    name: string,
    id: string,
    over: Partial<PlaceFolder> = {},
  ): PlaceFolder => ({ id, name, home: "temporary", parentId: null, createdAt: 1, items: [], ...over });
  const menuItem = (name: string) => screen.getByRole("menuitem", { name });

  it("offers New folder on the panel's empty space, and hands back nothing to say so", async () => {
    const user = userEvent.setup();
    const onNewFolder = vi.fn();
    render(<Harness files={[opened("a.kmz")]} onNewFolder={onNewFolder} />);

    fireEvent.contextMenu(document.querySelector(".layers-tree-shell")!, { clientX: 40, clientY: 200 });
    expect(screen.getByRole("menu")).toHaveAccessibleName("Places");
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["New folder"]);

    await user.click(menuItem("New folder"));
    expect(onNewFolder).toHaveBeenCalledWith(null);
  });

  it("hands back the row New folder was picked on", async () => {
    const user = userEvent.setup();
    const onNewFolder = vi.fn();
    render(<Harness files={[opened("a.kmz", "id-a")]} onNewFolder={onNewFolder} />);

    fireEvent.contextMenu(row("a.kmz"), { clientX: 40, clientY: 40 });
    await user.click(menuItem("New folder"));
    expect(onNewFolder).toHaveBeenCalledWith(expect.objectContaining({ id: placeFileId("id-a") }));
  });

  it("opens one menu for a right-click on a row, never the panel's as well", () => {
    render(<Harness files={[opened("a.kmz")]} />);
    fireEvent.contextMenu(row("a.kmz"), { clientX: 40, clientY: 40 });
    expect(screen.getAllByRole("menu")).toHaveLength(1);
    expect(screen.getByRole("menu")).toHaveAccessibleName("a.kmz (1)");
  });

  it("draws a folder under its heading, and its folders under it, each with the tree's triangle", async () => {
    render(
      <Harness
        folders={[
          folder("Site A", "a"),
          folder("North", "n", { parentId: "a" }),
          folder("Kept", "k", { home: "mine" }),
        ]}
      />,
    );
    const temporary = box("Temporary Places").closest(".layer-item") as HTMLElement;
    const mine = box("My Places").closest(".layer-item") as HTMLElement;
    expect(within(temporary).getByRole("checkbox", { name: "Site A" })).toBeInTheDocument();
    expect(within(mine).getByRole("checkbox", { name: "Kept" })).toBeInTheDocument();
    // Open to start, with its own folder inside it — one level further in.
    expect(within(temporary).getByRole("checkbox", { name: "North" })).toBeInTheDocument();
    expect(row("North").style.getPropertyValue("--layer-depth")).toBe("3");
    expect(row("Site A").style.getPropertyValue("--layer-depth")).toBe("2");
    await userEvent.click(screen.getByRole("button", { name: "Collapse Site A" }));
    expect(screen.queryByRole("checkbox", { name: "North" })).not.toBeInTheDocument();
    // An empty folder has no triangle: there is nothing to unroll.
    expect(screen.queryByRole("button", { name: /^(Expand|Collapse) Kept$/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Kept" })).toBeInTheDocument();
  });

  it("switches a folder's folders off from its own box, and shows the in-between state", async () => {
    const user = userEvent.setup();
    render(
      <Harness
        folders={[
          folder("Site A", "a"),
          folder("North", "n", { parentId: "a" }),
          folder("South", "s", { parentId: "a" }),
        ]}
      />,
    );
    await user.click(box("Site A"));
    expect(box("North")).not.toBeChecked();
    expect(box("South")).not.toBeChecked();

    await user.click(box("North"));
    expect(box("Site A")).toBePartiallyChecked();
    expect(box("Temporary Places")).toBePartiallyChecked();
  });

  it("lets a folder be picked, renamed, given a folder and deleted from its menu", async () => {
    const onSelect = vi.fn();
    render(<Harness folders={[folder("Site A", "a")]} onSelect={onSelect} />);
    fireEvent.contextMenu(row("Site A"), { clientX: 40, clientY: 40 });
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: placeFolderId("a") }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Go to",
      "Save place as…",
      "Rename",
      "New folder",
      "Move to…",
      "Delete",
    ]);
    expect(screen.getByRole("button", { name: "Delete Site A" })).toBeInTheDocument();
  });

  it("opens a row's name for typing when asked to from outside", () => {
    const { rerender } = render(<Harness folders={[folder("Untitled Folder", "a")]} />);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();

    rerender(
      <Harness
        folders={[folder("Untitled Folder", "a")]}
        renameRequest={{ id: placeFolderId("a"), signal: 1 }}
      />,
    );
    const field = screen.getByRole("textbox", { name: "Rename Untitled Folder" }) as HTMLInputElement;
    expect(field).toHaveFocus();
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, "Untitled Folder".length]);
  });
});

/**
 * Dragging any row into any folder — Earth's gesture for filing. What a
 * landing does to the document is App's (places.fileRowInto); what these
 * check is the panel's part: which rows can be picked up, which light up
 * under which drags, which refuse, and that the drop hands back both ends —
 * from a drag, or from the "Move to…" list for whoever cannot drag.
 */
describe("dragging a row into a folder", () => {
  const folder = (name: string, id: string, over: Partial<PlaceFolder> = {}): PlaceFolder => ({
    id,
    name,
    home: "temporary",
    parentId: null,
    createdAt: 1,
    items: [],
    ...over,
  });
  /** Pick a row up and hold it over another. */
  const dragOver = (from: HTMLElement, to: HTMLElement) => {
    const data = transfer();
    fireEvent.dragStart(from, { dataTransfer: data });
    fireEvent.dragOver(to, { dataTransfer: data });
    return data;
  };
  const drop = (from: HTMLElement, to: HTMLElement) => {
    const data = dragOver(from, to);
    fireEvent.drop(to, { dataTransfer: data });
  };

  it("lets both item rows and generated folders be picked up", async () => {
    render(<Harness files={[opened("a.kmz")]} />);
    await expand("TMC");
    expect(pick("TMC-001").closest(".layer-row")).toHaveAttribute("draggable", "true");
    expect(row("TMC")).toHaveAttribute("draggable", "true");
  });

  it("lights a folder up under an item, and hands back both ends of the drop", async () => {
    const onDropNode = vi.fn();
    const a = opened("a.kmz", "id-a");
    render(<Harness files={[a]} folders={[folder("Site A", "f")]} onDropNode={onDropNode} />);
    await expand("TMC");
    const item = pick("TMC-001").closest(".layer-row") as HTMLElement;

    dragOver(item, row("Site A"));
    expect(row("Site A")).toHaveClass("is-drop-over");
    drop(item, row("Site A"));
    expect(onDropNode).toHaveBeenCalledWith(
      placeItemId(inFile("id-a"), "pins", a.pin.id),
      placeFolderId("f"),
    );
  });

  it("lets an item land on a file, and a file or a folder on a heading", async () => {
    const onDropNode = vi.fn();
    const a = opened("a.kmz", "id-a");
    const b = opened("b.kmz", "id-b");
    render(<Harness files={[a, b]} folders={[folder("Site A", "f")]} onDropNode={onDropNode} />);
    for (const button of screen.getAllByRole("button", { name: "Expand TMC" })) {
      await userEvent.click(button);
    }
    drop(pick("TMC-001").closest(".layer-row") as HTMLElement, row("b.kmz"));
    drop(row("Site A"), row("My Places"));
    drop(row("a.kmz"), row("My Places"));
    expect(onDropNode.mock.calls).toEqual([
      [placeItemId(inFile("id-a"), "pins", a.pin.id), placeFileId("id-b")],
      [placeFolderId("f"), PLACE_ROOT.mine],
      [placeFileId("id-a"), PLACE_ROOT.mine],
    ]);
  });

  it("neither lights up nor takes a drop an item row is under — an item is not a place", async () => {
    const onDropNode = vi.fn();
    const first = { ...newPin(1, 2, "First St", "ylw"), seq: 1 };
    const second = { ...newPin(1, 2, "Second St", "ylw"), seq: 2 };
    render(<Harness doc={{ ...EMPTY_PLACE_DOC, pins: [first, second] }} onDropNode={onDropNode} />);
    await expand("TMC");
    const from = pick("TMC-001").closest(".layer-row") as HTMLElement;
    const to = pick("TMC-002").closest(".layer-row") as HTMLElement;

    drop(from, to);
    expect(to).not.toHaveClass("is-drop-over");
    expect(onDropNode).not.toHaveBeenCalled();
  });

  it("refuses a folder dropped into itself or into its own folders, and a file onto a file", async () => {
    const onDropNode = vi.fn();
    render(
      <Harness
        files={[opened("a.kmz", "id-a"), opened("b.kmz", "id-b")]}
        folders={[folder("Site A", "f"), folder("North", "n", { parentId: "f" })]}
        onDropNode={onDropNode}
      />,
    );
    drop(row("Site A"), row("North"));
    expect(row("North")).not.toHaveClass("is-drop-over");
    drop(row("Site A"), row("Site A"));
    drop(row("a.kmz"), row("b.kmz"));
    expect(row("b.kmz")).not.toHaveClass("is-drop-over");
    expect(onDropNode).not.toHaveBeenCalled();
  });

  it("offers Move to… in a row's menu, listing every place the row could be dropped, as the tree lists them", async () => {
    const user = userEvent.setup();
    const onDropNode = vi.fn();
    const a = opened("a.kmz", "id-a");
    render(
      <Harness
        files={[a]}
        folders={[folder("Site A", "f"), folder("North", "n", { parentId: "f" })]}
        onDropNode={onDropNode}
      />,
    );
    await expand("TMC");

    fireEvent.contextMenu(pick("TMC-001"), { clientX: 40, clientY: 40 });
    await user.click(screen.getByRole("menuitem", { name: "Move to…" }));

    expect(screen.getByRole("menu")).toHaveAccessibleName("Move TMC-001 to…");
    const places = screen.getAllByRole("menuitem");
    expect(places.map((item) => item.textContent)).toEqual([
      "My Places",
      "Temporary Places",
      "a.kmz (1)",
      "Site A",
      "North",
    ]);
    // Nested as the tree nests them: North one step further in than Site A.
    expect(parseFloat(places[4].style.paddingLeft)).toBeGreaterThan(parseFloat(places[3].style.paddingLeft));

    await user.click(screen.getByRole("menuitem", { name: "North" }));
    expect(onDropNode).toHaveBeenCalledWith(placeItemId(inFile("id-a"), "pins", a.pin.id), placeFolderId("n"));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("lists for a folder only where it may go — never itself or its own folders, though a file may hold it", async () => {
    const user = userEvent.setup();
    render(
      <Harness
        files={[opened("a.kmz", "id-a")]}
        folders={[folder("Site A", "f"), folder("North", "n", { parentId: "f" }), folder("Other", "o")]}
      />,
    );
    fireEvent.contextMenu(row("Site A"), { clientX: 40, clientY: 40 });
    await user.click(screen.getByRole("menuitem", { name: "Move to…" }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "My Places",
      "Temporary Places",
      "a.kmz (1)",
      "Other",
    ]);
  });

  it("lists for a file nowhere inside itself — not another file, nor a folder made inside it", async () => {
    const user = userEvent.setup();
    render(
      <Harness
        files={[opened("a.kmz", "id-a"), opened("b.kmz", "id-b")]}
        folders={[folder("Inside A", "in", { parentId: "id-a" }), folder("Other", "o")]}
      />,
    );
    fireEvent.contextMenu(row("a.kmz"), { clientX: 40, clientY: 40 });
    await user.click(screen.getByRole("menuitem", { name: "Move to…" }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "My Places",
      "Temporary Places",
      "Other",
    ]);
  });
});
