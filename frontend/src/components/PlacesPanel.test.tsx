import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PlacesPanel } from "./PlacesPanel";
import { placesTree } from "../places";
import type { MineCounts, PlaceContents, PlaceFile } from "../places";
import { toggleLayer } from "../layers";
import type { LayerNode, LayerState } from "../layers";
import { newPin } from "../types";

const EMPTY: PlaceContents = { pins: [], polygons: [], paths: [], cameras: [], icons: [] };

const opened = (name: string, id = name): PlaceFile => ({
  id,
  name,
  openedAt: 1,
  contents: { ...EMPTY, pins: [newPin(1, 2, name, "ylw")] },
});

const NO_MINE: MineCounts = { pins: 0, polygons: 0, paths: 0, cameras: 0, icons: 0, routes: 0 };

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
  mine = NO_MINE,
  startOpen = true,
  onRemove = () => {},
  onOpenFiles = () => {},
  busy = false,
}: {
  files?: PlaceFile[];
  mine?: MineCounts;
  startOpen?: boolean;
  onRemove?: (node: LayerNode) => void;
  onOpenFiles?: (picked: File[]) => void;
  busy?: boolean;
}) {
  const [state, setState] = useState<LayerState>({});
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState(startOpen);
  return (
    <PlacesPanel
      tree={placesTree(files, mine, ICONS)}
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
      onOpenFiles={onOpenFiles}
      busy={busy}
    />
  );
}

const box = (name: string) => screen.getByRole("checkbox", { name });
const fileInput = (): HTMLInputElement =>
  document.querySelector('input[type="file"]') as HTMLInputElement;

describe("the places panel", () => {
  it("draws Earth's two headings", () => {
    render(<Harness />);
    expect(box("My Places")).toBeInTheDocument();
    expect(box("Temporary Places")).toBeInTheDocument();
  });

  it("lists every opened file, not just the last one", () => {
    render(<Harness files={[opened("first.kmz"), opened("second.kmz")]} />);
    expect(box("first.kmz")).toBeInTheDocument();
    expect(box("second.kmz")).toBeInTheDocument();
  });

  it("keeps its Open control reachable while it is rolled up", () => {
    render(<Harness startOpen={false} />);
    expect(screen.getByRole("button", { name: /open a kmz/i })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Temporary Places" })).not.toBeInTheDocument();
  });

  it("unrolls from its header", async () => {
    const user = userEvent.setup();
    render(<Harness files={[opened("a.kmz")]} startOpen={false} />);
    await user.click(screen.getByRole("button", { name: "Places" }));
    expect(box("a.kmz")).toBeInTheDocument();
  });
});

describe("switching a file off", () => {
  it("clears the file's own box without touching the file beside it", async () => {
    const user = userEvent.setup();
    render(<Harness files={[opened("a.kmz"), opened("b.kmz")]} />);
    await user.click(box("a.kmz"));
    expect(box("a.kmz")).not.toBeChecked();
    expect(box("b.kmz")).toBeChecked();
  });

  it("starts every row ticked — an opened file is a visible file", () => {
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
});

describe("closing a file", () => {
  it("offers a × on an opened file", () => {
    render(<Harness files={[opened("a.kmz")]} />);
    expect(screen.getByRole("button", { name: "Close a.kmz" })).toBeInTheDocument();
  });

  it("offers none on the headings, or on the analyst's own rows", () => {
    render(<Harness mine={{ ...NO_MINE, pins: 2 }} />);
    expect(screen.queryByRole("button", { name: /^close/i })).not.toBeInTheDocument();
  });

  it("hands back the row that was pressed, so the caller knows which file", async () => {
    const user = userEvent.setup();
    const onRemove = vi.fn();
    render(<Harness files={[opened("a.kmz", "id-a"), opened("b.kmz", "id-b")]} onRemove={onRemove} />);
    await user.click(screen.getByRole("button", { name: "Close b.kmz" }));
    expect(onRemove).toHaveBeenCalledWith(expect.objectContaining({ label: "b.kmz" }));
  });
});

describe("opening files", () => {
  it("takes several at once", async () => {
    const user = userEvent.setup();
    const onOpenFiles = vi.fn();
    render(<Harness onOpenFiles={onOpenFiles} />);
    await user.upload(fileInput(), [
      new File(["<kml/>"], "one.kml", { type: "application/vnd.google-earth.kml+xml" }),
      new File(["<kml/>"], "two.kml", { type: "application/vnd.google-earth.kml+xml" }),
    ]);
    expect(onOpenFiles).toHaveBeenCalledTimes(1);
    expect(onOpenFiles.mock.calls[0][0].map((file: File) => file.name)).toEqual([
      "one.kml",
      "two.kml",
    ]);
  });

  it("lets the same file be picked again after it has been closed", async () => {
    const user = userEvent.setup();
    const onOpenFiles = vi.fn();
    render(<Harness onOpenFiles={onOpenFiles} />);
    const again = () =>
      user.upload(fileInput(), new File(["<kml/>"], "same.kml", { type: "text/xml" }));
    await again();
    await again();
    expect(onOpenFiles).toHaveBeenCalledTimes(2);
  });

  it("refuses a second pick while one is still being read", () => {
    render(<Harness busy />);
    expect(screen.getByRole("button", { name: /open a kmz/i })).toBeDisabled();
  });
});

describe("the analyst's own work", () => {
  it("counts what is on the map under My Places", () => {
    render(<Harness mine={{ ...NO_MINE, pins: 12, cameras: 3 }} />);
    expect(box("Pins (12)")).toBeInTheDocument();
    expect(box("Cameras (3)")).toBeInTheDocument();
  });

  it("hides a whole kind without disturbing the opened files", async () => {
    const user = userEvent.setup();
    render(<Harness files={[opened("a.kmz")]} mine={{ ...NO_MINE, pins: 4 }} />);
    await user.click(box("Pins (4)"));
    expect(box("Pins (4)")).not.toBeChecked();
    expect(box("a.kmz")).toBeChecked();
  });

  it("shows the in-between state on a heading whose rows disagree", async () => {
    const user = userEvent.setup();
    render(<Harness files={[opened("a.kmz"), opened("b.kmz")]} />);
    await user.click(box("a.kmz"));
    expect((box("Temporary Places") as HTMLInputElement).indeterminate).toBe(true);
  });

  it("keeps the two headings apart — clearing one leaves the other alone", async () => {
    const user = userEvent.setup();
    render(<Harness files={[opened("a.kmz")]} mine={{ ...NO_MINE, pins: 4 }} />);
    await user.click(box("My Places"));
    expect(box("Pins (4)")).not.toBeChecked();
    expect(box("a.kmz")).toBeChecked();
  });
});
