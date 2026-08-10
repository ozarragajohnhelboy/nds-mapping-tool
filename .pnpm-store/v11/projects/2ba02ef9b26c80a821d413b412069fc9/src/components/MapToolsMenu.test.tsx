import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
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
