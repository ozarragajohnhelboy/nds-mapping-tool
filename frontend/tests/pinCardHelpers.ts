/**
 * Reaching into a pin's card the way an analyst does since DEV-367, when the
 * study type moved from the collapsed card into its expanded details.
 */
import { within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/** Open the card's details, unless they are open already. */
export async function showDetails(card: HTMLElement): Promise<void> {
  const show = within(card).queryByRole("button", { name: /^Show details for/ });
  if (show) await userEvent.click(show);
}

/** The card's Study dropdown, opening its details to get at it. */
export async function studyTypeSelect(card: HTMLElement): Promise<HTMLSelectElement> {
  await showDetails(card);
  return within(card).getByLabelText("Pin study type") as HTMLSelectElement;
}
