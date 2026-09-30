import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinPanel } from "./PinPanel";
import { newPin, newRoute } from "../types";
import type { AppConfig, LatLon, MapRoute, Pin } from "../types";

const config: AppConfig = {
  version: "test",
  googleMapsApiKey: "",
  defaultRegion: "FL_SE",
  defaultFilenameTemplate: "MAP",
  defaultOtherKey: "purple",
  otherPinPresets: [{ key: "purple", label: "Purple", hex: "#8E44AD" }],
  studyAreaSideMeters: 30,
  iconShapes: [],
  defaultIconShape: "marker-dot",
  defaultIconColor: "red",
  exportFormats: ["kmz", "kml"],
  defaultExportFormat: "kmz",
  regions: [],
};

const at =(lat: number): LatLon => ({ lat, lon: -81.9 });

let counter = 0;
const nextId = () => `pin-${counter++}`;

/** An ATR pin as a route places one: called after the route that placed it. */
function routePin(routeName: string): Pin {
  return { ...newPin(28.06, -81.96, routeName, "purple"), id: nextId(), type: "ATR" };
}

/** A route carrying the given pins, in the order they stand along its line. */
function routeWith(name: string, pins: Pin[]): MapRoute {
  const route = newRoute(
    name,
    { at: at(28.0), label: "First St", address: "First St" },
    { at: at(28.1), label: "Last St", address: "Last St" },
    [at(28.0), at(28.1)],
    pins[0]?.id ?? "",
  );
  return { ...route, stops: pins.map((pin) => ({ pinId: pin.id, moved: false })) };
}

/** Two counters on one route, and a pin standing on no route at all. */
function fixture() {
  const first = routePin("Route 001");
  const second = routePin("Route 001");
  const loose: Pin = { ...newPin(28.2, -81.9, "Dropped pin", "purple"), id: nextId(), type: "ATR" };
  return { first, second, loose, route: routeWith("Route 001", [first, second]) };
}

type PanelProps = Parameters<typeof PinPanel>[0];
type Fixture = ReturnType<typeof fixture>;

function panel(overrides: (map: Fixture) => Partial<PanelProps> = () => ({})) {
  const map = fixture();
  const props: PanelProps = {
    open: true,
    pins: [map.first, map.second, map.loose],
    cameras: [],
    icons: [],
    iconShapes: [],
    routes: [map.route],
    config,
    highlightId: null,
    draggingId: null,
    selectedIds: new Set<string>(),
    activePinId: null,
    measuringIds: new Set<string>(),
    onClearMeasure: vi.fn(),
    onToggleSelect: vi.fn(),
    onToggleSelectAll: vi.fn(),
    onBulkApply: vi.fn(),
    onDeleteSelected: vi.fn(),
    onClose: vi.fn(),
    onClearAll: vi.fn(),
    onPatchPin: vi.fn(),
    onTypeChange: vi.fn(),
    onDeletePin: vi.fn(),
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
    onPinFocus: vi.fn(),
    onPinActivate: vi.fn(),
    onHighlightDone: vi.fn(),
    ...overrides(map),
  };
  const { container } = render(<PinPanel {...props} />);
  return { ...map, props, container };
}

const openDetails = (name: string) =>
  userEvent.click(screen.getByRole("button", { name: `Show details for ${name}` }));

/**
 * A pin a route placed is read and edited inside that route's card — it has no
 * card of its own anywhere in the list. The route card is what says where that
 * counter stands on the line, so it is where the counter is named.
 */
