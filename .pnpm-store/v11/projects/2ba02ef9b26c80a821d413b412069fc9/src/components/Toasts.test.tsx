import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Toasts } from "./Toasts";
import type { Toast } from "./Toasts";

const toast = (overrides: Partial<Toast> = {}): Toast => ({
  id: 1,
  kind: "info",
  text: "Something happened",
  ...overrides,
});

describe("Toasts", () => {
  it("renders nothing when the stack is empty", () => {
    const { container } = render(<Toasts toasts={[]} onDismiss={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("announces itself politely so a screen reader picks it up", () => {
    render(<Toasts toasts={[toast()]} onDismiss={vi.fn()} />);
    const stack = screen.getByRole("status");
    expect(stack).toHaveAttribute("aria-live", "polite");
  });

  it("renders every toast in the stack", () => {
    render(
      <Toasts
        toasts={[
          toast({ id: 1, text: "Saved" }),
          toast({ id: 2, text: "Uploaded" }),
          toast({ id: 3, text: "Exported" }),
        ]}
        onDismiss={vi.fn()}
      />,
    );
    expect(screen.getByText("Saved")).toBeInTheDocument();
    expect(screen.getByText("Uploaded")).toBeInTheDocument();
    expect(screen.getByText("Exported")).toBeInTheDocument();
  });

  it("gives each kind its own class and icon", () => {
    const { container } = render(
      <Toasts
        toasts={[
          toast({ id: 1, kind: "success", text: "ok" }),
          toast({ id: 2, kind: "error", text: "bad" }),
          toast({ id: 3, kind: "info", text: "fyi" }),
        ]}
        onDismiss={vi.fn()}
      />,
    );
    expect(container.querySelector(".toast-success")).toBeInTheDocument();
    expect(container.querySelector(".toast-error")).toBeInTheDocument();
    expect(container.querySelector(".toast-info")).toBeInTheDocument();
    // One leading icon per toast, plus one in each dismiss button.
    expect(container.querySelectorAll("svg")).toHaveLength(6);
  });

  it("dismisses the toast that was clicked", async () => {
    const onDismiss = vi.fn();
    render(
      <Toasts
        toasts={[toast({ id: 7, text: "first" }), toast({ id: 8, text: "second" })]}
        onDismiss={onDismiss}
      />,
    );

    const [, secondClose] = screen.getAllByRole("button", { name: "Dismiss notification" });
    await userEvent.click(secondClose);

    expect(onDismiss).toHaveBeenCalledExactlyOnceWith(8);
  });
});
