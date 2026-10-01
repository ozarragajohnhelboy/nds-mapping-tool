/**
 * Study-specific street directions and labels — DEV-385.
 *
 * The line under a pin's street boxes follows its study. A TMC pin's Main St
 * is always NS and its Secondary St always EW, joined by "&", and the swap
 * trades the names while the directions stay with the boxes. An ATR pin picks
 * its main street's direction and where it stands against the secondary street
 * — North or South of it on an NS street, East or West on an EW one — the
 * cross street taking the other direction; pressing + for a tertiary street
 * puts it "between" the two at once, running opposite the main street. DWY and
 * OTHER pins keep their streets exactly as typed.
 *
 * The card alone, held the way the App holds it, plus the rules underneath.
 * The save, restore and export round trip is streetDirectionsApp.test.tsx's.
 */
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinCard } from "../src/components/PinCard";
import {
  atrStreetDescription,
  mainDirectionOf,
  pinAddress,
  pinStreetDescription,
  streetPositionOf,
  tmcStreetDescription,
} from "../src/locationDetails";
import { buildAppNames, buildNames } from "../src/naming";
import { NO_PLACE } from "../src/placeDetails";
import { newPin, retypePin } from "../src/types";
import type { Pin, PinType, PlaceDetails, StreetDirection, StreetPosition } from "../src/types";

const place = (over: Partial<PlaceDetails> = {}): PlaceDetails => ({ ...NO_PLACE, ...over });

const pin = (over: Partial<Pin> = {}): Pin => ({
  ...newPin(33.3807, -84.7997, "Newnan, GA", "blue"),
  type: "TMC",
  seq: 1,
  ...over,
});

/** A card holding its pin the way the App does: every patch lands, and the
 *  card redraws from the result. */
function Card({ start, onPatch = () => {} }: { start: Pin; onPatch?: (patch: Partial<Pin>) => void }) {
  const [current, setCurrent] = useState(start);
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
      selected={false}
      onToggleSelect={vi.fn()}
      active={false}
      onActivate={vi.fn()}
      measuring={false}
      onClearMeasure={vi.fn()}
      dragStyle={{}}
      onPatch={(patch) => {
        onPatch(patch);
        setCurrent((before) => ({ ...before, ...patch }));
      }}
      onTypeChange={(type: PinType) => setCurrent((before) => ({ ...before, type }))}
      onDelete={vi.fn()}
      onCommitName={vi.fn()}
      onDragPointerDown={vi.fn()}
      onHover={vi.fn()}
      onFocusMap={vi.fn()}
    />
  );
}

/** Render a card and open its details. */
async function open(start: Pin, onPatch?: (patch: Partial<Pin>) => void) {
  render(<Card start={start} onPatch={onPatch} />);
  await userEvent.click(screen.getByRole("button", { name: /^Show details for/ }));
}

const box = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const description = () => screen.getByTestId("street-description");
const swap = () => screen.getByRole("button", { name: "Swap Main St and Secondary St" });
const positionBox = () => screen.getByLabelText("Position relative to Secondary St") as HTMLSelectElement;
const switchOf = (street: "Main St" | "Tertiary St") =>
  screen.getByRole("radiogroup", { name: `${street} direction` });
const pick = (street: "Main St" | "Tertiary St", direction: StreetDirection) =>
  userEvent.click(within(switchOf(street)).getByRole("radio", { name: direction }));
const picked = (street: "Main St" | "Tertiary St") =>
  within(switchOf(street))
    .getAllByRole("radio")
    .filter((radio) => radio.getAttribute("aria-checked") === "true")
    .map((radio) => radio.textContent);
const addTertiary = () => userEvent.click(screen.getByRole("button", { name: "Add Tertiary St" }));

async function typeStreets(streets: { main?: string; secondary?: string; tertiary?: string }) {
  if (streets.main) await userEvent.type(box("Main St"), streets.main);
  if (streets.secondary) await userEvent.type(box("Secondary St"), streets.secondary);
  if (streets.tertiary) await userEvent.type(box("Tertiary St"), streets.tertiary);
}

