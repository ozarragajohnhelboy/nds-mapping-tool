/**
 * The revised location details card — DEV-367.
 *
 * Collapsed, a card is a summary: checkbox and name, the address beside a
 * location pin, the coordinate, and a column on the right with delete above
 * expand. Expanded, it lists Study, Name, Main St, Secondary St (with a swap
 * and the two joined by "&" beneath), Person, Camera and Location Notes.
 * Person and Camera show a dash while unset and step by one with arrows.
 */
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinCard } from "../src/components/PinCard";
import {
  pinAddress,
  pinStreets,
  stepCount,
  streetDescription,
  swapStreetsPatch,
} from "../src/locationDetails";
import { buildAppNames, buildNames, customIdOf } from "../src/naming";
import { NO_PLACE } from "../src/placeDetails";
import { newPin } from "../src/types";
import type { Pin, PinType, PlaceDetails } from "../src/types";

const place = (over: Partial<PlaceDetails> = {}): PlaceDetails => ({ ...NO_PLACE, ...over });

const pin = (over: Partial<Pin> = {}): Pin => ({
  ...newPin(27.340473, -82.544736, "5th St & Cocoanut Ave, Sarasota, FL 34236, USA", "blue"),
  type: "TMC",
  seq: 4,
  ...over,
});

/** A card holding its pin the way the App does: every patch lands, the name
 *  is rebuilt from the pin, and the card redraws from the result. */
function Card({
  start,
  onPatch = () => {},
  onDelete = () => {},
  onTypeChange = () => {},
}: {
  start: Pin;
  onPatch?: (patch: Partial<Pin>) => void;
  onDelete?: () => void;
  onTypeChange?: (type: PinType) => void;
}) {
  const [current, setCurrent] = useState(start);
  const [selected, setSelected] = useState(false);
  return (
    <PinCard
      pin={current}
      name={buildNames([current])[0]}
      appName={buildAppNames([current])[0]}
      presets={[{ key: "blue", label: "Blue", hex: "#4a7fe7" }]}
      defaultOtherKey="blue"
      highlighted={false}
      dragging={false}
      reordering={false}
      selected={selected}
      onToggleSelect={() => setSelected((was) => !was)}
      active={false}
      onActivate={vi.fn()}
      measuring={false}
      onClearMeasure={vi.fn()}
      dragStyle={{}}
      onPatch={(patch) => {
        onPatch(patch);
        setCurrent((before) => ({ ...before, ...patch }));
      }}
      onTypeChange={(type) => {
        onTypeChange(type);
        setCurrent((before) => ({ ...before, type }));
      }}
      onDelete={onDelete}
      onCommitName={vi.fn()}
      onDragPointerDown={vi.fn()}
      onHover={vi.fn()}
      onFocusMap={vi.fn()}
    />
  );
}

const toggle = () => screen.getByRole("button", { name: /^(Show|Hide) details for/ });
const expand = async () => {
  if (toggle().getAttribute("aria-expanded") === "false") await userEvent.click(toggle());
};
const box = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

describe("the collapsed card", () => {
  it("shows the checkbox and name, then the address, then the coordinate", () => {
    const { container } = render(<Card start={pin()} />);
    const summary = container.querySelector(".pin-card-summary")!;

    const title = summary.querySelector(".pin-card-title-row")!;
    expect(within(title as HTMLElement).getByRole("checkbox", { name: "Select TMC-004" })).toBeInTheDocument();
    expect(title).toHaveTextContent("TMC-004");

    const address = summary.querySelector(".pin-address")!;
    expect(address.querySelector("svg")).not.toBeNull();
    expect(address).toHaveTextContent("5th St & Cocoanut Ave, Sarasota, FL 34236, USA");
    expect(address).not.toHaveTextContent("Source:");

    expect(summary.querySelector(".coord-text")).toHaveTextContent("27.340473, -82.544736");
  });

  it("keeps the whole address in a tooltip, however much the line cuts off", () => {
    const { container } = render(<Card start={pin()} />);
    expect(container.querySelector(".pin-address")).toHaveAttribute(
      "title",
      "5th St & Cocoanut Ave, Sarasota, FL 34236, USA",
    );
  });

  it("keeps every editable field inside the details", () => {
    render(<Card start={pin()} />);
    expect(screen.queryByLabelText("Pin study type")).toBeNull();
    expect(screen.queryByLabelText("Main St")).toBeNull();
    expect(screen.queryByLabelText("Person")).toBeNull();
  });

  it("stacks delete above expand in a column of their own", async () => {
    const onDelete = vi.fn();
    const { container } = render(<Card start={pin()} onDelete={onDelete} />);
    const buttons = Array.from(container.querySelectorAll(".pin-card-actions > button"));
    expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Remove pin TMC-004",
      "Show details for TMC-004",
    ]);
    await userEvent.click(buttons[0]);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("shows the streets it is at when the name it arrived with is just its name", () => {
    const uploaded = pin({
      origName: "TMC-004",
      place: place({ mainStreet: "Main St", secondaryStreet: "Oak Ave", city: "Newnan", state: "GA" }),
    });
    // Described as the details describe them — a TMC's with its directions
    // since DEV-385.
    expect(pinAddress(uploaded, "TMC-004")).toBe("Main St (NS) & Oak Ave (EW), Newnan, GA");
    expect(pinAddress(pin({ origName: "TMC-004" }), "TMC-004")).toBe("");
  });
});

