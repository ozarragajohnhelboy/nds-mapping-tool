/**
 * The bulk actions over the Location details list — DEV-376.
 *
 * "Set selected pins to one study" moved out of Configure & Export to sit
 * directly above the list, beside the checkboxes that choose its pins, and
 * "Delete selected pins" joined it. Both act on the ticked pins alone, both
 * are greyed out with nothing ticked, and the number ticked is shown beside
 * them. These are the panel's side of it; tests/bulkPinActionsApp.test.tsx is
 * the same story through the real App — what the actions then do to the map,
 * the list and the undo history.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BulkPinActions } from "../src/components/BulkPinActions";
import { PinPanel } from "../src/components/PinPanel";
import { newPin, newRoute } from "../src/types";
import type { AppConfig, MapRoute, Pin } from "../src/types";

const config: AppConfig = {
  version: "test",
  googleMapsApiKey: "",
  defaultRegion: "",
  defaultFilenameTemplate: "MAP",
  defaultOtherKey: "blue",
  otherPinPresets: [
    { key: "blue", label: "Blue", hex: "#4a7fe7" },
    { key: "pink", label: "Pink", hex: "#e74ab3" },
  ],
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
  const first = pin("pin-a", "Main St & Broad St");
  const second = pin("pin-b", "Elm St & Oak Ave");
  const counter = pin("pin-c", "Route 001", { type: "ATR" });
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

function renderPanel(selected: string[], over: Partial<PanelProps> = {}) {
  const map = fixture();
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
    selectedIds: new Set(selected),
    activePinId: null,
    measuringIds: new Set(),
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
    ...over,
  };
  const { container } = render(<PinPanel {...props} />);
  return { ...map, props, container };
}

beforeAll(() => {
  // A highlighted card is scrolled into view, which jsdom does not do.
  Element.prototype.scrollIntoView ??= () => {};
});

const bulkGroup = () => screen.getByRole("group", { name: "Bulk actions for selected pins" });
const studySelect = () => screen.getByLabelText("Set selected pins to one study");
const applyButton = () => within(bulkGroup()).getByRole("button", { name: "Apply" });
const deleteButton = () => screen.getByRole("button", { name: "Delete selected pins" });

describe("where the bulk actions are", () => {
  it("sit directly above the Location details list, under Select all", () => {
    const { container } = renderPanel([]);
    const bulk = bulkGroup();
    expect(bulk.previousElementSibling).toBe(container.querySelector(".pin-panel-selectbar"));
    expect(bulk.nextElementSibling).toBe(container.querySelector(".pin-panel-list"));
  });

  it("hold the study control and Delete selected pins together", () => {
    renderPanel([]);
    const bulk = within(bulkGroup());
    expect(bulk.getByLabelText("Set selected pins to one study")).toBeInTheDocument();
    expect(bulk.getByRole("button", { name: "Apply" })).toBeInTheDocument();
    expect(bulk.getByRole("button", { name: "Delete selected pins" })).toBeInTheDocument();
  });

  it("are not offered while the list has no pins", () => {
    renderPanel([], { pins: [], routes: [] });
    expect(screen.queryByRole("group", { name: "Bulk actions for selected pins" })).toBeNull();
    expect(screen.queryByLabelText("Set selected pins to one study")).toBeNull();
  });
});

describe("with nothing ticked", () => {
  it("grey out the study control and Delete selected pins", () => {
    renderPanel([]);
    expect(studySelect()).toBeDisabled();
    expect(applyButton()).toBeDisabled();
    expect(deleteButton()).toBeDisabled();
  });

  it("say so beside them", () => {
    renderPanel([]);
    expect(within(bulkGroup()).getByText("0 selected")).toBeInTheDocument();
  });

  it("are greyed out even with a pin highlighted on the map — only a tick selects", () => {
    renderPanel([], { highlightId: "pin-a" });
    expect(deleteButton()).toBeDisabled();
    expect(studySelect()).toBeDisabled();
  });
});

describe("with pins ticked", () => {
  it("show how many beside the actions — a route's ticked pins included", () => {
    renderPanel(["pin-a", "pin-c"]);
    expect(within(bulkGroup()).getByText("2 selected")).toBeInTheDocument();
  });

  it("offer Delete selected pins, and hand the delete to the App without deciding what goes", async () => {
    const { props } = renderPanel(["pin-b"]);
    expect(deleteButton()).toBeEnabled();
    await userEvent.click(deleteButton());
    expect(props.onDeleteSelected).toHaveBeenCalledTimes(1);
    // Nothing else is asked for on the way: no single pin's delete, no retype.
    expect(props.onDeletePin).not.toHaveBeenCalled();
    expect(props.onBulkApply).not.toHaveBeenCalled();
  });

  it("wait for a study to be chosen before Apply is offered", async () => {
    renderPanel(["pin-a"]);
    expect(studySelect()).toBeEnabled();
    expect(applyButton()).toBeDisabled();
    await userEvent.selectOptions(studySelect(), "DWY");
    expect(applyButton()).toBeEnabled();
  });

  it("apply the chosen study through the same call Configure & Export used, then reset", async () => {
    const { props } = renderPanel(["pin-a", "pin-b"]);
    await userEvent.selectOptions(studySelect(), "ATR");
    await userEvent.click(applyButton());
    expect(props.onBulkApply).toHaveBeenCalledWith("ATR", "blue", "");
    expect(studySelect()).toHaveValue("");
    expect(props.onDeleteSelected).not.toHaveBeenCalled();
  });

  it("carry OTHER's color and label, trimmed", async () => {
    const { props } = renderPanel(["pin-a"]);
    await userEvent.selectOptions(studySelect(), "OTHER");
    await userEvent.click(
      within(screen.getByRole("radiogroup", { name: "Bulk pin color" })).getByRole("radio", {
        name: "Pink",
      }),
    );
    await userEvent.type(screen.getByLabelText("Bulk pin label"), "  Gate  ");
    await userEvent.click(applyButton());
    expect(props.onBulkApply).toHaveBeenCalledWith("OTHER", "pink", "Gate");
  });

  it("still offer every study, and unassigned as the way back", () => {
    renderPanel(["pin-a"]);
    expect(
      within(studySelect())
        .getAllByRole("option")
        .map((option) => (option as HTMLOptionElement).value),
    ).toEqual(["", "TMC", "ATR", "DWY", "OTHER", "SOURCE"]);
  });
});

describe("the component on its own", () => {
  it("greys out an OTHER choice already made once the last tick goes", async () => {
    const onBulkApply = vi.fn();
    const { rerender } = render(
      <BulkPinActions
        config={config}
        selectedCount={1}
        onBulkApply={onBulkApply}
        onDeleteSelected={vi.fn()}
      />,
    );
    await userEvent.selectOptions(studySelect(), "OTHER");
    rerender(
      <BulkPinActions
        config={config}
        selectedCount={0}
        onBulkApply={onBulkApply}
        onDeleteSelected={vi.fn()}
      />,
    );
    expect(studySelect()).toBeDisabled();
    expect(screen.getByLabelText("Bulk pin label")).toBeDisabled();
    for (const swatch of screen.getAllByRole("radio")) expect(swatch).toBeDisabled();
    expect(within(bulkGroup()).getByRole("button", { name: "Apply" })).toBeDisabled();
  });
});
