import { describe, expect, it } from "vitest";
import { isTextEntry } from "./App";

/**
 * The map's Delete/Backspace shortcut is bound on the window, so it sees every
 * keystroke in the app — including the ones meant for the pin drawer's name and
 * label fields. This is the guard that keeps Backspace editing text there
 * instead of deleting the pin behind it.
 */
describe("isTextEntry", () => {
  const el = (html: string): HTMLElement => {
    const host = document.createElement("div");
    host.innerHTML = html;
    return host.firstElementChild as HTMLElement;
  };

  it("claims the key for the fields the pin drawer is built from", () => {
    expect(isTextEntry(el('<input type="text" />'))).toBe(true);
    expect(isTextEntry(el("<textarea></textarea>"))).toBe(true);
    expect(isTextEntry(el("<select><option>a</option></select>"))).toBe(true);
  });

  it("claims the key inside a contenteditable region", () => {
    const editable = el('<div contenteditable="true"></div>');
    // jsdom does not implement isContentEditable off the attribute.
    Object.defineProperty(editable, "isContentEditable", { value: true });
    expect(isTextEntry(editable)).toBe(true);
  });

  it("leaves the key alone everywhere else", () => {
    expect(isTextEntry(el("<div></div>"))).toBe(false);
    expect(isTextEntry(el("<button></button>"))).toBe(false);
    expect(isTextEntry(el("<span></span>"))).toBe(false);
    expect(isTextEntry(document.body)).toBe(false);
  });

  // Keystrokes that reach the window with nothing focused report a null target,
  // and window itself is what listens — neither is a field.
  it("treats a missing or non-element target as fair game", () => {
    expect(isTextEntry(null)).toBe(false);
    expect(isTextEntry(window)).toBe(false);
    expect(isTextEntry(document)).toBe(false);
  });
});
