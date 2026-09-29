/**
 * The location picker on its own — DEV-368.
 *
 * Every location starts ticked; the Range boxes replace the ticks with a run
 * of locations the moment they make a valid range; single ticks adjust that;
 * Select All ticks or clears the lot and shows when only some are ticked; and
 * Load says how many it will load and hands back exactly those, in file order.
 * And since DEV-374 the Range boxes follow the ticks back: the run they make,
 * or a dash in both when there is none. Since DEV-383 they take nothing but
 * location numbers. The import it sits in is locationSelectionApp.test.tsx.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LocationSelectionModal } from "../src/components/LocationSelectionModal";
import type { LocationOption } from "../src/locationSelection";

/** "Input row 1" … "Input row n", as the ticket's screenshot lists them. */
const options = (n: number): LocationOption[] =>
  Array.from({ length: n }, (_, i) => ({ label: `Input row ${i + 1}`, detail: "" }));

function renderModal(n = 40, props: Partial<Parameters<typeof LocationSelectionModal>[0]> = {}) {
  const onLoad = vi.fn();
  const onCancel = vi.fn();
  render(
    <LocationSelectionModal
      fileName="locations.csv"
      options={options(n)}
      onLoad={onLoad}
      onCancel={onCancel}
      {...props}
    />,
  );
  return { onLoad, onCancel };
}

const dialog = () => screen.getByRole("dialog", { name: "Select locations to be loaded in the map:" });
const from = () => screen.getByRole("textbox", { name: "Range from" });
const to = () => screen.getByRole("textbox", { name: "Range to" });
const selectAll = () => screen.getByRole("checkbox", { name: "Select All" }) as HTMLInputElement;
const box = (n: number) =>
  screen.getByRole("checkbox", { name: new RegExp(`^Location ${n}: `) }) as HTMLInputElement;
const loadButton = () => screen.getByRole("button", { name: /^Load \(\d+\)$/ });
const ticked = () =>
  within(dialog())
    .getAllByRole("checkbox", { name: /^Location \d+: / })
    .flatMap((el, i) => ((el as HTMLInputElement).checked ? [i + 1] : []));

/** Type a range the way the analyst does: one box, then the other. */
function typeRange(first: string, last: string) {
  fireEvent.change(from(), { target: { value: first } });
  fireEvent.change(to(), { target: { value: last } });
}

/** The Range boxes as the analyst reads them — "2 to 4", or "– to –" when both are blank. */
const shown = () =>
  [from(), to()]
    .map((el) => (el as HTMLInputElement).value || el.getAttribute("placeholder"))
    .join(" to ");

