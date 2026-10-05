/**
 * A tool reached through another tool's ">" — the polygon tool's "Draw a
 * square", DEV-381 — in the map-tools menu on its own.
 *
 * The ">" beside the row opens a flyout of tools rather than of colours; the
 * row itself is still the tool it always was; picking the square arms it and
 * closes the menu; while it is armed the trigger reads as it, and the ">" (not
 * the row) is what is lit; and the flyout walks with the keyboard like a
 * submenu — right into it, up and down along it, left or Esc back out.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MapToolsMenu, type MapSubTool, type MapTool } from "../src/components/MapToolsMenu";
import { IconPin, IconPolygon, IconSquare } from "../src/components/icons";

function tools(
  square: Partial<MapSubTool> = {},
  polygon: Partial<MapTool> = {},
): MapTool[] {
  return [
    {
      id: "drop-pin",
      label: "Drop pin",
      activeLabel: "Click map to pin",
      description: "Click a point on the map to place a pin",
      icon: <IconPin size={14} />,
      active: false,
      onSelect: vi.fn(),
    },
    {
      id: "draw-polygon",
      label: "Draw polygon",
      activeLabel: "Click map to draw",
      description: "Draw a study-area polygon on the map",
      icon: <IconPolygon size={14} />,
      active: false,
      onSelect: vi.fn(),
      optionsLabel: "Polygon shape",
      subtools: [
        {
          id: "draw-square",
          label: "Draw a square",
          activeLabel: "Click map to place square",
          description: "Click the map to place a 30 m × 30 m square",
          icon: <IconSquare size={14} />,
          active: false,
          onSelect: vi.fn(),
          ...square,
        },
      ],
      ...polygon,
    },
  ];
}

const trigger = () => screen.getByRole("button", { expanded: false });
const arrow = () => screen.getByRole("menuitem", { name: "Draw polygon: Polygon shape" });
const squareItem = () => screen.getByRole("menuitemradio", { name: /Draw a square/ });
const polygonRow = () => screen.getByRole("menuitemradio", { name: /Draw polygon/ });

describe("the polygon tool's ›", () => {
  it("sits beside Draw polygon and opens onto Draw a square", async () => {
    render(<MapToolsMenu tools={tools()} />);

    await userEvent.click(trigger());
    expect(screen.queryByRole("menuitemradio", { name: /Draw a square/ })).not.toBeInTheDocument();

    await userEvent.click(arrow());

    expect(screen.getByRole("menu", { name: "Polygon shape" })).toBeInTheDocument();
    expect(squareItem()).toHaveTextContent("Click the map to place a 30 m × 30 m square");
    expect(squareItem()).not.toBeChecked();
    // Focus goes into the choice being made.
    expect(squareItem()).toHaveFocus();
  });

  it("keeps the row itself the freeform polygon tool", async () => {
    const list = tools();
    render(<MapToolsMenu tools={list} />);

    await userEvent.click(trigger());
    await userEvent.click(polygonRow());

    expect(list[1].onSelect).toHaveBeenCalledTimes(1);
    expect(list[1].subtools![0].onSelect).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("arms the square when it is picked, and closes the menu", async () => {
    const list = tools();
    render(<MapToolsMenu tools={list} />);

    await userEvent.click(trigger());
    await userEvent.click(arrow());
    await userEvent.click(squareItem());

    expect(list[1].subtools![0].onSelect).toHaveBeenCalledTimes(1);
    expect(list[1].onSelect).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger()).toHaveFocus();
  });

  it("can't be picked while it is unavailable", async () => {
    render(<MapToolsMenu tools={tools({ disabled: true })} />);

    await userEvent.click(trigger());
    await userEvent.click(arrow());

    expect(squareItem()).toBeDisabled();
  });
});

describe("while the square is armed", () => {
  it("is what the trigger reads", () => {
    render(<MapToolsMenu tools={tools({ active: true })} />);

    expect(trigger()).toHaveTextContent("Click map to place square");
    expect(trigger()).toHaveClass("is-active");
    expect(trigger()).toHaveAttribute("title", "Click the map to place a 30 m × 30 m square");
  });

  it("lights the › rather than the row, and is checked in the flyout", async () => {
    render(<MapToolsMenu tools={tools({ active: true })} />);

    await userEvent.click(trigger());

    expect(polygonRow()).not.toBeChecked();
    expect(arrow()).toHaveClass("is-active");
    // Focus lands on the row it hangs off — one arrow away from it.
    expect(polygonRow()).toHaveFocus();

    await userEvent.keyboard("{ArrowRight}");
    expect(squareItem()).toBeChecked();
    expect(squareItem()).toHaveFocus();
  });

  it("is put away by picking it again — the press that turns any tool off", async () => {
    const list = tools({ active: true });
    render(<MapToolsMenu tools={list} />);

    await userEvent.click(trigger());
    await userEvent.keyboard("{ArrowRight}{Enter}");

    expect(list[1].subtools![0].onSelect).toHaveBeenCalledTimes(1);
  });

  it("leaves the › of a row with nothing armed in its flyout unlit", async () => {
    render(<MapToolsMenu tools={tools({}, { active: true })} />);

    await userEvent.click(trigger());

    expect(polygonRow()).toBeChecked();
    expect(arrow()).not.toHaveClass("is-active");
  });
});

describe("the flyout from the keyboard", () => {
  it("opens with ArrowRight from the row and steps back with ArrowLeft", async () => {
    render(<MapToolsMenu tools={tools()} />);

    await userEvent.click(trigger());
    await userEvent.keyboard("{ArrowDown}");
    expect(polygonRow()).toHaveFocus();

    await userEvent.keyboard("{ArrowRight}");
    expect(squareItem()).toHaveFocus();

    await userEvent.keyboard("{ArrowLeft}");
    expect(screen.queryByRole("menu", { name: "Polygon shape" })).not.toBeInTheDocument();
    expect(screen.getByRole("menu", { name: "Map tools" })).toBeInTheDocument();
    expect(polygonRow()).toHaveFocus();
  });

  it("steps back on Escape too, leaving the menu open", async () => {
    render(<MapToolsMenu tools={tools()} />);

    await userEvent.click(trigger());
    await userEvent.keyboard("{ArrowDown}{ArrowRight}{Escape}");

    expect(screen.queryByRole("menu", { name: "Polygon shape" })).not.toBeInTheDocument();
    expect(polygonRow()).toHaveFocus();
  });

  it("arms the square with Enter", async () => {
    const list = tools();
    render(<MapToolsMenu tools={list} />);

    await userEvent.click(trigger());
    await userEvent.keyboard("{ArrowDown}{ArrowRight}{Enter}");

    expect(list[1].subtools![0].onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  // The flyout's rows are not the menu's: arrowing the tools passes them by.
  it("walks the tools without stepping into the flyout, open or not", async () => {
    render(<MapToolsMenu tools={tools()} />);

    await userEvent.click(trigger());
    await userEvent.click(arrow());
    expect(squareItem()).toBeInTheDocument();
    polygonRow().focus();
    await userEvent.keyboard("{ArrowDown}");

    expect(screen.getByRole("menuitemradio", { name: /Drop pin/ })).toHaveFocus();
  });
});
