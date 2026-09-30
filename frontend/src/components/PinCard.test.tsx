import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinCard } from "./PinCard";
import { buildAppNames, buildNames } from "../naming";
import { newPin } from "../types";
import type { OtherPreset, Pin, PricingDistance } from "../types";

const presets: OtherPreset[] = [
  { key: "red", label: "Red", hex: "#E74C3C" },
  { key: "wht", label: "White", hex: "#F2F2F2" },
];

/** A pin as an upload from a client's own KMZ leaves it. */
const uploaded = (overrides: Partial<Pin> = {}): Pin => ({
  ...newPin(28.06, -81.96, "W 9th St", "purple"),
  type: "SOURCE",
  sourceName: "W 9th St",
  sourceColorKey: "red",
  sourceFolder: ["North Points"],
  ...overrides,
});

/** Tooltips on the name-swap button — the stable handle on it in either state. */
const SWAP_TO_APP = "Use the app's automatic name instead of the uploaded one";
const SWAP_TO_CLIENT = "Put back the name this pin was uploaded with";

type CardProps = Parameters<typeof PinCard>[0];

const card = (pin: Pin, overrides: Partial<CardProps> = {}): CardProps => ({
  pin,
  name: buildNames([pin])[0],
  appName: buildAppNames([pin])[0],
  presets,
  defaultOtherKey: "purple",
  highlighted: false,
  dragging: false,
  reordering: false,
  selected: false,
  onToggleSelect: vi.fn(),
  active: false,
  onActivate: vi.fn(),
  measuring: false,
  onClearMeasure: vi.fn(),
  dragStyle: {},
  onPatch: vi.fn(),
  onTypeChange: vi.fn(),
  onDelete: vi.fn(),
  onCommitName: vi.fn(),
  onDragPointerDown: vi.fn(),
  onHover: vi.fn(),
  onFocusMap: vi.fn(),
  ...overrides,
});

function show(pin: Pin, overrides: Partial<CardProps> = {}) {
  const { rerender, ...rest } = render(<PinCard {...card(pin, overrides)} />);
  return {
    ...rest,
    /** Re-render as the app would once the patch has been applied to the pin. */
    update: (next: Pin) => rerender(<PinCard {...card(next, overrides)} />),
  };
}

async function openDetails() {
  await userEvent.click(screen.getByRole("button", { name: /show details/i }));
}

describe("PinCard — a pin uploaded from a client's file", () => {
  it("starts compact and opens the client’s own name from details", async () => {
    show(uploaded());
    expect(screen.queryByLabelText("Name for W 9th St")).not.toBeInTheDocument();

    await openDetails();
    expect(screen.getByLabelText("Name for W 9th St")).toHaveValue("W 9th St");
  });

  it("shows the folder it will be exported into and the client's note", async () => {
    show(uploaded({ description: "Speed humps" }));
    await openDetails();

    expect(screen.getByText("📁 North Points")).toBeInTheDocument();
    expect(screen.getByText("Speed humps")).toBeInTheDocument();
  });

  it("offers no study settings until it has a study type", async () => {
    show(uploaded());
    await openDetails();

    expect(screen.queryByLabelText("Duration")).not.toBeInTheDocument();
    expect(screen.queryByText("Study options")).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "More than 2 lanes" })).not.toBeInTheDocument();
    expect(screen.queryByText("Pin color")).not.toBeInTheDocument();
  });

  it("is classified from the Study dropdown in its details", async () => {
    const onTypeChange = vi.fn();
    show(uploaded(), { onTypeChange });
    await openDetails();
    await userEvent.selectOptions(screen.getByLabelText("Pin study type"), "TMC");
    expect(onTypeChange).toHaveBeenCalledWith("TMC");
  });

  it("reads as unassigned until classified, then offers only the four study types", async () => {
    const { update } = show(uploaded());
    await openDetails();
    const select = screen.getByLabelText("Pin study type") as HTMLSelectElement;
    expect(select).toHaveValue("SOURCE");

    update(uploaded({ type: "TMC" }));
    expect(Array.from(select.options, (option) => option.value)).toEqual([
      "TMC",
      "ATR",
      "DWY",
      "OTHER",
    ]);
  });

  it("keeps showing the uploaded folder once classified, since that is where it exports", async () => {
    show(uploaded({ type: "TMC" }));
    await openDetails();

    expect(screen.getByText("📁 North Points")).toBeInTheDocument();
  });

  it("keeps the client's name after being classified", async () => {
    show(uploaded({ type: "TMC" }));
    await openDetails();

    expect(screen.getByLabelText("Name for W 9th St")).toHaveValue("W 9th St");
  });

  it("offers no app name while it is still unassigned", () => {
    show(uploaded());
    expect(screen.queryByTitle(SWAP_TO_APP)).not.toBeInTheDocument();
  });

  it("swaps to the app's automatic name on request, and back again", async () => {
    const onPatch = vi.fn();
    const { update } = show(uploaded({ type: "TMC" }), { onPatch });
    await openDetails();

    const toAppName = screen.getByTitle(SWAP_TO_APP);
    expect(toAppName).toHaveTextContent("TMC-001");
    await userEvent.click(toAppName);
    expect(onPatch).toHaveBeenCalledWith({ nameOverride: "TMC-001" });

    // With the swap applied, the button offers the client's name back.
    update(uploaded({ type: "TMC", nameOverride: "TMC-001" }));
    expect(screen.getByLabelText("Name for W 9th St")).toHaveValue("TMC-001");
    const toClientName = screen.getByTitle(SWAP_TO_CLIENT);
    expect(toClientName).toHaveTextContent("W 9th St");
    await userEvent.click(toClientName);
    expect(onPatch).toHaveBeenLastCalledWith({ nameOverride: "" });
  });

  it("lets the name be emptied and retyped", async () => {
    const onPatch = vi.fn();
    show(uploaded({ type: "TMC" }), { onPatch });
    await openDetails();

    const field = screen.getByLabelText("Name for W 9th St");

    // The box used to refill itself from the pin's name the moment it went
    // empty, which made the last character impossible to delete.
    await userEvent.clear(field);
    expect(field).toHaveValue("");
    expect(onPatch).toHaveBeenLastCalledWith({ nameOverride: "" });

    await userEvent.type(field, "Main St");
    expect(field).toHaveValue("Main St");
    expect(onPatch).toHaveBeenLastCalledWith({ nameOverride: "Main St" });
  });

  it("goes back to the automatic name when left empty", async () => {
    const onCommitName = vi.fn();
    show(uploaded({ type: "TMC" }), { onCommitName });
    await openDetails();

    const field = screen.getByLabelText("Name for W 9th St");

    await userEvent.clear(field);
    await userEvent.tab();
    expect(field).toHaveValue("W 9th St");
    expect(onCommitName).toHaveBeenCalled();
  });

  it("offers no swap on a pin the app created itself", async () => {
    show({ ...newPin(1, 2, "Dropped pin", "purple"), type: "TMC" });
    await openDetails();

    expect(screen.queryByTitle(SWAP_TO_APP)).not.toBeInTheDocument();
    expect(screen.queryByTitle(SWAP_TO_CLIENT)).not.toBeInTheDocument();
  });
});

