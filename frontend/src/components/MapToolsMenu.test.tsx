import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MapToolsMenu, type MapTool } from "./MapToolsMenu";
import { IconPin, IconPolygon } from "./icons";

const tool = (overrides: Partial<MapTool> = {}): MapTool => ({
  id: "drop-pin",
  label: "Drop pin",
  activeLabel: "Click map to pin",
  description: "Click points on the map to place pins",
  icon: <IconPin size={14} />,
  active: false,
  onSelect: vi.fn(),
  ...overrides,
});

const twoTools = (overrides: Partial<MapTool>[] = [{}, {}]): MapTool[] => [
  tool(overrides[0]),
  tool({
    id: "draw-polygon",
    label: "Draw polygon",
    activeLabel: "Click map to draw",
    description: "Draw a study-area polygon on the map",
    icon: <IconPolygon size={14} />,
    ...overrides[1],
  }),
];

const trigger = () => screen.getByRole("button", { expanded: false });

describe("MapToolsMenu", () => {
  it("keeps the tools behind one trigger until it is opened", async () => {
    render(<MapToolsMenu tools={twoTools()} />);

    expect(screen.getByRole("button", { name: /Map tools/ })).toBeInTheDocument();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    await userEvent.click(trigger());

    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: /Drop pin/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: /Draw polygon/ })).toBeInTheDocument();
  });

  it("runs the picked tool and closes", async () => {
    const onSelect = vi.fn();
    render(<MapToolsMenu tools={twoTools([{}, { onSelect }])} />);

    await userEvent.click(trigger());
    await userEvent.click(screen.getByRole("menuitemradio", { name: /Draw polygon/ }));

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("reads as the armed tool while one is running", () => {
    render(<MapToolsMenu tools={twoTools([{ active: true }, {}])} />);

    const button = screen.getByRole("button");
    expect(button).toHaveTextContent("Click map to pin");
    expect(button).toHaveClass("is-active");
  });

  it("marks the armed tool as checked in the menu", async () => {
    render(<MapToolsMenu tools={twoTools([{ active: true }, {}])} />);

    await userEvent.click(screen.getByRole("button", { expanded: false }));

    expect(screen.getByRole("menuitemradio", { name: /Drop pin/ })).toBeChecked();
    expect(screen.getByRole("menuitemradio", { name: /Draw polygon/ })).not.toBeChecked();
  });

  // A one-shot action (Street View's "pin this spot") has no armed state to
  // report, so it must not claim one.
  it("renders an action without an armed state as a plain item", async () => {
    render(<MapToolsMenu tools={twoTools([{ label: "Pin this spot", active: undefined }, {}])} />);

    await userEvent.click(trigger());

    expect(screen.getByRole("menuitem", { name: /Pin this spot/ })).toBeInTheDocument();
    expect(screen.queryByRole("menuitemradio", { name: /Pin this spot/ })).not.toBeInTheDocument();
  });

  it("opens onto the armed tool so Enter turns it back off", async () => {
    const onSelect = vi.fn();
    render(<MapToolsMenu tools={twoTools([{}, { active: true, onSelect }])} />);

    await userEvent.click(screen.getByRole("button", { expanded: false }));
    expect(screen.getByRole("menuitemradio", { name: /Draw polygon/ })).toHaveFocus();

    await userEvent.keyboard("{Enter}");
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("walks the tools with the arrow keys", async () => {
    render(<MapToolsMenu tools={twoTools()} />);

    await userEvent.click(trigger());
    expect(screen.getByRole("menuitemradio", { name: /Drop pin/ })).toHaveFocus();

    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitemradio", { name: /Draw polygon/ })).toHaveFocus();

    // Wraps, so the list can be reached from either end.
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitemradio", { name: /Drop pin/ })).toHaveFocus();

    await userEvent.keyboard("{ArrowUp}");
    expect(screen.getByRole("menuitemradio", { name: /Draw polygon/ })).toHaveFocus();
  });

  it("skips a disabled tool when arrowing", async () => {
    render(<MapToolsMenu tools={twoTools([{}, { disabled: true }])} />);

    await userEvent.click(trigger());
    await userEvent.keyboard("{ArrowDown}");

    expect(screen.getByRole("menuitemradio", { name: /Drop pin/ })).toHaveFocus();
  });

  it("closes on Escape and hands focus back to the trigger", async () => {
    render(<MapToolsMenu tools={twoTools()} />);

    await userEvent.click(trigger());
    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByRole("button")).toHaveFocus();
  });

  // Esc is also the app's "leave this mode" key, on a window listener. The first
  // Esc should only put the menu away and leave the armed tool alone.
  it("keeps Escape from reaching the app while the menu is open", async () => {
    const onWindowEscape = vi.fn();
    window.addEventListener("keydown", onWindowEscape);

    render(<MapToolsMenu tools={twoTools([{ active: true }, {}])} />);
    await userEvent.click(screen.getByRole("button", { expanded: false }));
    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(onWindowEscape).not.toHaveBeenCalled();

    // Closed, the next Esc is the app's again.
    await userEvent.keyboard("{Escape}");
    expect(onWindowEscape).toHaveBeenCalledTimes(1);

    window.removeEventListener("keydown", onWindowEscape);
  });

  it("closes when a pointer lands elsewhere — the map click that follows a pick", async () => {
    render(
      <>
        <MapToolsMenu tools={twoTools()} />
        <div data-testid="map" style={{ width: 100, height: 100 }} />
      </>,
    );

    await userEvent.click(trigger());
    await userEvent.click(screen.getByTestId("map"));

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("opens with ArrowDown from the trigger", async () => {
    render(<MapToolsMenu tools={twoTools()} />);

    trigger().focus();
    await userEvent.keyboard("{ArrowDown}");

    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("cannot be opened while every tool is unavailable", () => {
    render(<MapToolsMenu tools={twoTools([{ disabled: true }, { disabled: true }])} />);

    expect(screen.getByRole("button")).toBeDisabled();
  });
});

/**
 * A tool that draws in a colour of its own — the path tool and its palette. The
 * row still arms the tool; the ">" beside it is where the colour is changed.
 */
describe("MapToolsMenu — a tool's palette", () => {
  const picked = vi.fn();

  const PALETTE = [
    { key: "grn", label: "Green", hex: "#2ECC71" },
    { key: "ylw", label: "Yellow", hex: "#FFD700" },
    { key: "ltblu", label: "Light Blue", hex: "#5DC8E8" },
  ];

  const withPalette = (overrides: Partial<MapTool> = {}): MapTool[] =>
    twoTools([
      {},
      {
        id: "draw-path",
        label: "Add path",
        description: "Draw an open line, in green",
        optionsLabel: "Path color",
        options: PALETTE.map((color) => ({
          id: color.key,
          label: color.label,
          color: color.hex,
          selected: color.key === "grn",
          onSelect: () => picked(color.key),
        })),
        ...overrides,
      },
    ]);

  const chevron = () => screen.getByRole("menuitem", { name: "Add path: Path color" });

  beforeEach(() => picked.mockClear());

  it("keeps the palette behind the row's own trigger", async () => {
    render(<MapToolsMenu tools={withPalette()} />);

    await userEvent.click(trigger());
    expect(screen.queryByRole("menu", { name: "Path color" })).not.toBeInTheDocument();

    await userEvent.click(chevron());

    expect(screen.getByRole("menu", { name: "Path color" })).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: "Green" })).toBeChecked();
    expect(screen.getByRole("menuitemradio", { name: "Light Blue" })).not.toBeChecked();
  });

  // Every colour is offered, each one wearing the colour it draws in — a swatch
  // that did not match its line would be worse than no swatch at all.
  it("offers the whole palette, each swatch in its own colour", async () => {
    render(<MapToolsMenu tools={withPalette()} />);

    await userEvent.click(trigger());
    await userEvent.click(chevron());

    const swatches = within(screen.getByRole("menu", { name: "Path color" })).getAllByRole(
      "menuitemradio",
    );
    expect(swatches.map((s) => s.getAttribute("aria-label"))).toEqual([
      "Green",
      "Yellow",
      "Light Blue",
    ]);
    expect(swatches[2]).toHaveStyle({ background: "#5DC8E8" });
  });

  it("arms the tool with the colour picked, and closes", async () => {
    render(<MapToolsMenu tools={withPalette()} />);

    await userEvent.click(trigger());
    await userEvent.click(chevron());
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Light Blue" }));

    expect(picked).toHaveBeenCalledExactlyOnceWith("ltblu");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  // The row on its own is still the tool: reaching the palette is a choice,
  // never a step on the way to drawing.
  it("leaves the row arming the tool by itself", async () => {
    const onSelect = vi.fn();
    render(<MapToolsMenu tools={withPalette({ onSelect })} />);

    await userEvent.click(trigger());
    await userEvent.click(screen.getByRole("menuitemradio", { name: /Add path/ }));

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(picked).not.toHaveBeenCalled();
  });

  it("opens the palette with ArrowRight and walks it with the arrow keys", async () => {
    render(<MapToolsMenu tools={withPalette()} />);

    await userEvent.click(trigger());
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitemradio", { name: /Add path/ })).toHaveFocus();

    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("menuitemradio", { name: "Green" })).toHaveFocus();

    // The swatches wrap over more than one line, so every arrow walks the one
    // order they are in rather than guessing at rows and columns.
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitemradio", { name: "Yellow" })).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("menuitemradio", { name: "Light Blue" })).toHaveFocus();
    await userEvent.keyboard("{ArrowUp}");
    expect(screen.getByRole("menuitemradio", { name: "Yellow" })).toHaveFocus();

    await userEvent.keyboard("{Enter}");
    expect(picked).toHaveBeenCalledExactlyOnceWith("ylw");
  });

  // One step back, not all the way out: the tools are still there to pick from.
  it("steps back to the row on Escape, leaving the menu open", async () => {
    render(<MapToolsMenu tools={withPalette()} />);

    await userEvent.click(trigger());
    await userEvent.keyboard("{ArrowDown}{ArrowRight}");
    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("menu", { name: "Path color" })).not.toBeInTheDocument();
    expect(screen.getByRole("menu", { name: "Map tools" })).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: /Add path/ })).toHaveFocus();
  });

  // Arrowing the menu is walking the tools, whatever a row has hanging off it.
  it("walks the tools past the palette they carry", async () => {
    render(<MapToolsMenu tools={withPalette()} />);

    await userEvent.click(trigger());
    await userEvent.click(chevron());
    await userEvent.keyboard("{Escape}");
    await userEvent.keyboard("{ArrowDown}");

    expect(screen.getByRole("menuitemradio", { name: /Drop pin/ })).toHaveFocus();
  });
});
