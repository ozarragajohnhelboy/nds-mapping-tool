import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IconPicker } from "./IconPicker";
import type { IconShape, OtherPreset } from "../types";

const SHAPES: IconShape[] = [
  { key: "marker-dot", label: "Marker dot", group: "Markers", path: "paddle/wht-circle.png" },
  { key: "circle", label: "Circle", group: "Markers", path: "shapes/placemark_circle.png" },
  { key: "man", label: "Person", group: "People & traffic", path: "shapes/man.png" },
  { key: "car", label: "Car", group: "People & traffic", path: "shapes/cabs.png" },
];

const PRESETS: OtherPreset[] = [
  { key: "red", label: "Red", hex: "#E74C3C" },
  { key: "grn", label: "Green", hex: "#2ECC71" },
  { key: "wht", label: "White", hex: "#F2F2F2" },
];

function picker(overrides: Partial<Parameters<typeof IconPicker>[0]> = {}) {
  const onPick = vi.fn();
  const onClose = vi.fn();
  render(
    <IconPicker
      open
      shapes={SHAPES}
      presets={PRESETS}
      shape="marker-dot"
      color="red"
      onPick={onPick}
      onClose={onClose}
      {...overrides}
    />,
  );
  return { onPick, onClose };
}

describe("the icon picker", () => {
  it("lays the catalogue out under the headings the backend grouped it by", () => {
    picker();
    expect(screen.getByText("Markers")).toBeInTheDocument();
    expect(screen.getByText("People & traffic")).toBeInTheDocument();
    // Every icon is offered, not only the first group's.
    for (const shape of SHAPES) {
      expect(screen.getByRole("radio", { name: shape.label })).toBeInTheDocument();
    }
  });

  it("opens on whatever is already armed, so reopening changes nothing by itself", () => {
    picker({ shape: "car", color: "grn" });
    expect(screen.getByRole("radio", { name: "Car" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Green" })).toBeChecked();
  });

  it("arms the icon and the colour together", async () => {
    const user = userEvent.setup();
    const { onPick } = picker();
    await user.click(screen.getByRole("radio", { name: "Car" }));
    await user.click(screen.getByRole("radio", { name: "Green" }));
    await user.click(screen.getByRole("button", { name: "Place on map" }));
    expect(onPick).toHaveBeenCalledWith("car", "grn");
  });

  it("names what the two choices come to, so nothing is armed unseen", async () => {
    const user = userEvent.setup();
    picker();
    await user.click(screen.getByRole("radio", { name: "Person" }));
    await user.click(screen.getByRole("radio", { name: "Green" }));
    const preview = screen.getByText("Person").closest(".icon-picker-name")!;
    expect(within(preview as HTMLElement).getByText("Green")).toBeInTheDocument();
  });

  it("takes a double-click on an icon as the whole decision", async () => {
    const user = userEvent.setup();
    const { onPick } = picker();
    await user.dblClick(screen.getByRole("radio", { name: "Person" }));
    expect(onPick).toHaveBeenCalledWith("man", "red");
  });

  it("closes on Escape without arming anything", async () => {
    const user = userEvent.setup();
    const { onPick, onClose } = picker();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
    expect(onPick).not.toHaveBeenCalled();
  });

  it("closes on a click outside itself but not on one inside", async () => {
    const user = userEvent.setup();
    const { onClose } = picker();
    await user.click(screen.getByRole("dialog"));
    expect(onClose).not.toHaveBeenCalled();
    await user.click(document.querySelector(".icon-picker-backdrop")!);
    expect(onClose).toHaveBeenCalled();
  });

  it("draws nothing at all while it is closed", () => {
    picker({ open: false });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
