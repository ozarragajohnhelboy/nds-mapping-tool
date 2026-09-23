/**
 * Camera, Person and Location Notes on every pin — DEV-365.
 *
 * Every study type's card has the three, under whatever settings the type has
 * of its own. Camera and Person take a whole number, zero included, or stay
 * empty until somebody gives one; anything else is refused rather than saved.
 * The notes are kept exactly as typed. Person is TMC's old Persons field, not
 * a second one beside it, so a TMC pin shows the count it already had — and a
 * pin keeps all three through a change of study type.
 *
 * These are the rules and the card; tests/locationDetailsApp.test.tsx is the
 * same story through the real App, and backend/tests/test_location_details.py
 * what the server and the exported file keep.
 */
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinDetails } from "../src/components/PinDetails";
import { parseCount, withLocationDetails } from "../src/locationDetails";
import { buildNames } from "../src/naming";
import { EMPTY_SHELF, loadTemporary, saveTemporary } from "../src/places";
import { newPin, retypePin } from "../src/types";
import type { Pin, PinType } from "../src/types";

const TYPES: PinType[] = ["TMC", "ATR", "DWY", "OTHER", "SOURCE"];

const pin = (type: PinType, over: Partial<Pin> = {}): Pin => ({
  ...newPin(40.6, -73.9, "Mall entrance", "blue"),
  type,
  ...over,
});

/** A pin as a build from before DEV-365 stored it: no camera count and no
 *  notes, and the person count every pin was made with. */
const older = (type: PinType, persons = 1): Pin => {
  const { cameraCount: _cams, locationNotes: _notes, ...rest } = pin(type, { persons });
  return rest as Pin;
};

/** A pin's details, holding the pin the way the App does: every patch lands
 *  and the card redraws from the pin it made. */
function Details({ start, onPatch }: { start: Pin; onPatch: (patch: Partial<Pin>) => void }) {
  const [current, setCurrent] = useState(start);
  return (
    <PinDetails
      pin={current}
      name="Mall entrance"
      appName="Mall entrance"
      presets={[{ key: "blue", label: "Blue", hex: "#4a7fe7" }]}
      defaultOtherKey="blue"
      onPatch={(patch) => {
        onPatch(patch);
        setCurrent((before) => ({ ...before, ...patch }));
      }}
      onCommitName={vi.fn()}
    />
  );
}

function renderDetails(start: Pin) {
  const onPatch = vi.fn();
  render(<Details start={start} onPatch={onPatch} />);
  return {
    onPatch,
    camera: screen.getByLabelText("Camera") as HTMLInputElement,
    person: screen.getByLabelText("Person") as HTMLInputElement,
    notes: screen.getByLabelText("Location Notes") as HTMLTextAreaElement,
  };
}

describe("reading a count", () => {
  it("is empty for an empty box — no count given yet", () => {
    expect(parseCount("")).toBeNull();
    expect(parseCount("   ")).toBeNull();
  });

  it("is the whole number typed, zero included", () => {
    expect(parseCount("0")).toBe(0);
    expect(parseCount("12")).toBe(12);
    expect(parseCount(" 7 ")).toBe(7);
    expect(parseCount("007")).toBe(7);
  });

  it.each(["-1", "-", "1.5", "1.", ".5", "1e3", "+2", "two", "3 4", "1,000"])(
    "refuses %j",
    (text) => {
      expect(parseCount(text)).toBeUndefined();
    },
  );
});

describe("a pin's card", () => {
  it.each(TYPES)("has Camera, Person and Location Notes on a %s pin", (type) => {
    const { camera, person, notes } = renderDetails(pin(type));
    expect(camera).toHaveValue("");
    expect(person).toHaveValue("");
    expect(notes.tagName).toBe("TEXTAREA");
    expect(notes).toHaveValue("");
  });

  it("keeps a TMC pin's Duration, and shows its existing count in the one Person field", () => {
    const { person } = renderDetails(pin("TMC", { tmcDuration: "6HR", persons: 3 }));
    expect(screen.getByPlaceholderText("e.g. 6HR, 48HR")).toHaveValue("6HR");
    expect(person).toHaveValue("3");
    // Not a second field beside it: the old Persons box is gone.
    expect(screen.queryByText("Persons")).toBeNull();
    expect(screen.getAllByLabelText(/person/i)).toEqual([person]);
  });

  it("keeps an ATR pin's study options, lane count and color beside them", () => {
    renderDetails(pin("ATR"));
    const options = screen.getByRole("group", { name: "Study options" });
    expect(within(options).getAllByRole("checkbox")).toHaveLength(3);
    expect(screen.getByRole("checkbox", { name: "More than 2 lanes" })).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "Pin color" })).toBeInTheDocument();
  });

  it("keeps an OTHER pin's color beside them", () => {
    renderDetails(pin("OTHER"));
    expect(screen.getByRole("radiogroup", { name: "Pin color" })).toBeInTheDocument();
  });
});

