import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfirmDialog } from "./ConfirmDialog";
import type { ConfirmState } from "./ConfirmDialog";

const state = (overrides: Partial<ConfirmState> = {}): ConfirmState => ({
  title: "Clear pins",
  message: "This removes all 12 pins.",
  confirmLabel: "Clear",
  onConfirm: vi.fn(),
  ...overrides,
});

describe("ConfirmDialog", () => {
  it("renders nothing when there is no state", () => {
    const { container } = render(<ConfirmDialog state={null} onClose={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the title, message and confirm label", () => {
    render(<ConfirmDialog state={state()} onClose={vi.fn()} />);
    expect(screen.getByRole("alertdialog", { name: "Clear pins" })).toBeInTheDocument();
    expect(screen.getByText("This removes all 12 pins.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear" })).toBeInTheDocument();
  });

  it("focuses the confirm button so Enter is the obvious next key", () => {
    render(<ConfirmDialog state={state()} onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Clear" })).toHaveFocus();
  });

  it("runs the action then closes, in that order", async () => {
    const calls: string[] = [];
    const onConfirm = vi.fn(() => calls.push("confirm"));
    const onClose = vi.fn(() => calls.push("close"));

    render(<ConfirmDialog state={state({ onConfirm })} onClose={onClose} />);
    await userEvent.click(screen.getByRole("button", { name: "Clear" }));

    expect(calls).toEqual(["confirm", "close"]);
  });

  it("closes without acting when Cancel is clicked", async () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();

    render(<ConfirmDialog state={state({ onConfirm })} onClose={onClose} />);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("closes on Escape", async () => {
    const onClose = vi.fn();
    render(<ConfirmDialog state={state()} onClose={onClose} />);

    await userEvent.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ignores keys other than Escape", () => {
    const onClose = vi.fn();
    render(<ConfirmDialog state={state()} onClose={onClose} />);

    // Not userEvent: Enter and Space would activate the focused confirm button,
    // which is a different behaviour (covered above).
    for (const key of ["a", "Tab", "ArrowDown", "Esc"]) {
      fireEvent.keyDown(window, { key });
    }

    expect(onClose).not.toHaveBeenCalled();
  });

  it("stops listening for Escape once it is dismissed", async () => {
    const onClose = vi.fn();
    const { rerender } = render(<ConfirmDialog state={state()} onClose={onClose} />);

    rerender(<ConfirmDialog state={null} onClose={onClose} />);
    await userEvent.keyboard("{Escape}");

    expect(onClose).not.toHaveBeenCalled();
  });

  it("styles a destructive action differently from an ordinary one", () => {
    const { rerender } = render(<ConfirmDialog state={state({ danger: true })} onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Clear" })).toHaveClass("btn-danger");

    rerender(<ConfirmDialog state={state({ danger: false })} onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Clear" })).toHaveClass("btn-primary");
  });
});