describe("expanding and collapsing", () => {
  it("keeps what was entered, and the pin's selection, through a collapse", async () => {
    render(<Card start={pin()} />);
    await userEvent.click(screen.getByRole("checkbox", { name: "Select TMC-004" }));
    await expand();
    await userEvent.type(box("Main St"), "Main St");
    await userEvent.click(screen.getByRole("button", { name: "Increase Person" }));
    await userEvent.type(box("Location Notes"), "Gate code 1234");

    await userEvent.click(toggle());
    expect(screen.queryByLabelText("Main St")).toBeNull();
    await userEvent.click(toggle());

    expect(box("Main St")).toHaveValue("Main St");
    expect(box("Person")).toHaveValue("1");
    expect(box("Location Notes")).toHaveValue("Gate code 1234");
    expect(screen.getByRole("checkbox", { name: "Select TMC-004" })).toBeChecked();
  });

  it("lays the fields out as Study, Name, Main St, Secondary St, Person, Camera, Location Notes", async () => {
    const { container } = render(<Card start={pin()} />);
    await expand();
    const labels = Array.from(
      container.querySelectorAll(".detail-rows > .detail-label"),
      (label) => label.textContent,
    );
    expect(labels).toEqual([
      "Study",
      "Name",
      "Main St",
      "Secondary St",
      "Person",
      "Camera",
      "Location Notes",
    ]);
    // The joined streets sit between the street boxes and Person.
    const rows = Array.from(container.querySelector(".detail-rows")!.children);
    const description = rows.findIndex((row) => row.classList.contains("street-description"));
    expect(rows[description - 1]).toHaveAttribute("id", expect.stringMatching(/^secondary-street-/));
    expect(rows[description + 1]).toHaveTextContent("Person");
  });
});

describe("Study and Name", () => {
  it("offers TMC, ATR, DWY and OTHER in that order, through the app's own type change", async () => {
    const onTypeChange = vi.fn();
    render(<Card start={pin()} onTypeChange={onTypeChange} />);
    await expand();
    const select = box("Study") as unknown as HTMLSelectElement;
    expect(Array.from(select.options, (option) => option.textContent)).toEqual([
      "TMC",
      "ATR",
      "DWY",
      "OTHER",
    ]);
    await userEvent.selectOptions(select, "DWY");
    expect(onTypeChange).toHaveBeenCalledWith("DWY");
  });

  it("renames the pin in the summary as the name is typed", async () => {
    render(<Card start={pin()} />);
    await expand();
    const name = box("Name");
    await userEvent.clear(name);
    await userEvent.type(name, "Gate 7");
    expect(screen.getByTitle("Current export name: Gate 7")).toHaveTextContent("Gate 7");
  });

  it("does not show a Custom ID of null in the name", () => {
    expect(customIdOf(pin({ customId: "null" }))).toBe("");
    expect(customIdOf(pin({ customId: " NULL " }))).toBe("");
    expect(customIdOf(pin({ customId: "undefined" }))).toBe("");
    expect(buildNames([pin({ seq: 6, customId: "null" })])).toEqual(["TMC-006"]);
    expect(buildNames([pin({ seq: 6, customId: "ABC-1" })])).toEqual(["TMC-006 ABC-1"]);
  });
});

describe("the streets", () => {
  const junction = () =>
    pin({
      place: place({
        mainStreet: "Boulevard of the Arts (NS)",
        secondaryStreet: "Central Ave (EW)",
        city: "Sarasota",
        state: "FL",
        tertiaryStreet: "3rd St",
      }),
    });

  it("joins the two with an ampersand beneath them, directions and all", async () => {
    render(<Card start={junction()} />);
    await expand();
    expect(box("Main St")).toHaveValue("Boulevard of the Arts (NS)");
    expect(box("Secondary St")).toHaveValue("Central Ave (EW)");
    expect(screen.getByTestId("street-description")).toHaveTextContent(
      "Boulevard of the Arts (NS) & Central Ave (EW)",
    );
  });

  it("leaves no dangling ampersand when there is only one street", () => {
    expect(streetDescription("Main St", "")).toBe("Main St");
    expect(streetDescription("", "Oak Ave")).toBe("Oak Ave");
    expect(streetDescription("", "")).toBe("");
  });

  it("swaps the two, and swaps them back, keeping the rest of the place", async () => {
    const patches: Partial<Pin>[] = [];
    render(<Card start={junction()} onPatch={(patch) => patches.push(patch)} />);
    await expand();
    const swap = screen.getByRole("button", { name: "Swap Main St and Secondary St" });

    await userEvent.click(swap);
    expect(box("Main St")).toHaveValue("Central Ave (EW)");
    expect(box("Secondary St")).toHaveValue("Boulevard of the Arts (NS)");
    // A TMC's directions belong to the boxes since DEV-385: the names trade
    // places and Main St stays NS, whatever was typed onto the names.
    expect(screen.getByTestId("street-description")).toHaveTextContent(
      "Central Ave (NS) & Boulevard of the Arts (EW)",
    );
    expect(patches.at(-1)!.place).toMatchObject({ city: "Sarasota", state: "FL", tertiaryStreet: "3rd St" });

    await userEvent.click(swap);
    expect(box("Main St")).toHaveValue("Boulevard of the Arts (NS)");
    expect(box("Secondary St")).toHaveValue("Central Ave (EW)");
  });

  it("updates the joined line as a street is typed", async () => {
    render(<Card start={pin()} />);
    await expand();
    await userEvent.type(box("Main St"), "Main St");
    expect(screen.getByTestId("street-description")).toHaveTextContent(/^Main St \(NS\)$/);
    await userEvent.type(box("Secondary St"), "Oak Ave");
    expect(screen.getByTestId("street-description")).toHaveTextContent("Main St (NS) & Oak Ave (EW)");
  });

  it("swaps streets that were looked up rather than imported, too", () => {
    const looked = pin({
      placeLookup: { ...place({ mainStreet: "5th St", secondaryStreet: "Cocoanut Ave" }), at: { lat: 27.340473, lon: -82.544736 } },
    });
    expect(pinStreets(looked)).toEqual({ main: "5th St", secondary: "Cocoanut Ave", tertiary: "" });
    expect(swapStreetsPatch(looked).place).toMatchObject({
      mainStreet: "Cocoanut Ave",
      secondaryStreet: "5th St",
    });
  });
});

