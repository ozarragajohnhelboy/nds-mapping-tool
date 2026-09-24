/**
 * Two things the Layers panel learned for the pricing map — DEV-369.
 *
 * A row can be a group before its rows are here (`expandable`): it gets a
 * triangle, since opening it is how the rows are asked for, and until they
 * arrive it is ticked like a leaf. And a row can carry a line about itself
 * under its name (`status`) — the pricing map's loading, missing file or
 * unreadable file — drawn open or shut, and nothing the panel acts on.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LayersPanel } from "../src/components/LayersPanel";
import type { LayerNode, LayerState } from "../src/layers";

const pending = (extra: Partial<LayerNode> = {}): LayerNode => ({
  id: "pricing",
  label: "Pricing Map",
  collapsedByDefault: true,
  expandable: true,
  ...extra,
});

function draw(
  tree: LayerNode[],
  { state = { pricing: false } as LayerState, opened = new Set<string>() } = {},
) {
  const onToggle = vi.fn();
  const onCollapse = vi.fn();
  const view = render(
    <LayersPanel
      title="Layers"
      id="test"
      tree={tree}
      state={state}
      collapsed={opened}
      onToggle={onToggle}
      onCollapse={onCollapse}
    />,
  );
  return { ...view, onToggle, onCollapse };
}

describe("a row whose rows are still to come", () => {
  it("can be opened before it holds anything", async () => {
    const { onCollapse } = draw([pending()]);
    const twisty = screen.getByRole("button", { name: "Expand Pricing Map" });
    expect(twisty).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(twisty);
    expect(onCollapse).toHaveBeenCalledWith("pricing");
  });

  it("draws no branch while open and empty", () => {
    const { container } = draw([pending()], { opened: new Set(["pricing"]) });
    expect(screen.getByRole("button", { name: "Collapse Pricing Map" })).toBeInTheDocument();
    expect(container.querySelector(".layer-children")).toBeNull();
  });

  it("is ticked like a leaf until then", async () => {
    const { onToggle } = draw([pending()]);
    const box = screen.getByRole("checkbox", { name: "Pricing Map" });
    expect(box).not.toBeChecked();
    await userEvent.click(box);
    expect(onToggle).toHaveBeenCalledWith(expect.objectContaining({ id: "pricing" }));
  });

  it("gets no triangle when it is neither a group nor waiting to be one", () => {
    draw([{ id: "pricing", label: "Pricing Map", disabled: true }]);
    expect(screen.queryByRole("button", { name: /Expand Pricing Map/ })).toBeNull();
    expect(screen.getByRole("checkbox", { name: "Pricing Map" })).toBeDisabled();
  });
});

describe("a row's status line", () => {
  const status = (
    <p role="status">
      <span>Loading the pricing map…</span>
    </p>
  );

  it("is drawn under the row while it is shut", () => {
    const { container } = draw([pending({ status })]);
    const item = container.querySelector(".layer-item")!;
    expect(within(item as HTMLElement).getByRole("status")).toHaveTextContent(
      "Loading the pricing map…",
    );
  });

  it("stays, above the branch, while it is open", () => {
    const { container } = draw(
      [
        pending({
          status,
          children: [{ id: "pricing.item.0", label: "Knoxville, TN" }],
        }),
      ],
      { opened: new Set(["pricing"]), state: { "pricing.item.0": false } },
    );
    const line = container.querySelector(".layer-status")!;
    const branch = container.querySelector(".layer-children")!;
    expect(line.compareDocumentPosition(branch) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Knoxville, TN" })).toBeInTheDocument();
  });

  it("is not drawn for a row with nothing to say", () => {
    const { container } = draw([pending()]);
    expect(container.querySelector(".layer-status")).toBeNull();
  });
});