describe("PinPanel — a route's pins live in the route's card", () => {
  it("gives a route's pin no card of its own", () => {
    const { container, first, second, loose } = panel();
    expect(container.querySelector(`[data-pin-id="${first.id}"]`)).toBeNull();
    expect(container.querySelector(`[data-pin-id="${second.id}"]`)).toBeNull();
    // The pin standing on no route still has one.
    expect(container.querySelector(`[data-pin-id="${loose.id}"]`)).not.toBeNull();
  });

  it("lists both counters in the route card, in order along the line", () => {
    const { container } = panel();
    const card = container.querySelector<HTMLElement>(".route-card")!;
    const names = within(card)
      .getAllByTitle(/^Current export name/)
      .map((el) => el.textContent);
    expect(names).toEqual(["ATR-001", "ATR-002"]);
  });

  it("renames a counter without leaving the route card", async () => {
    const { props, first } = panel();
    await openDetails("ATR-001");

    const field = screen.getByLabelText("Name for Route 001");
    expect(field).toHaveValue("ATR-001");
    await userEvent.type(field, "!");
    expect(props.onPatchPin).toHaveBeenLastCalledWith(first.id, { nameOverride: "ATR-001!" });

    // Settling the field is what adopts a typed number as the pin's position.
    await userEvent.tab();
    expect(props.onCommitNumbers).toHaveBeenCalledWith(first.id);
  });

  it("opens each counter's details on its own", async () => {
    panel();
    await openDetails("ATR-001");
    expect(screen.getAllByLabelText(/^Name for/)).toHaveLength(1);

    await openDetails("ATR-002");
    expect(screen.getAllByLabelText(/^Name for/)).toHaveLength(2);
  });

  it("keeps the study settings the pin card offered", async () => {
    const { props, first } = panel();
    await openDetails("ATR-001");
    const details = within(document.getElementById(`route-stop-details-${first.id}`)!);

    // One click: the box is controlled by the pin, and these props never come
    // back around with the patch applied. A study option repaints the pin in
    // the same patch (DEV-357) — Class alone is purple.
    await userEvent.click(details.getByRole("checkbox", { name: "Class" }));
    expect(props.onPatchPin).toHaveBeenLastCalledWith(first.id, {
      atrClass: true,
      atrColorKey: "purple",
    });

    await userEvent.click(details.getByRole("checkbox", { name: "More than 2 lanes" }));
    expect(props.onPatchPin).toHaveBeenLastCalledWith(first.id, { atrLarge: true });

    // Retyping is offered too, down with the settings rather than in the row.
    await userEvent.selectOptions(details.getByLabelText("Pin study type"), "TMC");
    expect(props.onTypeChange).toHaveBeenCalledWith(first.id, "TMC");
  });

  it("ticks, focuses and deletes a counter from its row", async () => {
    const { props, first } = panel();
    await userEvent.click(screen.getByRole("checkbox", { name: "Select ATR-001" }));
    expect(props.onToggleSelect).toHaveBeenCalledWith(first.id);

    await userEvent.click(screen.getByRole("button", { name: "Focus ATR-001 on the map" }));
    expect(props.onPinFocus).toHaveBeenCalledWith(first.id);

    await userEvent.click(screen.getByRole("button", { name: "Remove pin ATR-001" }));
    expect(props.onDeletePin).toHaveBeenCalledWith(first.id);
  });

  it("counts a route's pins in Select all, so a bulk change reaches them", () => {
    panel((map) => ({
      selectedIds: new Set([map.first.id, map.second.id, map.loose.id]),
    }));
    expect(screen.getByText("3 selected")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Select all" })).toBeChecked();
  });

  /* Reordering rows is a gesture of its own, on a grip of its own: pressing
   * anywhere else on a row picks up the whole route card instead. */
  it("offers each row a grip, and only where there is another row to trade with", () => {
    panel();
    expect(
      screen.getByRole("button", { name: "Reorder ATR-001 within Route 001" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Reorder ATR-002 within Route 001" }),
    ).toBeInTheDocument();
  });

  it("offers no grip on a route standing a single counter", () => {
    panel((map) => ({
      pins: [map.first, map.loose],
      routes: [{ ...map.route, stops: [{ pinId: map.first.id, moved: false }] }],
    }));
    expect(screen.queryByRole("button", { name: /^Reorder / })).not.toBeInTheDocument();
  });

  it("still offers another counter on the route", async () => {
    const { props, route } = panel();
    await userEvent.click(screen.getByRole("button", { name: /Add ATR pin/i }));
    expect(props.onAddRoutePin).toHaveBeenCalledWith(route.id);
  });
});
