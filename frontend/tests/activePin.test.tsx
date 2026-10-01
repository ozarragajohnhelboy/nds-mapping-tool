/**
 * The active pin — DEV-377.
 *
 * Clicking a pin's card in Location details, or into one of its fields, makes
 * that pin the active one: the one location being configured. Its card is lit
 * up in the pin's own study colour, with a pulse as it lights, and every other
 * card in the list fades back (the pins on the map do not). It is a focus, not a selection — the ticks for the bulk actions are
 * left exactly as they were, and the tick box and the delete button do their
 * own jobs without moving it.
 *
 * These are the rules on their own and the list's side of them;
 * tests/activePinApp.test.tsx is the same story through the real App — the
 * map's pick following the card, and the ways it is let go of.
 */
import { useState } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinPanel } from "../src/components/PinPanel";
import { ACTIVATION_PULSE_MS, activatesPin } from "../src/pinFocus";
import { newPin, newRoute, pinAccentHex } from "../src/types";
import type { AppConfig, MapRoute, Pin } from "../src/types";

const config: AppConfig = {
  version: "test",
  googleMapsApiKey: "",
  defaultRegion: "",
  defaultFilenameTemplate: "MAP",
  defaultOtherKey: "blue",
  otherPinPresets: [{ key: "blue", label: "Blue", hex: "#4a7fe7" }],
  studyAreaSideMeters: 30,
  iconShapes: [],
  defaultIconShape: "marker-dot",
  defaultIconColor: "blue",
  exportFormats: ["kmz", "kml"],
  defaultExportFormat: "kmz",
  regions: [],
};

const pin = (id: string, name: string, over: Partial<Pin> = {}): Pin => ({
  ...newPin(40.6, -73.9, name, "blue"),
  id,
  ...over,
});

/** Two lone TMC pins and a route standing one ATR pin. */
function fixture() {
  const first = pin("pin-a", "Main St & Broad St", { seq: 1 });
  const second = pin("pin-b", "Elm St & Oak Ave", { seq: 2 });
  const counter = pin("pin-c", "Route 001", { type: "ATR", seq: 1 });
  const at = (lat: number) => ({ lat, lon: -73.9 });
  const route: MapRoute = {
    ...newRoute(
      "Route 001",
      { at: at(40.6), label: "First St", address: "First St" },
      { at: at(40.7), label: "Last St", address: "Last St" },
      [at(40.6), at(40.7)],
      counter.id,
    ),
    stops: [{ pinId: counter.id, moved: false }],
  };
  return { pins: [first, second, counter], routes: [route], first, second, counter };
}

type PanelProps = Parameters<typeof PinPanel>[0];

/**
 * The panel with the two pieces of state this is about held the way App holds
 * them: which pin is active, and which are ticked. Everything else is a spy.
 */
function renderPanel(over: Partial<PanelProps> = {}) {
  const map = fixture();
  const spies = {
    onPinActivate: vi.fn(),
    onPinFocus: vi.fn(),
    onToggleSelect: vi.fn(),
    onDeletePin: vi.fn(),
  };
  function Harness() {
    const [active, setActive] = useState<string | null>(null);
    const [ticked, setTicked] = useState<Set<string>>(new Set());
    const props: PanelProps = {
      open: true,
      pins: map.pins,
      cameras: [],
      icons: [],
      iconShapes: [],
      routes: map.routes,
      config,
      highlightId: null,
      draggingId: null,
      selectedIds: ticked,
      activePinId: active,
      measuringIds: new Set(),
      onClearMeasure: vi.fn(),
      onToggleSelect: (id) => {
        spies.onToggleSelect(id);
        setTicked((was) => {
          const next = new Set(was);
          if (!next.delete(id)) next.add(id);
          return next;
        });
      },
      onToggleSelectAll: vi.fn(),
      onBulkApply: vi.fn(),
      onDeleteSelected: vi.fn(),
      onClose: vi.fn(),
      onClearAll: vi.fn(),
      onPatchPin: vi.fn(),
      onTypeChange: vi.fn(),
      onDeletePin: spies.onDeletePin,
      onDeleteRoute: vi.fn(),
      onAddRoutePin: vi.fn(),
      onRouteDotFocus: vi.fn(),
      onRenameCamera: vi.fn(),
      onDeleteCamera: vi.fn(),
      onCameraFocus: vi.fn(),
      onRenameIcon: vi.fn(),
      onDeleteIcon: vi.fn(),
      onIconFocus: vi.fn(),
      onMoveEntry: vi.fn(),
      onMoveRoutePin: vi.fn(),
      onCommitNumbers: vi.fn(),
      onPinHover: vi.fn(),
      onPinFocus: spies.onPinFocus,
      onPinActivate: (id) => {
        spies.onPinActivate(id);
        setActive(id);
      },
      onHighlightDone: vi.fn(),
      ...over,
    };
    return <PinPanel {...props} />;
  }
  const { container } = render(<Harness />);
  return { ...map, ...spies, container };
}

beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => {};
});

/** A lone pin's card, by pin id. */
const card = (id: string) => document.querySelector<HTMLElement>(`[data-pin-id="${id}"]`)!;
/** A route's row for one of its pins, by pin id. */
const row = (id: string) => document.querySelector<HTMLElement>(`[data-stop-id="${id}"]`)!;
/** Every card or row lit as the active pin. */
const lit = () =>
  Array.from(document.querySelectorAll<HTMLElement>(".is-active"), (el) =>
    el.dataset.pinId ?? el.dataset.stopId,
  );

describe("what in a card makes its pin active", () => {
  it("is anything but a control marked as the card's own", () => {
    document.body.innerHTML = `
      <div id="card">
        <span id="name">TMC-001</span>
        <input id="field" />
        <label data-card-control><input id="tick" type="checkbox" /></label>
        <button id="delete" data-card-control><svg id="glyph"></svg></button>
      </div>`;
    const el = (id: string) => document.getElementById(id);
    expect(activatesPin(el("card"))).toBe(true);
    expect(activatesPin(el("name"))).toBe(true);
    expect(activatesPin(el("field"))).toBe(true);
    expect(activatesPin(el("tick"))).toBe(false);
    expect(activatesPin(el("delete"))).toBe(false);
    // The icon inside the button is what a click actually lands on.
    expect(activatesPin(el("glyph"))).toBe(false);
    document.body.innerHTML = "";
  });
});

