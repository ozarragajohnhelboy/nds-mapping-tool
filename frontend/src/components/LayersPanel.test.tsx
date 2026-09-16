import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  return (
    <LayersPanel
      title="Layers"
      id="test"
      tree={TREE}
      state={layers}
      collapsed={collapsed}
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
        tree={[{ id: BASE_LAYER.terrain, label: "Terrain", disabled: true }]}
        state={{}}
        collapsed={new Set()}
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
        tree={TREE}
        state={{}}
        collapsed={new Set()}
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

  /* The panel-wide roll-up is gone with the panel: the tree is a tab of the
     details drawer now, and the tab is what puts it away. What is still here is
     the per-folder triangle above, which is Earth's and is not the same thing.

     The "n hidden" count moved with it, onto the tab — see PinPanel's tests for
     the badge, and layers.test.ts for the counting itself. */
});

/**
 * Where "Rename" is offered at all. The gesture itself — the field, the keys,
 * what is handed back — is driven through the Places panel, which is the
 * panel that has anything to rename; what belongs here is the rule that a
 * basemap tree, which marks no row renamable and passes no listener, never
 * grows the entry by accident.
 */
describe("offering a rename", () => {
  const TREE: LayerNode[] = [
    { id: "named", label: "Named", removable: true, renamable: true },
    { id: "fixed", label: "Fixed", removable: true },
  ];
  const rowOf = (label: string) => screen.getByText(label).closest(".layer-row") as HTMLElement;
  const menuLabels = () => screen.getAllByRole("menuitem").map((item) => item.textContent);
  const closeMenu = async () => {
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
  };
  const panel = (onRename?: (node: LayerNode, name: string) => void) => (
    <LayersPanel
      title="Layers"
      id="test"
      tree={TREE}
      state={{}}
      collapsed={new Set()}
      onToggle={vi.fn()}
      onCollapse={vi.fn()}
      onRemove={vi.fn()}
      onRename={onRename}
    />
  );

  it("offers it only on a row that says it can be renamed", async () => {
    render(panel(vi.fn()));
    fireEvent.contextMenu(rowOf("Named"), { clientX: 10, clientY: 10 });
    expect(menuLabels()).toEqual(["Rename", "Remove"]);
    await closeMenu();

    fireEvent.contextMenu(rowOf("Fixed"), { clientX: 10, clientY: 10 });
    expect(menuLabels()).toEqual(["Remove"]);
  });

  it("offers it only to a panel that is listening for one", () => {
    render(panel());
    fireEvent.contextMenu(rowOf("Named"), { clientX: 10, clientY: 10 });
    expect(menuLabels()).toEqual(["Remove"]);
  });

  it("offers no folder, on a row or on the empty space, to a panel that cannot make one", () => {
    render(panel());
    fireEvent.contextMenu(rowOf("Named"), { clientX: 10, clientY: 10 });
    expect(menuLabels()).not.toContain("New folder");
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.contextMenu(document.querySelector(".layers-tree-shell")!, { clientX: 10, clientY: 300 });
    expect(screen.queryByRole("menuitem", { name: "New folder" })).not.toBeInTheDocument();
  });
});
