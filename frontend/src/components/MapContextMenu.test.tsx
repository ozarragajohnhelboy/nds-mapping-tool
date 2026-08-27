import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MapContextMenu, type DirectionsPoint } from "./MapContextMenu";

const PIN: DirectionsPoint = { name: "TMC-001 New Bern Pl", lat: 35.78, lon: -78.638, pinId: "p1" };
const HUB: DirectionsPoint = { name: "Atlanta, GA - 18", lat: 33.749, lon: -84.388 };

const menu = (over: Partial<Parameters<typeof MapContextMenu>[0]> = {}) => (
  <MapContextMenu
    at={{ x: 120, y: 140 }}
    point={PIN}
    pending={null}
    onPick={() => {}}
    onClose={() => {}}
    {...over}
  />
);

const items = () => screen.getAllByRole("button").map((b) => b.textContent);

describe("MapContextMenu", () => {
  it("offers both ends of a drive, the way Google Earth words them", () => {
    render(menu());
    expect(items()).toEqual(["Directions from here", "Directions to here"]);
  });

  it("offers the same two on a pricing-map point as on a pin", () => {
    render(menu({ point: HUB }));
    expect(items()).toEqual(["Directions from here", "Directions to here"]);
  });

  it("names what was right-clicked, so a menu on the wrong marker shows itself", () => {
    render(menu());
    expect(screen.getByText("TMC-001 New Bern Pl")).toBeInTheDocument();
  });

  it("reports which end was picked", async () => {
    const onPick = vi.fn();
    render(menu({ onPick }));
    await userEvent.click(screen.getByRole("button", { name: /Directions to here/ }));
    expect(onPick).toHaveBeenCalledWith("to");
  });

  it("marks the end already chosen, and still lets it be picked again", async () => {
    const onPick = vi.fn();
    render(menu({ pending: "from", onPick }));
    const from = screen.getByRole("button", { name: /Directions from here/ });
    expect(from).toHaveTextContent("chosen");
    expect(from).toBeEnabled();

    // Picking it again is a change of mind about which end this is, not a
    // no-op — so it is reported like any other pick.
    await userEvent.click(from);
    expect(onPick).toHaveBeenCalledWith("from");
  });

  it("closes on Escape, without letting it reach the app behind", async () => {
    const onClose = vi.fn();
    const appEscape = vi.fn();
    window.addEventListener("keydown", appEscape);
    render(menu({ onClose }));

    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
    // The app's own Escape handler drops the map selection; the first press
    // belongs to the menu alone.
    expect(appEscape).not.toHaveBeenCalled();
    window.removeEventListener("keydown", appEscape);
  });

  it("closes on a pointer anywhere else", () => {
    const onClose = vi.fn();
    render(menu({ onClose }));
    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalled();
  });

  it("stays open for a pointer inside itself", () => {
    const onClose = vi.fn();
    render(menu({ onClose }));
    fireEvent.pointerDown(screen.getByRole("menu"));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes when the ground moves under it", () => {
    const onClose = vi.fn();
    render(menu({ onClose }));
    // Pinned to the viewport, so a map that scrolls past would leave it naming
    // a marker no longer beneath it.
    fireEvent.wheel(window);
    expect(onClose).toHaveBeenCalled();
  });

  it("opens at the cursor", () => {
    render(menu({ at: { x: 200, y: 90 } }));
    const box = screen.getByRole("menu");
    expect(box.style.left).toBe("200px");
    expect(box.style.top).toBe("90px");
  });

  it("flips back inside the window rather than opening off the edge of it", () => {
    // jsdom reports a zero-size box, so stub the measurement the clamp reads.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      width: 200,
      height: 100,
    } as DOMRect);
    render(menu({ at: { x: window.innerWidth - 10, y: window.innerHeight - 10 } }));

    const box = screen.getByRole("menu");
    expect(parseFloat(box.style.left)).toBeLessThanOrEqual(window.innerWidth - 200);
    expect(parseFloat(box.style.top)).toBeLessThanOrEqual(window.innerHeight - 100);
    vi.restoreAllMocks();
  });
});

describe("MapContextMenu — escaping a transformed ancestor", () => {
  /**
   * The bug this guards: `position: fixed` is fixed to the viewport only while
   * no ancestor carries a transform. The map shell carries one permanently —
   * its entrance animation is declared `both`, so the last keyframe's
   * translate3d stays applied — and a menu rendered inside it measured its
   * coordinates from the shell rather than the window, opening a sidebar's
   * width away from the marker that was right-clicked.
   */
  it("renders outside the tree it was mounted in, not inside it", () => {
    const { container } = render(
      <div style={{ transform: "translate3d(0, 0, 0)" }}>{menu()}</div>,
    );
    // Not in the transformed wrapper…
    expect(container.querySelector(".map-menu")).toBeNull();
    // …but on the page, hung off the body, where `fixed` means the viewport.
    const box = document.querySelector(".map-menu");
    expect(box).not.toBeNull();
    expect(box?.parentElement).toBe(document.body);
  });

  it("still takes its own pointers once portalled", () => {
    const onClose = vi.fn();
    const onPick = vi.fn();
    render(
      <div style={{ transform: "translate3d(0, 0, 0)" }}>{menu({ onClose, onPick })}</div>,
    );
    // The outside-click check walks the DOM tree, which the portal has moved
    // the menu out of — so this is the assertion that the two still agree.
    fireEvent.pointerDown(screen.getByRole("menu"));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Directions from here/ }));
    expect(onPick).toHaveBeenCalledWith("from");
  });
});

describe("MapContextMenu — keeping the browser's own menu out", () => {
  it("swallows a right-click on itself", () => {
    render(menu());
    // The map suppresses the native menu on its own container, but this is
    // portalled to the body and out of that reach — so a second right-click,
    // on the menu the first one just opened, would stack Chrome's menu on top
    // of ours.
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    screen.getByRole("menu").dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
});