describe("a lone pin's card", () => {
  it("lights up when clicked, and asks the map to fly there", () => {
    const { first, onPinActivate, onPinFocus } = renderPanel();
    expect(lit()).toEqual([]);

    fireEvent.click(within(card(first.id)).getByText("TMC-001"));

    expect(onPinActivate).toHaveBeenCalledWith(first.id);
    expect(onPinFocus).toHaveBeenCalledWith(first.id);
    expect(card(first.id)).toHaveClass("is-active");
    expect(card(first.id)).toHaveAttribute("aria-current", "true");
    expect(lit()).toEqual([first.id]);
  });

  it("lights up when one of its fields is clicked, without the map flying under the typing", async () => {
    const { first, onPinActivate, onPinFocus } = renderPanel();
    await userEvent.click(within(card(first.id)).getByRole("button", { name: /^Show details/ }));
    onPinActivate.mockClear();

    await userEvent.click(within(card(first.id)).getByLabelText("Location Notes"));

    expect(onPinActivate).toHaveBeenCalledWith(first.id);
    expect(onPinFocus).not.toHaveBeenCalled();
    expect(lit()).toEqual([first.id]);
  });

  it("lights up when a field is reached from the keyboard", async () => {
    const { first, second } = renderPanel();
    await userEvent.click(within(card(second.id)).getByRole("button", { name: /^Show details/ }));
    fireEvent.click(within(card(first.id)).getByText("TMC-001"));
    expect(lit()).toEqual([first.id]);

    act(() => within(card(second.id)).getByLabelText("Location Notes").focus());

    expect(lit()).toEqual([second.id]);
  });

  it("hands the light straight to the next card clicked", () => {
    const { first, second } = renderPanel();
    fireEvent.click(within(card(first.id)).getByText("TMC-001"));
    fireEvent.click(within(card(second.id)).getByText("TMC-002"));

    expect(lit()).toEqual([second.id]);
    expect(card(first.id)).not.toHaveClass("is-active");
    expect(card(first.id)).not.toHaveAttribute("aria-current");
  });

  it("is not made active by its tick box, which ticks it and nothing more", () => {
    const { first, onPinActivate, onToggleSelect } = renderPanel();
    const tick = within(card(first.id)).getByRole("checkbox", { name: "Select TMC-001" });

    fireEvent.click(tick);

    expect(onToggleSelect).toHaveBeenCalledWith(first.id);
    expect(tick).toBeChecked();
    expect(onPinActivate).not.toHaveBeenCalled();
    expect(lit()).toEqual([]);

    // Nor by reaching the box from the keyboard.
    act(() => tick.focus());
    expect(onPinActivate).not.toHaveBeenCalled();
  });

  it("never ticks or unticks anything by being made active", () => {
    const { first, second } = renderPanel();
    fireEvent.click(within(card(second.id)).getByRole("checkbox", { name: "Select TMC-002" }));

    fireEvent.click(within(card(first.id)).getByText("TMC-001"));
    fireEvent.click(within(card(second.id)).getByText("TMC-002"));

    expect(within(card(first.id)).getByRole("checkbox")).not.toBeChecked();
    expect(within(card(second.id)).getByRole("checkbox")).toBeChecked();
    // Ticked and active at once, and wearing both.
    expect(card(second.id)).toHaveClass("is-selected");
    expect(card(second.id)).toHaveClass("is-active");
    expect(card(first.id)).not.toHaveClass("is-selected");
  });

  it("is not made active by its delete button, which only deletes", () => {
    const { first, onPinActivate, onDeletePin } = renderPanel();

    fireEvent.click(within(card(first.id)).getByRole("button", { name: "Remove pin TMC-001" }));

    expect(onDeletePin).toHaveBeenCalledWith(first.id);
    expect(onPinActivate).not.toHaveBeenCalled();
  });

  it("leaves the light where it was when its tick box or delete button is used", () => {
    const { first, second } = renderPanel();
    fireEvent.click(within(card(first.id)).getByText("TMC-001"));

    fireEvent.click(within(card(second.id)).getByRole("checkbox", { name: "Select TMC-002" }));
    fireEvent.click(within(card(second.id)).getByRole("button", { name: "Remove pin TMC-002" }));

    expect(lit()).toEqual([first.id]);
  });
});

describe("a route's row for one of its pins", () => {
  it("lights up when clicked, like a lone pin's card", () => {
    const { counter, onPinActivate, onPinFocus } = renderPanel();

    fireEvent.click(within(row(counter.id)).getByText("ATR-001"));

    expect(onPinActivate).toHaveBeenCalledWith(counter.id);
    expect(onPinFocus).toHaveBeenCalledWith(counter.id);
    expect(row(counter.id)).toHaveClass("is-active");
    expect(row(counter.id)).toHaveAttribute("aria-current", "true");
    expect(lit()).toEqual([counter.id]);
  });

  it("takes the light from a lone pin's card, and gives it back", () => {
    const { first, counter } = renderPanel();
    fireEvent.click(within(card(first.id)).getByText("TMC-001"));
    fireEvent.click(within(row(counter.id)).getByText("ATR-001"));
    expect(lit()).toEqual([counter.id]);

    fireEvent.click(within(card(first.id)).getByText("TMC-001"));
    expect(lit()).toEqual([first.id]);
  });

  it("is not made active by its tick box or its delete button", () => {
    const { counter, onPinActivate, onToggleSelect, onDeletePin } = renderPanel();

    fireEvent.click(within(row(counter.id)).getByRole("checkbox", { name: "Select ATR-001" }));
    fireEvent.click(within(row(counter.id)).getByRole("button", { name: "Remove pin ATR-001" }));

    expect(onToggleSelect).toHaveBeenCalledWith(counter.id);
    expect(onDeletePin).toHaveBeenCalledWith(counter.id);
    expect(onPinActivate).not.toHaveBeenCalled();
    expect(lit()).toEqual([]);
  });

  it("does not light the route's card around it", () => {
    const { counter, routes } = renderPanel();
    fireEvent.click(within(row(counter.id)).getByText("ATR-001"));
    const routeCard = document.querySelector<HTMLElement>(`[data-route-id="${routes[0].id}"]`)!;
    expect(routeCard).not.toHaveClass("is-active");
  });
});