describe("LocationSelectionModal", () => {
  it("asks under the ticket's title, naming the file and how many locations it holds", () => {
    renderModal(40);
    expect(dialog()).toHaveAttribute("aria-modal", "true");
    expect(screen.getByText("40 locations in locations.csv")).toBeInTheDocument();
  });

  it("lists every location in file order, numbered from 1, each with its own box", () => {
    renderModal(3, {
      options: [
        { label: "W. Belleview Ave and S. Hawthorn", detail: "Denver, CO · ID ABC-12345" },
        { label: "3600 W Berry Ave", detail: "" },
        { label: "5300 S Irving St", detail: "" },
      ],
    });
    const rows = within(dialog()).getAllByRole("listitem");
    expect(rows.map((li) => li.textContent)).toEqual([
      "1W. Belleview Ave and S. HawthornDenver, CO · ID ABC-12345",
      "23600 W Berry Ave",
      "35300 S Irving St",
    ]);
    expect(box(1)).toHaveAccessibleName("Location 1: W. Belleview Ave and S. Hawthorn");
  });

  /** Loading the whole file is still one click. */
  it("starts with every location ticked", () => {
    renderModal(12);
    expect(ticked()).toHaveLength(12);
    expect(selectAll()).toBeChecked();
    expect(loadButton()).toHaveTextContent("Load (12)");
  });

  it("starts in the Range box", () => {
    renderModal();
    expect(from()).toHaveFocus();
  });

  describe("the Range boxes", () => {
    it("select 11 to 20 — ten locations, both ends included", () => {
      renderModal(40);
      typeRange("11", "20");
      expect(ticked()).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
      expect(loadButton()).toHaveTextContent("Load (10)");
      expect(screen.getByText("10 of 40 selected")).toBeInTheDocument();
    });

    it("replace the selection with each new valid range", () => {
      renderModal(40);
      typeRange("11", "20");
      typeRange("3", "5");
      expect(ticked()).toEqual([3, 4, 5]);
      expect(loadButton()).toHaveTextContent("Load (3)");
    });

    it("leave the selection alone until both boxes make a range", () => {
      renderModal(40);
      typeRange("11", "20");
      fireEvent.change(to(), { target: { value: "" } });
      fireEvent.change(from(), { target: { value: "30" } });
      expect(ticked()).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
      // Incomplete is not wrong: nothing to warn about yet.
      expect(from()).toHaveAttribute("aria-invalid", "false");
      expect(screen.getByText(/Type a range to select locations by number, 1 to 40\./)).toBeInTheDocument();
    });

    /** All that is left to get wrong once each box takes only a location number (DEV-383). */
    it("say what is wrong with a start after its end, and leave the selection as it was", () => {
      renderModal(40);
      typeRange("2", "4");
      typeRange("20", "11");
      expect(screen.getByText("The start number must be less than or equal to the end number.")).toHaveClass(
        "hint-warn",
      );
      expect(ticked()).toEqual([2, 3, 4]);
      expect(from()).toHaveAttribute("aria-invalid", "true");
      expect(to()).toHaveAttribute("aria-invalid", "true");
    });

    it("stop warning once the range is put right", () => {
      renderModal(40);
      typeRange("20", "11");
      fireEvent.change(to(), { target: { value: "25" } });
      expect(screen.queryByText(/must be less than or equal/)).toBeNull();
      expect(ticked()).toEqual([20, 21, 22, 23, 24, 25]);
    });
  });

  describe("the Range boxes following the ticks — DEV-374", () => {
    /** Clear every tick with Select All, then tick just these by hand. */
    async function tickOnly(user: ReturnType<typeof userEvent.setup>, ...numbers: number[]) {
      await user.click(selectAll());
      for (const n of numbers) await user.click(box(n));
    }

    it("open saying every location is ticked: 1 to the last", () => {
      renderModal(12);
      expect(shown()).toBe("1 to 12");
    });

    it("replace the 1 they open with when a number is typed straight away", async () => {
      const user = userEvent.setup();
      renderModal(40);
      await user.keyboard("11");
      expect(shown()).toBe("11 to 40");
      expect(ticked()).toHaveLength(30);
    });

    it.each([
      [[2, 3, 4], "2 to 4"],
      [[1, 2, 3], "1 to 3"],
    ])("show the first and last of a continuous run: %j reads %j", async (numbers, reads) => {
      const user = userEvent.setup();
      renderModal(5);
      await tickOnly(user, ...numbers);
      expect(shown()).toBe(reads);
      expect(ticked()).toEqual(numbers);
      expect(loadButton()).toHaveTextContent(`Load (${numbers.length})`);
    });

    it("show a single location's number in both boxes", async () => {
      const user = userEvent.setup();
      renderModal(5);
      await tickOnly(user, 3);
      expect(shown()).toBe("3 to 3");
    });

    it("show a dash in both boxes when the ticks have a gap, and leave the gap unticked", async () => {
      const user = userEvent.setup();
      renderModal(5);
      await tickOnly(user, 1, 3);
      expect(shown()).toBe("– to –");
      expect(from()).toHaveValue("");
      expect(to()).toHaveValue("");
      expect(box(2)).not.toBeChecked();
      expect(ticked()).toEqual([1, 3]);
      expect(loadButton()).toHaveTextContent("Load (2)");
      // A blank box is no range, not a wrong one.
      expect(from()).toHaveAttribute("aria-invalid", "false");
      expect(screen.queryByText(/whole numbers|must be less than/)).toBeNull();
    });

    it("show a dash in both boxes with nothing ticked, and Load stays disabled", async () => {
      const user = userEvent.setup();
      renderModal(5);
      await user.click(selectAll());
      expect(shown()).toBe("– to –");
      expect(loadButton()).toHaveTextContent("Load (0)");
      expect(loadButton()).toBeDisabled();
    });

    it("follow every single tick, and read a range again once a gap is filled", async () => {
      const user = userEvent.setup();
      renderModal(10);
      typeRange("2", "4");
      await user.click(box(6));
      expect(shown()).toBe("– to –");
      await user.click(box(5));
      expect(shown()).toBe("2 to 6");
      await user.click(box(2));
      expect(shown()).toBe("3 to 6");
      await user.click(box(6));
      expect(shown()).toBe("3 to 5");
      expect(ticked()).toEqual([3, 4, 5]);
    });

    it("follow Select All both ways", async () => {
      const user = userEvent.setup();
      renderModal(40);
      typeRange("11", "20");
      await user.click(selectAll());
      expect(shown()).toBe("1 to 40");
      await user.click(selectAll());
      expect(shown()).toBe("– to –");
    });

    it("take a new range typed over the dash, both ends included", async () => {
      const user = userEvent.setup();
      renderModal(5);
      await tickOnly(user, 1, 3);
      typeRange("2", "4");
      expect(ticked()).toEqual([2, 3, 4]);
      expect(shown()).toBe("2 to 4");
      expect(loadButton()).toHaveTextContent("Load (3)");
    });

    it("take a range typed key by key into the dashed boxes", async () => {
      const user = userEvent.setup();
      renderModal(5);
      await tickOnly(user, 1, 3);
      await user.type(from(), "2");
      // Half a range: the ticks stay as they were until the other end is in.
      expect(shown()).toBe("2 to –");
      expect(ticked()).toEqual([1, 3]);
      await user.type(to(), "4");
      expect(ticked()).toEqual([2, 3, 4]);
      expect(loadButton()).toHaveTextContent("Load (3)");
    });

    it("say what is ticked, and stop warning, once a tick follows a wrong range", async () => {
      const user = userEvent.setup();
      renderModal(40);
      // 20 against the 40 already in the other box ticks 20 to 40; the 11
      // then makes it wrong, and wrong leaves the ticks alone.
      typeRange("20", "11");
      expect(screen.getByText(/must be less than or equal/)).toHaveClass("hint-warn");
      await user.click(box(40));
      expect(shown()).toBe("20 to 39");
      expect(screen.queryByText(/must be less than or equal/)).toBeNull();
      expect(ticked()).toHaveLength(20);
    });
  });

  describe("the Range boxes taking nothing but location numbers — DEV-383", () => {
    const hint = () => screen.getByText("Type a range to select locations by number, 1 to 8.");

    /** The ticket's own example, typed into the box the dialog opens in. */
    it("refuse @$#ref} typed straight away, leaving the 1 selected for a number to replace", async () => {
      const user = userEvent.setup();
      renderModal(8);
      await user.keyboard("@$#ref}");
      expect(shown()).toBe("1 to 8");
      expect(ticked()).toHaveLength(8);
      expect(hint()).not.toHaveClass("hint-warn");
      await user.keyboard("5");
      expect(shown()).toBe("5 to 8");
      expect(ticked()).toEqual([5, 6, 7, 8]);
    });

    it.each(["a", "e", ".", "-", "+", " ", "@", "}"])(
      "refuse %j typed after a number, keeping the number",
      async (key) => {
        const user = userEvent.setup();
        renderModal(8);
        await user.type(to(), key);
        expect(to()).toHaveValue("8");
        expect(ticked()).toHaveLength(8);
      },
    );

    it("refuse 0, leaving the 1 selected for a number to replace", async () => {
      const user = userEvent.setup();
      renderModal(8);
      await user.keyboard("0");
      expect(shown()).toBe("1 to 8");
      expect(hint()).not.toHaveClass("hint-warn");
      await user.keyboard("5");
      expect(shown()).toBe("5 to 8");
      expect(ticked()).toEqual([5, 6, 7, 8]);
    });

    /** 9999 in a file of 12 locations is 12. */
    it("bring a number past the last location down to the last one", async () => {
      const user = userEvent.setup();
      renderModal(12);
      typeRange("2", "5");
      await user.clear(to());
      await user.type(to(), "9999");
      expect(shown()).toBe("2 to 12");
      expect(ticked()).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
      expect(loadButton()).toHaveTextContent("Load (11)");
    });

    it("bring the From box down to the last location as well", async () => {
      const user = userEvent.setup();
      renderModal(12);
      await user.keyboard("9999");
      expect(shown()).toBe("12 to 12");
      expect(ticked()).toEqual([12]);
    });

    it.each(["@$#ref}", "abc", "1.5", "-3", "+4", "1e2", "0"])(
      "refuse %j pasted in, keeping what they had",
      (text) => {
        renderModal(8);
        fireEvent.change(to(), { target: { value: text } });
        expect(to()).toHaveValue("8");
        expect(ticked()).toHaveLength(8);
        expect(hint()).not.toHaveClass("hint-warn");
      },
    );

    it("bring a number pasted past the last location down to the last one", () => {
      renderModal(8);
      typeRange("2", "5");
      fireEvent.change(to(), { target: { value: "9999" } });
      expect(shown()).toBe("2 to 8");
      expect(ticked()).toEqual([2, 3, 4, 5, 6, 7, 8]);
    });

    it("take a number pasted with spaces or a leading zero, written plainly", () => {
      renderModal(8);
      fireEvent.change(from(), { target: { value: " 03 " } });
      expect(from()).toHaveValue("3");
      expect(ticked()).toEqual([3, 4, 5, 6, 7, 8]);
    });

    it("can still be emptied, back to the dash", async () => {
      const user = userEvent.setup();
      renderModal(8);
      await user.type(to(), "{Backspace}");
      expect(shown()).toBe("1 to –");
      expect(ticked()).toHaveLength(8);
    });
  });

  describe("single ticks", () => {
    it("add a location outside a range and drop one inside it", async () => {
      const user = userEvent.setup();
      renderModal(40);
      typeRange("11", "20");
      await user.click(box(25));
      await user.click(box(15));
      expect(ticked()).toEqual([11, 12, 13, 14, 16, 17, 18, 19, 20, 25]);
      expect(loadButton()).toHaveTextContent("Load (10)");
    });

    it("toggle from the row's text as well as its box", async () => {
      const user = userEvent.setup();
      renderModal(3);
      await user.click(screen.getByText("Input row 2"));
      expect(ticked()).toEqual([1, 3]);
    });
  });

  describe("Select All", () => {
    it("clears every location when every one is ticked, and disables Load", async () => {
      const user = userEvent.setup();
      renderModal(5);
      await user.click(selectAll());
      expect(ticked()).toEqual([]);
      expect(selectAll()).not.toBeChecked();
      expect(selectAll().indeterminate).toBe(false);
      expect(loadButton()).toHaveTextContent("Load (0)");
      expect(loadButton()).toBeDisabled();
    });

    it("shows the partly-ticked state when only some are ticked", async () => {
      const user = userEvent.setup();
      renderModal(5);
      await user.click(box(2));
      expect(selectAll()).not.toBeChecked();
      expect(selectAll().indeterminate).toBe(true);
    });

    it("ticks every location from the partly-ticked state", async () => {
      const user = userEvent.setup();
      renderModal(40);
      typeRange("11", "20");
      await user.click(selectAll());
      expect(ticked()).toHaveLength(40);
      expect(selectAll()).toBeChecked();
      expect(selectAll().indeterminate).toBe(false);
      expect(loadButton()).toHaveTextContent("Load (40)");
    });

    it("comes back on by itself once the last location is ticked by hand", async () => {
      const user = userEvent.setup();
      renderModal(2);
      await user.click(box(1));
      await user.click(box(1));
      expect(selectAll()).toBeChecked();
    });
  });

  describe("Load", () => {
    it("hands back the ticked locations' indexes, in file order", async () => {
      const user = userEvent.setup();
      const { onLoad, onCancel } = renderModal(40);
      typeRange("11", "20");
      await user.click(box(3));
      await user.click(box(12));
      await user.click(loadButton());
      expect(onLoad).toHaveBeenCalledExactlyOnceWith([2, 10, 12, 13, 14, 15, 16, 17, 18, 19]);
      expect(onCancel).not.toHaveBeenCalled();
    });

    it("does nothing with nothing ticked", async () => {
      const user = userEvent.setup();
      const { onLoad } = renderModal(3);
      await user.click(selectAll());
      await user.click(loadButton());
      expect(onLoad).not.toHaveBeenCalled();
    });
  });

  describe("closing without loading", () => {
    it("by Cancel", async () => {
      const user = userEvent.setup();
      const { onLoad, onCancel } = renderModal();
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(onCancel).toHaveBeenCalledOnce();
      expect(onLoad).not.toHaveBeenCalled();
    });

    it("by the close button", async () => {
      const user = userEvent.setup();
      const { onCancel } = renderModal();
      await user.click(screen.getByRole("button", { name: "Close" }));
      expect(onCancel).toHaveBeenCalledOnce();
    });

    /** And Esc is the dialog's alone: stopped before anything behind it sees it. */
    it("by Esc, which goes no further", () => {
      const { onCancel } = renderModal();
      const behind = vi.fn();
      window.addEventListener("keydown", behind);
      try {
        fireEvent.keyDown(from(), { key: "Escape" });
      } finally {
        window.removeEventListener("keydown", behind);
      }
      expect(onCancel).toHaveBeenCalledOnce();
      expect(behind).not.toHaveBeenCalled();
    });

    /** The ticks are work; a stray click beside the dialog keeps them. */
    it("not by a click outside the dialog", async () => {
      const user = userEvent.setup();
      const { onCancel } = renderModal();
      await user.click(dialog().parentElement!);
      expect(onCancel).not.toHaveBeenCalled();
      expect(dialog()).toBeInTheDocument();
    });
  });

  it("keeps Tab inside the dialog", async () => {
    const user = userEvent.setup();
    renderModal(2);
    const load = loadButton();
    load.focus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
    await user.tab({ shift: true });
    expect(load).toHaveFocus();
  });
});
