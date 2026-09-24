/**
 * Getting past the location picker (DEV-368) in tests about something else.
 *
 * Every location list and route list now stops to ask which of its locations
 * to load before anything goes on the map. A test that only needs the file's
 * locations on the map answers it the way most analysts will: Load, with every
 * location still ticked as the picker opens.
 */
import { fireEvent, screen } from "@testing-library/react";

/** Wait for the picker, then load every location in the file. */
export async function loadEveryLocation(): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name: /^Load \(\d+\)$/ }));
}