describe("the pricing-map mileage", () => {
  /** A study pin measured to a hub, from where it stood at the time. */
  const measured = (over: Partial<PricingDistance> = {}): Pin => ({
    ...newPin(41.784543, -73.91366, "Creek Rd & CR 40", "purple"),
    type: "ATR",
    pricingDistance: {
      refName: "41-Northeast - Hartford, CT",
      refAt: { lat: 41.7655, lon: -72.67342 },
      miles: 78.4,
      by: "road",
      run: "pin-to-ref",
      pinAt: { lat: 41.784543, lon: -73.91366 },
      ...over,
    },
  });

  it("shows nothing at all until a reading has been taken", () => {
    render(<PinCard {...card({ ...newPin(1, 2, "Dropped pin", "purple"), type: "ATR" })} />);
    expect(screen.queryByText(/mi\b/)).not.toBeInTheDocument();
  });

  it("reads the mileage and the point it was taken to, without opening the card", () => {
    render(<PinCard {...card(measured())} />);
    expect(screen.getByText("78.4 mi by road")).toBeInTheDocument();
    expect(screen.getByText("to 41-Northeast - Hartford, CT")).toBeInTheDocument();
  });

  it("says 'from' when the drive was asked for out of the hub", () => {
    // The strip is the only place a reading is read once another pin is picked,
    // so it has to say which journey the number is for — "to Hartford" and
    // "from Hartford" are not the same drive.
    render(<PinCard {...card(measured({ run: "ref-to-pin" }))} />);
    expect(screen.getByText("from 41-Northeast - Hartford, CT")).toBeInTheDocument();
    expect(screen.queryByText("to 41-Northeast - Hartford, CT")).not.toBeInTheDocument();
  });

  it("says when the number is the straight line rather than the drive", () => {
    render(<PinCard {...card(measured({ by: "line" }))} />);
    expect(screen.getByText("78.4 mi straight line")).toBeInTheDocument();
  });

  it("marks a reading taken before the pin was dragged", () => {
    // The reading was taken ~330 m north of where the pin now stands.
    render(<PinCard {...card(measured({ pinAt: { lat: 41.7875, lon: -73.91366 } }))} />);
    expect(screen.getByText(/pin moved/)).toBeInTheDocument();
  });

  it("does not cry stale over a nudge too small to change the number", () => {
    render(<PinCard {...card(measured({ pinAt: { lat: 41.78474, lon: -73.91366 } }))} />);
    expect(screen.queryByText(/pin moved/)).not.toBeInTheDocument();
  });

  it("says it is measuring while the router is being asked", () => {
    render(<PinCard {...card(measured(), { measuring: true })} />);
    expect(screen.getByText("Measuring to the pricing map…")).toBeInTheDocument();
    // The old number is not left standing beside the new one being fetched.
    expect(screen.queryByText("78.4 mi by road")).not.toBeInTheDocument();
  });

  it("can be cleared off the card", async () => {
    const onClearMeasure = vi.fn();
    render(<PinCard {...card(measured(), { onClearMeasure })} />);

    await userEvent.click(screen.getByTitle("Clear this pricing-map distance"));
    expect(onClearMeasure).toHaveBeenCalled();
  });
});
