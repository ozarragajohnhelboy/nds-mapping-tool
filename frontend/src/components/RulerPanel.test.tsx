import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RulerPanel, type GroundState } from "./RulerPanel";
import type { ElevationSample, RulerShape } from "../ruler";
import type { LatLon } from "../types";

/** Two corners of a block in Hartford, and a third to close a shape with. */
const A: LatLon = { lat: 41.7655, lon: -72.67342 };
const B: LatLon = { lat: 41.7655, lon: -72.65342 };
const C: LatLon = { lat: 41.7755, lon: -72.65342 };

interface HarnessProps {
  shape?: RulerShape;
  points?: LatLon[];
  cursor?: LatLon | null;
  ground?: number | null;
  groundState?: GroundState;
  groundError?: string;
  samples?: ElevationSample[];
  onSave?: () => void;
  onClear?: () => void;
  onClose?: () => void;
}

/**
 * The panel wired to state the way App wires it: the tab and the units are
 * held outside, so switching either is testable through the panel rather than
 * asserted on a callback.
 */
function Harness({
  shape = "line",
  points = [],
  cursor = null,
  ground = null,
  groundState = "idle",
  groundError = "",
  samples = [],
  onSave = () => {},
  onClear = () => {},
  onClose = () => {},
}: HarnessProps) {
  const [tab, setTab] = useState<RulerShape>(shape);
  const [lengthUnit, setLengthUnit] = useState("miles");
  const [areaUnit, setAreaUnit] = useState("sqmiles");
  const [profile, setProfile] = useState(false);
  const [nav, setNav] = useState(true);
  return (
    <RulerPanel
      shape={tab}
      onShapeChange={setTab}
      points={points}
      cursor={cursor}
      ground={ground}
      groundState={groundState}
      groundError={groundError}
      profile={
        samples.length > 0 ? { low: 20, high: 90, gain: 70, loss: 0 } : null
      }
      samples={samples}
      showProfile={profile}
      onShowProfileChange={setProfile}
      lengthUnitId={lengthUnit}
      onLengthUnitChange={setLengthUnit}
      areaUnitId={areaUnit}
      onAreaUnitChange={setAreaUnit}
      mouseNavigation={nav}
      onMouseNavigationChange={setNav}
      onSave={onSave}
      onClear={onClear}
      onClose={onClose}
    />
  );
}

/** The reading printed on the named row. */
const readingOf = (label: string): string =>
  within(screen.getByText(`${label}:`).closest(".ruler-row") as HTMLElement)
    .getByText(/[\d.,—]/)
    .textContent ?? "";