describe("Person and Camera", () => {
  it("show a dash while unset, and keep an existing count", async () => {
    render(<Card start={pin({ persons: null, cameraCount: 3 })} />);
    await expand();
    expect(box("Person")).toHaveValue("");
    expect(box("Person")).toHaveAttribute("placeholder", "–");
    expect(box("Camera")).toHaveValue("3");
  });

  it("step by one with the arrows, starting an unset count at 1", async () => {
    const patches: Partial<Pin>[] = [];
    render(<Card start={pin()} onPatch={(patch) => patches.push(patch)} />);
    await expand();
    const up = screen.getByRole("button", { name: "Increase Camera" });
    const down = screen.getByRole("button", { name: "Decrease Camera" });

    expect(down).toBeDisabled();
    await userEvent.click(up);
    expect(box("Camera")).toHaveValue("1");
    await userEvent.click(up);
    expect(box("Camera")).toHaveValue("2");
    await userEvent.click(down);
    await userEvent.click(down);
    expect(box("Camera")).toHaveValue("0");
    // Zero is a count, and the floor.
    expect(down).toBeDisabled();
    expect(patches.map((patch) => patch.cameraCount)).toEqual([1, 2, 1, 0]);
  });

  it("follow the keyboard's up and down arrows too", async () => {
    render(<Card start={pin()} />);
    await expand();
    fireEvent.keyDown(box("Person"), { key: "ArrowDown" });
    expect(box("Person")).toHaveValue("");
    fireEvent.keyDown(box("Person"), { key: "ArrowUp" });
    expect(box("Person")).toHaveValue("1");
  });

  it("take a typed whole number, go back to the dash when cleared, and refuse anything else", async () => {
    const patches: Partial<Pin>[] = [];
    render(<Card start={pin()} onPatch={(patch) => patches.push(patch)} />);
    await expand();
    const person = box("Person");

    await userEvent.type(person, "12");
    expect(person).toHaveValue("12");
    for (const bad of ["-1", "1.5", "two"]) {
      fireEvent.change(person, { target: { value: bad } });
      expect(person).toHaveValue("12");
    }
    await userEvent.clear(person);
    expect(person).toHaveValue("");
    expect(patches.at(-1)).toEqual({ persons: null });
  });

  it("step as the rules say", () => {
    expect(stepCount(null, 1)).toBe(1);
    expect(stepCount(null, -1)).toBeNull();
    expect(stepCount(0, -1)).toBe(0);
    expect(stepCount(4, -1)).toBe(3);
    expect(stepCount(4, 1)).toBe(5);
  });
});

describe("Location Notes", () => {
  it("keep line breaks and long text", async () => {
    render(<Card start={pin()} />);
    await expand();
    const notes = box("Location Notes");
    expect(notes.tagName).toBe("TEXTAREA");
    const long = `Park on the east side.\nCall ahead.\n${"x".repeat(400)}`;
    fireEvent.change(notes, { target: { value: long } });
    expect(notes).toHaveValue(long);
  });
});

describe("every study type", () => {
  it.each<PinType>(["TMC", "ATR", "DWY", "OTHER", "SOURCE"])(
    "%s gets the same summary and details",
    async (type) => {
      const { container } = render(<Card start={pin({ type })} />);
      expect(container.querySelector(".pin-card-actions")).not.toBeNull();
      await expand();
      for (const label of ["Study", "Name", "Main St", "Secondary St", "Person", "Camera", "Location Notes"]) {
        expect(screen.getByLabelText(label)).toBeInTheDocument();
      }
    },
  );
});