describe("the Camera and Person fields", () => {
  it("take a whole number, zero included", async () => {
    const user = userEvent.setup();
    const { camera, person, onPatch } = renderDetails(pin("ATR"));

    await user.type(camera, "0");
    expect(camera).toHaveValue("0");
    expect(onPatch).toHaveBeenLastCalledWith({ cameraCount: 0 });

    await user.type(person, "12");
    expect(person).toHaveValue("12");
    expect(onPatch).toHaveBeenLastCalledWith({ persons: 12 });
  });

  it.each(["-", ".", "e", "a"])("refuse %j typed after a count, keeping the count", async (key) => {
    const user = userEvent.setup();
    const { camera, onPatch } = renderDetails(pin("DWY", { cameraCount: 3 }));
    await user.type(camera, key);
    expect(camera).toHaveValue("3");
    expect(onPatch).not.toHaveBeenCalled();
  });

  it.each(["-2", "1.5", "two", "1e3"])("refuse %j pasted in, keeping the count", (text) => {
    const { person, onPatch } = renderDetails(pin("OTHER", { persons: 4 }));
    fireEvent.change(person, { target: { value: text } });
    expect(person).toHaveValue("4");
    expect(onPatch).not.toHaveBeenCalled();
  });

  it("can be left empty, and emptied again", async () => {
    const user = userEvent.setup();
    const { person, onPatch } = renderDetails(pin("TMC", { persons: 2 }));
    await user.clear(person);
    expect(person).toHaveValue("");
    expect(onPatch).toHaveBeenLastCalledWith({ persons: null });
  });

  it("do not count a leading zero as an edit", () => {
    const { camera, onPatch } = renderDetails(pin("ATR", { cameraCount: 5 }));
    fireEvent.change(camera, { target: { value: "05" } });
    expect(camera).toHaveValue("5");
    expect(onPatch).not.toHaveBeenCalled();
  });
});

describe("the Location Notes field", () => {
  it("keeps line breaks and punctuation as typed", async () => {
    const user = userEvent.setup();
    const { notes, onPatch } = renderDetails(pin("TMC"));
    await user.type(notes, 'Gate code 4471.{Enter}Ask for "Sam" — east side & rear!');
    const typed = 'Gate code 4471.\nAsk for "Sam" — east side & rear!';
    expect(notes).toHaveValue(typed);
    expect(onPatch).toHaveBeenLastCalledWith({ locationNotes: typed });
  });

  it("holds a long note in full", () => {
    const long = "Signal timing changes after 6pm; count from the NE corner.\n".repeat(120);
    const { notes, onPatch } = renderDetails(pin("OTHER"));
    fireEvent.change(notes, { target: { value: long } });
    expect(notes).toHaveValue(long);
    expect(notes).not.toHaveAttribute("maxlength");
    expect(onPatch).toHaveBeenLastCalledWith({ locationNotes: long });
  });

  it("shows notes already on the pin, to be edited", async () => {
    const user = userEvent.setup();
    const { notes, onPatch } = renderDetails(pin("DWY", { locationNotes: "Line one\nLine two" }));
    expect(notes).toHaveValue("Line one\nLine two");
    await user.type(notes, "{Enter}Line three");
    expect(onPatch).toHaveBeenLastCalledWith({ locationNotes: "Line one\nLine two\nLine three" });
  });
});

describe("a change of study type", () => {
  const detailed = { cameraCount: 2, persons: 3, locationNotes: "Busy in the morning" };

  it.each(TYPES.flatMap((from) => TYPES.filter((to) => to !== from).map((to) => [from, to])))(
    "keeps the details from %s to %s",
    (from, to) => {
      const retyped = retypePin(pin(from as PinType, detailed), to as PinType, "blue");
      expect(retyped).toMatchObject({ type: to, ...detailed });
    },
  );

  it("keeps zero and empty as they were", () => {
    const retyped = retypePin(pin("ATR", { cameraCount: 0, persons: null }), "TMC", "blue");
    expect([retyped.cameraCount, retyped.persons]).toEqual([0, null]);
  });
});

describe("the name", () => {
  it("still says a TMC pin's count of more than one person, as it always has", () => {
    expect(buildNames([pin("TMC", { persons: 2 })])).toEqual(["TMC-001 (2 PERSON)"]);
    for (const persons of [null, 0, 1]) {
      expect(buildNames([pin("TMC", { persons })])).toEqual(["TMC-001"]);
    }
  });

  it("says nothing of any other count, or of the notes", () => {
    const details = { cameraCount: 4, persons: 5, locationNotes: "Busy" };
    expect(buildNames([pin("ATR", details), pin("DWY", details), pin("OTHER", details)])).toEqual([
      "ATR-001",
      "DWY-001",
      "OTHER-001",
    ]);
    expect(buildNames([pin("TMC", { cameraCount: 4, locationNotes: "Busy" })])).toEqual(["TMC-001"]);
  });
});

describe("a pin saved before the fields existed", () => {
  it("keeps a TMC pin's person count, which was the analyst's to set", () => {
    expect(withLocationDetails(older("TMC", 3))).toMatchObject({
      persons: 3,
      cameraCount: null,
      locationNotes: "",
    });
    expect(withLocationDetails(older("TMC", 1)).persons).toBe(1);
  });

  it.each(["ATR", "DWY", "OTHER", "SOURCE"] as const)(
    "drops the 1 a %s pin was made with, which nobody entered",
    (type) => {
      expect(withLocationDetails(older(type))).toMatchObject({
        persons: null,
        cameraCount: null,
        locationNotes: "",
      });
    },
  );

  it("leaves a pin saved since exactly as it is", () => {
    const saved = pin("ATR", { persons: 1, cameraCount: null });
    expect(withLocationDetails(saved)).toBe(saved);
  });

  it("comes back from Temporary Places settled, beside one saved since", () => {
    const before = { ...older("ATR"), id: "before" } as Pin;
    const since = pin("OTHER", { id: "since", cameraCount: 0, persons: 2, locationNotes: "A\nB" });
    saveTemporary(
      {
        ...EMPTY_SHELF,
        files: [
          { id: "f", name: "cached.kmz", openedAt: 1, home: "temporary", items: ["before", "since"] },
        ],
      },
      { pins: [before, since], polygons: [], paths: [], cameras: [], icons: [], routes: [] },
      {},
    );
    const pins = loadTemporary().contents.pins;
    expect(pins.map((p) => [p.id, p.cameraCount, p.persons, p.locationNotes])).toEqual([
      ["before", null, null, ""],
      ["since", 0, 2, "A\nB"],
    ]);
  });
});
