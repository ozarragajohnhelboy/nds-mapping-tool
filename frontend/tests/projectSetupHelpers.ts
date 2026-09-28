/**
 * Getting back into Project Setup (DEV-375) in tests about something else.
 *
 * A file that lands rolls Project Setup up, to give the map and its details
 * the room, so Configure & Export — the region, the output filename, the
 * export buttons — is out of sight after every successful import. A test that
 * goes on to use it opens the section again the way the analyst would: by its
 * header.
 */
import { fireEvent, screen } from "@testing-library/react";

/** The section's header, which is also its expand control. */
export const projectSetupToggle = (): HTMLElement =>
  screen.getByRole("button", { name: "Project setup" });

/** Unroll Project Setup if it is rolled up; leave it be if it is open. */
export function openProjectSetup(): void {
  const toggle = projectSetupToggle();
  if (toggle.getAttribute("aria-expanded") === "false") fireEvent.click(toggle);
}