describe("tabs", () => {
  it("offers Earth Pro's six tabs", () => {
    render(<Harness />);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Line",
      "Path",
      "Polygon",
      "Circle",
      "3D path",
      "3D polygon",
    ]);
  });

  it("opens on Line, with only that tab selected", () => {
    render(<Harness />);
    expect(screen.getByRole("tab", { name: "Line" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Path" })).toHaveAttribute("aria-selected", "false");
  });

  it("changes what is measured when another tab is picked", async () => {
    const user = userEvent.setup();
    render(<Harness points={[A, B, C]} />);
    expect(screen.getByText("Map Length:")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Polygon" }));
    expect(screen.queryByText("Map Length:")).not.toBeInTheDocument();
    expect(screen.getByText("Perimeter:")).toBeInTheDocument();
    expect(screen.getByText("Area:")).toBeInTheDocument();
  });

  it("says what each tab measures", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(screen.getByText(/distance between two points/i)).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Circle" }));
    expect(screen.getByText(/circumference or area of a circle/i)).toBeInTheDocument();
  });
});

describe("readings", () => {
  it("shows an em-dash rather than a false zero before anything is measured", () => {
    render(<Harness />);
    expect(readingOf("Map Length")).toBe("—");
    expect(readingOf("Heading")).toBe("—");
  });

  it("reads a measured line in miles", () => {
    render(<Harness points={[A, B]} />);
    // 0.02° of longitude at this latitude is a shade over a mile.
    expect(readingOf("Map Length")).toBe("1.03");
    // Not quite 90: a great circle between two points on the same northern
    // parallel sets off a hair north of east, and this is a great circle.
    expect(readingOf("Heading")).toBe("89.99");
  });

  it("follows the cursor while the line is still short of its second end", () => {
    render(<Harness points={[A]} cursor={B} />);
    expect(readingOf("Map Length")).toBe("1.03");
  });

  it("converts every length row when the unit changes", async () => {
    const user = userEvent.setup();
    render(<Harness points={[A, B]} />);
    await user.selectOptions(screen.getByRole("combobox", { name: /Map Length units/i }), "feet");
    expect(readingOf("Map Length")).toBe("5,442.12");
    // The heading is not a length and must not be converted with them.
    expect(readingOf("Heading")).toBe("89.99");
  });

  it("puts one dropdown on the first row of each kind, and words on the rest", () => {
    render(<Harness shape="circle" points={[A, B]} />);
    expect(screen.getByRole("combobox", { name: /Radius units/i })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: /Area units/i })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: /Circumference units/i })).toBeNull();
    const row = screen.getByText("Circumference:").closest(".ruler-row") as HTMLElement;
    expect(within(row).getByText("Miles")).toBeInTheDocument();
  });

  it("keeps the area dropdown separate from the length one", async () => {
    const user = userEvent.setup();
    render(<Harness shape="polygon" points={[A, B, C]} />);
    const before = readingOf("Perimeter");
    await user.selectOptions(screen.getByRole("combobox", { name: /Area units/i }), "acres");
    expect(readingOf("Perimeter")).toBe(before);
  });

  it("leaves Ground Length empty when no elevation came back, and says what to do", () => {
    render(<Harness points={[A, B]} groundState="unavailable" />);
    expect(readingOf("Map Length")).toBe("1.03");
    expect(readingOf("Ground Length")).toBe("—");
    expect(screen.getByText(/Switch the/i)).toBeInTheDocument();
    expect(screen.getByText("Elevation API")).toBeInTheDocument();
  });

  it("repeats what the service said, so the causes it cannot advise on are visible", () => {
    render(
      <Harness points={[A, B]} groundState="unavailable" groundError="OVER_QUERY_LIMIT" />,
    );
    expect(screen.getByText("OVER_QUERY_LIMIT")).toBeInTheDocument();
  });

  it("says nothing about a status when the service gave none", () => {
    render(<Harness points={[A, B]} groundState="unavailable" />);
    expect(document.querySelector(".ruler-note-said")).toBeNull();
  });

  it("prints the ground reading once it arrives, and drops the note", () => {
    render(<Harness points={[A, B]} ground={1700} groundState="ready" />);
    expect(readingOf("Ground Length")).toBe("1.06");
    expect(screen.queryByText(/Elevation API/i)).toBeNull();
  });
});

describe("the elevation profile", () => {
  const samples: ElevationSample[] = [
    { point: A, metres: 20 },
    { point: B, metres: 90 },
  ];

  it("is offered on the Path tab and off until it is asked for", async () => {
    const user = userEvent.setup();
    render(<Harness shape="path" points={[A, B]} samples={samples} />);
    const box = screen.getByRole("checkbox", { name: /Show Elevation Profile/i });
    expect(box).not.toBeChecked();
    expect(document.querySelector(".ruler-profile")).toBeNull();

    await user.click(box);
    expect(document.querySelector(".ruler-profile")).not.toBeNull();
  });

  it("is not offered on tabs with no line to draw one along", () => {
    render(<Harness shape="polygon" />);
    expect(screen.queryByRole("checkbox", { name: /Show Elevation Profile/i })).toBeNull();
  });

  it("comes with the terrain tabs unasked — it is what makes them different", () => {
    render(<Harness shape="path3d" points={[A, B]} samples={samples} groundState="ready" />);
    expect(screen.queryByRole("checkbox", { name: /Show Elevation Profile/i })).toBeNull();
    expect(document.querySelector(".ruler-profile")).not.toBeNull();
  });
});

describe("the footer", () => {
  it("keeps Mouse Navigation on by default and toggles it", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const box = screen.getByRole("checkbox", { name: /Mouse Navigation/i });
    expect(box).toBeChecked();
    await user.click(box);
    expect(box).not.toBeChecked();
  });

  it("greys out Save and Clear until something has been measured", () => {
    render(<Harness />);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Clear" })).toBeDisabled();
  });

  it("offers Clear from the first point, but Save only from a whole shape", () => {
    render(<Harness shape="polygon" points={[A, B]} />);
    expect(screen.getByRole("button", { name: "Clear" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("keeps what was measured when Save is pressed", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<Harness shape="polygon" points={[A, B, C]} onSave={onSave} />);
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("throws it away on Clear, and puts the ruler away on the close button", async () => {
    const user = userEvent.setup();
    const onClear = vi.fn();
    const onClose = vi.fn();
    render(<Harness points={[A, B]} onClear={onClear} onClose={onClose} />);
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(onClear).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: /Close the ruler/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
