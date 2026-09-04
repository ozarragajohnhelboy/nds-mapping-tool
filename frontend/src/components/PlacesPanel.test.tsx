import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PlacesPanel } from "./PlacesPanel";
import { EMPTY_PLACE_DOC, placeFileId, placesTree, PLACE_ROOT } from "../places";
import type { PlaceDoc, PlaceFile, PlaceHome } from "../places";
import { toggleLayer } from "../layers";
import type { LayerNode, LayerState } from "../layers";
import { newPin } from "../types";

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
  startOpen = true,
  onRemove = () => {},
  onDropNode = () => {},
  busy = false,
}: {
  files?: ReturnType<typeof opened>[];
  doc?: PlaceDoc;
  startOpen?: boolean;
  onRemove?: (node: LayerNode) => void;
  onDropNode?: (draggedId: string, targetId: string) => void;
  busy?: boolean;
}) {
  const [state, setState] = useState<LayerState>({});
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState(startOpen);
  return (
    <PlacesPanel
      tree={placesTree(
        files.map((entry) => entry.file),
        doc ?? docOf(files),
        ICONS,
      )}
      state={state}
      collapsed={collapsed}
      open={open}
      onOpenChange={setOpen}
      onToggle={(node) => setState((was) => toggleLayer(node, was))}
      onCollapse={(id) =>
        setCollapsed((was) => {
          const next = new Set(was);
          if (!next.delete(id)) next.add(id);
          return next;
        })
      }
      onRemove={onRemove}
      onDropNode={onDropNode}
      busy={busy}
    />
  );
}

const box = (name: string) => screen.getByRole("checkbox", { name });
const row = (name: string) => box(name).closest(".layer-row") as HTMLElement;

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

  it("unrolls from its header", async () => {
    const user = userEvent.setup();
    render(<Harness files={[opened("a.kmz")]} startOpen={false} />);
    await user.click(screen.getByRole("button", { name: "Places" }));
    expect(box("a.kmz")).toBeInTheDocument();
  });

  it("offers no way to open a file of its own — the sidebar does that", () => {
    render(<Harness />);
    expect(screen.queryByRole("button", { name: /open a kmz/i })).not.toBeInTheDocument();
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });

  it("says so while a file is being read", () => {
    render(<Harness busy />);
    expect(screen.getByRole("status", { name: "Working" })).toBeInTheDocument();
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

  it("says how many rows are switched off, from the header", async () => {
    const user = userEvent.setup();
    render(<Harness files={[opened("a.kmz")]} />);
    await user.click(box("a.kmz"));
    expect(screen.getByText("1 hidden")).toBeInTheDocument();
  });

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

  it("does not let the analyst's own loose rows be picked up", () => {
    const loose = newPin(1, 2, "Loose", "ylw");
    render(<Harness doc={{ ...EMPTY_PLACE_DOC, pins: [loose] }} />);
    expect(row("Pin (1)")).not.toHaveAttribute("draggable");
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