describe("a TMC pin's streets", () => {
  it("writes Main St as NS and Secondary St as EW, joined by an ampersand", async () => {
    await open(pin());
    await typeStreets({ main: "US Alt 27", secondary: "April Court" });
    expect(description()).toHaveTextContent(/^US Alt 27 \(NS\) & April Court \(EW\)$/);
  });

  it("sets the directions itself, with no direction or position controls", async () => {
    await open(pin());
    expect(screen.queryByRole("radiogroup", { name: /direction/ })).toBeNull();
    expect(screen.queryByLabelText("Position relative to Secondary St")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add Tertiary St" })).toBeNull();
    expect(screen.queryByLabelText("Tertiary St")).toBeNull();
  });

  it("swaps the names while NS stays on Main St, and swaps back again", async () => {
    await open(pin());
    await typeStreets({ main: "US Alt 27", secondary: "April Court" });

    await userEvent.click(swap());
    expect(box("Main St")).toHaveValue("April Court");
    expect(box("Secondary St")).toHaveValue("US Alt 27");
    expect(description()).toHaveTextContent(/^April Court \(NS\) & US Alt 27 \(EW\)$/);

    await userEvent.click(swap());
    expect(description()).toHaveTextContent(/^US Alt 27 \(NS\) & April Court \(EW\)$/);
  });

  it("gives a street on its own only its own direction", () => {
    expect(tmcStreetDescription("US Alt 27", "")).toBe("US Alt 27 (NS)");
    expect(tmcStreetDescription("", "April Court")).toBe("April Court (EW)");
    expect(tmcStreetDescription("", "")).toBe("");
    expect(tmcStreetDescription("  ", " null ")).toBe("");
  });

  it("does not repeat a direction already typed onto a street", () => {
    expect(tmcStreetDescription("Boulevard of the Arts (NS)", "Central Ave (ew)")).toBe(
      "Boulevard of the Arts (NS) & Central Ave (EW)",
    );
    // Typed before the boxes owned the directions, then swapped: the box wins.
    expect(tmcStreetDescription("Central Ave (EW)", "Boulevard of the Arts (N/S)")).toBe(
      "Central Ave (NS) & Boulevard of the Arts (EW)",
    );
  });

  it("is NS on Main St whatever an ATR past left on the pin", () => {
    const wasAtr = pin({ mainStreetDirection: "EW", place: place({ mainStreet: "A St", secondaryStreet: "B St" }) });
    expect(mainDirectionOf(wasAtr)).toBe("NS");
    expect(pinStreetDescription(wasAtr)).toBe("A St (NS) & B St (EW)");
  });
});

describe("an ATR pin's main street direction", () => {
  it("is an NS/EW switch beside Main St, NS until changed", async () => {
    await open(pin({ type: "ATR" }));
    expect(picked("Main St")).toEqual(["NS"]);
    await typeStreets({ main: "Charlotte Rd" });
    expect(description()).toHaveTextContent(/^Charlotte Rd \(NS\)$/);
  });

  it("is shown after the main street's name, and changed with one click", async () => {
    const patches: Partial<Pin>[] = [];
    await open(pin({ type: "ATR" }), (patch) => patches.push(patch));
    await typeStreets({ main: "Charlotte Rd" });

    await pick("Main St", "EW");
    expect(picked("Main St")).toEqual(["EW"]);
    expect(description()).toHaveTextContent(/^Charlotte Rd \(EW\)$/);
    expect(patches.at(-1)).toEqual({ mainStreetDirection: "EW" });
  });

  it("does not patch anything for the direction it already has", async () => {
    const onPatch = vi.fn();
    await open(pin({ type: "ATR" }), onPatch);
    await pick("Main St", "NS");
    expect(onPatch).not.toHaveBeenCalled();
  });
});

describe("an ATR pin's position against Secondary St", () => {
  /** The choices the box offers, and whether each can be picked. */
  const offered = () =>
    Array.from(positionBox().options, (option) => [option.textContent, !option.disabled]);

  it("offers only Just North of and Just South of while Main St runs NS", async () => {
    await open(pin({ type: "ATR" }));
    expect(offered()).toEqual([
      ["Position…", false],
      ["Just North of", true],
      ["Just South of", true],
    ]);
    expect(positionBox()).toHaveValue("");
  });

  it("offers only Just East of and Just West of while Main St runs EW", async () => {
    await open(pin({ type: "ATR" }));
    await pick("Main St", "EW");
    expect(offered()).toEqual([
      ["Position…", false],
      ["Just East of", true],
      ["Just West of", true],
    ]);
  });

  it("writes the two-street description, Secondary St running the other way", async () => {
    const patches: Partial<Pin>[] = [];
    await open(pin({ type: "ATR" }), (patch) => patches.push(patch));
    await typeStreets({ main: "Charlotte Rd", secondary: "Shirley Ave" });

    await userEvent.selectOptions(positionBox(), "Just North of");
    expect(description()).toHaveTextContent(/^Charlotte Rd \(NS\) Just North of Shirley Ave \(EW\)$/);
    expect(patches.at(-1)).toEqual({ secondaryStreetPosition: "north" });

    await userEvent.selectOptions(positionBox(), "Just South of");
    expect(description()).toHaveTextContent(/^Charlotte Rd \(NS\) Just South of Shirley Ave \(EW\)$/);

    await pick("Main St", "EW");
    for (const [label, key] of [
      ["Just East of", "east"],
      ["Just West of", "west"],
    ]) {
      await userEvent.selectOptions(positionBox(), label);
      expect(positionBox()).toHaveValue(key);
      expect(description()).toHaveTextContent(`Charlotte Rd (EW) ${label} Shirley Ave (NS)`);
    }
  });

  it("drops a position that no longer fits when Main St is turned, and brings it back when turned back", async () => {
    const patches: Partial<Pin>[] = [];
    await open(pin({ type: "ATR" }), (patch) => patches.push(patch));
    await typeStreets({ main: "Charlotte Rd", secondary: "Shirley Ave" });
    await userEvent.selectOptions(positionBox(), "Just South of");

    await pick("Main St", "EW");
    expect(positionBox()).toHaveValue("");
    expect(positionBox()).toHaveDisplayValue("Position…");
    expect(description()).toHaveTextContent(/^Charlotte Rd \(EW\) & Shirley Ave \(NS\)$/);
    // Only the direction changed: the choice is still on the pin.
    expect(patches.at(-1)).toEqual({ mainStreetDirection: "EW" });

    await pick("Main St", "NS");
    expect(positionBox()).toHaveValue("south");
    expect(description()).toHaveTextContent(/^Charlotte Rd \(NS\) Just South of Shirley Ave \(EW\)$/);
  });

  it("reads a pin saved with a position against the wrong direction as none picked", () => {
    const crossed = pin({
      type: "ATR",
      mainStreetDirection: "NS",
      secondaryStreetPosition: "east",
      place: place({ mainStreet: "Charlotte Rd", secondaryStreet: "Shirley Ave" }),
    });
    expect(streetPositionOf(crossed)).toBe("");
    expect(pinStreetDescription(crossed)).toBe("Charlotte Rd (NS) & Shirley Ave (EW)");
  });

  it("joins the two streets by an ampersand until a position is picked", async () => {
    await open(pin({ type: "ATR" }));
    await typeStreets({ main: "Charlotte Rd", secondary: "Shirley Ave" });
    expect(description()).toHaveTextContent(/^Charlotte Rd \(NS\) & Shirley Ave \(EW\)$/);
  });

  it("stays with the boxes through a swap, as the direction does", async () => {
    await open(pin({ type: "ATR" }));
    await typeStreets({ main: "Charlotte Rd", secondary: "Shirley Ave" });
    await pick("Main St", "EW");
    await userEvent.selectOptions(positionBox(), "Just West of");

    await userEvent.click(swap());
    expect(description()).toHaveTextContent(/^Shirley Ave \(EW\) Just West of Charlotte Rd \(NS\)$/);
    expect(picked("Main St")).toEqual(["EW"]);
    expect(positionBox()).toHaveValue("west");
  });
});

describe("an ATR pin's tertiary street", () => {
  it("is added with a small + button, as an optional field with its own switch", async () => {
    const patches: Partial<Pin>[] = [];
    await open(pin({ type: "ATR" }), (patch) => patches.push(patch));
    expect(screen.queryByLabelText("Tertiary St")).toBeNull();

    await addTertiary();
    expect(patches).toEqual([{ tertiaryStreetAdded: true }]);
    expect(box("Tertiary St")).toHaveValue("");
    expect(box("Tertiary St")).toHaveFocus();
    expect(box("Tertiary St")).toHaveAttribute("placeholder", "Optional");
    expect(picked("Tertiary St")).toEqual(["EW"]);
    expect(screen.queryByRole("button", { name: "Add Tertiary St" })).toBeNull();
  });

  it("puts the count between the two the moment + is pressed, before any street is typed", async () => {
    await open(pin({ type: "ATR" }));
    await typeStreets({ main: "Charlotte Rd", secondary: "Shirley Ave" });
    await userEvent.selectOptions(positionBox(), "Just North of");
    await addTertiary();

    expect(positionBox()).toBeDisabled();
    expect(positionBox()).toHaveDisplayValue("between");
    expect(Array.from(positionBox().options, (option) => option.textContent)).toEqual(["between"]);
    // Nothing to put the count between yet, so no half-finished "between".
    expect(description()).toHaveTextContent(/^Charlotte Rd \(NS\) & Shirley Ave \(EW\)$/);
  });

  it("once named, reads Main St between Secondary St and Tertiary St", async () => {
    const patches: Partial<Pin>[] = [];
    await open(pin({ type: "ATR" }), (patch) => patches.push(patch));
    await typeStreets({ main: "Roa Rd", secondary: "Alex Ave" });
    await userEvent.selectOptions(positionBox(), "Just North of");
    await addTertiary();
    await typeStreets({ tertiary: "Roxy Ave" });

    expect(description()).toHaveTextContent(/^Roa Rd \(NS\) between Alex Ave and Roxy Ave \(EW\)$/);
    expect(positionBox()).toBeDisabled();
    expect(positionBox()).toHaveDisplayValue("between");
    expect(patches.at(-1)!.place).toMatchObject({
      mainStreet: "Roa Rd",
      secondaryStreet: "Alex Ave",
      tertiaryStreet: "Roxy Ave",
    });
    expect(patches.at(-1)!.tertiaryStreetAdded).toBe(true);
  });

  it("runs opposite Main St, whichever of the two switches is changed", async () => {
    const patches: Partial<Pin>[] = [];
    await open(pin({ type: "ATR" }), (patch) => patches.push(patch));
    await typeStreets({ main: "Roa Rd", secondary: "Alex Ave" });
    await addTertiary();
    await typeStreets({ tertiary: "Roxy Ave" });
    expect([picked("Main St"), picked("Tertiary St")]).toEqual([["NS"], ["EW"]]);

    await pick("Main St", "EW");
    expect([picked("Main St"), picked("Tertiary St")]).toEqual([["EW"], ["NS"]]);
    expect(description()).toHaveTextContent(/^Roa Rd \(EW\) between Alex Ave and Roxy Ave \(NS\)$/);

    await pick("Tertiary St", "EW");
    expect([picked("Main St"), picked("Tertiary St")]).toEqual([["NS"], ["EW"]]);
    expect(patches.at(-1)).toEqual({ mainStreetDirection: "NS" });
    expect(description()).toHaveTextContent(/^Roa Rd \(NS\) between Alex Ave and Roxy Ave \(EW\)$/);
  });

  it("cleared by hand, stays between the two, with the box left to type into", async () => {
    await open(pin({ type: "ATR" }));
    await typeStreets({ main: "Charlotte Rd", secondary: "Shirley Ave" });
    await userEvent.selectOptions(positionBox(), "Just South of");
    await addTertiary();
    await typeStreets({ tertiary: "Roxy Ave" });

    await userEvent.clear(box("Tertiary St"));
    expect(box("Tertiary St")).toHaveValue("");
    expect(positionBox()).toBeDisabled();
    expect(positionBox()).toHaveDisplayValue("between");
    expect(description()).toHaveTextContent(/^Charlotte Rd \(NS\) & Shirley Ave \(EW\)$/);
  });

  it("is taken away by its × button, which brings back the position picked before it", async () => {
    const patches: Partial<Pin>[] = [];
    await open(pin({ type: "ATR" }), (patch) => patches.push(patch));
    await typeStreets({ main: "Roa Rd", secondary: "Alex Ave" });
    await userEvent.selectOptions(positionBox(), "Just South of");
    await addTertiary();
    await typeStreets({ tertiary: "Roxy Ave" });

    await userEvent.click(screen.getByRole("button", { name: "Remove Tertiary St" }));
    expect(screen.queryByLabelText("Tertiary St")).toBeNull();
    expect(screen.getByRole("button", { name: "Add Tertiary St" })).toHaveFocus();
    expect(patches.at(-1)).toMatchObject({
      tertiaryStreetAdded: false,
      place: { tertiaryStreet: "" },
    });
    expect(positionBox()).toBeEnabled();
    expect(positionBox()).toHaveValue("south");
    expect(description()).toHaveTextContent(/^Roa Rd \(NS\) Just South of Alex Ave \(EW\)$/);
  });

  it("brings back no position that stopped fitting while it was there", async () => {
    await open(pin({ type: "ATR" }));
    await typeStreets({ main: "Roa Rd", secondary: "Alex Ave" });
    await userEvent.selectOptions(positionBox(), "Just North of");
    await addTertiary();
    await pick("Tertiary St", "NS");
    expect(picked("Main St")).toEqual(["EW"]);

    await userEvent.click(screen.getByRole("button", { name: "Remove Tertiary St" }));
    expect(positionBox()).toHaveValue("");
    expect(description()).toHaveTextContent(/^Roa Rd \(EW\) & Alex Ave \(NS\)$/);
  });

  it("is an edit to add and another to take away, even left empty", async () => {
    const patches: Partial<Pin>[] = [];
    await open(pin({ type: "ATR" }), (patch) => patches.push(patch));
    await addTertiary();
    await userEvent.click(screen.getByRole("button", { name: "Remove Tertiary St" }));
    // Nothing typed, so nothing of the place to clear.
    expect(patches).toEqual([{ tertiaryStreetAdded: true }, { tertiaryStreetAdded: false }]);
    expect(positionBox()).toBeEnabled();
  });

  it("is open from the start on a pin that already has one — a route's counter", async () => {
    await open(
      pin({
        type: "ATR",
        place: place({ mainStreet: "Creek Rd", secondaryStreet: "East Dorsey Ln", tertiaryStreet: "NY 9G" }),
      }),
    );
    expect(box("Tertiary St")).toHaveValue("NY 9G");
    expect(box("Tertiary St")).not.toHaveFocus();
    expect(positionBox()).toBeDisabled();
    expect(description()).toHaveTextContent(/^Creek Rd \(NS\) between East Dorsey Ln and NY 9G \(EW\)$/);
  });

  it("is open from the start on a pin it was added to and left empty", async () => {
    await open(
      pin({
        type: "ATR",
        tertiaryStreetAdded: true,
        place: place({ mainStreet: "Roa Rd", secondaryStreet: "Alex Ave" }),
      }),
    );
    expect(box("Tertiary St")).toHaveValue("");
    expect(positionBox()).toHaveDisplayValue("between");
  });
});

describe("an ATR description with streets missing", () => {
  const atr = (
    main: string,
    secondary: string,
    tertiary: string,
    direction: StreetDirection = "NS",
    position: StreetPosition = "north",
    between?: boolean,
  ) => atrStreetDescription({ main, secondary, tertiary }, direction, position, between);

  it("uses the streets it has, never a half-finished phrase", () => {
    expect(atr("", "", "")).toBe("");
    expect(atr("Charlotte Rd", "", "")).toBe("Charlotte Rd (NS)");
    expect(atr("", "Shirley Ave", "")).toBe("Shirley Ave (EW)");
    expect(atr("", "", "Roxy Ave")).toBe("Roxy Ave (EW)");
    expect(atr("Roa Rd", "", "Roxy Ave")).toBe("Roa Rd (NS) & Roxy Ave (EW)");
    expect(atr("", "Alex Ave", "Roxy Ave")).toBe("Alex Ave (EW) & Roxy Ave (EW)");
    expect(atr("Roa Rd", "Alex Ave", "", "EW", "")).toBe("Roa Rd (EW) & Alex Ave (NS)");
    // Between two streets, the second of which has no name yet.
    expect(atr("Roa Rd", "Alex Ave", "", "NS", "north", true)).toBe("Roa Rd (NS) & Alex Ave (EW)");
  });

  it("places the count only where the position fits the way Main St runs", () => {
    expect(atr("Roa Rd", "Alex Ave", "", "NS", "north")).toBe("Roa Rd (NS) Just North of Alex Ave (EW)");
    expect(atr("Roa Rd", "Alex Ave", "", "EW", "west")).toBe("Roa Rd (EW) Just West of Alex Ave (NS)");
    expect(atr("Roa Rd", "Alex Ave", "", "NS", "east")).toBe("Roa Rd (NS) & Alex Ave (EW)");
    expect(atr("Roa Rd", "Alex Ave", "", "EW", "south")).toBe("Roa Rd (EW) & Alex Ave (NS)");
  });

  it("never shows null or undefined, or a direction with no street in front of it", () => {
    for (const text of [
      atr("null", "Alex Ave", "undefined"),
      atr("Roa Rd", "NULL", " "),
      atr("  ", "", "", "EW", "west"),
    ]) {
      expect(text).not.toMatch(/null|undefined/i);
      expect(text).not.toMatch(/^\s*\(|\s{2}|&\s*$|^\s*&|\band\s*(\(|$)|between\s*(\(|$)/);
    }
    expect(atr("null", "Alex Ave", "undefined")).toBe("Alex Ave (EW)");
    expect(atr("Roa Rd", "NULL", " ")).toBe("Roa Rd (NS)");
    expect(atr("  ", "", "", "EW", "west")).toBe("");
  });

  it("does not repeat a direction already typed onto a street", () => {
    expect(atr("Roa Rd (NS)", "Alex Ave (EW)", "Roxy Ave (EW)")).toBe(
      "Roa Rd (NS) between Alex Ave and Roxy Ave (EW)",
    );
  });

  it("reads a position or direction this build does not know as none, and NS", () => {
    const odd = pin({
      type: "ATR",
      mainStreetDirection: "SN" as StreetDirection,
      secondaryStreetPosition: "up" as StreetPosition,
    });
    expect(mainDirectionOf(odd)).toBe("NS");
    expect(streetPositionOf(odd)).toBe("");
    expect(mainDirectionOf(pin({ type: "ATR" }))).toBe("NS");
  });
});

describe("DWY and OTHER pins", () => {
  it.each<PinType>(["DWY", "OTHER"])(
    "%s keeps its streets exactly as typed, joined by an ampersand",
    async (type) => {
      await open(pin({ type }));
      await typeStreets({ main: "Main St", secondary: "Oak Ave (EW)" });
      expect(description()).toHaveTextContent(/^Main St & Oak Ave \(EW\)$/);
      expect(screen.queryByRole("radiogroup", { name: /direction/ })).toBeNull();
      expect(screen.queryByLabelText("Position relative to Secondary St")).toBeNull();
      expect(screen.queryByRole("button", { name: "Add Tertiary St" })).toBeNull();

      // A direction typed with a street is part of its name, and goes with it.
      await userEvent.click(swap());
      expect(description()).toHaveTextContent(/^Oak Ave \(EW\) & Main St$/);
    },
  );

  it("ignore whatever direction or position an ATR past left on the pin", () => {
    const wasAtr = {
      mainStreetDirection: "EW" as const,
      secondaryStreetPosition: "east" as const,
      place: place({ mainStreet: "Main St", secondaryStreet: "Oak Ave", tertiaryStreet: "Elm St" }),
    };
    expect(pinStreetDescription(pin({ type: "DWY", ...wasAtr }))).toBe("Main St & Oak Ave");
    expect(pinStreetDescription(pin({ type: "OTHER", ...wasAtr }))).toBe("Main St & Oak Ave");
  });
});

describe("the same wording wherever a pin is described by its streets", () => {
  it("is what the collapsed card's address line says", () => {
    const uploaded = pin({
      type: "ATR",
      origName: "ATR-001",
      mainStreetDirection: "EW",
      place: place({
        mainStreet: "Roa Rd",
        secondaryStreet: "Alex Ave",
        tertiaryStreet: "Roxy Ave",
        city: "Newnan",
        state: "GA",
      }),
    });
    expect(pinAddress(uploaded, "ATR-001")).toBe(
      "Roa Rd (EW) between Alex Ave and Roxy Ave (NS), Newnan, GA",
    );
    expect(pinAddress(uploaded, "ATR-001")).toContain(pinStreetDescription(uploaded));
  });

  it("uses a looked-up main and secondary street, but never a looked-up third road", () => {
    const looked = pin({
      type: "ATR",
      secondaryStreetPosition: "north",
      placeLookup: {
        ...place({ mainStreet: "5th St", secondaryStreet: "Cocoanut Ave", tertiaryStreet: "Main St" }),
        at: { lat: 33.3807, lon: -84.7997 },
      },
    });
    expect(pinStreetDescription(looked)).toBe("5th St (NS) Just North of Cocoanut Ave (EW)");
  });
});

describe("a change of study type", () => {
  it("keeps the streets, the direction and the position, which describe the place", () => {
    const atr = pin({
      type: "ATR",
      mainStreetDirection: "EW",
      secondaryStreetPosition: "west",
      place: place({ mainStreet: "Roa Rd", secondaryStreet: "Alex Ave", tertiaryStreet: "Roxy Ave" }),
    });
    const tmc = retypePin(atr, "TMC", "blue");
    expect(pinStreetDescription(tmc)).toBe("Roa Rd (NS) & Alex Ave (EW)");

    const back = retypePin(retypePin(tmc, "DWY", "blue"), "ATR", "blue");
    expect(back).toMatchObject({ mainStreetDirection: "EW", secondaryStreetPosition: "west" });
    expect(pinStreetDescription(back)).toBe("Roa Rd (EW) between Alex Ave and Roxy Ave (NS)");
  });
});