describe("the panel handed an active pin", () => {
  it("lights that pin's card and no other", () => {
    renderPanel({ activePinId: "pin-b" });
    expect(lit()).toEqual(["pin-b"]);
    expect(screen.getAllByRole("checkbox", { name: /^Select (TMC|ATR)/ })).toHaveLength(3);
    screen
      .getAllByRole("checkbox", { name: /^Select (TMC|ATR)/ })
      .forEach((box) => expect(box).not.toBeChecked());
  });

  it("lights nothing with none", () => {
    renderPanel({ activePinId: null });
    expect(lit()).toEqual([]);
  });
});

// The look itself is styles.css — the ring, wash and pulse in --pin-accent,
// and `.pin-panel-list.has-active-pin` fading every card but the active one —
// so what can be asked here is that the cards carry what those rules read.
describe("the active card's own look", () => {
  it("has its study colour to wear, the one its stripe is drawn in", () => {
    const { first, counter } = renderPanel();
    const accent = (pin: Pin) => pinAccentHex(pin, config.otherPinPresets, config.defaultOtherKey);

    expect(card(first.id).style.getPropertyValue("--pin-accent")).toBe(accent(first));
    expect(row(counter.id).style.getPropertyValue("--pin-accent")).toBe(accent(counter));
    // Two different studies, two different colours.
    expect(accent(first)).not.toBe(accent(counter));
  });

  it("pulses once as it lights, then settles", () => {
    vi.useFakeTimers();
    try {
      const { first, counter } = renderPanel();
      fireEvent.click(within(card(first.id)).getByText("TMC-001"));
      expect(card(first.id)).toHaveClass("is-active", "is-activating");

      act(() => vi.advanceTimersByTime(ACTIVATION_PULSE_MS));
      expect(card(first.id)).toHaveClass("is-active");
      expect(card(first.id)).not.toHaveClass("is-activating");

      // And again for the next one lit, a route's row included.
      fireEvent.click(within(row(counter.id)).getByText("ATR-001"));
      expect(row(counter.id)).toHaveClass("is-active", "is-activating");
      expect(card(first.id)).not.toHaveClass("is-active");
      act(() => vi.advanceTimersByTime(ACTIVATION_PULSE_MS));
      expect(row(counter.id)).not.toHaveClass("is-activating");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not pulse on a card that is not active", () => {
    renderPanel();
    expect(document.querySelectorAll(".is-activating")).toHaveLength(0);
  });
});

describe("the rest of the list while a pin is active", () => {
  const list = () => document.querySelector<HTMLElement>(".pin-panel-list")!;
  const routeCard = () => document.querySelector<HTMLElement>("[data-route-id]")!;

  it("is not faded while no pin is active", () => {
    renderPanel();
    expect(list()).not.toHaveClass("has-active-pin");
  });

  it("fades from the first card clicked, and stays faded as the focus moves", () => {
    const { first, second } = renderPanel();
    fireEvent.click(within(card(first.id)).getByText("TMC-001"));
    expect(list()).toHaveClass("has-active-pin");

    fireEvent.click(within(card(second.id)).getByText("TMC-002"));
    expect(list()).toHaveClass("has-active-pin");
    expect(lit()).toEqual([second.id]);
  });

  it("fades a whole route card when the active pin is a lone pin's", () => {
    renderPanel({ activePinId: "pin-a" });
    expect(routeCard()).not.toHaveClass("holds-active");
  });

  it("keeps the route card holding the active pin at full strength, fading its other rows", () => {
    const { counter } = renderPanel();
    fireEvent.click(within(row(counter.id)).getByText("ATR-001"));
    expect(list()).toHaveClass("has-active-pin");
    expect(routeCard()).toHaveClass("holds-active");
  });

  it("is not faded for a pick whose pin has gone", () => {
    renderPanel({ activePinId: "pin-deleted" });
    expect(list()).not.toHaveClass("has-active-pin");
  });
});
