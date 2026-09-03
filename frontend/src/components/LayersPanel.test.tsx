import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LayersPanel } from "./LayersPanel";
import { BASE_LAYER, DEFAULT_LAYERS, toggleLayer } from "../layers";
import type { LayerNode, LayerState } from "../layers";

/** The shape App builds, cut down to the two branches worth testing through. */
const TREE: LayerNode[] = [
  {
    id: "basemap",
    label: "Primary Database",
    children: [
      {
        id: "roads",
        label: "Roads",
        children: [
          { id: BASE_LAYER.roadHighway, label: "Highways" },
          { id: BASE_LAYER.roadArterial, label: "Arterial roads" },
          { id: BASE_LAYER.roadLocal, label: "Local roads" },
        ],
      },
      { id: BASE_LAYER.placeNames, label: "Place names" },
    ],
  },
  {
    id: "more",
    label: "More",
    children: [{ id: BASE_LAYER.traffic, label: "Traffic" }],
  },
];

const box = (name: string) => screen.getByRole("checkbox", { name });

/**
 * The panel wired to state, the way App wires it — the toggling rules live in
 * layers.ts and the point of most of these tests is that the two halves meet.
 */
function Harness({ state = DEFAULT_LAYERS }: { state?: LayerState }) {
  const [layers, setLayers] = useState<LayerState>(state);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState(true);
  return (
    <LayersPanel
      title="Layers"
      id="test"
      hiddenNote="Switched off in this panel"
      tree={TREE}
      state={layers}
      collapsed={collapsed}
      open={open}
      onOpenChange={setOpen}
      onToggle={(node) => setLayers((was) => toggleLayer(node, was))}
      onCollapse={(id) =>
        setCollapsed((was) => {
          const next = new Set(was);
          if (!next.delete(id)) next.add(id);
          return next;
        })
      }
    />
  );
}

describe("the layers panel", () => {
  it("draws the whole tree, open, with a checkbox on every row", () => {
    render(<Harness />);
    for (const name of ["Primary Database", "Roads", "Highways", "Place names", "More"]) {
      expect(box(name)).toBeInTheDocument();
    }
  });

  it("starts with the basemap showing and Earth's More folder put away", () => {
    render(<Harness />);
    expect(box("Highways")).toBeChecked();
    expect(box("Traffic")).not.toBeChecked();
  });
});

describe("the checkbox tree", () => {
  it("switches one layer off without touching its neighbours", async () => {
    render(<Harness />);
    await userEvent.click(box("Highways"));
    expect(box("Highways")).not.toBeChecked();
    expect(box("Arterial roads")).toBeChecked();
  });

  it("shows the in-between state on a folder whose children disagree", async () => {
    render(<Harness />);
    await userEvent.click(box("Highways"));
    expect(box("Roads")).toBePartiallyChecked();
    expect(box("Primary Database")).toBePartiallyChecked();
  });

  it("clears a whole branch from its parent", async () => {
    render(<Harness />);
    await userEvent.click(box("Roads"));
    for (const name of ["Roads", "Highways", "Arterial roads", "Local roads"]) {
      expect(box(name)).not.toBeChecked();
    }
    // The branch, and not a row outside it.
    expect(box("Place names")).toBeChecked();
  });

  it("brings a half-lit branch back before it clears it", async () => {
    render(<Harness />);
    await userEvent.click(box("Highways"));
    expect(box("Roads")).toBePartiallyChecked();

    // First click on the mixed parent fills it in …
    await userEvent.click(box("Roads"));
    expect(box("Highways")).toBeChecked();
    expect(box("Roads")).toBeChecked();

    // … and only the second empties it.
    await userEvent.click(box("Roads"));
    expect(box("Highways")).not.toBeChecked();
  });

  it("toggles from the row's name, not only from the box itself", async () => {
    render(<Harness />);
    await userEvent.click(screen.getByText("Place names"));
    expect(box("Place names")).not.toBeChecked();
  });

  it("leaves a row that cannot be switched alone", async () => {
    const onToggle = vi.fn();
    render(
      <LayersPanel
        title="Layers"
        id="test"
        hiddenNote="Switched off in this panel"
        tree={[{ id: BASE_LAYER.terrain, label: "Terrain", disabled: true }]}
        state={{}}
        collapsed={new Set()}
        open
        onOpenChange={vi.fn()}
        onToggle={onToggle}
        onCollapse={vi.fn()}
      />,
    );
    expect(box("Terrain")).toBeDisabled();
    await userEvent.click(box("Terrain"));
    expect(onToggle).not.toHaveBeenCalled();
  });

  it("hands the toggle the node, so a folder knows which leaves it owns", async () => {
    const onToggle = vi.fn();
    render(
      <LayersPanel
        title="Layers"
        id="test"
        hiddenNote="Switched off in this panel"
        tree={TREE}
        state={{}}
        collapsed={new Set()}
        open
        onOpenChange={vi.fn()}
        onToggle={onToggle}
        onCollapse={vi.fn()}
      />,
    );
    await userEvent.click(box("Roads"));
    expect(onToggle).toHaveBeenCalledWith(expect.objectContaining({ id: "roads" }));
  });
});

describe("rolling parts of the tree up", () => {
  it("puts a folder's children away and brings them back", async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "Collapse Roads" }));
    expect(screen.queryByRole("checkbox", { name: "Highways" })).not.toBeInTheDocument();
    // The folder itself stays, and stays switchable while it is rolled up.
    expect(box("Roads")).toBeChecked();

    await userEvent.click(screen.getByRole("button", { name: "Expand Roads" }));
    expect(box("Highways")).toBeInTheDocument();
  });

  it("gives a leaf no triangle to press", () => {
    render(<Harness />);
    expect(screen.queryByRole("button", { name: /Place names/ })).not.toBeInTheDocument();
  });

  it("rolls the whole panel up from its header", async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "Layers" }));
    expect(screen.queryByRole("checkbox", { name: "Highways" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Layers" }));
    expect(box("Highways")).toBeInTheDocument();
  });
});

describe("the hidden count in the header", () => {
  it("says nothing while the whole basemap is showing", () => {
    render(<Harness />);
    expect(screen.queryByText(/hidden/)).not.toBeInTheDocument();
  });

  it("counts the leaves that are switched off, however deep they sit", async () => {
    render(<Harness />);
    await userEvent.click(box("Highways"));
    expect(screen.getByText("1 hidden")).toBeInTheDocument();

    await userEvent.click(box("Roads"));
    await userEvent.click(box("Roads"));
    expect(screen.getByText("3 hidden")).toBeInTheDocument();
  });

  /** Traffic starts off, so switching it about is not "hidden" — the badge is
   *  for a basemap missing something, not for an overlay at rest. */
  it("ignores a layer that was off to begin with", async () => {
    render(<Harness />);
    await userEvent.click(box("Traffic"));
    await userEvent.click(box("Traffic"));
    expect(screen.queryByText(/hidden/)).not.toBeInTheDocument();
  });

  it("keeps saying so once the panel is rolled up — that is the whole point of it", async () => {
    render(<Harness />);
    await userEvent.click(box("Place names"));
    await userEvent.click(screen.getByRole("button", { name: "Layers" }));

    const head = screen.getByRole("complementary", { name: "Layers" });
    expect(within(head).getByText("1 hidden")).toBeInTheDocument();
  });
});
